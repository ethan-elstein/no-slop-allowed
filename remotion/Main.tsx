import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  interpolate,
  OffthreadVideo,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Bg, CompositionProps, Motion, RenderedShot } from "../src/types.js";
import type { StylePack } from "../src/style.js";
import { FAMILY, SINGLE_WEIGHT } from "./fonts.js";
import { fitText } from "@remotion/layout-utils";

/**
 * Renderer. Every scene has a visible action or state change; camera travel is
 * only support. Accents (type lines, collage cutouts) land on the music's beat
 * grid when one was verified, otherwise on a nominal 0.5s pulse.
 */

// ---------- helpers ----------

const FONTS: Record<CompositionProps["type"]["family"], string> = {
  grotesk: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'Menlo, "SF Mono", Consolas, monospace',
  condensed: '"Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif',
};

export function totalFrames(p: CompositionProps): number {
  const shots = p.shots.reduce((a, s) => a + Math.round(s.durationSec * p.fps), 0);
  return Math.max(1, shots + Math.round(p.endCardSec * p.fps));
}

function luminance(hex: string): number {
  const n = parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkOn = (bg: string) => (luminance(bg) > 0.4 ? "#0d0d0d" : "#ffffff");

function bgColour(p: CompositionProps, bg: Bg | undefined): string {
  const sorted = [...p.palette].sort((a, b) => luminance(a) - luminance(b));
  switch (bg) {
    case "accent":
      return p.palette[1] ?? p.palette[0];
    case "light":
      return luminance(sorted[sorted.length - 1]) > 0.5 ? sorted[sorted.length - 1] : "#f2f0eb";
    case "dark":
      return luminance(sorted[0]) < 0.1 ? sorted[0] : "#111111";
    default:
      return p.palette[0];
  }
}
function accentOn(p: CompositionProps, bg: string): string {
  const cands = p.palette.filter((c) => c.toLowerCase() !== bg.toLowerCase());
  return cands.sort((a, b) => Math.abs(luminance(b) - luminance(bg)) - Math.abs(luminance(a) - luminance(bg)))[0] ?? inkOn(bg);
}

function applyCase(text: string, c: CompositionProps["type"]["case"]) {
  return c === "upper" ? text.toUpperCase() : c === "lower" ? text.toLowerCase() : text;
}

/** Deterministic pseudo-random in [0,1) from a string + index. */
function hash01(s: string, i: number): number {
  let h = 2166136261 ^ i;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** The film's style pack; older props.json files (no pack) get a neutral default. */
function styleOf(p: CompositionProps): StylePack {
  return (
    p.style ?? {
      id: "legacy",
      archetype: "kinetic-typography",
      display: "inter",
      text: "inter",
      case: p.type.case,
      caption: "chip",
      typeLayout: "stack",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [1, 2],
      quotas: {},
      bpm: [100, 120],
      voice: "medium",
      note: "",
    }
  );
}

/** Current frame, held in steps for stop-motion packs (each pose lasts `stepped` frames). */
function useFrame(p: CompositionProps): number {
  const f = useCurrentFrame();
  const step = styleOf(p).stepped;
  return step > 1 ? Math.floor(f / step) * step : f;
}

/** Camera travel as support only: small, eased moves. */
function useMotion(motion: Motion, frames: number, p?: CompositionProps) {
  const raw = useCurrentFrame();
  const step = p ? styleOf(p).stepped : 0;
  const f = step > 1 ? Math.floor(raw / step) * step : raw;
  const t = interpolate(f, [0, frames], [0, 1], { extrapolateRight: "clamp" });
  const ease = 1 - (1 - t) ** 2;
  switch (motion) {
    case "push-in":
      return `scale(${1.03 + 0.06 * ease})`;
    case "pull-out":
      return `scale(${1.1 - 0.06 * ease})`;
    case "pan-left":
      return `scale(1.08) translateX(${2.5 - 5 * ease}%)`;
    case "pan-right":
      return `scale(1.08) translateX(${-2.5 + 5 * ease}%)`;
    case "rise":
      return `scale(1.08) translateY(${2.5 - 5 * ease}%)`;
    default:
      return "scale(1.03)";
  }
}

function useIn(delay = 0, p?: CompositionProps) {
  const raw = useCurrentFrame();
  const step = p ? styleOf(p).stepped : 0;
  const frame = step > 1 ? Math.floor(raw / step) * step : raw;
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 200, mass: 0.45 } });
}

/**
 * Largest font size at which `text` fits `width` in the pack's real font (measured in
 * the browser, not estimated), capped at `max`. Every big type element uses this, so
 * nothing bleeds off the frame at any aspect ratio.
 */
function fitSize(p: CompositionProps, text: string, width: number, max: number, which: "display" | "text" = "display"): number {
  const st = styleOf(p);
  const key = which === "display" ? st.display : st.text;
  try {
    const { fontSize } = fitText({
      text: text || " ",
      withinWidth: width,
      fontFamily: FAMILY[key],
      fontWeight: SINGLE_WEIGHT.has(key) ? 400 : which === "display" ? 800 : 700,
      letterSpacing: key === "bebas" ? "0.01em" : ["spaceMono", "plexMono", "courier"].includes(key) ? "0px" : "-0.02em",
      validateFontIsLoaded: false,
    });
    return Math.max(8, Math.min(max, fontSize * 0.97));
  } catch {
    return Math.max(8, Math.min(max, width / Math.max(2, text.length * 0.6)));
  }
}

/** Display type in the pack's headline font. */
const typeStyle = (p: CompositionProps, size: number): React.CSSProperties => {
  const st = styleOf(p);
  const mono = st.display === "spaceMono" || st.display === "plexMono" || st.display === "courier";
  return {
    fontFamily: `${FAMILY[st.display]}, ${FONTS.grotesk}`,
    fontWeight: SINGLE_WEIGHT.has(st.display) ? 400 : 800,
    fontSize: size,
    lineHeight: st.display === "bebas" || st.display === "anton" || st.display === "oswald" ? 0.9 : 0.98,
    letterSpacing: mono ? 0 : st.display === "bebas" ? "0.01em" : "-0.02em",
  };
};

/** Body / caption type in the pack's text font. */
const textStyle = (p: CompositionProps, size: number, weight = 700): React.CSSProperties => {
  const st = styleOf(p);
  return {
    fontFamily: `${FAMILY[st.text]}, ${FONTS.grotesk}`,
    fontWeight: SINGLE_WEIGHT.has(st.text) ? 400 : weight,
    fontSize: size,
    lineHeight: 1.15,
  };
};

/**
 * Frame offsets (relative to the shot's first frame) of the next `count` beats.
 * Uses the verified grid when present; otherwise a nominal pulse from the cut.
 */
function beatOffsets(p: CompositionProps, startSec: number, count: number, maxFrame: number): number[] {
  const out: number[] = [];
  if (p.beat?.verified) {
    const { periodSec, firstBeatSec } = p.beat;
    let k = Math.max(0, Math.ceil((startSec - firstBeatSec) / periodSec - 1e-6));
    while (out.length < count) {
      const f = Math.round((firstBeatSec + k * periodSec - startSec) * p.fps);
      out.push(Math.min(f, maxFrame));
      k++;
    }
  } else {
    const step = Math.max(4, Math.round(0.5 * p.fps));
    for (let i = 0; i < count; i++) out.push(Math.min(i * step, maxFrame));
  }
  return out;
}

/** Snappy 0→1 over a few frames (for clipped type and cutout hits). */
function snap(frame: number, at: number, len = 5) {
  return interpolate(frame, [at, at + len], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.2, 0.9, 0.1, 1),
  });
}

interface SceneProps {
  shot: RenderedShot;
  p: CompositionProps;
  frames: number;
  bg: string;
  startSec: number;
  /** Fraction of the frame the scene occupies (split screens use half) */
  box?: { w: number; h: number };
}

// ---------- overlays ----------

const Caption: React.FC<{ text: string; position: RenderedShot["captionPosition"]; p: CompositionProps; bg: string; scrim?: boolean }> = ({
  text,
  position,
  p,
  bg,
  scrim,
}) => {
  const frame = useFrame(p);
  const { fps, width, height } = useVideoConfig();
  const st = styleOf(p);
  const words = applyCase(text, p.type.case).split(/\s+/);
  const chip = accentOn(p, bg);
  const size = 0.052 * Math.min(width, height * 0.75);
  const justify = position === "top" ? "flex-start" : position === "center" ? "center" : "flex-end";
  const edge = { padding: width * 0.05, paddingBottom: height * 0.07, paddingTop: height * 0.07 };

  if (st.caption === "subtitle") {
    // Film subtitle: centred, white, soft shadow, appears whole.
    const o = interpolate(frame, [0, 3], [0, 1], { extrapolateRight: "clamp" });
    return (
      <AbsoluteFill style={{ justifyContent: position === "top" ? "flex-start" : "flex-end", alignItems: "center", ...edge, paddingBottom: height * (st.letterbox ? 0.15 : 0.08) }}>
        <div style={{ ...textStyle(p, size * 0.8, 600), color: "#fff", textAlign: "center", textShadow: "0 2px 8px rgba(0,0,0,0.85)", opacity: o, maxWidth: "86%" }}>{text}</div>
      </AbsoluteFill>
    );
  }
  if (st.caption === "lowerThird") {
    const w = snap(frame, 0, 5);
    return (
      <AbsoluteFill style={{ justifyContent: position === "top" ? "flex-start" : "flex-end", alignItems: "flex-start", ...edge, paddingBottom: height * (st.letterbox ? 0.16 : 0.09) }}>
        <div style={{ display: "flex", alignItems: "stretch", clipPath: `inset(0 ${(1 - w) * 100}% 0 0)` }}>
          <div style={{ width: size * 0.18, background: chip }} />
          <div style={{ ...textStyle(p, size * 0.75, 700), background: "rgba(0,0,0,0.72)", color: "#fff", padding: `${size * 0.25}px ${size * 0.4}px` }}>{applyCase(text, p.type.case)}</div>
        </div>
      </AbsoluteFill>
    );
  }
  if (st.caption === "sticker") {
    const s = spring({ frame, fps, config: { damping: 9, mass: 0.4 } });
    const rot = (hash01(text, 1) - 0.5) * 10;
    return (
      <AbsoluteFill style={{ justifyContent: justify, alignItems: hash01(text, 2) > 0.5 ? "flex-end" : "flex-start", ...edge }}>
        <div
          style={{
            ...textStyle(p, size * 1.05, 700),
            background: "#fffdf5",
            color: "#111",
            padding: `${size * 0.25}px ${size * 0.45}px`,
            borderRadius: size * 0.3,
            boxShadow: "0 6px 0 rgba(0,0,0,0.25)",
            transform: `rotate(${rot}deg) scale(${s})`,
            maxWidth: "80%",
          }}
        >
          {applyCase(text, p.type.case)}
        </div>
      </AbsoluteFill>
    );
  }
  if (st.caption === "tiktok") {
    // Creator-style: big bold centred words, one highlighted at a time.
    const per = Math.max(3, Math.round(fps * 0.22));
    const shown = Math.min(words.length, Math.floor(frame / per) + 1);
    return (
      <AbsoluteFill style={{ justifyContent: position === "top" ? "flex-start" : "center", alignItems: "center", ...edge, paddingTop: height * 0.55 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: size * 0.25, maxWidth: "88%" }}>
          {words.slice(0, shown).map((w, i) => (
            <span
              key={i}
              style={{
                ...textStyle(p, size * 1.25, 800),
                color: i === shown - 1 ? chip : "#fff",
                WebkitTextStroke: `${Math.max(2, size * 0.07)}px #000`,
                paintOrder: "stroke fill",
                textShadow: "0 3px 0 #000",
              }}
            >
              {w}
            </span>
          ))}
        </div>
      </AbsoluteFill>
    );
  }
  return (
    <>
      {scrim ? (
        <AbsoluteFill
          style={{
            background:
              position === "top"
                ? "linear-gradient(to bottom, rgba(0,0,0,0.5), rgba(0,0,0,0) 35%)"
                : "linear-gradient(to top, rgba(0,0,0,0.5), rgba(0,0,0,0) 35%)",
          }}
        />
      ) : null}
      <AbsoluteFill style={{ justifyContent: justify, alignItems: "flex-start", padding: width * 0.05, paddingBottom: height * 0.06, paddingTop: height * 0.06 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: size * 0.22, maxWidth: "92%" }}>
          {words.map((w, i) => {
            const s = spring({ frame: frame - 3 - i * 3, fps, config: { damping: 200, mass: 0.6 } });
            return (
              <span
                key={i}
                style={{
                  ...typeStyle(p, size),
                  color: inkOn(chip),
                  background: chip,
                  padding: `${size * 0.1}px ${size * 0.18}px`,
                  transform: `translateY(${(1 - s) * 40}%)`,
                  opacity: s,
                  display: "inline-block",
                }}
              >
                {w}
              </span>
            );
          })}
        </div>
      </AbsoluteFill>
    </>
  );
};

// ---------- scenes ----------

/** Real or generated still. Contain = the product drops in and lands; cover = a motivated wipe reveals it. */
const PhotoScene: React.FC<SceneProps> = ({ shot, p, frames, bg }) => {
  const transform = useMotion(shot.motion, frames, p);
  const frame = useFrame(p);
  const { width, fps } = useVideoConfig();
  if (!shot.imageFile) return null;
  if (shot.fit === "contain") {
    // Product action: drops in from above, lands with a little bounce, shadow grows on contact.
    const drop = spring({ frame: frame + 2, fps, config: { damping: 11, mass: 0.7, stiffness: 140 } });
    const y = (1 - drop) * -55;
    return (
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: width * 0.08 }}>
        <div
          style={{
            position: "absolute",
            bottom: "17%",
            width: "46%",
            height: width * 0.04,
            borderRadius: "50%",
            background: "rgba(0,0,0,0.35)",
            filter: `blur(${width * 0.015}px)`,
            transform: `scaleX(${0.4 + 0.6 * drop})`,
            opacity: drop,
          }}
        />
        <Img
          src={staticFile(shot.imageFile)}
          style={{ width: "100%", height: "68%", objectFit: "contain", transform: `translateY(${y}%) ${transform}` }}
        />
      </AbsoluteFill>
    );
  }
  // Motivated wipe: a brand-colour panel pulls away in the direction of travel.
  const wipe = snap(frame, -1, 8);
  const fromRight = shot.motion === "pan-left";
  const clip = fromRight ? `inset(0 0 0 ${(1 - wipe) * 100}%)` : `inset(0 ${(1 - wipe) * 100}% 0 0)`;
  return (
    <AbsoluteFill style={{ backgroundColor: bg }}>
      <Img src={staticFile(shot.imageFile)} style={{ width: "100%", height: "100%", objectFit: "cover", transform, clipPath: clip }} />
    </AbsoluteFill>
  );
};

/** Second half of a generated reveal: wipe to the real product photo so the payoff is the actual thing. */
const AnchorWipe: React.FC<{ file: string; p: CompositionProps; frames: number; bg: string }> = ({ file, p, frames, bg }) => {
  const frame = useFrame(p);
  const { width, fps } = useVideoConfig();
  const at = Math.round(frames * 0.5);
  const w = snap(frame, at, 9);
  if (frame < at) return null;
  const land = spring({ frame: frame - at - 4, fps, config: { damping: 12, mass: 0.6 } });
  const accent = accentOn(p, bg);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ backgroundColor: bg, clipPath: `inset(0 ${(1 - w) * 100}% 0 0)`, justifyContent: "center", alignItems: "center", padding: width * 0.08 }}>
        <Img src={staticFile(file)} style={{ maxWidth: "100%", maxHeight: "70%", objectFit: "contain", transform: `scale(${0.9 + 0.1 * land})` }} />
      </AbsoluteFill>
      <div style={{ position: "absolute", top: 0, bottom: 0, left: `${w * 100}%`, width: width * 0.02, marginLeft: -width * 0.02, background: accent, opacity: w < 1 ? 1 : 0 }} />
    </AbsoluteFill>
  );
};

/** Animatic card for a generated shot that draft mode didn't pay for. */
const PlaceholderScene: React.FC<SceneProps> = ({ shot, p, frames, bg }) => {
  const { width } = useVideoConfig();
  const transform = useMotion(shot.motion, frames, p);
  const ink = inkOn(bg);
  return (
    <AbsoluteFill>
      {shot.imageFile ? (
        <Img
          src={staticFile(shot.imageFile)}
          style={{ width: "100%", height: "100%", objectFit: "cover", transform, filter: "grayscale(1) contrast(1.1) brightness(0.55)" }}
        />
      ) : (
        <AbsoluteFill
          style={{
            background: `repeating-linear-gradient(135deg, ${bg} 0 ${width * 0.03}px, ${ink}10 ${width * 0.03}px ${width * 0.06}px)`,
          }}
        />
      )}
    </AbsoluteFill>
  );
};

/** Kinetic type: each line snaps up out of a clipping mask on a beat; the last line hits harder. */
const TypeScene: React.FC<SceneProps> = ({ shot, p, frames, bg, startSec, box }) => {
  const frame = useFrame(p);
  const vc = useVideoConfig();
  const width = vc.width * (box?.w ?? 1);
  const height = vc.height * (box?.h ?? 1);
  const lines = (shot.lines?.length ? shot.lines : [shot.caption ?? p.brandName]).map((l) => applyCase(l, p.type.case));
  const longest = Math.max(...lines.map((l) => l.length), 4);
  // 0.58 em per character is a safe average for bold grotesk; keep every line inside the box.
  const widest = lines.reduce((a, l) => (l.length > a.length ? l : a), "");
  const size = Math.min(width * 0.2, fitSize(p, widest, width * 0.86, height), (height * 0.8) / (lines.length * 1.02));
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  const st = styleOf(p);
  // All lines in by half the shot; the first is already mid-entry on the cut (no blank frame).
  const beats = beatOffsets(p, startSec, lines.length, Math.round(frames * 0.5));

  if (st.typeLayout === "crop") {
    // Poster: one line at a time, set so big it bleeds off the frame, swapped on the beat.
    const idx = Math.max(0, beats.filter((b, i) => i === 0 || frame >= b).length - 1);
    const line = lines[Math.min(idx, lines.length - 1)];
    const big = fitSize(p, line, width * 0.9, height * 0.42);
    const at = idx === 0 ? -2 : beats[idx];
    const s = snap(frame, at, 3);
    return (
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", overflow: "hidden" }}>
        <div style={{ ...typeStyle(p, big), color: idx % 2 ? accent : ink, whiteSpace: "nowrap", transform: `scale(${1.12 - 0.12 * s})`, lineHeight: 0.85 }}>{line}</div>
      </AbsoluteFill>
    );
  }
  if (st.typeLayout === "typewriter") {
    // Monospace, typed out character by character with a block cursor.
    const all = lines.join("\n");
    const chars = Math.floor(interpolate(frame, [0, frames * 0.6], [Math.min(3, all.length), all.length], { extrapolateRight: "clamp" }));
    const shown = all.slice(0, chars);
    const widestT = lines.reduce((a, l) => (l.length > a.length ? l : a), "");
    const msize = Math.max(Math.min(width, height) * 0.055, Math.min(fitSize(p, `> ${widestT}`, width * 0.86, width * 0.11), (height * 0.75) / (lines.length * 1.3)));
    return (
      <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.07 }}>
        <div style={{ ...typeStyle(p, msize), color: ink, whiteSpace: "pre", lineHeight: 1.25 }}>
          <span style={{ color: accent }}>&gt; </span>
          {shown}
          <span style={{ background: accent, opacity: Math.floor(frame / 8) % 2 ? 0 : 1 }}>&nbsp;</span>
        </div>
      </AbsoluteFill>
    );
  }
  if (st.typeLayout === "ransom") {
    // Cut-out ransom note: each word its own scrap, font, colour and tilt; words slap down one by one.
    const words = lines.join(" ").split(/\s+/);
    const per = Math.max(2, Math.floor((frames * 0.5) / Math.max(1, words.length)));
    const longestWord = lines.join(" ").split(/\s+/).reduce((a, w) => (w.length > a.length ? w : a), "");
    const rsize = Math.min(width * 0.14, fitSize(p, longestWord, width * 0.7, width * 0.14));
    return (
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: width * 0.06 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: rsize * 0.18, maxWidth: "94%" }}>
          {words.map((w, i) => {
            if (frame < i * per - 1) return null;
            const r = (hash01(w, i) - 0.5) * 12;
            const inv = hash01(w, i + 3) > 0.55;
            const useText = hash01(w, i + 5) > 0.5;
            return (
              <span
                key={i}
                style={{
                  ...(useText ? textStyle(p, rsize * 0.85, 700) : typeStyle(p, rsize)),
                  background: inv ? ink : i % 3 === 0 ? accent : "#fffdf5",
                  color: inv ? bg : "#111",
                  padding: `${rsize * 0.08}px ${rsize * 0.2}px`,
                  transform: `rotate(${r}deg)`,
                  boxShadow: "2px 3px 0 rgba(0,0,0,0.3)",
                }}
              >
                {w}
              </span>
            );
          })}
        </div>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.07 }}>
      {lines.map((l, i) => {
        const at = i === 0 ? -2 : beats[i];
        const s = snap(frame, at, 5);
        const last = i === lines.length - 1 && lines.length > 1;
        const hit = last ? interpolate(frame, [at + 4, at + 9], [1.07, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : 1;
        return (
          <div key={i} style={{ overflow: "hidden", paddingBottom: size * 0.06 }}>
            <div
              style={{
                ...typeStyle(p, size),
                color: i % 2 === 1 ? accent : ink,
                transform: `translateY(${(1 - s) * 105}%) scale(${hit})`,
                transformOrigin: "left bottom",
                whiteSpace: "nowrap",
              }}
            >
              {l}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

/**
 * Type over a picture (instead of a flat-colour card). Two treatments, picked per shot:
 * "scrim" — the image with a dark gradient and the pack's kinetic type in white;
 * "knockout" — the image blurred and dimmed behind, and the words filled with the image itself.
 */
const OverlayScene: React.FC<SceneProps> = (props) => {
  const { shot, p, frames, startSec } = props;
  const frame = useFrame(p);
  const { width, height } = useVideoConfig();
  const transform = useMotion(shot.motion, frames, p);
  if (!shot.imageFile) return <TypeScene {...props} />;
  const src = staticFile(shot.imageFile);
  const shortest = Math.max(...(shot.lines?.length ? shot.lines : [shot.caption ?? p.brandName]).map((l) => l.length));
  const knockout = hash01(shot.id, 9) > 0.5 && styleOf(p).typeLayout !== "typewriter" && shortest <= 12;
  if (!knockout) {
    return (
      <AbsoluteFill>
        <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover", transform }} />
        <AbsoluteFill style={{ background: "linear-gradient(to top, rgba(0,0,0,0.72), rgba(0,0,0,0.25) 55%, rgba(0,0,0,0.1))" }} />
        <TypeScene {...props} bg="#000000" />
      </AbsoluteFill>
    );
  }
  const lines = (shot.lines?.length ? shot.lines : [shot.caption ?? p.brandName]).map((l) => applyCase(l, p.type.case));
  const beats = beatOffsets(p, startSec, lines.length, Math.round(frames * 0.5));
  const idx = Math.max(0, beats.filter((b, i) => i === 0 || frame >= b).length - 1);
  const line = lines[Math.min(idx, lines.length - 1)];
  const big = fitSize(p, line, width * 0.88, height * 0.4);
  const s = snap(frame, idx === 0 ? -2 : beats[idx], 4);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", overflow: "hidden" }}>
      <Img src={src} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover", transform, filter: "blur(10px) brightness(0.4) saturate(0.8)" }} />
      <div
        style={{
          ...typeStyle(p, big),
          lineHeight: 0.85,
          whiteSpace: "nowrap",
          color: "transparent",
          backgroundImage: `url(${src})`,
          backgroundSize: `${width}px ${height}px`,
          backgroundPosition: "center",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          transform: `scale(${1.1 - 0.1 * s})`,
          filter: "drop-shadow(0 4px 18px rgba(0,0,0,0.6)) brightness(1.25) contrast(1.1)",
        }}
      >
        {line}
      </div>
    </AbsoluteFill>
  );
};

const StatScene: React.FC<SceneProps> = ({ shot, p, frames, bg }) => {
  const { width, height } = useVideoConfig();
  const frame = useFrame(p);
  const value = shot.stat?.value ?? "";
  const m = value.match(/^([^\d]*)([\d.,]+)(.*)$/);
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  let shown = value;
  if (m) {
    const target = parseFloat(m[2].replace(/,/g, ""));
    const decimals = (m[2].split(".")[1] ?? "").length;
    const t = interpolate(frame, [0, Math.min(frames * 0.45, 14)], [0, 1], { extrapolateRight: "clamp" });
    const n = target * (1 - (1 - t) ** 3);
    shown = `${m[1]}${n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${m[3]}`;
  }
  const labelIn = useIn(5, p);
  const size = Math.min(height * 0.42, fitSize(p, value, width * 0.84, height));
  return (
    <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.08 }}>
      <div style={{ ...typeStyle(p, size), color: accent, whiteSpace: "nowrap" }}>{shown}</div>
      <div style={{ ...typeStyle(p, width * 0.07), color: ink, opacity: labelIn, marginTop: width * 0.03 }}>
        {applyCase(shot.stat?.label ?? "", p.type.case)}
      </div>
    </AbsoluteFill>
  );
};

/** Cursor arrow (SVG) */
const Cursor: React.FC<{ x: number; y: number; size: number; pressed: boolean }> = ({ x, y, size, pressed }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    style={{ position: "absolute", left: x, top: y, transform: `scale(${pressed ? 0.86 : 1})`, transformOrigin: "top left", filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.4))" }}
  >
    <path d="M3 2 L3 19 L8 14.5 L11.5 22 L14.5 20.6 L11 13.2 L18 13 Z" fill="#111" stroke="#fff" strokeWidth={1.5} strokeLinejoin="round" />
  </svg>
);

/**
 * Mocked app window. Items type in; if the shot has an action, a cursor travels to
 * the button, clicks, and the result appears: a visible state change, not a static screen.
 */
const UiScene: React.FC<SceneProps> = ({ shot, p, frames, bg }) => {
  const { width, height, fps } = useVideoConfig();
  const frame = useFrame(p);
  const ui = shot.ui ?? { style: "notes" as const, title: p.brandName, items: [] };
  const accent = accentOn(p, bg);
  const cardIn = useIn(-4, p);
  const hasAction = !!ui.action;
  const typeEnd = Math.round(frames * (hasAction || ui.result ? 0.4 : 0.7));
  const per = Math.max(5, Math.floor((typeEnd - 4) / Math.max(1, ui.items.length)));
  // Screen capture fills the frame, so its type scales with the frame's short side (readable at 9:16).
  const longestItem = [ui.title, ui.action ?? "", ...ui.items].reduce((a, t) => (t.length > a.length ? t : a), "");
  const fs = ui.style === "screen" ? Math.min(fitSize(p, longestItem, width * 0.8, Math.min(width, height) * 0.062), width * 0.062) : width * 0.036;
  const clickAt = Math.round(frames * 0.55);
  const resultAt = hasAction ? clickAt + 2 : Math.round(frames * 0.5);
  const showResult = !!ui.result && frame >= resultAt;
  const resultIn = snap(frame, resultAt, 6);

  // Card geometry (absolute, so the cursor can target the button). "screen" = full-frame capture.
  const screen = ui.style === "screen";
  const cardW = screen ? width : width * 0.88;
  const cardX = (width - cardW) / 2;
  const cardH = screen ? height : Math.min(height * 0.7, width * 1.05);
  const cardY = (height - cardH) / 2;
  const btnW = Math.min(cardW * 0.6, fs * 6.5);
  const btnH = fs * 2.1;
  const btnX = cardX + cardW - btnW - width * 0.04;
  const btnY = cardY + cardH - btnH - width * 0.04;
  const travel = interpolate(frame, [typeEnd, clickAt - 2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
  const curX = interpolate(travel, [0, 1], [width * 0.92, btnX + btnW * 0.55]);
  const curY = interpolate(travel, [0, 1], [height * 0.95, btnY + btnH * 0.45]);
  const pressed = frame >= clickAt && frame < clickAt + 4;
  const ripple = interpolate(frame, [clickAt, clickAt + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  // Screen capture: the view zooms toward the button as the cursor arrives, like a screen-recording edit.
  // Gentle push while typing, then a modest zoom toward the button for the click (never so far the content leaves frame).
  // Gentle push from the centre only: scaling about the button pushed the page's left edge out of frame.
  const zoom = screen ? interpolate(frame, [0, clickAt], [1, 1.03], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) }) : 1;
  return (
    <AbsoluteFill style={{ transform: `scale(${zoom})`, transformOrigin: "50% 50%" }}>
      <div
        style={{
          position: "absolute",
          left: cardX,
          top: cardY,
          width: cardW,
          height: cardH,
          background: "#ffffff",
          borderRadius: screen ? 0 : width * 0.03,
          boxShadow: screen ? "none" : "0 30px 80px rgba(0,0,0,0.35)",
          border: !screen && luminance(bg) > 0.7 ? `${Math.max(2, width * 0.002)}px solid rgba(0,0,0,0.14)` : "none",
          overflow: "hidden",
          transform: screen ? undefined : `translateY(${(1 - cardIn) * 8}%) scale(${0.97 + 0.03 * cardIn})`,
          opacity: screen ? 1 : cardIn,
          fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: width * 0.012, padding: `${width * 0.025}px ${width * 0.035}px`, borderBottom: "1px solid #eee" }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <div key={c} style={{ width: width * 0.018, height: width * 0.018, borderRadius: "50%", background: c }} />
          ))}
          <div style={{ marginLeft: width * 0.02, fontSize: fs * 0.85, color: "#555", fontWeight: 600 }}>{ui.title}</div>
        </div>
        <div style={{ padding: screen ? fs * 1.1 : width * 0.04, paddingTop: screen ? fs * 1.4 : width * 0.04, display: "flex", flexDirection: "column", gap: screen ? fs * 0.9 : width * 0.022, opacity: showResult ? 1 - 0.85 * resultIn : 1 }}>
          {ui.items.map((item, i) => {
            const start = 4 + i * per;
            if (frame < start) return null;
            const chars = Math.floor(interpolate(frame, [start, start + per * 0.85], [0, item.length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
            const text = item.slice(0, chars);
            if (ui.style === "chat") {
              const mine = i % 2 === 1;
              return (
                <div key={i} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "80%", background: mine ? accent : "#f0f0f0", color: mine ? inkOn(accent) : "#111", padding: `${fs * 0.5}px ${fs * 0.8}px`, borderRadius: fs, fontSize: fs }}>
                  {text}
                </div>
              );
            }
            if (ui.style === "transcript") {
              const [who, ...rest] = text.split(":");
              return (
                <div key={i} style={{ fontSize: fs, color: "#222", lineHeight: 1.35 }}>
                  {rest.length ? <span style={{ fontWeight: 700, color: accent }}>{who}:</span> : null}
                  {rest.length ? rest.join(":") : who}
                </div>
              );
            }
            return (
              <div key={i} style={{ display: "flex", gap: fs * 0.6, fontSize: fs, color: "#111", lineHeight: 1.35 }}>
                {ui.style === "notes" ? <span style={{ color: accent, fontWeight: 800 }}>•</span> : null}
                <span>{text}</span>
              </div>
            );
          })}
          {frame < typeEnd ? <div style={{ width: fs * 0.08, height: fs * 1.1, background: accent, opacity: Math.floor(frame / (fps / 2)) % 2 ? 0 : 1 }} /> : null}
        </div>
        {showResult ? (
          <div
            style={{
              position: "absolute",
              left: width * 0.04,
              right: width * 0.04,
              bottom: hasAction ? btnH + width * 0.07 : width * 0.04,
              background: accent,
              color: inkOn(accent),
              borderRadius: width * 0.018,
              padding: `${fs * 0.7}px ${fs * 0.9}px`,
              fontSize: fs * 1.05,
              fontWeight: 700,
              lineHeight: 1.3,
              transform: `translateY(${(1 - resultIn) * 30}%)`,
              opacity: resultIn,
              boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
            }}
          >
            {ui.result}
          </div>
        ) : null}
      </div>
      {hasAction ? (
        <>
          <div
            style={{
              position: "absolute",
              left: btnX,
              top: btnY,
              width: btnW,
              height: btnH,
              borderRadius: btnH / 2,
              background: frame >= clickAt ? accent : "#111",
              color: frame >= clickAt ? inkOn(accent) : "#fff",
              fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
              fontSize: fs * 0.9,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${pressed ? 0.94 : 1})`,
              opacity: cardIn,
            }}
          >
            {ui.action}
          </div>
          {ripple > 0 && ripple < 1 ? (
            <div
              style={{
                position: "absolute",
                left: btnX + btnW / 2 - btnW * ripple,
                top: btnY + btnH / 2 - btnW * ripple,
                width: btnW * 2 * ripple,
                height: btnW * 2 * ripple,
                borderRadius: "50%",
                border: `${Math.max(2, width * 0.003)}px solid ${accent}`,
                opacity: 1 - ripple,
              }}
            />
          ) : null}
          {frame >= typeEnd - 4 ? <Cursor x={curX} y={curY} size={fs * 1.6} pressed={pressed} /> : null}
        </>
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * Rhythmic collage: paper-edged cutouts slam in one per beat at seeded positions,
 * then the whole arrangement snaps to a second layout on a later beat.
 */
const CollageScene: React.FC<SceneProps> = ({ shot, p, frames, bg, startSec }) => {
  const { width, height } = useVideoConfig();
  const frame = useFrame(p);
  const files = shot.imageFiles ?? [];
  const n = Math.min(files.length, 6);
  const beats = beatOffsets(p, startSec, n + 1, Math.round(frames * 0.85));
  const reshuffleAt = Math.max(beats[n] ?? Math.round(frames * 0.6), Math.round(frames * 0.55));
  const swap = snap(frame, reshuffleAt, 5);
  const base = Math.min(width, height);
  const accent = accentOn(p, bg);
  return (
    <AbsoluteFill style={{ backgroundColor: bg }}>
      {files.slice(0, n).map((f, i) => {
        const at = i === 0 ? -2 : beats[i];
        const s = snap(frame, at, 4);
        if (frame < at) return null;
        const pos = (layout: number) => ({
          x: 0.12 + 0.62 * hash01(shot.id, i * 7 + layout),
          y: 0.1 + 0.62 * hash01(shot.id, i * 13 + layout + 3),
          r: (hash01(shot.id, i * 5 + layout + 9) - 0.5) * 16,
        });
        const a = pos(0);
        const b = pos(1);
        const x = a.x + (b.x - a.x) * swap;
        const y = a.y + (b.y - a.y) * swap;
        const r = a.r + (b.r - a.r) * swap;
        const size = base * (0.34 + 0.14 * hash01(shot.id, i + 21));
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x * width - size / 2,
              top: y * height - size / 2,
              width: size,
              height: size * 0.8,
              background: "#fff",
              padding: size * 0.035,
              boxShadow: "0 12px 30px rgba(0,0,0,0.3)",
              transform: `rotate(${r}deg) scale(${1.25 - 0.25 * s})`,
              opacity: s,
              zIndex: i,
            }}
          >
            <Img src={staticFile(f)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 0, bottom: 0, height: base * 0.02, width: `${swap * 100}%`, background: accent }} />
    </AbsoluteFill>
  );
};

const SplitScene: React.FC<SceneProps> = (props) => {
  const { shot, p, frames, bg } = props;
  const { width, height } = useVideoConfig();
  const transform = useMotion(shot.motion, frames, p);
  const wipe = useIn(-2);
  const portrait = height >= width;
  return (
    <AbsoluteFill style={{ flexDirection: portrait ? "column" : "row" }}>
      <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
        {shot.imageFile ? <Img src={staticFile(shot.imageFile)} style={{ width: "100%", height: "100%", objectFit: shot.fit ?? "cover", transform }} /> : null}
      </div>
      <div style={{ flex: 1, position: "relative", background: bg, clipPath: portrait ? `inset(${(1 - wipe) * 100}% 0 0 0)` : `inset(0 0 0 ${(1 - wipe) * 100}%)` }}>
        <TypeScene {...props} box={portrait ? { w: 1, h: 0.5 } : { w: 0.5, h: 1 }} />
      </div>
    </AbsoluteFill>
  );
};

/** Generated motion clip; if its tail went bad, hold the last good frame from clipHoldSec. */
const ClipScene: React.FC<{ shot: RenderedShot; fps: number }> = ({ shot, fps }) => {
  const frame = useCurrentFrame();
  const holdAt = shot.clipHoldSec != null && shot.holdFile ? Math.round(shot.clipHoldSec * fps) : Infinity;
  if (frame >= holdAt) return <Img src={staticFile(shot.holdFile!)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
  // one-take segments start partway into the shared take clip
  return <OffthreadVideo src={staticFile(shot.videoFile!)} startFrom={Math.round((shot.clipOffsetSec ?? 0) * fps)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
};

const ShotView: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; startSec: number }> = ({ shot, p, frames, startSec }) => {
  const bg = bgColour(p, shot.background);
  const sp: SceneProps = { shot, p, frames, bg, startSec };
  let body: React.ReactNode = null;
  let captionable = true;
  if (shot.videoFile) {
    body = <ClipScene shot={shot} fps={p.fps} />;
  } else if (shot.placeholder) {
    body = <PlaceholderScene {...sp} />;
  } else {
    switch (shot.kind) {
      case "gen":
      case "photo":
        body = shot.imageFile ? <PhotoScene {...sp} /> : <TypeScene {...sp} />;
        captionable = !!shot.imageFile;
        break;
      case "type":
        body = <TypeScene {...sp} />;
        captionable = false;
        break;
      case "stat":
        body = <StatScene {...sp} />;
        captionable = false;
        break;
      case "ui":
        body = <UiScene {...sp} />;
        break;
      case "grid":
        body = <CollageScene {...sp} />;
        break;
      case "overlay":
        body = <OverlayScene {...sp} />;
        captionable = false;
        break;
      case "split":
        body = <SplitScene {...sp} bg={bgColour(p, shot.background === "brand" ? "accent" : shot.background)} />;
        captionable = false;
        break;
    }
  }
  const st = styleOf(p);
  const raw = useCurrentFrame();
  const { width } = useVideoConfig();
  // Handheld shake: smooth pseudo-random drift (stepped packs jitter per pose).
  const sf = st.stepped > 1 ? Math.floor(raw / st.stepped) * st.stepped : raw;
  // Handheld feel only on picture shots, never on type/UI cards.
  const isPicture = !!shot.videoFile || ["gen", "photo", "grid", "overlay"].includes(shot.kind);
  const amp = isPicture ? st.shake * width : 0;
  const shake = amp
    ? `translate(${amp * (Math.sin(sf * 0.37 + startSec) + 0.5 * Math.sin(sf * 1.13))}px, ${amp * (Math.cos(sf * 0.29 + startSec) + 0.5 * Math.sin(sf * 0.91))}px) scale(${1 + (st.shake * 4)})`
    : undefined;
  const flash = st.flashCuts && startSec > 0 ? interpolate(raw, [0, 2], [0.85, 0], { extrapolateRight: "clamp" }) : 0;
  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: shake }}>
        {body}
        {shot.anchorFile ? <AnchorWipe file={shot.anchorFile} p={p} frames={frames} bg={bgColour(p, "light")} /> : null}
      </AbsoluteFill>
      {captionable && shot.caption ? <Caption text={shot.caption} position={shot.captionPosition} p={p} bg={bg} scrim={shot.scrim} /> : null}
      {flash > 0 ? <AbsoluteFill style={{ background: "#fff", opacity: flash }} /> : null}
    </AbsoluteFill>
  );
};

/** Film-wide grade over picture and type (not captions-specific): grain, warm, b&w, duotone, paper. */
const Grade: React.FC<{ p: CompositionProps }> = ({ p }) => {
  const st = styleOf(p);
  const frame = useCurrentFrame();
  const accent = p.palette[1] ?? p.palette[0];
  const noise = (opacity: number, blend: React.CSSProperties["mixBlendMode"]) => (
    <AbsoluteFill style={{ opacity, mixBlendMode: blend, pointerEvents: "none" }}>
      <svg width="100%" height="100%">
        <filter id={`n${frame % 6}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={frame % 6} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#n${frame % 6})`} />
      </svg>
    </AbsoluteFill>
  );
  switch (st.grade) {
    case "grain":
      return noise(0.13, "overlay");
    case "warm":
      return (
        <>
          <AbsoluteFill style={{ background: "#ff9a3c", mixBlendMode: "soft-light", opacity: 0.35 }} />
          {noise(0.08, "overlay")}
        </>
      );
    case "bw":
      // Desaturate everything beneath, then add grain.
      return (
        <>
          <AbsoluteFill style={{ backdropFilter: "grayscale(1) contrast(1.2)", WebkitBackdropFilter: "grayscale(1) contrast(1.2)" }} />
          {noise(0.12, "overlay")}
        </>
      );
    case "duotone":
      return (
        <>
          <AbsoluteFill style={{ backdropFilter: "grayscale(1) contrast(1.1)", WebkitBackdropFilter: "grayscale(1) contrast(1.1)" }} />
          <AbsoluteFill style={{ background: accent, mixBlendMode: "color", opacity: 0.75 }} />
        </>
      );
    case "paper":
      return (
        <>
          {noise(0.16, "multiply")}
          <AbsoluteFill style={{ boxShadow: "inset 0 0 160px rgba(80,60,30,0.35)" }} />
        </>
      );
    default:
      return null;
  }
};

/** Cinema letterbox bars. */
const Letterbox: React.FC = () => {
  const { width, height } = useVideoConfig();
  // Crop to ~2.2:1 in landscape; thinner bars in portrait so the frame isn't wasted.
  const bar = width >= height ? Math.max(0, (height - width / 2.2) / 2) : height * 0.07;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: bar, background: "#000" }} />
      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: bar, background: "#000" }} />
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{ p: CompositionProps }> = ({ p }) => {
  const { width } = useVideoConfig();
  const frame = useFrame(p);
  const bg = p.palette[0];
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  const s = snap(frame, -1, 5);
  const bar = useIn(4, p);
  const over = !!p.endImage;
  const head = over ? "#ffffff" : ink;
  return (
    <AbsoluteFill style={{ backgroundColor: bg, justifyContent: "center", padding: width * 0.08 }}>
      {over ? (
        <>
          <Img src={staticFile(p.endImage!)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", filter: "brightness(0.45) blur(3px)", transform: `scale(${1.08 - 0.04 * s})` }} />
          <AbsoluteFill style={{ background: "linear-gradient(to right, rgba(0,0,0,0.55), rgba(0,0,0,0))" }} />
        </>
      ) : null}
      <div style={{ overflow: "hidden" }}>
        <div style={{ ...typeStyle(p, fitSize(p, applyCase(p.endCard.headline, p.type.case), width * 0.84, width * 0.13)), color: head, transform: `translateY(${(1 - s) * 105}%)` }}>{applyCase(p.endCard.headline, p.type.case)}</div>
      </div>
      <div style={{ height: width * 0.012, width: `${bar * 30}%`, background: over ? (p.palette[1] ?? accent) : accent, margin: `${width * 0.04}px 0` }} />
      {p.endCard.sub ? <div style={{ ...textStyle(p, width * 0.045, 600), color: head, opacity: bar * 0.85 }}>{p.endCard.sub}</div> : null}
    </AbsoluteFill>
  );
};

export const Main: React.FC<CompositionProps> = (p) => {
  let from = 0;
  const seqs = p.shots.map((shot) => {
    const frames = Math.round(shot.durationSec * p.fps);
    const el = (
      <Sequence key={shot.id} from={from} durationInFrames={frames}>
        <ShotView shot={shot} p={p} frames={frames} startSec={from / p.fps} />
      </Sequence>
    );
    from += frames;
    return el;
  });
  return (
    <AbsoluteFill style={{ backgroundColor: p.palette[0] }}>
      {seqs}
      <Sequence from={from} durationInFrames={Math.round(p.endCardSec * p.fps)}>
        <EndCard p={p} />
      </Sequence>
      <Grade p={p} />
      {styleOf(p).letterbox ? <Letterbox /> : null}
      {p.voice.map((v, i) => (
        <Sequence key={`vo-${i}`} from={Math.max(0, Math.round(v.startSec * p.fps))} durationInFrames={Math.ceil((v.durationSec + 0.4) * p.fps)}>
          {/* Leading silence is skipped; playbackRate speeds delivery with pitch preserved. */}
          <Audio
            src={staticFile(v.file)}
            volume={1}
            playbackRate={p.voiceRate ?? 1}
            startFrom={Math.round((v.trimStartSec ?? 0) * p.fps)}
          />
        </Sequence>
      ))}
      {p.music ? <Audio src={staticFile(p.music.file)} volume={(f) => musicVolume(f, p)} /> : null}
    </AbsoluteFill>
  );
};

/**
 * Music at 0.40, ducking to 0.12 under each voice line (0.25s ramps), a brief
 * dip to near-silence just before the reveal cut, and fades in/out.
 */
export function musicVolume(frame: number, p: CompositionProps): number {
  const fps = p.fps;
  const total = totalFrames(p);
  const ramp = Math.round(0.25 * fps);
  let duck = 0;
  for (const v of p.voice) {
    const a = v.startSec * fps;
    const b = (v.startSec + v.durationSec) * fps;
    const d = interpolate(frame, [a - ramp, a, b, b + ramp], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    duck = Math.max(duck, d);
  }
  let dip = 1;
  if (p.revealSec != null) {
    const r = p.revealSec * fps;
    dip = interpolate(frame, [r - 0.6 * fps, r - 0.3 * fps, r - 1, r + 2], [1, 0.1, 0.1, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  }
  const fadeIn = interpolate(frame, [0, 6], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [total - fps * 1.2, total - 2], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (0.4 - 0.28 * duck) * dip * fadeIn * fadeOut;
}
