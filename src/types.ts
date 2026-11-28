import type { StylePack } from "./style.js";
/** Harness-internal types (not part of the Codex contract). */

export type Motion = "push-in" | "pull-out" | "pan-left" | "pan-right" | "rise" | "static";

/**
 * Scene kinds. Only "gen" costs money; everything else is drawn in Remotion
 * from real reference images, brand colours and copy.
 */
export type ShotKind = "gen" | "photo" | "type" | "stat" | "ui" | "grid" | "split" | "overlay";
export const SHOT_KINDS: ShotKind[] = ["gen", "photo", "type", "stat", "ui", "grid", "split", "overlay"];

export type Bg = "brand" | "accent" | "light" | "dark";

export interface Shot {
  id: string;
  kind: ShotKind;
  durationSec: number;
  /** What the shot is for in the story */
  purpose: string;
  motion: Motion;
  /** Optional overlay copy (not used by "type", which is all copy) */
  caption: string | null;
  captionPosition: "top" | "center" | "bottom";
  background: Bg;

  /** gen: prompt for the generated frame (no text in frame) */
  imagePrompt?: string;
  /** gen: references to condition on; photo/split: [0] is shown; grid: tiles */
  refIndexes?: number[];
  /** photo/split: cover fills the frame, contain floats the product on the background */
  fit?: "cover" | "contain";
  /** type/split: big copy, one entry per line (max ~4 words each) */
  lines?: string[];
  /** stat: e.g. { value: "16 mm", label: "thin" } — leading number counts up */
  stat?: { value: string; label: string };
  /**
   * ui: a mocked interface that fills in over the shot. If `action` is set, a cursor
   * moves to a button with that label and clicks it, and `result` appears as the
   * visible outcome (the state change).
   */
  ui?: { style: "notes" | "chat" | "transcript" | "window" | "screen"; title: string; items: string[]; action?: string; result?: string };
  /** one-take format: this shot continues the previous shot's camera move (same generated clip) */
  continues?: boolean;
  /** Story role: "hook" opens, "reveal" is the turn (music dips before it, J-cut lands on it), "payoff" closes */
  beat?: "hook" | "reveal" | "payoff";
}

export interface ShotList {
  shots: Shot[];
  endCard: { headline: string; sub: string | null };
  /** Typography direction for Remotion */
  type: { family: "grotesk" | "serif" | "mono" | "condensed"; case: "upper" | "lower" | "sentence"; weight: 400 | 600 | 800 };
  /** Style suffix appended to every image prompt for consistency */
  styleSuffix: string;
  /** Shots removed for exceeding the style pack's scene limits (for the trace) */
  dropped?: string[];
}

export interface RenderedShot extends Shot {
  /** Paths relative to the run dir (served as Remotion static files) */
  imageFile: string | null;
  imageFiles?: string[];
  videoFile: string | null;
  /** draft mode: a "gen" shot that wasn't generated, drawn as an animatic card */
  placeholder?: boolean;
  /** Real product photo wiped in over the second half of a generated reveal (anchors it in the real thing) */
  anchorFile?: string;
  /** Motion clip goes bad after this many seconds: hold `holdFile` (its last good frame) from here */
  clipHoldSec?: number;
  holdFile?: string;
  /** Contact-sheet review: put a soft scrim behind the caption on a busy frame */
  scrim?: boolean;
  /** Where this shot starts inside its (shared) motion clip, in seconds — one-take segments */
  clipOffsetSec?: number;
  /** A type/stat card converted to type-over-image: the shot whose image it reuses */
  overlayFrom?: string;
}

export interface BeatInfo {
  periodSec: number;
  firstBeatSec: number;
  /** Only a verified grid drives cuts and accents; otherwise accents use a nominal tempo */
  verified: boolean;
}

export interface CompositionProps {
  [key: string]: unknown;
  width: number;
  height: number;
  fps: number;
  brandName: string;
  palette: string[];
  type: ShotList["type"];
  shots: RenderedShot[];
  endCard: ShotList["endCard"];
  endCardSec: number;
  /** Music bed for the whole film (ducked under voice, faded out at the end) */
  music: AudioTrack | null;
  /** Voiceover lines placed on the timeline */
  voice: AudioTrack[];
  /** Beat grid for snapping animation accents (null in draft/silent films) */
  beat: BeatInfo | null;
  /** Image behind the end card (last picture in the film); null = flat colour */
  endImage?: string | null;
  /** Start of the reveal shot: the music dips just before it */
  revealSec: number | null;
  /** Style pack (fonts, captions, grade, motion feel); null = legacy defaults */
  style: StylePack | null;
  /** Voice playback speed (pitch-preserving); 1 = as generated */
  voiceRate: number;
}

export interface AudioTrack {
  /** Path relative to the run dir */
  file: string;
  startSec: number;
  durationSec: number;
  label: string;
  /** True when this line starts before its shot's cut (a J-cut) */
  jcut?: boolean;
  /** Leading silence in the source file to skip, in source seconds */
  trimStartSec?: number;
}
