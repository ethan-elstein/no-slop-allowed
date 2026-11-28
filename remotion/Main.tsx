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
import type { Bg, CompositionProps, Motion, RenderedShot } from "../src/types.js";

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

/** Picks real colours for a background role from the brand palette. */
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

// ---------- overlays ----------

const Caption: React.FC<{ text: string; position: RenderedShot["captionPosition"]; p: CompositionProps; bg: string }> = ({
  text,
  position,
  p,
  bg,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const words = applyCase(text, p.type.case).split(/\s+/);
  const chip = accentOn(p, bg);
  // Smaller chips hugging the edge, so captions cover as little of the image as possible.
  const size = 0.052 * Math.min(width, height * 0.75);
  const justify = position === "top" ? "flex-start" : position === "center" ? "center" : "flex-end";
  return (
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
  );
};

// ---------- scenes ----------

const PhotoScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, frames, bg }) => {
  const transform = useMotion(shot.motion, frames);
  const { width } = useVideoConfig();
  if (!shot.imageFile) return null;
  if (shot.fit === "contain") {
    return (
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: width * 0.08 }}>
        <Img
          src={staticFile(shot.imageFile)}
          style={{ maxWidth: "100%", maxHeight: "70%", objectFit: "contain", transform, filter: "drop-shadow(0 30px 40px rgba(0,0,0,0.35))" }}
        />
      </AbsoluteFill>
    );
  }
  return <Img src={staticFile(shot.imageFile)} style={{ width: "100%", height: "100%", objectFit: "cover", transform }} />;
};

/** Animatic card for a generated shot that draft mode didn't pay for. */
const PlaceholderScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, frames, bg }) => {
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
          <div style={{ opacity: 0.6, marginBottom: width * 0.015 }}>AI SHOT · {shot.motion} · {shot.durationSec}s</div>
          {shot.imagePrompt}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const TypeScene: React.FC<{ shot: RenderedShot; p: CompositionProps; bg: string }> = ({ shot, p, bg }) => {
  const { width } = useVideoConfig();
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const lines = (shot.lines?.length ? shot.lines : [shot.caption ?? p.brandName]).map((l) => applyCase(l, p.type.case));
  const { height } = useVideoConfig();
  const longest = Math.max(...lines.map((l) => l.length), 4);
  const size = Math.min(width * 0.2, (width * 0.86) / (longest * 0.55), (height * 0.8) / (lines.length * 0.98));
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  return (
    <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.07 }}>
      {lines.map((l, i) => {
        // +4 so the first line is already partly in on frame 0 (no blank first frame on a hard cut)
        const s = spring({ frame: frame + 4 - i * 5, fps, config: { damping: 18, mass: 0.5 } });
        return (
          <div
            key={i}
            style={{
              ...typeStyle(p, size),
              color: i % 2 === 1 ? accent : ink,
              transform: `translateX(${(1 - s) * -30}%)`,
              opacity: Math.min(1, s * 1.5),
              whiteSpace: "nowrap",
            }}
          >
            {l}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

const StatScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, frames, bg }) => {
  const { width } = useVideoConfig();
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
  const { height } = useVideoConfig();
  const finalLen = Math.max(value.length, 3);
  const size = Math.min(height * 0.42, (width * 0.84) / (finalLen * 0.58));
  return (
    <AbsoluteFill style={{ justifyContent: "center", padding: width * 0.08 }}>
      <div style={{ ...typeStyle(p, size), color: accent, whiteSpace: "nowrap" }}>{shown}</div>
      <div style={{ ...typeStyle(p, width * 0.07), color: ink, opacity: labelIn, marginTop: width * 0.03 }}>
        {applyCase(shot.stat?.label ?? "", p.type.case)}
      </div>
    </AbsoluteFill>
  );
};

const UiScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, frames, bg }) => {
  const { width, fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const ui = shot.ui ?? { style: "notes" as const, title: p.brandName, items: [] };
  const accent = accentOn(p, bg);
  const cardIn = useIn(0);
  const per = Math.max(6, Math.floor((frames * 0.75) / Math.max(1, ui.items.length)));
  const fs = width * 0.036;
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: width * 0.06 }}>
      <div
        style={{
          width: "100%",
          background: "#ffffff",
          borderRadius: width * 0.03,
          boxShadow: "0 30px 80px rgba(0,0,0,0.35)",
          border: luminance(bg) > 0.7 ? `${Math.max(2, width * 0.002)}px solid rgba(0,0,0,0.14)` : "none",
          overflow: "hidden",
          transform: `translateY(${(1 - cardIn) * 10}%) scale(${0.96 + 0.04 * cardIn})`,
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
        <div style={{ padding: width * 0.04, display: "flex", flexDirection: "column", gap: width * 0.022, minHeight: width * 0.6 }}>
          {ui.items.map((item, i) => {
            const start = 8 + i * per;
            const chars = Math.floor(interpolate(frame, [start, start + per * 0.8], [0, item.length], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
            if (frame < start) return null;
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
          <div style={{ width: fs * 0.08, height: fs * 1.1, background: accent, opacity: Math.floor(frame / (fps / 2)) % 2 ? 0 : 1 }} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

const GridScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, bg }) => {
  const { width, height, fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const files = shot.imageFiles?.length ? shot.imageFiles : [];
  const n = files.length >= 6 ? 9 : 4;
  const cols = Math.sqrt(n);
  const tiles = Array.from({ length: n }, (_, i) => files[i % Math.max(1, files.length)] ?? null);
  const gap = width * 0.015;
  return (
    <AbsoluteFill style={{ padding: gap, display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${cols}, 1fr)`, gap }}>
      {tiles.map((f, i) => {
        const s = spring({ frame: frame - i * 3, fps, config: { damping: 14, mass: 0.4 } });
        return (
          <div key={i} style={{ overflow: "hidden", background: p.palette[i % p.palette.length], transform: `scale(${s})`, borderRadius: width * 0.01 }}>
            {f ? <Img src={staticFile(f)} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : null}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

const SplitScene: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number; bg: string }> = ({ shot, p, frames, bg }) => {
  const { width, height } = useVideoConfig();
  const transform = useMotion(shot.motion, frames);
  const wipe = useIn(0);
  const portrait = height >= width;
  return (
    <AbsoluteFill style={{ flexDirection: portrait ? "column" : "row" }}>
      <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
        {shot.imageFile ? <Img src={staticFile(shot.imageFile)} style={{ width: "100%", height: "100%", objectFit: shot.fit ?? "cover", transform }} /> : null}
      </div>
      <div style={{ flex: 1, position: "relative", background: bg, clipPath: portrait ? `inset(${(1 - wipe) * 100}% 0 0 0)` : `inset(0 0 0 ${(1 - wipe) * 100}%)` }}>
        <TypeScene shot={shot} p={p} bg={bg} />
      </div>
    </AbsoluteFill>
  );
};

const ShotView: React.FC<{ shot: RenderedShot; p: CompositionProps; frames: number }> = ({ shot, p, frames }) => {
  const bg = bgColour(p, shot.background);
  let body: React.ReactNode = null;
  let captionable = true;
  if (shot.videoFile) {
    body = <OffthreadVideo src={staticFile(shot.videoFile)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
  } else if (shot.placeholder) {
    body = <PlaceholderScene shot={shot} p={p} frames={frames} bg={bg} />;
  } else {
    switch (shot.kind) {
      case "gen":
      case "photo":
        body = shot.imageFile ? <PhotoScene shot={shot} p={p} frames={frames} bg={bg} /> : <TypeScene shot={shot} p={p} bg={bg} />;
        captionable = !!shot.imageFile;
        break;
      case "type":
        body = <TypeScene shot={shot} p={p} bg={bg} />;
        captionable = false;
        break;
      case "stat":
        body = <StatScene shot={shot} p={p} frames={frames} bg={bg} />;
        captionable = false;
        break;
      case "ui":
        body = <UiScene shot={shot} p={p} frames={frames} bg={bg} />;
        break;
      case "grid":
        body = <GridScene shot={shot} p={p} frames={frames} bg={bg} />;
        break;
      case "split":
        body = <SplitScene shot={shot} p={p} frames={frames} bg={bgColour(p, shot.background === "brand" ? "accent" : shot.background)} />;
        captionable = false;
        break;
    }
  }
  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: "hidden" }}>
      {body}
      {captionable && shot.caption ? <Caption text={shot.caption} position={shot.captionPosition} p={p} bg={bg} /> : null}
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{ p: CompositionProps }> = ({ p }) => {
  const { width } = useVideoConfig();
  const bg = p.palette[0];
  const ink = inkOn(bg);
  const accent = accentOn(p, bg);
  const s = useIn(0);
  const bar = useIn(6);
  return (
    <AbsoluteFill style={{ backgroundColor: bg, justifyContent: "center", padding: width * 0.08 }}>
      <div style={{ ...typeStyle(p, width * 0.12), color: ink, transform: `translateY(${(1 - s) * 30}px)`, opacity: s }}>
        {applyCase(p.endCard.headline, p.type.case)}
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
      {p.voice.map((v, i) => (
        <Sequence key={`vo-${i}`} from={Math.round(v.startSec * p.fps)} durationInFrames={Math.ceil((v.durationSec + 0.5) * p.fps)}>
          <Audio src={staticFile(v.file)} volume={1} />
        </Sequence>
      ))}
      {p.music ? <Audio src={staticFile(p.music.file)} volume={(f) => musicVolume(f, p)} /> : null}
    </AbsoluteFill>
  );
};

/** Music sits at 0.40, ducks to 0.12 under each voice line (with ~0.25s ramps), fades in and out. */
function musicVolume(frame: number, p: CompositionProps): number {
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
  const fadeIn = interpolate(frame, [0, 6], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [total - fps * 1.2, total - 2], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (0.4 - 0.28 * duck) * fadeIn * fadeOut;
}
