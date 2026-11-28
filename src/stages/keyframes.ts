import { join } from "node:path";
import pLimit from "p-limit";
import type { Concept, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { MODELS } from "../models.js";
import type { RenderedShot, ShotList } from "../types.js";
import { download, errMsg } from "../util.js";

const NO_TEXT = "No text, no letters, no numbers, no logos, no watermarks in the image.";

const SEEDREAM_SIZE: Record<Concept["aspectRatio"], string> = {
  "9:16": "portrait_16_9",
  "16:9": "landscape_16_9",
  "1:1": "square_hd",
  "4:5": "portrait_4_3",
};

type ImageOut = { images: { url: string }[] };

export async function makeKeyframes(
  list: ShotList,
  concept: Concept,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<RenderedShot[]> {
  const limit = pLimit(8);
  return Promise.all(
    list.shots.map((shot) =>
      limit(async (): Promise<RenderedShot> => {
        const prompt = `${shot.imagePrompt}. ${list.styleSuffix}. ${NO_TEXT}`;
        const rel = join("frames", `${shot.id}.jpg`);
        try {
          let out: ImageOut;
          try {
            out = await falRun<ImageOut>(tracer, `keyframe-${shot.id}`, MODELS.image, {
              prompt,
              aspect_ratio: concept.aspectRatio,
              resolution: "1.5k",
              output_format: "jpeg",
            });
          } catch (err) {
            fallbacks.push(`keyframe-${shot.id}: ${MODELS.image} failed (${errMsg(err)}), used ${MODELS.imageFallback}`);
            out = await falRun<ImageOut>(tracer, `keyframe-${shot.id}-fallback`, MODELS.imageFallback, {
              prompt,
              image_size: SEEDREAM_SIZE[concept.aspectRatio],
              output_format: "jpeg",
            });
          }
          const url = out.images?.[0]?.url;
          if (!url) throw new Error("no image returned");
          await download(url, join(workDir, rel));
          return { ...shot, imageFile: rel, videoFile: null };
        } catch (err) {
          // A missing frame becomes a typographic shot rather than killing the run.
          fallbacks.push(`keyframe-${shot.id}: no image (${errMsg(err)}), rendered as type-only shot`);
          return { ...shot, imageFile: null, videoFile: null };
        }
      }),
    ),
  );
}
