/**
 * One generated transition between two approved frames, via Kling v4's
 * documented start/end-frame route (kling/v4/image-to-video: start_image_url +
 * end_image_url; Flash doesn't take an end frame). ~$0.157/s × 3s ≈ $0.47, so it
 * only runs with NSA_TRANSITION=1, at most once per film. On any
 * failure the two shots stay as they were (hard cut between stills/clips).
 */
import { join } from "node:path";
import type { Budget, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { MODELS } from "../models.js";
import type { RenderedShot } from "../types.js";
import { download, errMsg } from "../util.js";

export interface TransitionLog {
  enabled: boolean;
  from?: string;
  to?: string;
  clip?: string;
  latencyMs?: number;
  error?: string;
  reason: string;
}

export async function makeTransition(
  shots: RenderedShot[],
  frameUrls: Record<string, string>,
  budget: Budget,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<{ shots: RenderedShot[]; log: TransitionLog }> {
  // Opt-in only. First measured run (Nike, premium): 178s latency, $0.47, and the
  // contact-sheet review froze it at 1.4s for morphing — not worth it by default.
  const enabled = process.env.NSA_TRANSITION === "1";
  if (!enabled || budget === "draft") return { shots, log: { enabled: false, reason: "off (opt in with NSA_TRANSITION=1)" } };

  // Adjacent pair of generated frames; prefer the one that lands on the reveal.
  const pairs: number[] = [];
  for (let i = 0; i + 1 < shots.length; i++) {
    if (shots[i].kind === "gen" && shots[i + 1].kind === "gen" && frameUrls[shots[i].id] && frameUrls[shots[i + 1].id]) pairs.push(i);
  }
  if (!pairs.length) return { shots, log: { enabled: true, reason: "no two adjacent generated frames to bridge" } };
  const i = pairs.find((k) => shots[k + 1].beat === "reveal") ?? pairs[0];
  const a = shots[i];
  const b = shots[i + 1];
  const t0 = Date.now();
  try {
    const out = await falRun<{ video?: { url: string } }>(
      tracer,
      `transition-${a.id}-${b.id}`,
      MODELS.transition,
      {
        start_image_url: frameUrls[a.id],
        end_image_url: frameUrls[b.id],
        duration: 3,
        resolution: "720p",
        prompt: `One continuous, motivated camera move that carries the first frame into the second: ${a.purpose} → ${b.purpose}. Physically plausible; the product keeps its exact shape and colours. No text appears.`,
      },
      { timeoutMs: 300_000, tries: 1, meta: { from: a.id, to: b.id } },
    );
    if (!out.video?.url) throw new Error("no video returned");
    const clip = join("clips", `${a.id}-to-${b.id}.mp4`);
    await download(out.video.url, join(workDir, clip), 120_000);
    const latencyMs = Date.now() - t0;
    // The clip starts on A's frame and ends on B's, so A plays it (at least 3s) and hard-cuts to B seamlessly.
    const next = shots.map((s, k) => (k === i ? { ...s, videoFile: clip, durationSec: Math.max(s.durationSec, 3), clipHoldSec: undefined, holdFile: undefined } : s));
    return { shots: next, log: { enabled: true, from: a.id, to: b.id, clip, latencyMs, reason: `bridged ${a.id}→${b.id}` } };
  } catch (err) {
    fallbacks.push(`transition ${a.id}→${b.id}: ${errMsg(err)}; kept the hard cut`);
    return { shots, log: { enabled: true, from: a.id, to: b.id, latencyMs: Date.now() - t0, error: errMsg(err), reason: "failed; kept the hard cut" } };
  }
}
