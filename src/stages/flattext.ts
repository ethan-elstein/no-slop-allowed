/**
 * Text-on-flat-colour budget. Type and stat cards (and the text half of split
 * screens) are the "Apple ad" look; measured 24–51% of screen time on the first
 * style-pack films. This caps it (15%, or 35% for the kinetic-typography format)
 * by converting excess cards into type-over-image, reusing a neighbouring shot's
 * picture, so it costs nothing extra. The contact-sheet review uses the same converter.
 */
import type { StylePack } from "../style.js";
import type { RenderedShot } from "../types.js";

const PICTURE = new Set(["gen", "photo", "overlay"]);

export function flatTextBudget(style: StylePack): number {
  return style.archetype === "kinetic-typography" ? 0.35 : 0.15;
}

/** Seconds of text on flat colour (end card included when it has no image behind it). */
export function flatSeconds(shots: RenderedShot[], endCardSec: number, endOverImage: boolean): number {
  let flat = endOverImage ? 0 : endCardSec;
  for (const s of shots) {
    if (s.kind === "type" || s.kind === "stat") flat += s.durationSec;
    else if (s.kind === "split") flat += s.durationSec * 0.5;
    else if ((s.kind === "gen" || s.kind === "overlay") && !s.imageFile && !s.videoFile) flat += s.durationSec; // fell back to type
  }
  return flat;
}

/** Turn one type/stat card into type-over-image using the nearest picture shot (alternating sides). */
export function convertToOverlay(shots: RenderedShot[], id: string): RenderedShot[] | null {
  const i = shots.findIndex((s) => s.id === id);
  if (i < 0) return null;
  const s = shots[i];
  if (s.kind !== "type" && s.kind !== "stat") return null;
  let src: RenderedShot | undefined;
  for (let d = 1; d < shots.length && !src; d++) {
    for (const j of d % 2 ? [i - d, i + d] : [i + d, i - d]) {
      const c = shots[j];
      if (c && PICTURE.has(c.kind) && c.imageFile && !c.placeholder) {
        src = c;
        break;
      }
    }
  }
  if (!src) return null;
  const lines = s.kind === "stat" ? [s.stat?.value ?? "", s.stat?.label ?? ""].filter(Boolean) : s.lines?.length ? s.lines : [s.caption ?? ""];
  const next: RenderedShot = { ...s, kind: "overlay", imageFile: src.imageFile, lines, caption: null, overlayFrom: src.id, motion: src.motion === "push-in" ? "pull-out" : "push-in" };
  return shots.map((x, k) => (k === i ? next : x));
}

export function enforceFlatText(
  shots: RenderedShot[],
  style: StylePack,
  endCardSec: number,
  endOverImage: boolean,
): { shots: RenderedShot[]; before: number; after: number; budget: number; converted: string[] } {
  const total = shots.reduce((a, s) => a + s.durationSec, 0) + endCardSec;
  const budget = flatTextBudget(style);
  const before = flatSeconds(shots, endCardSec, endOverImage) / total;
  let out = shots;
  const converted: string[] = [];
  // Convert the longest cards first (most flat screen time per conversion); keep shot 1 as authored.
  const order = shots
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => i > 0 && (s.kind === "type" || s.kind === "stat"))
    .sort((a, b) => b.s.durationSec - a.s.durationSec);
  for (const { s } of order) {
    if (flatSeconds(out, endCardSec, endOverImage) / total <= budget) break;
    const next = convertToOverlay(out, s.id);
    if (next) {
      out = next;
      converted.push(s.id);
    }
  }
  return { shots: out, before, after: flatSeconds(out, endCardSec, endOverImage) / total, budget, converted };
}
