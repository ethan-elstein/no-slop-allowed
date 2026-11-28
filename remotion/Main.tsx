import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  OffthreadVideo,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CompositionProps, Motion, RenderedShot } from "../src/types.js";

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

function applyCase(text: string, c: CompositionProps["type"]["case"]) {
  return c === "upper" ? text.toUpperCase() : c === "lower" ? text.toLowerCase() : text;
}

/** Ken Burns style move over the whole shot. */
function useMotion(motion: Motion, frames: number) {
  const f = useCurrentFrame();
  const t = interpolate(f, [0, frames], [0, 1], { extrapolateRight: "clamp" });
  const ease = 1 - (1 - t) ** 2;
  switch (motion) {
    case "push-in":
      return `scale(${1.04 + 0.12 * ease})`;
    case "pull-out":
      return `scale(${1.18 - 0.12 * ease})`;
    case "pan-left":
      return `scale(1.15) translateX(${4 - 8 * ease}%)`;
    case "pan-right":
      return `scale(1.15) translateX(${-4 + 8 * ease}%)`;
    case "rise":
      return `scale(1.15) translateY(${4 - 8 * ease}%)`;
    default:
      return "scale(1.04)";
  }
}

const Caption: React.FC<{ text: string; position: RenderedShot["captionPosition"]; p: CompositionProps; big?: boolean }> = ({
  text,
  position,
  p,
  big,
}) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const words = applyCase(text, p.type.case).split(/\s+/);
  const accent = p.palette[1] ?? p.palette[0];
  const size = (big ? 0.11 : 0.072) * width;
  const justify = position === "top" ? "flex-start" : position === "center" ? "center" : "flex-end";
  return (
    <AbsoluteFill style={{ justifyContent: justify, alignItems: "flex-start", padding: width * 0.07, paddingBottom: width * 0.16, paddingTop: width * 0.16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: size * 0.25, maxWidth: "92%" }}>
        {words.map((w, i) => {
          const s = spring({ frame: frame - 3 - i * 3, fps, config: { damping: 200, mass: 0.6 } });
          return (
            <span
              key={i}
              style={{
                fontFamily: FONTS[p.type.family],
                fontWeight: p.type.weight,
                fontSize: size,
                lineHeight: 1,
                letterSpacing: p.type.family === "mono" ? 0 : "-0.02em",
                color: big ? inkOn(p.palette[0]) : "#ffffff",
                background: big ? "transparent" : accent,
                padding: big ? 0 : `${size * 0.08}px ${size * 0.18}px`,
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
  );
};

const ShotView: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number }> = ({ shot, p, frames }) => {
  const transform = useMotion(shot.motion, frames);
  const typeOnly = !shot.imageFile && !shot.videoFile;
  return (
    <AbsoluteFill style={{ backgroundColor: p.palette[0], overflow: "hidden" }}>
      {shot.videoFile ? (
        <OffthreadVideo src={staticFile(shot.videoFile)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : shot.imageFile ? (
        <Img src={staticFile(shot.imageFile)} style={{ width: "100%", height: "100%", objectFit: "cover", transform }} />
      ) : null}
      {shot.caption || typeOnly ? (
        <Caption text={shot.caption ?? p.brandName} position={typeOnly ? "center" : shot.captionPosition} p={p} big={typeOnly} />
      ) : null}
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{ p: CompositionProps }> = ({ p }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const bg = p.palette[0];
  const ink = inkOn(bg);
  const accent = p.palette[1] ?? ink;
  const s = spring({ frame, fps, config: { damping: 200 } });
  const bar = spring({ frame: frame - 6, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ backgroundColor: bg, justifyContent: "center", padding: width * 0.08 }}>
      <div
        style={{
          fontFamily: FONTS[p.type.family],
          fontWeight: p.type.weight,
          fontSize: width * 0.12,
          lineHeight: 0.95,
          letterSpacing: "-0.03em",
          color: ink,
          transform: `translateY(${(1 - s) * 30}px)`,
          opacity: s,
        }}
      >
        {applyCase(p.endCard.headline, p.type.case)}
      </div>
      <div style={{ height: width * 0.012, width: `${bar * 30}%`, background: accent, margin: `${width * 0.04}px 0` }} />
      {p.endCard.sub ? (
        <div style={{ fontFamily: FONTS[p.type.family], fontSize: width * 0.045, color: ink, opacity: bar * 0.85 }}>{p.endCard.sub}</div>
      ) : null}
    </AbsoluteFill>
  );
};

export const Main: React.FC<CompositionProps> = (p) => {
  let from = 0;
  const seqs = p.shots.map((shot) => {
    const frames = Math.round(shot.durationSec * p.fps);
    const el = (
      <Sequence key={shot.id} from={from} durationInFrames={frames}>
        <ShotView shot={shot} p={p} frames={frames} />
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
      {p.musicFile ? <Audio src={staticFile(p.musicFile)} volume={0.6} /> : null}
      {p.voiceFile ? <Audio src={staticFile(p.voiceFile)} /> : null}
    </AbsoluteFill>
  );
};
