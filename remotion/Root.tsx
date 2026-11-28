import React from "react";
import { Composition } from "remotion";
import type { CompositionProps } from "../src/types.js";
import { Main, totalFrames } from "./Main.js";
import { Sheet, type SheetProps } from "./Sheet.js";

const defaults: CompositionProps = {
  width: 1080,
  height: 1920,
  fps: 30,
  brandName: "Preview",
  palette: ["#111111", "#ff5a1f", "#f2f0eb"],
  type: { family: "grotesk", case: "upper", weight: 800 },
  shots: [
    {
      id: "s1",
      kind: "type",
      lines: ["type-only", "preview"],
      background: "brand",
      durationSec: 2,
      purpose: "preview",
      imagePrompt: "",
      motion: "push-in",
      caption: "type-only preview",
      captionPosition: "center",
      imageFile: null,
      videoFile: null,
    },
  ],
  endCard: { headline: "Preview", sub: "end card" },
  endCardSec: 2,
  music: null,
  voice: [],
  beat: null,
  revealSec: null,
  style: null,
  voiceRate: 1,
};

export const Root: React.FC = () => (
  <>
  <Composition
    id="Sheet"
    component={Sheet}
    defaultProps={{ files: [], labels: [], cols: 6, cellW: 300, cellH: 170, title: "" } as SheetProps}
    fps={30}
    width={1920}
    height={1080}
    durationInFrames={1}
    calculateMetadata={({ props }) => {
      const rows = Math.ceil(props.files.length / props.cols);
      return { width: props.cols * (props.cellW + 6) + 24, height: rows * (props.cellH + 6) + 60 };
    }}
  />
  <Composition
    id="Main"
    component={Main}
    defaultProps={defaults}
    fps={30}
    width={1080}
    height={1920}
    durationInFrames={totalFrames(defaults)}
    calculateMetadata={({ props }) => ({
      width: props.width,
      height: props.height,
      fps: props.fps,
      durationInFrames: totalFrames(props),
    })}
  />
  </>
);
