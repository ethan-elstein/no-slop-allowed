import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fallbackPitch } from "../concepts/pitch.js";
import type { Concept, Research, Tracer } from "../contracts.js";
import type { Shot, ShotList } from "../types.js";
import { frameJudgePrompt, makeAssets } from "./assets.js";
import { markContinuousOpening } from "./shotlist.js";

function shot(id: string, kind: Shot["kind"] = "gen", durationSec = 2): Shot {
  return {
    id, kind, durationSec, purpose: "A token drops into an open palm.",
    motion: "static", caption: null, captionPosition: "bottom", background: "brand",
  };
}

const concept: Concept = {
  id: "take", archetype: "one-take", title: "A token changes hands",
  hook: "A barcode gets scanned.", logline: "A runner gets a result.", beats: [],
  visualLanguage: "Overhead", audio: { voiceover: false, music: "none" },
  onScreenText: ["Token in hand", "Now it counts"], factsUsed: [], durationSec: 12, aspectRatio: "9:16",
};

test("an interior generated frame is judged on its own action, not the film hook", () => {
  const s = { ...shot("s3"), imagePrompt: "Gloved hand and finish-position token." };
  const ref = [{ kind: "in-use" as const, description: "Volunteer wearing an orange shirt." }];
  const interior = frameJudgePrompt(s, concept.hook, false, ref);
  assert.match(interior, /interior shot/);
  assert.match(interior, /token drops into an open palm/);
  assert.match(interior, /incidental shirt/);
  assert.doesNotMatch(interior, /barcode gets scanned/);
  assert.match(frameJudgePrompt(s, concept.hook, true, ref), /Opening hook: A barcode gets scanned/);
});

test("one-take planning keeps an authored cutaway at the payoff within the motion limit", () => {
  const shots = [shot("s1", "gen", 3), shot("s2", "ui", 3), shot("s3", "gen", 3), shot("s4", "photo", 2)];
  shots[3].beat = "payoff";
  markContinuousOpening(shots);
  assert.deepEqual(shots.map((s) => !!s.continues), [false, true, false, false]);
  assert.equal(shots[1].kind, "ui");
  assert.equal(shots[3].kind, "photo");

  shots[2].durationSec = 1;
  shots[2].beat = "reveal";
  markContinuousOpening(shots);
  assert.equal(shots[2].continues, undefined);
});

test("a fallback opens on the audience use case before supporting history", () => {
  const description = "A folding bicycle for trips across town. Encourage commuters to book a test ride.";
  const facts = ["Handmade in London since 1975", "The frame folds for storage"];
  const brief = { path: "brief.md", slug: "bike", name: "Folding bicycle", raw: description, description, url: null };
  const research: Research = { facts, visualDetails: [], brandVoice: [], palette: [], audience: "", referenceImages: [], degraded: false };
  const tracer: Tracer = { async step(_name, _info, fn) { return fn({ toolCall() {} }); } };
  const pitch = fallbackPitch({ brief, research, seed: 1, history: [], budget: "draft", workDir: "", tracer }, facts);
  assert.match(pitch.hook, /trips across town/);
  assert.doesNotMatch(pitch.hook, /1975/);
  assert.ok(pitch.beats.some((beat) => beat.includes("requested next action")));
});

test("draft take fallbacks advance the edit and never display a reference-only image", async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), "nsa-asset-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const forbidden = join(workDir, "guide.jpg");
  const allowed = join(workDir, "product.jpg");
  await Promise.all([writeFile(forbidden, "reference only"), writeFile(allowed, "approved")]);
  const research: Research = {
    facts: [], visualDetails: [], brandVoice: [], palette: [], audience: "", referenceImages: [], degraded: false,
    references: [
      { path: forbidden, kind: "product", description: "Reference only", onScreen: false },
      { path: allowed, kind: "product", description: "Approved", onScreen: true },
    ],
  };
  const list: ShotList = {
    shots: [
      { ...shot("s1"), refIndexes: [0, 1] },
      { ...shot("s2"), continues: true, refIndexes: [0], lines: ["The token lands"] },
      { ...shot("s3", "grid"), refIndexes: [0, 1, 1] },
    ],
    endCard: { headline: "parkrun", sub: null },
    type: { family: "grotesk", case: "sentence", weight: 800 }, styleSuffix: "",
  };
  const tracer: Tracer = { async step(_name, _info, fn) { return fn({ toolCall() {} }); } };
  const { shots } = await makeAssets(list, concept, research, "draft", 42, workDir, tracer, []);
  assert.equal(shots[0].imageFile, join("refs", "product.jpg"));
  assert.equal(shots[1].kind, "overlay");
  assert.deepEqual(shots[1].lines, ["The token lands"]);
  assert.equal(shots[1].motion, "static");
  assert.equal(shots[2].kind, "photo");
  assert.equal(await readFile(join(workDir, shots[2].imageFile!), "utf8"), "approved");
});
