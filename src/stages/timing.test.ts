import assert from "node:assert/strict";
import { test } from "node:test";
import type { RenderedShot } from "../types.js";
import { placeVoice } from "./audio.js";
import { snapToGrid } from "./beat.js";

const shot = (id: string, durationSec: number, beat?: RenderedShot["beat"]): RenderedShot => ({
  id,
  kind: "type",
  durationSec,
  purpose: "",
  motion: "static",
  caption: null,
  captionPosition: "bottom",
  background: "brand",
  imageFile: null,
  videoFile: null,
  ...(beat ? { beat } : {}),
});

test("snapToGrid lands every cut on a beat and respects minimum lengths", () => {
  const grid = { periodSec: 0.5, firstBeatSec: 0.1 };
  const { durations, moves } = snapToGrid([2.3, 1.1, 3.05], [0.8, 1.4, 0.8], grid);
  let t = 0;
  durations.forEach((d, i) => {
    t += d;
    const k = (t - grid.firstBeatSec) / grid.periodSec;
    assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `cut ${i + 1} at ${t} is on a beat`);
    assert.ok(d >= [0.8, 1.4, 0.8][i] - 1e-6, `shot ${i + 1} keeps its minimum`);
  });
  assert.equal(moves.length, 3);
});

test("placeVoice never overlaps lines and J-cuts onto the reveal only when there's room", () => {
  const shots = [shot("s1", 3, "hook"), shot("s2", 3), shot("s3", 3, "reveal")];
  const clips = [
    { shotId: "s1", file: "a.mp3", seconds: 1.5, text: "one" },
    { shotId: "s3", file: "c.mp3", seconds: 1.2, text: "three" },
  ];
  const voice = placeVoice(shots, clips);
  assert.equal(voice.length, 2);
  assert.equal(voice[1].jcut, true);
  assert.ok(Math.abs(voice[1].startSec - (6 - 0.35)) < 0.01, "reveal line starts 0.35s before its cut");
  assert.ok(voice[1].startSec >= voice[0].startSec + voice[0].durationSec + 0.15, "no overlap");

  // A long previous line leaves no room: no J-cut, still no overlap.
  const tight = placeVoice(shots, [{ ...clips[0], seconds: 5.6 }, clips[1]]);
  assert.equal(tight[1].jcut, undefined);
  assert.ok(tight[1].startSec >= tight[0].startSec + tight[0].durationSec + 0.15);
});
