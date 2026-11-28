import type { Brief, Concept, Research, Tracer } from "../contracts.js";
import { ANTI_SLOP } from "../antislop.js";
import { llmJson } from "../llm.js";
import type { Motion, ShotList } from "../types.js";

const MOTIONS: Motion[] = ["push-in", "pull-out", "pan-left", "pan-right", "rise", "static"];

export async function makeShotList(
  brief: Brief,
  research: Research,
  concept: Concept,
  tracer: Tracer,
): Promise<ShotList> {
  const endCardSec = 2;
  const target = Math.max(8, concept.durationSec - endCardSec);

  const list = await llmJson<ShotList>(tracer, {
    name: "shot-list",
    inputs: { concept: concept.id, archetype: concept.archetype, durationSec: concept.durationSec },
    system: `You are a commercial director turning an approved concept into a precise shot list for an AI image/video pipeline. Your prompts are concrete and photographic: subject, action, framing, lens, light, surface, colour. ${ANTI_SLOP}`,
    prompt: `Product: ${brief.name}
Brief: ${brief.description}

Research
- Facts: ${research.facts.join(" | ")}
- Visual details: ${research.visualDetails.join(" | ")}
- Brand voice: ${research.brandVoice.join(" | ")}
- Palette: ${research.palette.join(", ")}
- Audience: ${research.audience}

Approved concept (${concept.archetype}): "${concept.title}"
Logline: ${concept.logline}
Hook (first 2s): ${concept.hook}
Beats: ${concept.beats.map((b, i) => `${i + 1}. ${b}`).join(" ")}
Visual language: ${concept.visualLanguage}
On-screen copy to use (may tighten): ${concept.onScreenText.join(" / ")}
Aspect ratio: ${concept.aspectRatio}

Write 4-7 shots whose durations sum to ${target} seconds (each 1.5-5s), followed by a ${endCardSec}s typographic end card.
Shot 1 delivers the hook. Captions are short (max 6 words), are optional per shot, and never repeat what the image already says.
Image prompts must describe the product accurately using the visual details above, and must ask for no text, letters or logos in frame.

Return:
{
  "shots": [{ "id": "s1", "durationSec": number, "purpose": string, "imagePrompt": string, "motion": ${MOTIONS.map((m) => `"${m}"`).join("|")}, "caption": string|null, "captionPosition": "top"|"center"|"bottom" }],
  "endCard": { "headline": string, "sub": string|null },
  "type": { "family": "grotesk"|"serif"|"mono"|"condensed", "case": "upper"|"lower"|"sentence", "weight": 400|600|800 },
  "styleSuffix": string   // 15-30 words of shared look (lens, light, grade, texture) appended to every image prompt
}`,
  });

  // Normalise so downstream never trips over a slightly-off response.
  list.shots = list.shots.slice(0, 8).map((s, i) => ({
    ...s,
    id: `s${i + 1}`,
    durationSec: Math.min(6, Math.max(1.2, Number(s.durationSec) || 3)),
    motion: MOTIONS.includes(s.motion) ? s.motion : "push-in",
    caption: s.caption ? String(s.caption).trim() : null,
    captionPosition: ["top", "center", "bottom"].includes(s.captionPosition) ? s.captionPosition : "bottom",
  }));
  const sum = list.shots.reduce((a, s) => a + s.durationSec, 0);
  const k = target / sum;
  list.shots.forEach((s) => (s.durationSec = Math.round(s.durationSec * k * 10) / 10));
  return list;
}
