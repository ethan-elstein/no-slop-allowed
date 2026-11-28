import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import pLimit from "p-limit";
import type { Brief, ReferenceImage, Research, Tracer } from "../contracts.js";
import { llmJson, llmWebJson } from "../llm.js";
import { download, errMsg, imageSize, REF_MIN_ONSCREEN_LONG_SIDE, REF_MIN_SIDE, sniffImage, withTimeout } from "../util.js";

/**
 * Research is per brand, not per run: it's cached in outputs/<slug>/research/
 * and reused until --fresh-research is passed. That keeps iteration cheap.
 */

interface PageScrape {
  finalUrl: string;
  title: string;
  metaDescription: string;
  text: string;
  imageUrls: string[];
  colours: { hex: string; count: number }[];
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

async function scrape(url: string, timeoutMs = 20_000): Promise<PageScrape> {
  const res = await withTimeout(
    fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow" }),
    timeoutMs,
    `fetch ${url}`,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const base = res.url || url;

  const meta = (name: string) =>
    html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']+)`, "i"))?.[1] ??
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${name}["']`, "i"))?.[1] ??
    "";
  const abs = (u: string) => {
    try {
      return new URL(u.replace(/&amp;/g, "&"), base).toString();
    } catch {
      return null;
    }
  };

  const imgs = new Set<string>();
  for (const key of ["og:image", "twitter:image"]) {
    const v = meta(key);
    const a = v && abs(v);
    if (a) imgs.add(a);
  }
  for (const m of html.matchAll(/<img[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*>/gi)) {
    const a = abs(m[1]);
    if (a && /\.(jpe?g|png|webp)(\?|$)/i.test(a) && !/sprite|icon|logo|pixel|tracking|1x1|avatar|badge/i.test(a)) imgs.add(a);
    if (imgs.size >= 30) break;
  }
  // srcset often carries the large versions
  for (const m of html.matchAll(/srcset=["']([^"']+)["']/gi)) {
    const last = m[1].split(",").map((s) => s.trim().split(/\s+/)[0]).pop();
    const a = last && abs(last);
    if (a && /\.(jpe?g|png|webp)(\?|$)/i.test(a) && !/icon|logo|avatar/i.test(a)) imgs.add(a);
    if (imgs.size >= 40) break;
  }

  const counts = new Map<string, number>();
  const themeColour = meta("theme-color");
  if (/^#[0-9a-f]{6}$/i.test(themeColour)) counts.set(themeColour.toLowerCase(), 50);
  for (const m of html.matchAll(/#([0-9a-f]{6})\b/gi)) {
    const hex = `#${m[1].toLowerCase()}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 10_000);

  return {
    finalUrl: base,
    title: html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "",
    metaDescription: meta("description") || meta("og:description"),
    text,
    imageUrls: [...imgs],
    colours: [...counts.entries()]
      .map(([hex, count]) => ({ hex, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
  };
}

interface WebFindings {
  facts: string[];
  visualDetails: string[];
  brandVoice: string[];
  palette: string[];
  audience: string;
  brandStyle: string;
  overusedTropes: string[];
  angles: string[];
  existingVideos: { title: string; url: string; platform: string; style: string }[];
  /** Pages likely to hold clean product photography (official product pages, press kits, retailers, reviews) */
  imagePages: string[];
  sources: string[];
}

function youtubeId(url: string): string | null {
  return url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/)?.[1] ?? null;
}

export async function research(
  brief: Brief,
  outDir: string,
  tracer: Tracer,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<Research> {
  const dir = join(outDir, "research");
  const cacheFile = join(dir, "research.json");
  if (!fresh && existsSync(cacheFile)) {
    return tracer.step("research-cached", { inputs: { cacheFile } }, async () =>
      sanitizeRefs(JSON.parse(await readFile(cacheFile, "utf8")) as Research),
    );
  }
  await mkdir(dir, { recursive: true });

  // 1. Official site, scraped directly (cheap, gives real copy and colours)
  let site: PageScrape | null = null;
  if (brief.url) {
    site = await tracer
      .step("research-site", { inputs: { url: brief.url } }, async (rec) => {
        const p = await scrape(brief.url!);
        rec.toolCall({
          tool: "http.get",
          arguments: { url: brief.url },
          result: { finalUrl: p.finalUrl, textChars: p.text.length, images: p.imageUrls.length },
        });
        return p;
      })
      .catch((err) => {
        console.warn(`  ! could not fetch ${brief.url}: ${errMsg(err)}`);
        return null;
      });
  }
  const siteUsable = !!site && site.text.length > 300;

  // 2. Wider web: reviews, press, campaigns, the brand's own videos
  const web = await llmWebJson<WebFindings>(tracer, {
    name: "research-web",
    effort: "medium",
    maxSearches: 6,
    maxFetches: 3,
    inputs: { brief: brief.slug },
    system:
      "You are the researcher on a small creative team making a short promotional video. Search the web broadly, not just the brand's own site: reviews, press, interviews, the brand's own ads and social videos, fan/creator content, and anything that shows what the product really looks like and how people actually use it. Prefer concrete, checkable specifics over adjectives. Never invent specs or prices; leave out anything you can't verify.",
    prompt: `Brief:
${brief.raw}

${
  siteUsable
    ? `Their site (${site!.finalUrl}) says, in part:
Title: ${site!.title}
Description: ${site!.metaDescription}
${site!.text.slice(0, 4000)}`
    : "Their site could not be fetched directly."
}

Research this brand and product, then return:
{
  "facts": string[],            // 8-14 concrete, verified facts usable on screen (specs, numbers, origin, how it's made/used)
  "visualDetails": string[],    // 6-12 physical/visual specifics a camera could show: materials, shapes, colours, UI elements, packaging
  "brandVoice": string[],       // 3-6 short lines in the brand's own voice, quoted where possible
  "palette": string[],          // 3-5 brand hex colours, most characteristic first (from brand guidelines, packaging, the product or the logo). Include the brand's signature non-neutral accent colour; don't return only black and white unless the brand truly has no colour
  "audience": string,           // who actually buys/uses it, one sentence
  "brandStyle": string,         // how their own marketing looks and sounds: typography, recurring visual codes, pacing, tone (3-5 sentences)
  "overusedTropes": string[],   // 3-6 things their ads and the category always do (to avoid repeating)
  "angles": string[],           // 4-8 surprising TRUE angles for a fresh video: origin stories, odd facts, community behaviours, cultural moments
  "existingVideos": [{ "title": string, "url": string, "platform": string, "style": string }], // up to 6 of the brand's own ads/videos you found (YouTube/Vimeo/social), with what they look like
  "imagePages": string[],       // up to 6 page URLs with clean, accurate product photography or UI screenshots (official product pages, press kits, retailer listings, in-depth reviews)
  "sources": string[]           // the main URLs you relied on
}`,
  });

  // 3. Candidate reference images: official site, image-rich pages, video thumbnails
  const candidates: { url: string; from: string }[] = [];
  const add = (url: string, from: string) => {
    if (!candidates.some((c) => c.url === url)) candidates.push({ url, from });
  };
  site?.imageUrls.slice(0, 10).forEach((u) => add(u, "official site"));
  const pageLimit = pLimit(4);
  await tracer.step("research-image-harvest", { inputs: { pages: web.imagePages } }, async (rec) => {
    await Promise.all(
      (web.imagePages ?? []).slice(0, 6).map((page) =>
        pageLimit(async () => {
          try {
            const p = await scrape(page, 15_000);
            p.imageUrls.slice(0, 5).forEach((u) => add(u, page));
            rec.toolCall({ tool: "http.get", arguments: { url: page }, result: { images: p.imageUrls.length } });
          } catch (err) {
            rec.toolCall({ tool: "http.get", arguments: { url: page }, result: { error: errMsg(err) } });
          }
        }),
      ),
    );
    for (const v of web.existingVideos ?? []) {
      const id = youtubeId(v.url);
      if (id) add(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, `video thumbnail: ${v.title}`);
    }
    return { candidates: candidates.length };
  });

  const dl = pLimit(8);
  const downloaded = (
    await Promise.all(
      candidates.slice(0, 28).map((c, i) =>
        dl(async () => {
          const tmp = join(dir, "candidates", `c${i}.download`);
          try {
            await download(c.url, tmp, 20_000);
            const { size } = await stat(tmp);
            if (size < 12_000 || size > 4_500_000) return null; // icons/tracking pixels, or too big for vision
            // Name by real content type; drop svg/avif/html error pages and images too small to use.
            const bytes = await readFile(tmp);
            const type = sniffImage(bytes);
            if (!type) return null;
            const dims = imageSize(bytes);
            if (!dims || Math.min(dims.width, dims.height) < REF_MIN_SIDE) return null;
            const dest = join(dir, "candidates", `c${i}.${type === "image/jpeg" ? "jpg" : type.slice(6)}`);
            await rename(tmp, dest);
            return { ...c, path: dest };
          } catch {
            return null;
          }
        }),
      ),
    )
  ).filter((x): x is { url: string; from: string; path: string } => !!x);

  // 4. Vet them with vision: is this really the product, and is it any good?
  let references: ReferenceImage[] = [];
  if (downloaded.length) {
    const vetted = await llmJson<{
      images: { index: number; keep: boolean; kind: ReferenceImage["kind"]; description: string; onScreen: boolean; quality: number }[];
    }>(tracer, {
      name: "research-vet-images",
      effort: "low",
      images: downloaded.map((d) => d.path),
      inputs: { candidates: downloaded.map((d, i) => ({ index: i, url: d.url, from: d.from })) },
      system: "You vet reference images for a video team. Be strict: keep only images that accurately show this specific product or brand.",
      prompt: `Product: ${brief.name}. ${brief.description}
The ${downloaded.length} images above are numbered 0..${downloaded.length - 1} in order. Sources: ${downloaded.map((d, i) => `${i}: ${d.from}`).join("; ")}.

For each image decide:
- keep: true only if it clearly and accurately shows this product, its packaging, its real UI, or the brand's own campaign imagery (not a competitor, not a generic stock photo, not a logo/icon/banner of text)
- kind: "product" | "in-use" | "packaging" | "ui" | "campaign" | "other"
- description: what it shows, one short sentence (angle, setting, colours)
- onScreen: true if showing this exact image in our video would look good and is the brand's own product/UI imagery; false for video thumbnails, collages, images with heavy text, low resolution
- quality: 1-5

Return { "images": [{ "index": number, "keep": boolean, "kind": string, "description": string, "onScreen": boolean, "quality": number }] }`,
    });
    const kept = (vetted.images ?? [])
      .filter((v) => v.keep && downloaded[v.index])
      .sort((a, b) => b.quality - a.quality)
      .slice(0, 8);
    await mkdir(join(dir, "refs"), { recursive: true });
    references = await Promise.all(
      kept.map(async (v, n) => {
        const src = downloaded[v.index].path;
        const dest = join(dir, "refs", `ref-${n + 1}${src.slice(src.lastIndexOf("."))}`);
        await copyFile(src, dest);
        return { path: dest, kind: v.kind, description: v.description, onScreen: !!v.onScreen };
      }),
    );
  }

  const palette = (web.palette ?? []).filter((h) => /^#[0-9a-f]{6}$/i.test(h));
  const result: Research = {
    facts: web.facts ?? [],
    visualDetails: web.visualDetails ?? [],
    brandVoice: web.brandVoice ?? [],
    palette: palette.length >= 2 ? palette : [...palette, "#111111", "#f2f0eb"].slice(0, Math.max(2, palette.length)),
    audience: web.audience ?? "",
    referenceImages: references.map((r) => r.path),
    degraded: !siteUsable && !(web.facts ?? []).length,
    references,
    existingVideos: web.existingVideos ?? [],
    brandStyle: web.brandStyle ?? "",
    overusedTropes: web.overusedTropes ?? [],
    angles: web.angles ?? [],
    sources: web.sources ?? [],
  };
  const clean = await sanitizeRefs(result);
  await writeFile(cacheFile, JSON.stringify(clean, null, 2));
  return clean;
}

/**
 * Drop reference images too small for fal (a side under REF_MIN_SIDE, or unreadable/missing),
 * and stop showing small ones full-screen (long side under REF_MIN_ONSCREEN_LONG_SIDE).
 * Also applied to cached research, so briefs researched before this check are covered.
 */
export async function sanitizeRefs(r: Research): Promise<Research> {
  const refs: ReferenceImage[] = [];
  for (const ref of r.references ?? []) {
    try {
      const dims = imageSize(await readFile(ref.path));
      if (!dims || Math.min(dims.width, dims.height) < REF_MIN_SIDE) continue;
      refs.push(Math.max(dims.width, dims.height) < REF_MIN_ONSCREEN_LONG_SIDE ? { ...ref, onScreen: false } : ref);
    } catch {
      // Missing file: skip it
    }
  }
  return { ...r, references: refs, referenceImages: refs.map((x) => x.path) };
}

/** Research rendered as prompt text, shared by every creative stage. */
export function researchBrief(r: Research): string {
  const refs = (r.references ?? []).map((x, i) => `  [${i}] ${x.kind}${x.onScreen ? ", usable on screen" : ", reference only"}: ${x.description}`);
  return [
    `Facts: ${r.facts.join(" | ")}`,
    `Visual details: ${r.visualDetails.join(" | ")}`,
    `Brand voice: ${r.brandVoice.join(" | ")}`,
    `Palette: ${r.palette.join(", ")}`,
    `Audience: ${r.audience}`,
    r.brandStyle ? `Their own marketing style: ${r.brandStyle}` : "",
    r.overusedTropes?.length ? `Overused in their ads/category (avoid): ${r.overusedTropes.join(" | ")}` : "",
    r.angles?.length ? `Fresh true angles: ${r.angles.join(" | ")}` : "",
    r.existingVideos?.length ? `Their existing videos: ${r.existingVideos.map((v) => `"${v.title}" (${v.style})`).join(" | ")}` : "",
    refs.length ? `Real reference images available:\n${refs.join("\n")}` : "Real reference images available: none",
  ]
    .filter(Boolean)
    .join("\n");
}
