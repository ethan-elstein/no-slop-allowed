import { join } from "node:path";
import type { Budget, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { MODELS } from "../models.js";
import type { RenderedShot } from "../types.js";
import { download, errMsg } from "../util.js";

const CAMERA: Record<RenderedShot["motion"], string> = {
  "push-in": "slow push-in toward the subject",
  "pull-out": "slow pull-back revealing more of the scene",
  "pan-left": "gentle pan to the left",
  "pan-right": "gentle pan to the right",
  rise: "slow upward crane",
  static: "locked-off camera, only the subject moves",
};

/**
 * Motion pass: image-to-video on the opening generated frame (the A/B winner).
 * Everything else stays a still with a camera move. Premium also animates the
 * next generated shot. Failures keep the still.
 */
export async function makeMotion(
  shots: RenderedShot[],
  frameUrls: Record<string, string>,
  budget: Budget,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<RenderedShot[]> {
  if (budget === "draft") return shots;
  const animate = shots.filter((s) => s.kind === "gen" && frameUrls[s.id]).slice(0, budget === "premium" ? 2 : 1);
  const done = new Map<string, string>();
  await Promise.all(
    animate.map(async (shot) => {
      try {
        const out = await falRun<{ video?: { url: string } }>(
          tracer,
          `motion-${shot.id}`,
          MODELS.imageToVideoCheap,
          {
            image_url: frameUrls[shot.id],
            prompt: `${CAMERA[shot.motion]}. ${shot.purpose}. Subtle, physically plausible motion; the product keeps its exact shape. No text appears.`,
            duration: 5,
            resolution: "768P",
            prompt_expansion_mode: "balanced",
          },
          { timeoutMs: 240_000, tries: 1, meta: { from_frame: shot.imageFile } },
        );
        if (!out.video?.url) throw new Error("no video returned");
        const rel = join("clips", `${shot.id}.mp4`);
        await download(out.video.url, join(workDir, rel), 120_000);
        done.set(shot.id, rel);
      } catch (err) {
        fallbacks.push(`motion-${shot.id}: ${errMsg(err)}; kept the still with a camera move`);
      }
    }),
  );
  return shots.map((s) => (done.has(s.id) ? { ...s, videoFile: done.get(s.id)! } : s));
}
