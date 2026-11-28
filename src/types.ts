/** Harness-internal types (not part of the Codex contract). */

export type Motion = "push-in" | "pull-out" | "pan-left" | "pan-right" | "rise" | "static";

/**
 * Scene kinds. Only "gen" costs money; everything else is drawn in Remotion
 * from real reference images, brand colours and copy.
 */
export type ShotKind = "gen" | "photo" | "type" | "stat" | "ui" | "grid" | "split";
export const SHOT_KINDS: ShotKind[] = ["gen", "photo", "type", "stat", "ui", "grid", "split"];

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
  /** ui: a mocked interface that fills in over the shot */
  ui?: { style: "notes" | "chat" | "transcript" | "window"; title: string; items: string[] };
}

export interface ShotList {
  shots: Shot[];
  endCard: { headline: string; sub: string | null };
  /** Typography direction for Remotion */
  type: { family: "grotesk" | "serif" | "mono" | "condensed"; case: "upper" | "lower" | "sentence"; weight: 400 | 600 | 800 };
  /** Style suffix appended to every image prompt for consistency */
  styleSuffix: string;
}

export interface RenderedShot extends Shot {
  /** Paths relative to the run dir (served as Remotion static files) */
  imageFile: string | null;
  imageFiles?: string[];
  videoFile: string | null;
  /** draft mode: a "gen" shot that wasn't generated, drawn as an animatic card */
  placeholder?: boolean;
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
}

export interface AudioTrack {
  /** Path relative to the run dir */
  file: string;
  startSec: number;
  durationSec: number;
  label: string;
}
