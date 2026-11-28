import { createHash } from "node:crypto";
import type { ArchetypeId, ConceptStageInput } from "../contracts.js";
import { rng } from "../util.js";

export const formats: Record<ArchetypeId, string> = {
  "macro-product-cinema": "Tactile close-ups with one readable subject and achievable camera moves. Consider an object-only sequence, with material detail or a mechanism carrying the action.",
  "kinetic-typography": "Use an edit driven by type, graphic rhythm and one visual idea.",
  "micro-story": "One character or recurring object, a three-beat story and one change.",
  "ui-demo": "Stage one verifiable workflow or interaction with simple UI-inspired shapes and separately typeset copy. Show a verified outcome without inventing an actual product screen.",
  "surreal-metaphor": "Build the film around a visual impossibility with a literal product reveal.",
  "lofi-ugc": "Use a plausible fixed or handheld camera and a specific everyday situation. Consider found footage framing from a shop camera, camcorder, or phone.",
  "stop-motion-collage": "Stage simple objects or cut-outs in a stepped, physical rhythm. Choose one material such as risograph ink, torn paper, or clay, and describe a sequence buildable from cohesive stills.",
  "music-video": "Let repeated framing or movement establish a rhythm and make the payoff clear on mute.",
};

export const formatChecks: Record<ArchetypeId, string> = {
  "macro-product-cinema": "Name the single focal point and check that the lighting reveals a material or mechanism. Challenge default glossy hero lighting.",
  "kinetic-typography": "Find any card with more than five words and less than 1.2 seconds of intended screen time, or copy with no planned quiet background.",
  "micro-story": "Name the character's decision and the visible change that makes it land.",
  "ui-demo": "Check that one visible action produces a verified result. Check short readable copy and enough clear background for it.",
  "surreal-metaphor": "Identify where the metaphor resolves into a concrete product benefit.",
  "lofi-ugc": "Challenge any camera angle a real observer could not capture and any opening with no distinct action.",
  "stop-motion-collage": "Check whether one physical material ties the beats together and the action could be constructed from stills.",
  "music-video": "Identify the visual rhythm and how the cut conveys the payoff while played on mute.",
};

const profiles: { id: string; cues: RegExp; preferred: ArchetypeId[] }[] = [
  { id: "software", cues: /\b(?:software|saas|desktop app|ai notepad|transcrib\w*|dashboard|automation)\b/gi,
    preferred: ["ui-demo", "kinetic-typography", "micro-story"] },
  { id: "physical-product", cues: /\b(?:hardware|sampler|pressure-sensitive pads|built-in microphone|chassis|segmented display|sneaker|footwear|headphones)\b/gi,
    preferred: ["macro-product-cinema", "stop-motion-collage", "music-video"] },
  { id: "consumer-brand", cues: /\b(?:sportswear|apparel|athlete-led|oat milk|cold brew|coffee|beverages?|plant-based drinks)\b/gi,
    preferred: ["lofi-ugc", "stop-motion-collage", "micro-story"] },
];

export function routeFormats(input: ConceptStageInput) {
  const evidence = [input.brief.description, ...input.research.facts, ...input.research.visualDetails].join(" ");
  const ranked = profiles.map(({ id, cues, preferred }) => ({
    id,
    preferred,
    cues: [...new Set((evidence.match(cues) ?? []).map((cue) => cue.toLowerCase()))],
  })).sort((left, right) => right.cues.length - left.cues.length);
  return ranked[0].cues.length > ranked[1].cues.length
    ? ranked[0]
    : { id: "open", preferred: [] as ArchetypeId[], cues: [] as string[] };
}

const genres = [
  "An after-hours radio call-in show",
  "A nature observation film about a tiny daily habit",
  "A training film for an oddly specific job",
  "A lost-and-found bulletin that becomes a miniature mystery",
  "An instant replay of a detail everyone missed",
  "A field report from an unremarkable place",
  "A museum audio guide for an ordinary object",
  "A rehearsal in which the mistake becomes the performance",
  "A complaint told from the point of view of the object that has to live with the problem",
  "A deadpan short with one dry subtitle and a held reaction shot",
];

const constraints = [
  { id: "zero-vo", direction: "Make the visual actions legible without explanation. Use no more than two short overlay lines before the end card. Optional Foley can reinforce actions viewers can already recognise." },
  { id: "fixed-camera", direction: "Keep one camera position. Make the action inside the frame create the change." },
  { id: "match-cut", direction: "Connect two cuts using the same shape or position. Name the objects and shared geometry." },
  { id: "held-frame", direction: "Before the decisive change, hold one still frame for a beat. Make the pause visible through contrast with the preceding cuts." },
  { id: "visual-repeat", direction: "Repeat a recognisable image twice. On the third appearance, change just one detail to reveal the idea." },
  { id: "single-object", direction: "Make one recurring prop carry the story. Keep other visual elements incidental." },
  { id: "foley-first", direction: "Open on a close-up of a distinctive sound-producing action and reveal its source on the next beat. The action must read with sound off." },
  { id: "negative-space", direction: "If copy is needed, reserve the same uncluttered patch of the image for separate typesetting." },
];

export interface Branch {
  id: string;
  archetype?: ArchetypeId;
  genre?: string;
  constraint?: (typeof constraints)[number];
}

export function drawBranches(input: ConceptStageInput, route = routeFormats(input)): Branch[] {
  const remainingFormats = Object.keys(formats) as ArchetypeId[];
  const remainingGenres = [...genres];
  const remainingConstraints = [...constraints];
  const focus = new Map<ArchetypeId, number>();
  input.history.slice(0, 8).forEach(({ archetype }, index) => {
    focus.set(archetype, (focus.get(archetype) ?? 0) + 1 / (index + 1));
  });

  const branchSeed = createHash("sha256")
    .update(JSON.stringify([input.seed, input.brief.slug]))
    .digest()
    .readUInt32BE(0);
  const next = rng(branchSeed);

  const branches: Branch[] = [{ id: "original" }];
  const count = input.budget === "draft" || input.budget === "fast" ? 1 : 3;
  for (let index = 0; index < count; index++) {
    const weights = remainingFormats.map((format) =>
      (route.preferred.includes(format) ? 2.5 : 1) / (1 + 3 * (focus.get(format) ?? 0)));
    let ticket = next() * weights.reduce((sum, weight) => sum + weight, 0);
    const chosen = weights.findIndex((weight) => (ticket -= weight) < 0);
    const [archetype] = remainingFormats.splice(chosen, 1);
    const [genre] = remainingGenres.splice(Math.floor(next() * remainingGenres.length), 1);
    const [constraint] = remainingConstraints.splice(Math.floor(next() * remainingConstraints.length), 1);
    branches.push({ id: `seeded-${index + 1}`, archetype, genre, constraint });
  }
  return branches;
}
