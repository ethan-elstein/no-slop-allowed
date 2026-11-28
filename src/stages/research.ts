import { join } from "node:path";
import type { Brief, Research, Tracer } from "../contracts.js";
import { llmJson } from "../llm.js";
import { MODELS } from "../models.js";
import { download, errMsg, withTimeout } from "../util.js";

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

async function scrape(url: string): Promise<PageScrape> {
  const res = await withTimeout(fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow" }), 20_000, `fetch ${url}`);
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
    if (a && /\.(jpe?g|png|webp)(\?|$)/i.test(a) && !/sprite|icon|logo|pixel|tracking|1x1/i.test(a)) imgs.add(a);
    if (imgs.size >= 30) break;
  }

  const counts = new Map<string, number>();
  const themeColour = meta("theme-color");
  if (/^#[0-9a-f]{6}$/i.test(themeColour)) counts.set(themeColour.toLowerCase(), 50);
  for (const m of html.matchAll(/#([0-9a-f]{6})\b/gi)) {
    const hex = `#${m[1].toLowerCase()}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  const colours = [...counts.entries()]
    .map(([hex, count]) => ({ hex, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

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
    .slice(0, 12_000);

  return {
    finalUrl: base,
    title: html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "",
    metaDescription: meta("description") || meta("og:description"),
    text,
    imageUrls: [...imgs],
    colours,
  };
}

interface Extraction extends Omit<Research, "referenceImages" | "degraded"> {
  referenceImageIndexes: number[];
}

export async function research(brief: Brief, workDir: string, tracer: Tracer): Promise<Research> {
  let page: PageScrape | null = null;
  if (brief.url) {
    page = await tracer
      .step("research-fetch", { inputs: { url: brief.url } }, async (rec) => {
        const p = await scrape(brief.url!);
        rec.toolCall({
          tool: "http.get",
          arguments: { url: brief.url },
          result: { finalUrl: p.finalUrl, textChars: p.text.length, images: p.imageUrls.length, colours: p.colours.length },
        });
        return p;
      })
      .catch((err) => {
        console.warn(`  ! could not fetch ${brief.url}: ${errMsg(err)} — continuing brief-only`);
        return null;
      });
  }

  const usable = page && page.text.length > 300;
  const extraction = await llmJson<Extraction>(tracer, {
    name: "research-extract",
    model: MODELS.llmFast,
    inputs: { brief: brief.slug, fetched: !!usable },
    system:
      "You are a creative researcher preparing material for a video team. You extract concrete, checkable facts and visual specifics. You never invent specs; if the page doesn't say it and you aren't sure it's true, leave it out.",
    prompt: `Brief:
${brief.raw}

${
  usable
    ? `Website (${page!.finalUrl})
Title: ${page!.title}
Meta description: ${page!.metaDescription}
Most frequent hex colours in the page source (with counts): ${page!.colours.map((c) => `${c.hex}×${c.count}`).join(", ") || "none found"}
Candidate images (index: url):
${page!.imageUrls.map((u, i) => `${i}: ${u}`).join("\n") || "none"}

Page text (truncated):
${page!.text}`
    : "The website could not be fetched. Work from the brief and your own reliable knowledge of this brand; be conservative."
}

Return:
{
  "facts": string[]            // 6-12 concrete product/brand facts usable on screen
  "visualDetails": string[]    // 5-10 physical or visual specifics a camera could show (materials, shapes, colours, UI elements, packaging)
  "brandVoice": string[]       // 3-6 short phrases or lines in the brand's own voice (quote the site where possible)
  "palette": string[]          // 2-5 brand hex colours, most important first; ignore generic #ffffff/#000000 greys unless truly the brand
  "audience": string           // who it's for, one sentence
  "referenceImageIndexes": number[] // up to 3 candidate image indexes that most clearly show the product itself; [] if none
}`,
  });

  const refs: string[] = [];
  if (usable) {
    const picks = (extraction.referenceImageIndexes ?? []).filter((i) => page!.imageUrls[i]).slice(0, 3);
    await Promise.all(
      picks.map(async (i, n) => {
        const u = page!.imageUrls[i];
        const ext = u.match(/\.(jpe?g|png|webp)/i)?.[1]?.toLowerCase().replace("jpeg", "jpg") ?? "jpg";
        try {
          refs.push(await download(u, join(workDir, "refs", `ref-${n + 1}.${ext}`), 30_000));
        } catch (err) {
          console.warn(`  ! reference image ${u} failed: ${errMsg(err)}`);
        }
      }),
    );
  }

  const palette = (extraction.palette ?? []).filter((h) => /^#[0-9a-f]{6}$/i.test(h));
  return {
    facts: extraction.facts ?? [],
    visualDetails: extraction.visualDetails ?? [],
    brandVoice: extraction.brandVoice ?? [],
    palette: palette.length >= 2 ? palette : [...palette, "#111111", "#f2f0eb"].slice(0, Math.max(2, palette.length)),
    audience: extraction.audience ?? "",
    referenceImages: refs,
    degraded: !usable,
  };
}
