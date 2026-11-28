import assert from "node:assert/strict";
import { test } from "node:test";
import type { RenderedShot } from "../types.js";
import { selectVoiceTake, wordBudget, type VoiceTake } from "./voice-copy.js";

const shots: RenderedShot[] = ["s1", "s2"].map((id) => ({
  id, kind: "gen", durationSec: 3, purpose: "A tiny accident changes the rhythm.",
  motion: "static", caption: id === "s1" ? "The kitchen loop." : null, captionPosition: "bottom",
  background: "brand", imageFile: null, videoFile: null,
}));

function take(lines: VoiceTake["lines"]): VoiceTake {
  return { pointOfView: "A musician hears something worth keeping", voiceDirection: "Dry and conversational", lines };
}

test("an alternate spoken take replaces cliché or duplicated copy", () => {
  const preferred = take([
    { shotId: "s1", text: "The kitchen loop!" },
    { shotId: "s2", text: "Unlock your creative potential." },
  ]);
  const alternate = take([
    { shotId: "s2", text: "Actually, keep that bit." },
    { shotId: "s1", text: "That was the spoon." },
  ]);
  const result = selectVoiceTake([preferred, alternate], 0, shots);
  assert.equal(result.chosenIndex, 1);
  assert.deepEqual(result.take?.lines.map(({ shotId }) => shotId), ["s1", "s2"]);
  assert.deepEqual(result.rejections[0].reasons, ["s1: repeats visible copy", "s2: stock ad phrasing"]);
});

test("takes cannot exceed shot time, repeat a shot or include non-spoken tags", () => {
  assert.equal(wordBudget(shots[0]), 6);
  const result = selectVoiceTake([
    take([{ shotId: "s1", text: "There are seven words here to say." }]),
    take([{ shotId: "s1", text: "[laughs] Try that again." }, { shotId: "s1", text: "Keep that." }]),
  ], 0, shots);
  assert.equal(result.take, null);
  assert.match(result.rejections[0].reasons[0], /6-word budget/);
  assert.match(result.rejections[1].reasons.join(" "), /performance tag.*duplicate shot/);
});
