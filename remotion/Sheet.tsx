import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";

export interface SheetProps {
  [key: string]: unknown;
  files: string[];
  labels: string[];
  cols: number;
  cellW: number;
  cellH: number;
  title: string;
}

/** QA contact sheet: a labelled grid of frames sampled from a rendered film. */
export const Sheet: React.FC<SheetProps> = ({ files, labels, cols, cellW, cellH, title }) => (
  <AbsoluteFill style={{ background: "#111", fontFamily: "Menlo, monospace", color: "#fff" }}>
    <div style={{ fontSize: 22, padding: "10px 12px" }}>{title}</div>
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, ${cellW}px)`, gap: 6, padding: "0 12px" }}>
      {files.map((f, i) => (
        <div key={f} style={{ position: "relative", width: cellW, height: cellH, background: "#222" }}>
          <Img src={staticFile(f)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          <div style={{ position: "absolute", left: 0, top: 0, background: "rgba(0,0,0,0.75)", fontSize: 14, padding: "2px 5px" }}>{labels[i]}</div>
        </div>
      ))}
    </div>
  </AbsoluteFill>
);
