/** Harness-internal types (not part of the Codex contract). */

export type Motion = "push-in" | "pull-out" | "pan-left" | "pan-right" | "rise" | "static";

export interface Shot {
  id: string;
  durationSec: number;
  /** What the shot is for in the story */
  purpose: string;
  /** Prompt for the keyframe image (no text in frame) */
  imagePrompt: string;
  /** Camera movement for the still/clip */
  motion: Motion;
  /** On-screen copy for this shot, or null */
  caption: string | null;
  captionPosition: "top" | "center" | "bottom";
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
  /** Path relative to the run dir (served as a Remotion static file) */
  imageFile: string | null;
  videoFile: string | null;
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
  musicFile: string | null;
  voiceFile: string | null;
}
