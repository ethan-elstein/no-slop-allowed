import { copyFile, mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import pLimit from "p-limit";
import type { Budget, Concept, Research, Tracer } from "../contracts.js";
import { falRun, falUpload } from "../fal.js";
import { parseJson } from "../llm.js";
import { MODELS } from "../models.js";
import type { RenderedShot, Shot, ShotList } from "../types.js";
import { download, errMsg, rng } from "../util.js";

const NO_TEXT = "No text, letters, numbers, logos or watermarks anywhere in the image.";

/** Pixel sizes per aspect for klein (≈1.3 MP, ~$0.012 per frame). */
const KLEIN_SIZE: Record<Concept["aspectRatio"], { width: number; height: number }> = {
  "9:16": { width: 864, height: 1536 },
  "16:9": { width: 1536, height: 864 },
  "1:1": { width: 1152, height: 1152 },
  "4:5": { width: 1024, height: 1280 },
};

type ImageOut = { images: { url: string; width?: number; height?: number }[] };

export interface GenFrame {
  model: string;
  /** fal-hosted URL (reused by the judge and the motion pass, no re-upload) */
  url: string;
  /** Path relative to the run dir */
  file: string;
}

export interface OpeningDecision {
  shotId: string;
  blind: { label: "A" | "B"; model: string; file: string | null; error?: string }[];
  judge: { model: string; references: number; raw?: string; error?: string };
  scores: { A?: { fidelity: number; opening: number }; B?: { fidelity: number; opening: number } };
  winner: { label: "A" | "B"; model: string; file: string; reason: string };
}

export interface AssetResult {
  shots: RenderedShot[];
  /** fal URLs of generated frames, by shot id (for the motion pass) */
  frameUrls: Record<string, string>;
  opening: OpeningDecision | null;
}

interface Ctx {
  concept: Concept;
  list: ShotList;
  refs: NonNullable<Research["references"]>;
  budget: Budget;
  workDir: string;
  tracer: Tracer;
}

function framePrompt(ctx: Ctx, shot: Shot, withRefs: number) {
  const prompt = `${shot.imagePrompt ?? shot.purpose}. ${ctx.list.styleSuffix}. ${NO_TEXT}`;
  return withRefs
    ? `Keep the product exactly as it appears in the reference image${withRefs > 1 ? "s" : ""} (shape, layout, colours, materials). ${prompt}`
    : prompt;
}

/** FLUX frame: klein on fast/standard, flux-3 on premium; reference-conditioned when refs exist. */
async function genFlux(ctx: Ctx, shot: Shot, refUrls: string[], suffix = ""): Promise<GenFrame> {
  const premium = ctx.budget === "premium";
  const prompt = framePrompt(ctx, shot, refUrls.length);
  const model = refUrls.length
    ? premium
      ? MODELS.image.premiumRef
      : MODELS.image.cheapRef
    : premium
      ? MODELS.image.premium
      : MODELS.image.cheap;
  const sizing = premium
    ? { aspect_ratio: ctx.concept.aspectRatio, resolution: "1.5k" }
    : { image_size: KLEIN_SIZE[ctx.concept.aspectRatio] };
  const out = await falRun<ImageOut>(ctx.tracer, `gen-${shot.id}${suffix}`, model, {
    prompt,
    ...(refUrls.length ? { image_urls: refUrls } : {}),
    ...sizing,
    output_format: "jpeg",
  });
  const url = out.images?.[0]?.url;
  if (!url) throw new Error(`${model} returned no image`);
  const file = join("frames", `${shot.id}${suffix}.jpg`);
  await download(url, join(ctx.workDir, file));
  return { model, url, file };
}

/** Nano Banana 2 frame ($0.08), edit endpoint when refs exist. */
async function genNano(ctx: Ctx, shot: Shot, refUrls: string[], suffix = ""): Promise<GenFrame> {
  const model = refUrls.length ? MODELS.image.nanoRef : MODELS.image.nano;
  const out = await falRun<ImageOut>(ctx.tracer, `gen-${shot.id}${suffix}`, model, {
    prompt: framePrompt(ctx, shot, refUrls.length),
    ...(refUrls.length ? { image_urls: refUrls } : {}),
    aspect_ratio: ctx.concept.aspectRatio,
    resolution: "1K",
    output_format: "jpeg",
  });
  const url = out.images?.[0]?.url;
  if (!url) throw new Error(`${model} returned no image`);
  const file = join("frames", `${shot.id}${suffix}.jpg`);
  await download(url, join(ctx.workDir, file));
  return { model, url, file };
}

/**
 * Blind A/B on the opening generated frame: FLUX vs Nano Banana 2, judged by a
 * vision model (fal's OpenRouter router) against the product reference images.
 * Labels are shuffled by seed and model names never reach the judge.
 */
async function compareOpening(ctx: Ctx, shot: Shot, refUrls: string[], seed: number): Promise<{ frame: GenFrame; decision: OpeningDecision }> {
  const [flux, nano] = await Promise.allSettled([genFlux(ctx, shot, refUrls, "-flux"), genNano(ctx, shot, refUrls, "-nano")]);
  const fluxFirst = rng(seed + 101)() < 0.5;
  const entries = (fluxFirst ? [flux, nano] : [nano, flux]).map((r, i) => ({
    label: (i === 0 ? "A" : "B") as "A" | "B",
    result: r,
    model: r.status === "fulfilled" ? r.value.model : fluxFirst === (i === 0) ? "flux" : "nano-banana-2",
  }));
  const blind = entries.map((e) => ({
    label: e.label,
    model: e.model,
    file: e.result.status === "fulfilled" ? e.result.value.file : null,
    ...(e.result.status === "rejected" ? { error: errMsg(e.result.reason) } : {}),
  }));
  const ok = entries.filter((e): e is typeof e & { result: PromiseFulfilledResult<GenFrame> } => e.result.status === "fulfilled");
  if (!ok.length) throw new Error(`both opening candidates failed: ${blind.map((b) => b.error).join("; ")}`);

  const decision: OpeningDecision = {
    shotId: shot.id,
    blind,
    judge: { model: MODELS.judge, references: refUrls.length },
    scores: {},
    winner: { label: ok[0].label, model: ok[0].model, file: ok[0].result.value.file, reason: "only candidate that generated" },
  };
  if (ok.length === 1) return { frame: ok[0].result.value, decision };

  const refNote = refUrls.length
    ? `The first ${refUrls.length} image${refUrls.length > 1 ? "s are" : " is"} real reference photo${refUrls.length > 1 ? "s" : ""} of the product. The next image is candidate A, the last is candidate B.`
    : "The first image is candidate A and the second is candidate B. There are no product reference photos.";
  const prompt = `${refNote}
Both candidates are the opening frame (first 2 seconds) of a short promotional video for ${ctx.concept.title ? `"${ctx.concept.title}", about ` : ""}${ctx.refs.length ? "the product in the references" : "the product"}.
Shot intent: ${shot.purpose}
Hook the video must land: ${ctx.concept.hook}

Score each candidate 1-10 on:
- fidelity: does the product look exactly like the real one (shape, layout, colours, materials, proportions)? Penalise invented details, garbled text or logos, warped geometry. ${refUrls.length ? "" : "Without references, judge plausibility and absence of artefacts."}
- opening: would this frame stop a scroll and set up the hook? Composition, clarity, specificity, no generic AI look.
Fidelity matters most: a beautiful frame of the wrong product loses.

Reply with JSON only: {"A":{"fidelity":n,"opening":n},"B":{"fidelity":n,"opening":n},"winner":"A"|"B","reason":"one sentence"}`;

  try {
    const out = await falRun<{ output: string; usage?: { cost?: number } }>(
      ctx.tracer,
      "opening-judge",
      "openrouter/router/vision",
      {
        model: MODELS.judge,
        prompt,
        system_prompt: "You are a strict creative director and product-accuracy checker. Answer with JSON only.",
        image_urls: [...refUrls, ok[0].result.value.url, ok[1].result.value.url],
        // Opus 5.5 can't run with reasoning off, and rejects sampling params.
        reasoning: true,
      },
      { meta: { blind: true, labels: ok.map((e) => e.label) } },
    );
    decision.judge.raw = out.output;
    const verdict = parseJson<{ A: { fidelity: number; opening: number }; B: { fidelity: number; opening: number }; winner: "A" | "B"; reason: string }>(
      out.output,
    );
    decision.scores = { A: verdict.A, B: verdict.B };
    const w = ok.find((e) => e.label === verdict.winner) ?? ok[0];
    decision.winner = { label: w.label, model: w.model, file: w.result.value.file, reason: verdict.reason };
    return { frame: w.result.value, decision };
  } catch (err) {
    decision.judge.error = errMsg(err);
    // Judge failed: prefer FLUX (cheaper, and the default everywhere else).
    const fallback = ok.find((e) => e.model.includes("flux")) ?? ok[0];
    decision.winner = { label: fallback.label, model: fallback.model, file: fallback.result.value.file, reason: "judge unavailable; defaulted to FLUX" };
    return { frame: fallback.result.value, decision };
  }
}

/**
 * Turn a shot list into renderable shots: copy real references into the run dir,
 * and generate "gen" frames according to the budget (draft generates nothing).
 * The first generated shot gets the blind FLUX vs Nano Banana 2 comparison.
 */
export async function makeAssets(
  list: ShotList,
  concept: Concept,
  research: Research,
  budget: Budget,
  seed: number,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<AssetResult> {
  const refs = research.references ?? [];
  const ctx: Ctx = { concept, list, refs, budget, workDir, tracer };
  await mkdir(join(workDir, "refs"), { recursive: true });
  const relRef = async (i: number) => {
    const src = refs[i].path;
    const rel = join("refs", basename(src));
    await copyFile(src, join(workDir, rel));
    return rel;
  };
  const openingId = list.shots.find((s) => s.kind === "gen")?.id;
  const frameUrls: Record<string, string> = {};
  let opening: OpeningDecision | null = null;

  const limit = pLimit(8);
  const shots = await Promise.all(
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
          case "overlay": {
            // Words over a picture: a real on-screen ref if given, else a generated frame.
            const onScreen = shown.filter((i) => refs[i].onScreen);
            if (onScreen.length) return { ...base, imageFile: await relRef(onScreen[0]) };
            break;
          }
          case "gen":
            // one-take segments share the take's clip; each also gets its own cheap frame so that if the
            // clip fails the film cuts between moments instead of holding one still for the whole take
            if (shot.continues && budget === "draft") return { ...base, placeholder: true };
            break;
          default:
            return base;
        }

        if (budget === "draft") {
          // Overlays keep their words in draft (over a greyed ref, or as type); gen shots become animatic cards.
          if (shot.kind === "overlay") return { ...base, imageFile: shown.length ? await relRef(shown[0]) : null };
          return { ...base, placeholder: true, imageFile: shown.length ? await relRef(shown[0]) : null };
        }
        try {
          const refUrls = await Promise.all(shown.slice(0, 4).map((i) => falUpload(refs[i].path)));
          let frame: GenFrame;
          if (shot.id === openingId) {
            const r = await tracer.step(
              "opening-compare",
              { inputs: { shot: shot.id, contenders: ["flux", "nano-banana-2"], references: refUrls.length, judge: MODELS.judge } },
              async () => compareOpening(ctx, shot, refUrls, seed),
            );
            opening = r.decision;
            frame = r.frame;
          } else if (shot.continues) {
            const root = list.shots.slice(0, list.shots.indexOf(shot)).reverse().find((x) => !x.continues);
            const later = { ...shot, imagePrompt: `${root?.imagePrompt ?? ""}. Later in the same unbroken camera move: ${shot.purpose}` };
            frame = await genFlux(ctx, later, refUrls);
          } else {
            frame = await genFlux(ctx, shot, refUrls);
          }
          frameUrls[shot.id] = frame.url;
          return { ...base, imageFile: frame.file };
        } catch (err) {
          fallbacks.push(`gen-${shot.id}: ${errMsg(err)}; fell back to ${shown.length ? "reference photo" : "type scene"}`);
          return shown.length
            ? { ...base, kind: shot.kind === "overlay" ? "overlay" : "photo", imageFile: await relRef(shown[0]) }
            : { ...base, kind: "type", lines: base.lines ?? [shot.caption ?? concept.title] };
        }
      }),
    ),
  );
  // one-take segments fall back to the take's opening frame (camera move) until motion replaces them
  for (let i = 1; i < shots.length; i++) {
    if (shots[i].continues && !shots[i].imageFile) {
      const moves = ["push-in", "pan-left", "pull-out", "pan-right", "rise"] as const;
      shots[i] = { ...shots[i], imageFile: shots[i - 1].imageFile, placeholder: shots[i - 1].placeholder, motion: moves[i % moves.length], kind: "overlay", lines: shots[i].lines?.length ? shots[i].lines : [shots[i].caption ?? shots[i].purpose.split(/[.;]/)[0].split(/\s+/).slice(0, 4).join(" ")] };
    }
  }
  // A generated reveal wipes to the real product halfway through, so the payoff is the actual thing.
  const anchorIdx = refs.findIndex((r) => r.onScreen && (r.kind === "product" || r.kind === "packaging" || r.kind === "ui"));
  if (anchorIdx >= 0) {
    for (const s of shots) {
      if (s.beat === "reveal" && s.kind === "gen" && !s.videoFile && !s.continues && !shots.some((x) => x.continues)) s.anchorFile = await relRef(anchorIdx);
    }
  }
  return { shots, frameUrls, opening };
}
