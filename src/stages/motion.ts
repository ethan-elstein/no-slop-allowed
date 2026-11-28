import { join } from "node:path";
import type { Budget, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { MODELS } from "../models.js";
import type { RenderedShot } from "../types.js";
import { download, errMsg } from "../util.js";
import { waitCap, within } from "../deadline.js";

const CAMERA: Record<RenderedShot["motion"], string> = {
  "push-in": "slow push-in toward the subject",
  "pull-out": "slow pull-back revealing more of the scene",
  "pan-left": "gentle pan to the left",
  "pan-right": "gentle pan to the right",
  rise: "slow upward crane",
  static: "locked-off camera, only the subject moves",
};

/** One image-to-video request; Kling v4 ($0.157/s, better motion) or minimax ($0.019/s, fast). */
async function requestClip(tracer: Tracer, name: string, imageUrl: string, prompt: string, seconds: number, kling: boolean, timeoutMs: number) {
  const out = kling
    ? await falRun<{ video?: { url: string } }>(
        tracer,
        `${name}-kling`,
        MODELS.imageToVideo,
        { start_image_url: imageUrl, prompt, duration: Math.max(3, Math.min(10, Math.ceil(seconds))), resolution: "1080p" },
        { timeoutMs, tries: 1 },
      )
    : await falRun<{ video?: { url: string } }>(
        tracer,
        `${name}-minimax`,
        MODELS.imageToVideoCheap,
        { image_url: imageUrl, prompt, duration: Math.max(5, Math.min(10, Math.ceil(seconds))), resolution: "768P", prompt_expansion_mode: "balanced" },
        { timeoutMs, tries: 1 },
      );
  if (!out.video?.url) throw new Error("no video returned");
  return out.video.url;
}

/**
 * Premium: request Kling and minimax together; use Kling if it lands within its
 * window (≤4 min, less when the run is short on time), else the minimax clip, else
 * null (the shot keeps its still). Measured under load: Kling took 5–6 min or timed
 * out on 3 of 5 clips while TTS took ~5 min, so nothing waits on one model alone.
 * Standard/fast: minimax only.
 */
async function animate(
  tracer: Tracer,
  name: string,
  imageUrl: string,
  prompt: string,
  seconds: number,
  premium: boolean,
): Promise<{ url: string; model: string } | null> {
  const cheapWait = waitCap(90_000, 60_000);
  // Every racer must handle its own failure: if the other one answers first, an unhandled
  // rejection here would crash the whole run (this is what killed all three paid runs).
  const settle = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const cheap = settle(requestClip(tracer, name, imageUrl, prompt, seconds, false, cheapWait).then((url) => ({ url, model: MODELS.imageToVideoCheap })));
  if (!premium) return within(cheap, cheapWait).then((r) => r ?? null);
  const klingWait = waitCap(90_000, 60_000);
  const kling = settle(requestClip(tracer, name, imageUrl, prompt, seconds, true, klingWait).then((url) => ({ url, model: MODELS.imageToVideo })));
  const best = await within(kling, klingWait);
  if (best) return best;
  return within(cheap, Math.max(5_000, waitCap(30_000, 60_000))).then((r) => r ?? null);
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
  // Off by default: video generation was taking 200s+ per clip under fal load (measured).
  if (budget === "draft" || process.env.NSA_MOTION !== "1") return shots;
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
      const got = await animate(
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
      if (!got) throw new Error("no clip ready before the deadline");
      const rel = join("clips", `${root.id}-take.mp4`);
      await download(got.url, join(workDir, rel), 120_000);
      let offset = 0;
      return shots.map((s, i) => {
        if (i < start || i >= end) return s;
        const out = { ...s, videoFile: rel, clipOffsetSec: Math.round(offset * 100) / 100 };
        offset += s.durationSec;
        return out;
      });
    } catch (err) {
      fallbacks.push(`motion-take-${root.id}: ${errMsg(err)}; segments cut between their own generated frames`);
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
  const used: string[] = [];
  await Promise.all(
    pick.map(async (shot) => {
      try {
        const got = await animate(
          tracer,
          `motion-${shot.id}`,
          frameUrls[shot.id],
          `${CAMERA[shot.motion]}. ${shot.purpose}. The action happens on screen: something visibly moves or changes. Physically plausible; the product keeps its exact shape. No text appears.`,
          premium ? 3 : 5,
          premium,
        );
        if (!got) throw new Error("no clip ready before the deadline");
        const rel = join("clips", `${shot.id}.mp4`);
        await download(got.url, join(workDir, rel), 90_000);
        used.push(`${shot.id}: ${got.model}`);
        done.set(shot.id, rel);
      } catch (err) {
        fallbacks.push(`motion-${shot.id}: ${errMsg(err)}; kept the still with a camera move`);
      }
    }),
  );
  if (used.length) fallbacks.push(`motion models used — ${used.join("; ")}`);
  return shots.map((s) => (done.has(s.id) ? { ...s, videoFile: done.get(s.id)! } : s));
}
