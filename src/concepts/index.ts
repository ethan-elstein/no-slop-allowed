/**
 * Concept stage — owned by Codex.
 *
 * PLACEHOLDER so the harness can run end to end before the real implementation
 * lands: one seeded archetype, one Claude call, no comparison or scoring.
 * Replace freely; keep the export name and the signature from src/contracts.ts.
 */
import { ANTI_SLOP } from "../antislop.js";
import type { ArchetypeId, Concept, SelectConcept } from "../contracts.js";
import { llmJson } from "../llm.js";
import { rng } from "../util.js";

const ARCHETYPES: Record<ArchetypeId, string> = {
  "macro-product-cinema": "extreme close-ups of real product details, tactile surfaces, slow deliberate camera, shallow depth of field",
  "kinetic-typography": "copy-led piece where bold typography carries the story over a few strong supporting images, rhythmic cuts",
  "micro-story": "a three-beat moment with one person in a specific situation; the product resolves a small, real tension",
  "ui-demo": "the product's actual interface or output shown in a real context of use, clear cause and effect",
  "surreal-metaphor": "one striking, impossible-to-film visual idea that makes the product's core benefit literal",
  "lofi-ugc": "phone-native, handheld, first-person, candid and imperfect on purpose, direct and funny",
  "stop-motion-collage": "paper cut-outs, tabletop stop-motion, stepped frames, handmade textures",
  "music-video": "images cut to a beat; the product's own sounds or rhythm drive the edit",
};

export const selectConcept: SelectConcept = async (input) => {
  const { brief, research, seed, history, tracer } = input;
  const used = new Set(history.slice(0, 3).map((h) => h.archetype));
  const pool = (Object.keys(ARCHETYPES) as ArchetypeId[]).filter((a) => !used.has(a));
  const archetype = pool[Math.floor(rng(seed)() * pool.length)];

  const concept = await llmJson<Concept>(tracer, {
    name: "concept-placeholder",
    inputs: { archetype, seed, avoided: [...used] },
    meta: { placeholder: true },
    system: `You are a creative director known for short brand films people actually watch to the end. ${ANTI_SLOP}`,
    prompt: `Promote: ${brief.name}
Brief: ${brief.description}

Research
- Facts: ${research.facts.join(" | ")}
- Visual details: ${research.visualDetails.join(" | ")}
- Brand voice: ${research.brandVoice.join(" | ")}
- Audience: ${research.audience}

Format for this run: ${archetype} — ${ARCHETYPES[archetype]}.
Earlier runs used: ${history.map((h) => `${h.archetype} ("${h.title}")`).join(", ") || "none"}. Do something clearly different.

Pitch one concept for a 15-25 second video. It will be made from AI-generated stills with camera moves plus typography (no dialogue, no lip sync).

Return:
{
  "id": "c1",
  "archetype": "${archetype}",
  "title": string,
  "logline": string,
  "hook": string,
  "beats": string[],
  "visualLanguage": string,
  "audio": { "voiceover": boolean, "voiceDirection": string, "music": string, "sfx": string },
  "onScreenText": string[],
  "factsUsed": string[],
  "durationSec": number,
  "aspectRatio": "9:16"|"16:9"|"1:1"|"4:5"
}`,
  });
  concept.archetype = archetype;
  concept.durationSec = Math.min(25, Math.max(12, Number(concept.durationSec) || 18));
  if (!["9:16", "16:9", "1:1", "4:5"].includes(concept.aspectRatio)) concept.aspectRatio = "9:16";

  return {
    chosen: concept,
    candidates: [concept],
    scores: [],
    rationale: `Placeholder stage: single concept in seeded archetype "${archetype}".`,
  };
};
