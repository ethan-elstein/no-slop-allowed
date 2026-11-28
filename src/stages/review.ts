/**
 * Contact-sheet review: one numbered vision pass over a settled frame of every
 * shot plus samples from each motion clip's tail, before the final render.
 * Checks cohesion, repeated frames, text safe zones and bad motion tails, and
 * applies cheap fixes (caption move/scrim/drop, hold last good clip frame,
 * rewrite stock on-screen copy). Every decision is returned for traces.json.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Tracer } from "../contracts.js";
import { llmJson } from "../llm.js";
import { extractFrame, probeDuration } from "../media.js";
import type { CompositionProps, RenderedShot } from "../types.js";
import { errMsg } from "../util.js";
import { renderStills } from "./render.js";
import { isStockCopy } from "./voice-copy.js";
import { convertToOverlay } from "./flattext.js";

type CaptionAction = "ok" | "caption-top" | "caption-bottom" | "scrim" | "drop-caption";

interface Sample {
  n: number;
  shotId: string;
  kind: "shot" | "clip";
  atSec: number;
  path: string;
}

interface Verdict {
  cohesion: string;
  genericAd?: { verdict: boolean; why: string; convert: string[] };
  faults?: { image: number; shotId: string; fault: string }[];
  shots: { shotId: string; issue: string | null; action: CaptionAction }[];
  repeats: { shotIds: string[]; note: string }[];
  motion: { shotId: string; firstBadImage: number | null; reason: string }[];
  copy: { shotId: string; field: "caption" | "line" | "endCard"; from: string; to: string }[];
}

export interface ReviewLog {
  samples: Omit<Sample, "path">[];
  stockCopyFlags: { shotId: string; text: string }[];
  verdict: Verdict | null;
  applied: string[];
  error?: string;
}

export async function contactSheetReview(
  props: CompositionProps,
  serveUrl: string,
  workDir: string,
  tracer: Tracer,
): Promise<{ props: CompositionProps; log: ReviewLog }> {
  const dir = join(workDir, "review");
  await mkdir(dir, { recursive: true });
  const fps = props.fps;
  const log: ReviewLog = { samples: [], stockCopyFlags: [], verdict: null, applied: [] };

  return tracer.step("contact-sheet-review", { inputs: { shots: props.shots.length } }, async (rec) => {
    // 1. Samples: one settled frame per shot (after entrances; UI after its result), plus clip tails.
    const samples: Sample[] = [];
    const stillJobs: { frame: number; out: string }[] = [];
    let start = 0;
    for (const s of props.shots) {
      const frames = Math.round(s.durationSec * fps);
      const at = start + Math.min(frames - 2, Math.round(frames * (s.kind === "ui" ? 0.9 : s.anchorFile ? 0.85 : 0.7)));
      const out = join(dir, `${String(samples.length + 1).padStart(2, "0")}-${s.id}.jpg`);
      stillJobs.push({ frame: at, out });
      samples.push({ n: samples.length + 1, shotId: s.id, kind: "shot", atSec: Math.round((at / fps) * 100) / 100, path: out });
      start += frames;
    }
    await renderStills(serveUrl, props, stillJobs, 0.5);
    for (const s of props.shots) {
      if (!s.videoFile || s.continues) continue; // a one-take clip is sampled once, from its root shot
      const clip = join(workDir, s.videoFile);
      const len = Math.min(s.durationSec, await probeDuration(clip).catch(() => s.durationSec));
      for (const t of [len * 0.45, len * 0.75, Math.max(0, len - 0.1)]) {
        const out = join(dir, `${String(samples.length + 1).padStart(2, "0")}-${s.id}-clip.jpg`);
        try {
          await extractFrame(clip, t, out, 540);
          samples.push({ n: samples.length + 1, shotId: s.id, kind: "clip", atSec: Math.round(t * 100) / 100, path: out });
        } catch {
          // A frame we can't extract just isn't reviewed.
        }
      }
    }
    log.samples = samples.map(({ path: _p, ...rest }) => rest);

    // 2. Deterministic copy check (shared with the spoken-copy checks).
    for (const s of props.shots) {
      for (const text of [s.caption, ...(s.lines ?? []), s.ui?.result].filter((t): t is string => !!t)) {
        if (isStockCopy(text)) log.stockCopyFlags.push({ shotId: s.id, text });
      }
    }
    if (isStockCopy(props.endCard.headline)) log.stockCopyFlags.push({ shotId: "endCard", text: props.endCard.headline });

    // 3. One numbered vision pass.
    const describe = (s: RenderedShot) =>
      [
        `${s.kind}${s.beat ? ` (${s.beat})` : ""}`,
        s.caption ? `caption "${s.caption}" at ${s.captionPosition}` : "no caption",
        s.lines?.length ? `type: ${s.lines.join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("; ");
    let verdict: Verdict;
    try {
      verdict = await llmJson<Verdict>(tracer, {
        name: "contact-sheet-vision",
        effort: "low",
        images: samples.map((s) => s.path),
        inputs: { samples: log.samples },
        system:
          "You are the finishing editor on a short brand film. You review a numbered contact sheet and make small, safe fixes. Be specific and conservative: flag only real problems.",
        prompt: `The ${samples.length} images above are numbered 1..${samples.length} in order:
${samples
  .map((x) => {
    const s = props.shots.find((y) => y.id === x.shotId)!;
    return `${x.n}. shot ${x.shotId} — ${x.kind === "clip" ? `motion clip frame at ${x.atSec}s` : `settled frame at ${x.atSec}s; ${describe(s)}`}`;
  })
  .join("\n")}
${log.stockCopyFlags.length ? `Stock phrasing flagged in on-screen copy: ${log.stockCopyFlags.map((f) => `${f.shotId}: "${f.text}"`).join("; ")}` : ""}

Check:
1. Cohesion: do the shots feel like one film (light, grade, palette, type)? One sentence.
2. Text safe zones: for each shot with a caption, does the text cover the product/subject or sit on a busy area that hurts legibility? Choose an action: "ok", "caption-top", "caption-bottom" (move it to emptier space), "scrim" (keep it but add a soft gradient behind it), "drop-caption" (it can't be placed cleanly). Shots without captions are "ok".
3. Repeats: shots that look like the same frame twice (same image, same framing). List them.
4. Motion clips: for each clip, the number of the FIRST image where it goes wrong (melting/warping product, extra fingers, garbled text appearing, sudden morph), or null if all its frames are fine.
5. Copy: rewrite ONLY the lines listed above as stock phrasing (if any); keep the meaning and any factual claim exactly, and the length (max 6 words). Otherwise return [].
6. Render faults (be strict — these are bugs, not taste): text cut off at a frame edge, text too small to read on a phone, a frame that is mostly empty (e.g. a big blank white page), broken or missing imagery, and the same picture held for more than ~3 seconds. List each with the image number and shot id.
7. Generic-ad check: does the film read as a generic tech or Apple-style ad — slogans on flat colour, minimal white/black type cards, a hero-product-spin look? Say yes/no and why, and list the ids of any "type" or "stat" shots that should move onto pictures (they'll be converted to words over a neighbouring image).

Return { "cohesion": string, "faults": [{ "image": number, "shotId": string, "fault": string }], "genericAd": { "verdict": boolean, "why": string, "convert": string[] }, "shots": [{ "shotId": string, "issue": string|null, "action": "ok"|"caption-top"|"caption-bottom"|"scrim"|"drop-caption" }], "repeats": [{ "shotIds": string[], "note": string }], "motion": [{ "shotId": string, "firstBadImage": number|null, "reason": string }], "copy": [{ "shotId": string, "field": "caption"|"line"|"endCard", "from": string, "to": string }] }`,
      });
    } catch (err) {
      log.error = errMsg(err);
      return { props, log };
    }
    log.verdict = verdict;

    // 4. Apply fixes.
    const shots = props.shots.map((s) => ({ ...s }));
    const byId = new Map(shots.map((s) => [s.id, s]));
    for (const v of verdict.shots ?? []) {
      const s = byId.get(v.shotId);
      if (!s || !s.caption || v.action === "ok") continue;
      if (v.action === "caption-top" || v.action === "caption-bottom") s.captionPosition = v.action === "caption-top" ? "top" : "bottom";
      if (v.action === "scrim") s.scrim = true;
      if (v.action === "drop-caption") s.caption = null;
      log.applied.push(`${s.id}: ${v.action}${v.issue ? ` (${v.issue})` : ""}`);
    }
    for (const m of verdict.motion ?? []) {
      const s = byId.get(m.shotId);
      if (!s?.videoFile || m.firstBadImage == null) continue;
      const clipSamples = samples.filter((x) => x.shotId === s.id && x.kind === "clip");
      const badIdx = clipSamples.findIndex((x) => x.n === m.firstBadImage);
      if (badIdx < 0) continue;
      // Hold the last good sampled frame; if even the first sample is bad, drop the clip for the still.
      const goodAt = badIdx > 0 ? clipSamples[badIdx - 1].atSec : 0;
      if (goodAt < 0.8) {
        s.videoFile = null;
        log.applied.push(`${s.id}: motion bad from ${clipSamples[badIdx].atSec}s (${m.reason}); dropped clip, kept the still`);
        continue;
      }
      const hold = join("frames", `${s.id}-hold.jpg`);
      await extractFrame(join(workDir, s.videoFile), goodAt, join(workDir, hold), props.width);
      s.clipHoldSec = goodAt;
      s.holdFile = hold;
      log.applied.push(`${s.id}: motion bad from ${clipSamples[badIdx].atSec}s (${m.reason}); hold frame at ${goodAt}s`);
    }
    let endCard = props.endCard;
    // Only flagged stock phrasing may be rewritten: free rewrites changed factual claims in phase A.
    const flagged = new Set(log.stockCopyFlags.map((f) => f.text));
    for (const c of verdict.copy ?? []) {
      if (!flagged.has(c.from)) {
        log.applied.push(`${c.shotId}: copy suggestion ignored (not flagged as stock): "${c.from}"`);
        continue;
      }
      if (!c.to?.trim() || c.to.split(/\s+/).length > 8) continue;
      let done = false;
      if (c.field === "endCard" && endCard.headline === c.from) {
        endCard = { ...endCard, headline: c.to };
        done = true;
      } else {
        const s = byId.get(c.shotId);
        if (s && c.field === "caption" && s.caption === c.from) {
          s.caption = c.to;
          done = true;
        }
        if (s && c.field === "line" && s.lines?.length) {
          if (s.lines.includes(c.from)) {
            s.lines = s.lines.map((l) => (l === c.from ? c.to : l));
            done = true;
          } else if (s.lines.join(" / ") === c.from || s.lines.join(" ") === c.from) {
            // The reviewer quoted the whole multi-line card: replace it, keeping short lines.
            const words = c.to.split(/\s+/);
            const per = Math.ceil(words.length / Math.min(s.lines.length, Math.ceil(words.length / 2)));
            s.lines = Array.from({ length: Math.ceil(words.length / per) }, (_, k) => words.slice(k * per, (k + 1) * per).join(" "));
            done = true;
          }
        }
      }
      log.applied.push(done ? `${c.shotId}: copy "${c.from}" → "${c.to}"` : `${c.shotId}: copy suggestion not applied (text not found): "${c.to}"`);
    }
    for (const r of verdict.repeats ?? []) log.applied.push(`repeat noted (not auto-fixed): ${r.shotIds.join(", ")} — ${r.note}`);
    for (const f of verdict.faults ?? []) log.applied.push(`FAULT ${f.shotId} (image ${f.image}): ${f.fault}`);
    // Generic-ad check: move the named type/stat cards onto pictures.
    let outShots: RenderedShot[] = shots;
    if (verdict.genericAd?.verdict) {
      for (const id of verdict.genericAd.convert ?? []) {
        const next = convertToOverlay(outShots, id);
        if (next) {
          outShots = next;
          log.applied.push(`${id}: generic-ad check — moved words onto a picture (${verdict.genericAd.why})`);
        }
      }
    }

    rec.toolCall({ tool: "contact-sheet", arguments: { images: samples.length }, result: { applied: log.applied } });
    return { props: { ...props, shots: outShots, endCard }, log };
  });
}
