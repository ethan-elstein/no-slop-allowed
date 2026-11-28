import type { Brief, Budget, Concept, Research, Tracer } from "../contracts.js";
import { ANTI_SLOP } from "../antislop.js";
import { llmJson } from "../llm.js";
import { researchBrief } from "./research.js";
import { SHOT_KINDS, type Bg, type Motion, type ShotList } from "../types.js";
import { styleBrief, type StylePack } from "../style.js";

const MOTIONS: Motion[] = ["push-in", "pull-out", "pan-left", "pan-right", "rise", "static"];
const BGS: Bg[] = ["brand", "accent", "light", "dark"];

/** Max generated (paid) shots per budget. Draft renders them as free placeholders. */
export const GEN_CAP: Record<Budget, number> = { draft: 12, fast: 7, standard: 10, premium: 14 };

const SCENE_GUIDE = `Scene kinds (only "gen" costs money; the rest are drawn in code and are free). Each has a built-in visible action:
- "gen": an AI-generated photographic frame. Set "imagePrompt" (photographic, specific, no text in frame; describe a product action or a state mid-change, not a static beauty shot) and optionally "refIndexes" (references to keep the product accurate). The first gen shot may be animated with subtle image-to-video, so make its first frame readable on its own. On the "reveal" shot, a gen frame wipes to the real product photo halfway through.
- "photo": a real reference image. Set "refIndexes": [i] (must be usable on screen) and "fit": "contain" (the product drops into frame and lands — a physical action) or "cover" (a brand-colour wipe reveals it).
- "type": kinetic typography; each line snaps up out of a mask on the beat, the last line hits harder. Set "lines" (1-4 lines, max ~4 words each).
- "stat": a big number that counts up. Set "stat": { "value": "16 mm", "label": "thin" }. Only verified numbers.
- "ui": a mocked app window: items type in, then a cursor clicks a button and the result appears. Set "ui": { "style": "notes"|"chat"|"transcript"|"window", "title": string, "items": string[] (2-5 short lines), "action": string (button label, 1-2 words), "result": string (the visible outcome, max 10 words) }. Ideal for software; also receipts, bookings, messages.
- "grid": a rhythmic collage: paper-edged cutouts of real reference images slam in one per beat, then reshuffle. Set "refIndexes" (2-6).
- "split": half real image, half kinetic type. Set "refIndexes": [i] and "lines".
- "overlay": big kinetic words over a full-bleed image — a generated one ("imagePrompt", leave empty space for the words) or a real one ("refIndexes": [i], on-screen). Set "lines". PREFER this to "type" whenever words are needed: words over pictures, not over flat colour.
Every scene also has "background": "brand"|"accent"|"light"|"dark" (palette roles) and "motion" (a small supporting camera move; never the point of the shot).`;

export async function makeShotList(
  brief: Brief,
  research: Research,
  concept: Concept,
  budget: Budget,
  style: StylePack,
  tracer: Tracer,
): Promise<ShotList> {
  const endCardSec = 1.5;
  // Pace: films run 12–18s, cut at the style pack's shot length.
  const target = Math.min(16, Math.max(10, concept.durationSec - endCardSec));
  const meanShot = (style.shotSec[0] + style.shotSec[1]) / 2;
  const shotCount = Math.round(Math.min(18, Math.max(7, target / meanShot)));
  const refs = research.references ?? [];
  const genCap = GEN_CAP[budget];
  const oneTake = style.archetype === "one-take";

  const list = await llmJson<ShotList>(tracer, {
    name: "shot-list",
    effort: "medium",
    inputs: { concept: concept.id, archetype: concept.archetype, durationSec: concept.durationSec, budget, genCap },
    system: `You are a commercial director turning an approved concept into a precise shot list. You mix real imagery, typography and code-drawn scenes with a few AI-generated frames, and you choose whichever scene kind tells each beat best and most cheaply. ${ANTI_SLOP}`,
    prompt: `Product: ${brief.name}
Brief: ${brief.description}

Research
${researchBrief(research)}

Approved concept (${concept.archetype}): "${concept.title}"
Logline: ${concept.logline}
Hook (first 2s): ${concept.hook}
Beats: ${concept.beats.map((b, i) => `${i + 1}. ${b}`).join(" ")}
Visual language: ${concept.visualLanguage}
On-screen copy to use (may tighten): ${concept.onScreenText.join(" / ")}
Aspect ratio: ${concept.aspectRatio}

${SCENE_GUIDE}

${styleBrief(style)}

PACE: this must feel fast. Write about ${oneTake ? 5 : shotCount} shots whose durations sum to ${target} seconds (each ${style.shotSec[0]}–${style.shotSec[1]}s), then a ${endCardSec}s end card. No shot lingers; every cut brings new information. Stay inside the style pack's scene limits — they are what make this film look different from the others.
${oneTake ? "Start the continuous move on a generated frame. Its opening beats may share the clip, then cut to a separately authored payoff. Plan readable backup coverage for the opening beats, using a UI change, relevant approved photo, split or kinetic type where suitable. The backup must still advance the story." : ""}
- At most ${genCap} "gen" shots. ${refs.some((r) => r.onScreen) ? "Use the real on-screen reference images where they fit." : "There are no on-screen reference images, so lean on type/stat/ui scenes and gen."}
- Shot 1 delivers the hook. Never open on a logo or a title card.
- Overlay captions must not cover the picture. On image scenes (gen, photo, grid, ui) use a caption on at most one in three shots, max 4 words, and never "center": put it "top" or "bottom", wherever the frame is empty, so the product and subject stay fully visible. Never repeat what the image already says.
- Any beat that needs more words goes in an "overlay" (words over a picture) — not a flat "type" card, unless the style pack is type-led. Text on flat colour should be under 15% of the runtime (35% for kinetic-typography).
- When a "gen" shot carries a caption, its imagePrompt must leave clean negative space there (e.g. "subject in the lower two-thirds, plain empty upper third" for a top caption).
- refIndexes must be valid indexes into the reference list above.
- Vary "background" across shots for rhythm (use at least two different roles), and don't repeat the same scene kind more than twice in a row.
- Something must visibly change on screen in the first 2 seconds and at the payoff. A still with only a camera zoom or pan doesn't count as an action.
- A UI beat under 1.4s should have one short input and an outcome of up to five words, so the viewer can read the change during the cut.
- Give each shot a "beat": "hook" on shot 1, "reveal" on exactly one shot (the turn the film builds to; the music dips just before it), "payoff" optionally on the last shot. Leave other shots without a beat.

Return:
{
  "shots": [{ "id": "s1", "kind": ${SHOT_KINDS.map((k) => `"${k}"`).join("|")}, "durationSec": number, "purpose": string, "beat": "hook"|"reveal"|"payoff"|null, "motion": ${MOTIONS.map((m) => `"${m}"`).join("|")}, "background": "brand"|"accent"|"light"|"dark", "caption": string|null, "captionPosition": "top"|"center"|"bottom", "continues": boolean (one-take only), ...kind-specific fields }],
  "endCard": { "headline": string, "sub": string|null },
  "type": { "family": "grotesk"|"serif"|"mono"|"condensed", "case": "upper"|"lower"|"sentence", "weight": 400|600|800 },
  "styleSuffix": string   // 15-30 words of shared look (lens, light, grade, texture) appended to every gen prompt
}`,
  });

  // Style-pack quotas: drop shots of a kind over its limit (never shot 1). This is what
  // stops every film turning into type cards and counting stats.
  const used: Partial<Record<string, number>> = {};
  const dropped: string[] = [];
  list.shots = (list.shots ?? []).filter((s, i) => {
    const max = style.quotas[s.kind as keyof StylePack["quotas"]];
    used[s.kind] = (used[s.kind] ?? 0) + 1;
    if (i > 0 && max !== undefined && used[s.kind]! > max) {
      dropped.push(`${s.kind}: ${s.purpose}`);
      return false;
    }
    return true;
  });
  if (dropped.length) list.dropped = dropped;
  // On-screen copy is plain text: stylised asterisks ("M*LK") read as glyph errors on screen.
  const plain = (t: string | null | undefined) => (t ? t.replace(/\*/g, "") : t);
  list.endCard = { headline: plain(list.endCard?.headline) ?? "", sub: plain(list.endCard?.sub) ?? null };
  for (const s of list.shots) {
    s.caption = plain(s.caption) ?? null;
    if (s.lines) s.lines = s.lines.map((l) => plain(l) ?? "");
  }
  // Typography comes from the style pack, not the model.
  list.type = { family: "grotesk", case: style.case, weight: 800 };

  if (oneTake && list.shots.length) {
    if (list.shots.length > 5) list.shots = [...list.shots.slice(0, 4), list.shots[list.shots.length - 1]];
    list.shots[0] = { ...list.shots[0], kind: "gen", imagePrompt: list.shots[0].imagePrompt ?? list.shots[0].purpose };
  }
  // Screen-record format: UI fills the frame like a capture of the real app.
  if (style.archetype === "screen-record") {
    for (const s of list.shots) if (s.kind === "ui" && s.ui) s.ui.style = "screen";
  }

  // Normalise so downstream never trips over a slightly-off response.
  let gens = 0;
  list.shots = list.shots.slice(0, 18).map((s, i) => {
    let kind = SHOT_KINDS.includes(s.kind) ? s.kind : "type";
    const validRefs = (s.refIndexes ?? []).filter((n) => Number.isInteger(n) && refs[n]);
    const onScreen = [...new Set(validRefs.filter((n) => refs[n].onScreen))];
    if ((kind === "photo" || kind === "split") && !onScreen.length) {
      kind = kind === "split" ? "type" : s.imagePrompt ? "gen" : "type";
    }
    if (kind === "gen" && ++gens > genCap) kind = onScreen.length ? "photo" : "type";
    if (kind === "grid" && onScreen.length < 2) kind = onScreen.length ? "photo" : "type";
    // overlay needs a picture: an on-screen ref or a generated image (counts against the gen cap)
    if (kind === "overlay" && !onScreen.length) {
      if (!s.imagePrompt || ++gens > genCap) kind = "type";
    }
    return {
      ...s,
      id: `s${i + 1}`,
      kind,
      refIndexes: ["photo", "split", "grid"].includes(kind) ? onScreen : validRefs,
      continues: undefined,
      durationSec: Math.min(style.shotSec[1] * 1.4, Math.max(style.shotSec[0], Number(s.durationSec) || meanShot)),
      motion: MOTIONS.includes(s.motion) ? s.motion : "push-in",
      background: BGS.includes(s.background) ? s.background : "brand",
      caption: s.caption ? String(s.caption).trim() : null,
      // Captions never sit in the middle of an image; type-led scenes may centre.
      captionPosition:
        s.captionPosition === "top" || s.captionPosition === "bottom"
          ? s.captionPosition
          : s.captionPosition === "center" && !["gen", "photo", "grid", "ui"].includes(kind)
            ? "center"
            : "bottom",
      lines: s.lines ?? (kind === "type" && s.caption ? [s.caption] : undefined),
    };
  });
  // Beats: hook on shot 1, exactly one reveal (default: the last picture-led shot in the back half).
  list.shots.forEach((s, i) => {
    if (s.beat !== "hook" && s.beat !== "reveal" && s.beat !== "payoff") delete s.beat;
    if (i === 0 && !s.beat) s.beat = "hook";
  });
  const reveals = list.shots.filter((s) => s.beat === "reveal");
  reveals.slice(1).forEach((s) => delete s.beat);
  if (!reveals.length && list.shots.length > 2) {
    const half = Math.floor(list.shots.length / 2);
    const pick =
      [...list.shots.slice(half)].reverse().find((s) => ["gen", "photo", "ui", "grid"].includes(s.kind)) ?? list.shots[list.shots.length - 1];
    if (pick.beat !== "hook") pick.beat = "reveal";
  }
  // UI action/result: keep them short enough to fit the button and the result card.
  for (const s of list.shots) {
    if (!s.ui) continue;
    if (s.ui.action) s.ui.action = s.ui.action.split(/\s+/).slice(0, 2).join(" ");
    if (s.ui.result) s.ui.result = s.ui.result.split(/\s+/).slice(0, 12).join(" ");
    s.ui.items = (s.ui.items ?? []).slice(0, 3);
  }

  // Fit to the target, but never stretch a shot past the pack's range: a film
  // that comes out shorter than planned is better than one that drags.
  const sum = list.shots.reduce((a, s) => a + s.durationSec, 0);
  const k = target / sum;
  const cap = style.shotSec[1] * 1.4;
  list.shots.forEach((s) => (s.durationSec = Math.round(Math.min(s.durationSec * k, Math.max(cap, s.durationSec)) * 20) / 20));
  if (oneTake) markContinuousOpening(list.shots);
  return list;
}

/** A generated take is capped at 10 seconds. Keep its opening span under 8
 * seconds so beat snapping and a cutaway can fit without outrunning the clip. */
export function markContinuousOpening(shots: ShotList["shots"]) {
  if (shots[0]?.kind !== "gen") return;
  let duration = shots[0].durationSec;
  for (const shot of shots.slice(1, -1)) {
    duration += shot.durationSec;
    if (duration > 8 || shot.beat === "reveal" || shot.beat === "payoff") break;
    shot.continues = true;
  }
}
