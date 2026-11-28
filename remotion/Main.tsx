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

/** Camera travel as support only: small, eased moves. */
function useMotion(motion: Motion, frames: number) {
  const f = useCurrentFrame();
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

function useIn(delay = 0) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 200, mass: 0.6 } });
}

const typeStyle = (p: CompositionProps, size: number): React.CSSProperties => ({
  fontFamily: FONTS[p.type.family],
  fontWeight: p.type.weight,
  fontSize: size,
  lineHeight: 0.95,
  letterSpacing: p.type.family === "mono" ? 0 : "-0.02em",
});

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
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const words = applyCase(text, p.type.case).split(/\s+/);
  const chip = accentOn(p, bg);
  const size = 0.052 * Math.min(width, height * 0.75);
  const justify = position === "top" ? "flex-start" : position === "center" ? "center" : "flex-end";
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
  const transform = useMotion(shot.motion, frames);
  const frame = useCurrentFrame();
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
          style={{ maxWidth: "100%", maxHeight: "68%", objectFit: "contain", transform: `translateY(${y}%) ${transform}` }}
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
  const frame = useCurrentFrame();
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
const PlaceholderScene: React.FC<SceneProps> = ({ shot, frames, bg }) => {
  const { width } = useVideoConfig();
  const transform = useMotion(shot.motion, frames);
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
      <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.08 }}>
        <div style={{ fontFamily: FONTS.mono, fontSize: width * 0.03, color: "#fff", background: "rgba(0,0,0,0.55)", padding: width * 0.03, lineHeight: 1.35 }}>
          <div style={{ opacity: 0.6, marginBottom: width * 0.015 }}>
            AI SHOT · {shot.motion} · {shot.durationSec}s{shot.beat ? ` · ${shot.beat}` : ""}
          </div>
          {shot.imagePrompt}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Kinetic type: each line snaps up out of a clipping mask on a beat; the last line hits harder. */
const TypeScene: React.FC<SceneProps> = ({ shot, p, frames, bg, startSec, box }) => {
  const frame = useCurrentFrame();
  const vc = useVideoConfig();
  const width = vc.width * (box?.w ?? 1);
  const height = vc.height * (box?.h ?? 1);
  const lines = (shot.lines?.length ? shot.lines : [shot.caption ?? p.brandName]).map((l) => applyCase(l, p.type.case));
  const longest = Math.max(...lines.map((l) => l.length), 4);
  // 0.58 em per character is a safe average for bold grotesk; keep every line inside the box.
  const size = Math.min(width * 0.2, (width * 0.84) / (longest * 0.58), (height * 0.8) / (lines.length * 1.02));
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  // All lines in by 60% of the shot; the first is already mid-entry on the cut (no blank frame).
  const beats = beatOffsets(p, startSec, lines.length, Math.round(frames * 0.6));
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

const StatScene: React.FC<SceneProps> = ({ shot, p, frames, bg }) => {
  const { width, height } = useVideoConfig();
  const frame = useCurrentFrame();
  const value = shot.stat?.value ?? "";
  const m = value.match(/^([^\d]*)([\d.,]+)(.*)$/);
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  let shown = value;
  if (m) {
    const target = parseFloat(m[2].replace(/,/g, ""));
    const decimals = (m[2].split(".")[1] ?? "").length;
    const t = interpolate(frame, [0, Math.min(frames * 0.6, 30)], [0, 1], { extrapolateRight: "clamp" });
    const n = target * (1 - (1 - t) ** 3);
    shown = `${m[1]}${n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${m[3]}`;
  }
  const labelIn = useIn(12);
  const size = Math.min(height * 0.42, (width * 0.84) / (Math.max(value.length, 3) * 0.58));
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
  const frame = useCurrentFrame();
  const ui = shot.ui ?? { style: "notes" as const, title: p.brandName, items: [] };
  const accent = accentOn(p, bg);
  const cardIn = useIn(-3);
  const hasAction = !!ui.action;
  const typeEnd = Math.round(frames * (hasAction || ui.result ? 0.5 : 0.78));
  const per = Math.max(5, Math.floor((typeEnd - 4) / Math.max(1, ui.items.length)));
  const fs = width * 0.036;
  const clickAt = Math.round(frames * 0.68);
  const resultAt = hasAction ? clickAt + 3 : Math.round(frames * 0.6);
  const showResult = !!ui.result && frame >= resultAt;
  const resultIn = snap(frame, resultAt, 6);

  // Card geometry (absolute, so the cursor can target the button)
  const cardW = width * 0.88;
  const cardX = (width - cardW) / 2;
  const cardH = Math.min(height * 0.7, width * 1.05);
  const cardY = (height - cardH) / 2;
  const btnW = fs * 6.5;
  const btnH = fs * 2.1;
  const btnX = cardX + cardW - btnW - width * 0.04;
  const btnY = cardY + cardH - btnH - width * 0.04;
  const travel = interpolate(frame, [typeEnd, clickAt - 2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
  const curX = interpolate(travel, [0, 1], [width * 0.92, btnX + btnW * 0.55]);
  const curY = interpolate(travel, [0, 1], [height * 0.95, btnY + btnH * 0.45]);
  const pressed = frame >= clickAt && frame < clickAt + 4;
  const ripple = interpolate(frame, [clickAt, clickAt + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: cardX,
          top: cardY,
          width: cardW,
          height: cardH,
          background: "#ffffff",
          borderRadius: width * 0.03,
          boxShadow: "0 30px 80px rgba(0,0,0,0.35)",
          border: luminance(bg) > 0.7 ? `${Math.max(2, width * 0.002)}px solid rgba(0,0,0,0.14)` : "none",
          overflow: "hidden",
          transform: `translateY(${(1 - cardIn) * 8}%) scale(${0.97 + 0.03 * cardIn})`,
          opacity: cardIn,
          fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: width * 0.012, padding: `${width * 0.025}px ${width * 0.035}px`, borderBottom: "1px solid #eee" }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <div key={c} style={{ width: width * 0.018, height: width * 0.018, borderRadius: "50%", background: c }} />
          ))}
          <div style={{ marginLeft: width * 0.02, fontSize: fs * 0.85, color: "#555", fontWeight: 600 }}>{ui.title}</div>
        </div>
        <div style={{ padding: width * 0.04, display: "flex", flexDirection: "column", gap: width * 0.022, opacity: showResult ? 1 - 0.85 * resultIn : 1 }}>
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
  const frame = useCurrentFrame();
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
  const transform = useMotion(shot.motion, frames);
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
  return <OffthreadVideo src={staticFile(shot.videoFile!)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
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
      case "split":
        body = <SplitScene {...sp} bg={bgColour(p, shot.background === "brand" ? "accent" : shot.background)} />;
        captionable = false;
        break;
    }
  }
  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: "hidden" }}>
      {body}
      {shot.anchorFile ? <AnchorWipe file={shot.anchorFile} p={p} frames={frames} bg={bgColour(p, "light")} /> : null}
      {captionable && shot.caption ? <Caption text={shot.caption} position={shot.captionPosition} p={p} bg={bg} scrim={shot.scrim} /> : null}
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{ p: CompositionProps }> = ({ p }) => {
  const { width } = useVideoConfig();
  const frame = useCurrentFrame();
  const bg = p.palette[0];
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  const s = snap(frame, -1, 6);
  const bar = useIn(6);
  return (
    <AbsoluteFill style={{ backgroundColor: bg, justifyContent: "center", padding: width * 0.08 }}>
      <div style={{ overflow: "hidden" }}>
        <div style={{ ...typeStyle(p, width * 0.12), color: ink, transform: `translateY(${(1 - s) * 105}%)` }}>{applyCase(p.endCard.headline, p.type.case)}</div>
      </div>
      <div style={{ height: width * 0.012, width: `${bar * 30}%`, background: accent, margin: `${width * 0.04}px 0` }} />
      {p.endCard.sub ? <div style={{ fontFamily: FONTS[p.type.family], fontSize: width * 0.045, color: ink, opacity: bar * 0.85 }}>{p.endCard.sub}</div> : null}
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
      {p.voice.map((v, i) => (
        <Sequence key={`vo-${i}`} from={Math.max(0, Math.round(v.startSec * p.fps))} durationInFrames={Math.ceil((v.durationSec + 0.5) * p.fps)}>
          <Audio src={staticFile(v.file)} volume={1} />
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
