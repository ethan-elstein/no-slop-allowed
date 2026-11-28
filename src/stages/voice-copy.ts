import type { RenderedShot } from "../types.js";

export interface VoiceLine {
  shotId: string;
  text: string;
}

export interface VoiceTake {
  pointOfView: string;
  voiceDirection: string;
  lines: VoiceLine[];
}

export const SPOKEN_WORDS_PER_SEC = 2.4;

export function wordBudget(shot: RenderedShot) {
  return Math.max(1, Math.floor((shot.durationSec - 0.3) * SPOKEN_WORDS_PER_SEC));
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const stockCopy = /\b(?:say (?:hello|goodbye) to|unlock your|elevate your|redefine what|seamless(?:ly)?|game[- ]chang(?:er|ing)|meet the future|the future of|like never before|in a world|not (?:just|only)\b[^!?]{0,90}(?:it['’]s|it is|but also))\b/i;

/** Same stock-phrasing check, exposed for on-screen copy (contact-sheet review). */
export function isStockCopy(text: string): boolean {
  return stockCopy.test(text);
}

function lineIssue(text: string, shot: RenderedShot): string | undefined {
  if (stockCopy.test(text)) return "stock ad phrasing";
  if (/\[[^\]]*\]/.test(text)) return "performance tag in the spoken copy";
  if ((text.match(/—/g)?.length ?? 0) > 1) return "too many dash pauses";
  if (text.split(/\s+/).length > wordBudget(shot)) return `over the ${wordBudget(shot)}-word budget`;
  const overlays = [shot.caption, ...(shot.lines ?? []), shot.ui?.title, ...(shot.ui?.items ?? [])];
  if (overlays.some((overlay) => overlay && normalise(overlay) === normalise(text))) {
    return "repeats visible copy";
  }
}

export function selectVoiceTake(takes: VoiceTake[], preferredTake: number, shots: RenderedShot[]) {
  const shotById = new Map(shots.map((shot, index) => [shot.id, { shot, index }]));
  const rejections: { takeIndex: number; reasons: string[] }[] = [];
  const order = takes.map((_, index) => index).sort((a, b) => Number(b === preferredTake) - Number(a === preferredTake));

  for (const index of order) {
    const take = takes[index];
    const reasons: string[] = [];
    const seen = new Set<string>();
    const lines = Array.isArray(take?.lines) ? take.lines : [];
    if (typeof take?.pointOfView !== "string" || !take.pointOfView.trim()) reasons.push("missing speaker point of view");
    if (typeof take?.voiceDirection !== "string" || !take.voiceDirection.trim()) reasons.push("missing delivery direction");
    if (!lines.length || lines.length > 6) reasons.push("expected one to six spoken lines"); // dense packs ask for 3–5
    for (const line of lines) {
      const shot = shotById.get(line?.shotId)?.shot;
      const text = typeof line?.text === "string" ? line.text.trim() : "";
      const issue = !shot ? "unknown shot" : !text ? "blank line" : seen.has(shot.id)
        ? "duplicate shot" : lineIssue(text, shot);
      if (issue) reasons.push(`${line?.shotId ?? "line"}: ${issue}`);
      if (shot) seen.add(shot.id);
    }
    if (reasons.length) {
      rejections.push({ takeIndex: index, reasons });
      continue;
    }
    return {
      chosenIndex: index,
      take: {
        ...take,
        lines: lines.map(({ shotId, text }) => ({ shotId, text: text.trim() }))
          .sort((a, b) => (shotById.get(a.shotId)?.index ?? 0) - (shotById.get(b.shotId)?.index ?? 0)),
      },
      rejections,
    };
  }
  return { chosenIndex: null, take: null, rejections };
}
