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

/** Premium uses Kling v4 (better motion, ~$0.47 per 3s clip); standard/fast the cheap minimax model. */
async function animate(
  tracer: Tracer,
  name: string,
  imageUrl: string,
  prompt: string,
  seconds: number,
  premium: boolean,
): Promise<string> {
  const out = premium
    ? await falRun<{ video?: { url: string } }>(
        tracer,
        name,
        MODELS.imageToVideo,
        { start_image_url: imageUrl, prompt, duration: Math.max(3, Math.min(10, Math.ceil(seconds))), resolution: "1080p" },
        { timeoutMs: 360_000, tries: 1 },
      )
    : await falRun<{ video?: { url: string } }>(
        tracer,
        name,
        MODELS.imageToVideoCheap,
        { image_url: imageUrl, prompt, duration: Math.max(5, Math.min(10, Math.ceil(seconds))), resolution: "768P", prompt_expansion_mode: "balanced" },
        { timeoutMs: 300_000, tries: 1 },
      );
  if (!out.video?.url) throw new Error("no video returned");
  return out.video.url;
}

/**
 * Motion pass.
 * - one-take films: one clip from the take's opening frame covers every segment
 *   (later segments play it at an offset).
 * - otherwise: premium animates up to 3 key generated shots (hook, reveal, first
 *   other) with Kling v4; standard/fast animate 2 with minimax. Failures keep the still.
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
  const premium = budget === "premium";

  // One continuous take
  const root = shots.find((s, i) => s.kind === "gen" && shots[i + 1]?.continues);
  if (root && frameUrls[root.id]) {
    const start = shots.indexOf(root);
    let end = start + 1;
    while (shots[end]?.continues) end++;
    const segs = shots.slice(start, end);
    const length = segs.reduce((a, s) => a + s.durationSec, 0) + 1; // +1s margin for later beat snapping
    try {
      const url = await animate(
        tracer,
        `motion-take-${root.id}`,
        frameUrls[root.id],
        `One continuous, unbroken camera move with no cuts: ${root.purpose}. Along the way: ${segs
          .slice(1)
          .map((s) => s.purpose)
          .join("; then ")}. Physically plausible; the product keeps its exact shape and colours. No text appears.`,
        length,
        premium,
      );
      const rel = join("clips", `${root.id}-take.mp4`);
      await download(url, join(workDir, rel), 180_000);
      let offset = 0;
      return shots.map((s, i) => {
        if (i < start || i >= end) return s;
        const out = { ...s, videoFile: rel, clipOffsetSec: Math.round(offset * 100) / 100 };
        offset += s.durationSec;
        return out;
      });
    } catch (err) {
      fallbacks.push(`motion-take-${root.id}: ${errMsg(err)}; segments hold the opening frame with camera moves`);
      return shots;
    }
  }

  // Key shots
  const gens = shots.filter((s) => s.kind === "gen" && frameUrls[s.id] && !s.continues);
  const key = [
    gens.find((s) => s.beat === "hook"),
    gens.find((s) => s.beat === "reveal"),
    ...gens,
  ].filter((s, i, a): s is RenderedShot => !!s && a.indexOf(s) === i);
  const pick = key.slice(0, premium ? 3 : 2);
  const done = new Map<string, string>();
  await Promise.all(
    pick.map(async (shot) => {
      try {
        const url = await animate(
          tracer,
          `motion-${shot.id}`,
          frameUrls[shot.id],
          `${CAMERA[shot.motion]}. ${shot.purpose}. The action happens on screen: something visibly moves or changes. Physically plausible; the product keeps its exact shape. No text appears.`,
          premium ? 3 : 5,
          premium,
        );
        const rel = join("clips", `${shot.id}.mp4`);
        await download(url, join(workDir, rel), 120_000);
        done.set(shot.id, rel);
      } catch (err) {
        fallbacks.push(`motion-${shot.id}: ${errMsg(err)}; kept the still with a camera move`);
      }
    }),
  );
  return shots.map((s) => (done.has(s.id) ? { ...s, videoFile: done.get(s.id)! } : s));
}
