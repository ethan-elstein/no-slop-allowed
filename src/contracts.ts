/**
 * Shared contract between the harness (Claude) and the concept stage (Codex).
 *
 * The harness calls `selectConcept()` from `src/concepts/index.ts` once per run,
 * after research and before the shot list. Everything the concept stage needs
 * comes in as `ConceptStageInput`; everything downstream needs goes out as
 * `ConceptStageOutput`. Changes to this file need both owners to agree.
 */

// ---------- Inputs ----------

export interface Brief {
  /** Brief file path relative to the repo root, e.g. "briefs/01-ep-133.md" */
  path: string;
  /** Slug used for output folders, e.g. "01-ep-133" */
  slug: string;
  /** Product or brand name from the H1 */
  name: string;
  url: string | null;
  /** Raw description paragraph(s) from the brief, unmodified */
  description: string;
  /** Full markdown of the brief */
  raw: string;
}

export interface Research {
  /** Concrete, checkable product facts (e.g. "punch-in effects on 12 pads") */
  facts: string[];
  /** Distinctive physical or visual details worth showing on screen */
  visualDetails: string[];
  /** Short phrases in the brand's own voice, quoted from the site */
  brandVoice: string[];
  /** Hex colours, most dominant first; 2–5 entries */
  palette: string[];
  /** Who the product is for, as inferred from the site */
  audience: string;
  /** Local paths of downloaded product images usable as references */
  referenceImages: string[];
  /** True if the URL could not be fetched and research is brief-only */
  degraded: boolean;

  // ---- Added after the first build (all optional, so older code keeps working) ----

  /** Vetted reference images with what they show and whether they may appear on screen */
  references?: ReferenceImage[];
  /** The brand's existing videos/ads found on the web, and what they do */
  existingVideos?: { title: string; url: string; platform: string; style: string }[];
  /** How the brand usually looks and sounds: typography, recurring visual codes, tone */
  brandStyle?: string;
  /** What this brand's ads always do; repeating it makes us look derivative */
  overusedTropes?: string[];
  /** Surprising true angles worth building a concept on (cultural moments, origin story, odd facts) */
  angles?: string[];
  /** Source URLs the research drew on */
  sources?: string[];
}

export interface ReferenceImage {
  /** Local path */
  path: string;
  kind: "product" | "in-use" | "packaging" | "ui" | "campaign" | "other";
  description: string;
  /** True if it's safe and sensible to show this image itself in our video (product shots, UI) */
  onScreen: boolean;
}

/** Shared IDs: each one has a Remotion template on the harness side. */
export type ArchetypeId =
  | "macro-product-cinema"
  | "kinetic-typography"
  | "micro-story"
  | "ui-demo"
  | "surreal-metaphor"
  | "lofi-ugc"
  | "stop-motion-collage"
  | "music-video"
  /** One continuous generated camera move, no cuts */
  | "one-take"
  /** Full-frame screen recording of the product, cursor + zooms */
  | "screen-record";

/**
 * draft:    no fal spend at all; generated shots render as placeholders (animatic)
 * fast:     cheap fal models, no rerolls or critics
 * standard: cheap fal models + critics
 * premium:  best fal models
 */
export type Budget = "draft" | "fast" | "standard" | "premium";

export interface ConceptStageInput {
  brief: Brief;
  research: Research;
  /** Run seed; the same seed + inputs should give the same choice */
  seed: number;
  budget: Budget;
  /** Archetypes used by earlier runs of this brief, most recent first */
  history: { runId: string; archetype: ArchetypeId; title: string; style?: string; logline?: string }[];
  /** Directory for any files the concept stage wants to keep */
  workDir: string;
  tracer: Tracer;
}

// ---------- Output ----------

export interface Concept {
  id: string;
  archetype: ArchetypeId;
  title: string;
  /** One-sentence idea a stranger would get */
  logline: string;
  /** What happens in the first 2 seconds, concretely */
  hook: string;
  /** 3–5 beats, in order */
  beats: string[];
  /** Look: lighting, lens, texture, palette usage */
  visualLanguage: string;
  /** VO? Music? SFX? Silence? */
  audio: {
    voiceover: boolean;
    voiceDirection?: string;
    music: string;
    sfx?: string;
  };
  /** On-screen copy lines (rendered in Remotion, never in generated frames) */
  onScreenText: string[];
  /** Must reference items in Research.facts / visualDetails */
  factsUsed: string[];
  durationSec: number; // 10–30
  aspectRatio: "9:16" | "16:9" | "1:1" | "4:5";
  /** Optional: the rewritten brief this concept was pitched from */
  sourceBrief?: string;
}

export interface ConceptScore {
  conceptId: string;
  /** 0–10 per criterion */
  hook: number;
  specificity: number;
  surprise: number;
  feasibility: number;
  briefFit: number;
  total: number;
  notes: string;
}

export interface ConceptStageOutput {
  chosen: Concept;
  /** All candidates considered, including the chosen one */
  candidates: Concept[];
  scores: ConceptScore[];
  /** Why the winner won, in plain language (goes into the trace and SUBMISSION) */
  rationale: string;
  /** How the winner was drawn (repeat-format penalties, sampling pool), for the trace */
  selection?: unknown;
}

// ---------- Tracing ----------

export interface TraceToolCall {
  tool: string;
  arguments: unknown;
  result: unknown;
}

export interface TraceStep {
  id: string;
  name: string;
  model: string | null;
  inputs: unknown;
  prompt: string | null;
  tool_calls: TraceToolCall[];
  outputs: unknown;
  duration_ms: number;
  /** Free-form extras, e.g. { seed, rewrite_index } */
  meta?: Record<string, unknown>;
}

export interface Tracer {
  /**
   * Time `fn`, then record it as one step. The step is written to traces.json
   * straight away, so a crash later in the run keeps it.
   */
  step<T>(
    name: string,
    info: { model?: string | null; inputs?: unknown; prompt?: string | null; meta?: Record<string, unknown> },
    fn: (rec: { toolCall(call: TraceToolCall): void }) => Promise<T>,
  ): Promise<T>;
}

/** Signature the harness imports from src/concepts/index.ts */
export type SelectConcept = (input: ConceptStageInput) => Promise<ConceptStageOutput>;
