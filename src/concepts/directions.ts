import { createHash } from "node:crypto";
import type { ArchetypeId, ConceptStageInput } from "../contracts.js";
import { rng } from "../util.js";

export const formats: Record<ArchetypeId, string> = {
  "macro-product-cinema": "Start on an extreme crop of a verified material or mechanism. Pull back or cut to a real photo and type split that tells the viewer what they were seeing.",
  "kinetic-typography": "Stage a staggered reveal of short lines and give one decisive word or line its own hard cut to a different background role.",
  "micro-story": "Return to the same framing before and after one decision. Change one visible detail so the consequence reads immediately.",
  "ui-demo": "Show one action and its verified result in a code-drawn notes, chat or app scene. Use a vetted screenshot to anchor details when available. Identify a drawn mock-up as illustrative.",
  "surreal-metaphor": "Set up one impossible image. Resolve it with a hard cut or split that pairs the metaphor with a literal product view.",
  "lofi-ugc": "Use a plausible phone or fixed camera. Leave in one unforced correction, pause or imperfect arrangement that belongs to the situation.",
  "stop-motion-collage": "Use hard cuts between object positions to give stills a stepped rhythm. Use vetted photos for a grid or collage if available, or use one tactile material across generated stills.",
  "music-video": "Repeat an image or gesture to establish a visual beat. On a later beat change one detail to reveal how the product works, even on mute.",
  "one-take": "One continuous camera move with no cuts: a single generated shot that travels through a specific place and discovers the product doing something real. Words are a few subtitles at most.",
  "screen-record": "A screen-recording feel: the actual interface fills the frame, a cursor moves with intent, the view zooms into the moment that matters and a result appears. No device mock-up, no slogan cards.",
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
  "one-take": "Name the opening frame, the camera path and what it discovers at the end; check it works as one unbroken move.",
  "screen-record": "Check that each zoom lands on a visible action and its result, and the interface is plausible for this product.",
};

const profiles: { id: string; cues: RegExp; preferred: ArchetypeId[] }[] = [
  { id: "software", cues: /\b(?:software|saas|desktop app|ai notepad|transcrib\w*|dashboard|automation)\b/gi,
    preferred: ["ui-demo", "screen-record", "micro-story"] },
  { id: "physical-product", cues: /\b(?:hardware|sampler|pressure-sensitive pads|built-in microphone|chassis|segmented display|sneaker|footwear|headphones)\b/gi,
    preferred: ["macro-product-cinema", "one-take", "stop-motion-collage", "music-video"] },
  { id: "consumer-brand", cues: /\b(?:sportswear|apparel|athlete-led|oat milk|cold brew|coffee|beverages?|plant-based drinks)\b/gi,
    preferred: ["lofi-ugc", "one-take", "stop-motion-collage", "micro-story"] },
];

export function onScreenAssets(input: ConceptStageInput) {
  const refs = (input.research.references ?? []).flatMap((ref, index) => ref.onScreen ? [{ kind: ref.kind, index }] : []);
  return {
    count: refs.length,
    uiIndexes: refs.filter(({ kind }) => kind === "ui").map(({ index }) => index),
    collageIndexes: refs.filter(({ kind }) => kind === "product" || kind === "packaging").map(({ index }) => index),
  };
}

export function routeFormats(input: ConceptStageInput) {
  const evidence = [input.brief.description, ...input.research.facts, ...input.research.visualDetails].join(" ");
  const ranked = profiles.map(({ id, cues, preferred }) => ({
    id,
    preferred,
    cues: [...new Set((evidence.match(cues) ?? []).map((cue) => cue.toLowerCase()))],
  })).sort((left, right) => right.cues.length - left.cues.length);
  const profile = ranked[0].cues.length > ranked[1].cues.length
    ? ranked[0]
    : { id: "open", preferred: [] as ArchetypeId[], cues: [] as string[] };
  return { ...profile, assets: onScreenAssets(input) };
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
  antiBrief?: { trope: string | null; instruction: string };
  actionLed?: true;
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

  // No free-choice "original" branch: it won on safety and kept reinventing the obvious idea.
  // Every pitch is a seeded rework of the brief (format + genre device + constraint).
  const branches: Branch[] = [];
  const count = input.budget === "draft" || input.budget === "fast" ? 2 : input.budget === "premium" ? 5 : 4;
  const assetWeights: Partial<Record<ArchetypeId, number>> = {
    "ui-demo": route.assets.uiIndexes.length ? 1.5 : 0.9,
    "stop-motion-collage": route.assets.collageIndexes.length >= 2 ? 1.5 : 0.85,
  };
  for (let index = 0; index < count; index++) {
    const actionLed = index === 0;
    const weights = remainingFormats.map((format) => {
      if (actionLed && (format === "macro-product-cinema" || format === "lofi-ugc")) return 0;
      return (route.preferred.includes(format) ? 2.5 : 1) * (assetWeights[format] ?? 1) / (1 + 3 * (focus.get(format) ?? 0));
    });
    let ticket = next() * weights.reduce((sum, weight) => sum + weight, 0);
    const chosen = weights.findIndex((weight) => (ticket -= weight) < 0);
    const [drawn] = remainingFormats.splice(chosen, 1);
    // Testing aid: NSA_FORCE_FORMAT pins every branch to one format (e.g. to exercise one-take).
    const forced = process.env.NSA_FORCE_FORMAT as ArchetypeId | undefined;
    const archetype = forced && Object.hasOwn(formats, forced) ? forced : drawn;
    const [genre] = remainingGenres.splice(Math.floor(next() * remainingGenres.length), 1);
    const [constraint] = remainingConstraints.splice(Math.floor(next() * remainingConstraints.length), 1);
    branches.push({ id: `seeded-${index + 1}`, archetype, genre, constraint, ...(actionLed ? { actionLed } : {}) });
  }
  const tropes = (input.research.overusedTropes ?? []).map((trope) => trope.trim()).filter(Boolean);
  const contrarian = branches[Math.floor(next() * count)];
  contrarian.antiBrief = {
    trope: tropes[Math.floor(next() * tropes.length)] ?? null,
    instruction: "Replace the category's expected opening with a specific, verifiable moment the usual ad would leave out. Name that substitution in sourceBrief. Keep the original brief's objective.",
  };
  return branches;
}
