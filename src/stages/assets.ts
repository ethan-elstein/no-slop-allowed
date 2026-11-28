import { copyFile, mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import pLimit from "p-limit";
import type { Budget, Concept, Research, Tracer } from "../contracts.js";
import { falRun, falUpload } from "../fal.js";
import { MODELS } from "../models.js";
import type { RenderedShot, ShotList } from "../types.js";
import { download, errMsg } from "../util.js";

const NO_TEXT = "No text, letters, numbers, logos or watermarks anywhere in the image.";

/** Pixel sizes per aspect for klein (≈1.3 MP, ~$0.012 per frame). */
const KLEIN_SIZE: Record<Concept["aspectRatio"], { width: number; height: number }> = {
  "9:16": { width: 864, height: 1536 },
  "16:9": { width: 1536, height: 864 },
  "1:1": { width: 1152, height: 1152 },
  "4:5": { width: 1024, height: 1280 },
};

type ImageOut = { images: { url: string; width?: number; height?: number }[] };

/**
 * Turn a shot list into renderable shots: copy real references into the run dir,
 * and generate "gen" frames according to the budget (draft generates nothing).
 */
export async function makeAssets(
  list: ShotList,
  concept: Concept,
  research: Research,
  budget: Budget,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<RenderedShot[]> {
  const refs = research.references ?? [];
  await mkdir(join(workDir, "refs"), { recursive: true });
  const relRef = async (i: number) => {
    const src = refs[i].path;
    const rel = join("refs", basename(src));
    await copyFile(src, join(workDir, rel));
    return rel;
  };

  const limit = pLimit(8);
  return Promise.all(
    list.shots.map((shot) =>
      limit(async (): Promise<RenderedShot> => {
        const base: RenderedShot = { ...shot, imageFile: null, videoFile: null };
        const shown = (shot.refIndexes ?? []).filter((i) => refs[i]);

        switch (shot.kind) {
          case "photo":
          case "split":
            return { ...base, imageFile: shown.length ? await relRef(shown[0]) : null };
          case "grid":
            return { ...base, imageFiles: await Promise.all(shown.slice(0, 9).map(relRef)) };
          case "gen":
            break;
          default:
            return base;
        }

        // ---- gen ----
        if (budget === "draft") {
          // Animatic: show the closest real reference (greyed) under the prompt, or a striped card.
          return { ...base, placeholder: true, imageFile: shown.length ? await relRef(shown[0]) : null };
        }
        const premium = budget === "premium";
        const prompt = `${shot.imagePrompt ?? shot.purpose}. ${list.styleSuffix}. ${NO_TEXT}`;
        const rel = join("frames", `${shot.id}.jpg`);
        try {
          let out: ImageOut;
          if (shown.length) {
            const image_urls = await Promise.all(shown.slice(0, 4).map((i) => falUpload(refs[i].path)));
            const refPrompt = `Keep the product exactly as it appears in the reference image${image_urls.length > 1 ? "s" : ""} (shape, layout, colours, materials). ${prompt}`;
            out = premium
              ? await falRun<ImageOut>(tracer, `gen-${shot.id}`, MODELS.image.premiumRef, {
                  prompt: refPrompt,
                  image_urls,
                  aspect_ratio: concept.aspectRatio,
                  resolution: "1.5k",
                  output_format: "jpeg",
                })
              : await falRun<ImageOut>(tracer, `gen-${shot.id}`, MODELS.image.cheapRef, {
                  prompt: refPrompt,
                  image_urls,
                  image_size: KLEIN_SIZE[concept.aspectRatio],
                  output_format: "jpeg",
                });
          } else {
            out = premium
              ? await falRun<ImageOut>(tracer, `gen-${shot.id}`, MODELS.image.premium, {
                  prompt,
                  aspect_ratio: concept.aspectRatio,
                  resolution: "1.5k",
                  output_format: "jpeg",
                })
              : await falRun<ImageOut>(tracer, `gen-${shot.id}`, MODELS.image.cheap, {
                  prompt,
                  image_size: KLEIN_SIZE[concept.aspectRatio],
                  output_format: "jpeg",
                });
          }
          const url = out.images?.[0]?.url;
          if (!url) throw new Error("no image returned");
          await download(url, join(workDir, rel));
          return { ...base, imageFile: rel };
        } catch (err) {
          // A failed frame falls back to a real reference, then to typography, rather than killing the run.
          fallbacks.push(`gen-${shot.id}: ${errMsg(err)}; fell back to ${shown.length ? "reference photo" : "type scene"}`);
          return shown.length
            ? { ...base, kind: "photo", imageFile: await relRef(shown[0]) }
            : { ...base, kind: "type", lines: base.lines ?? [shot.caption ?? concept.title] };
        }
      }),
    ),
  );
}
