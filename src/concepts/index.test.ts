import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, mock, test, type TestContext } from "node:test";
import type { ConceptStageInput, TraceToolCall } from "../contracts.js";
import { ledger, resetLedger } from "../cost.js";
import { MODELS } from "../models.js";
import { brandTestPrompt } from "./brand-test.js";
import { drawBranches, formatChecks, formats, routeFormats, type Branch } from "./directions.js";
import { selectConcept } from "./index.js";
import { parsePitch, pickPitchReference, pitchPrompt } from "./pitch.js";

let mockRequest: (init?: RequestInit) => Response | Promise<Response> = () => {
  throw new Error("Unexpected network call in concept tests");
};

before(() => {
  // The shared Anthropic client caches its fetch implementation once.
  mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => mockRequest(init));
});
after(() => mock.restoreAll());

function fixture(budget: ConceptStageInput["budget"] = "standard") {
  const steps: { name: string; calls: TraceToolCall[] }[] = [];
  const input: ConceptStageInput = {
    brief: {
      path: "briefs/04-granola.md",
      slug: "04-granola",
      name: "Granola",
      url: null,
      description: "An AI notepad that turns meeting notes into structured summaries.",
      raw: "# Granola\n\nAn AI notepad for back-to-back meetings.",
    },
    research: {
      facts: ["Captures audio from the user's device", "Expands jotted notes into structured summaries"],
      visualDetails: [],
      brandVoice: [],
      palette: [],
      referenceImages: [],
      audience: "People in back-to-back meetings",
      degraded: true,
    },
    seed: 42,
    budget,
    history: [],
    workDir: "",
    tracer: {
      async step(name, _info, run) {
        const calls: TraceToolCall[] = [];
        steps.push({ name, calls });
        return run({ toolCall: (call) => calls.push(call) });
      },
    },
  };
  return { input, steps };
}

function setKey(t: TestContext, value?: string) {
  const previous = process.env.ANTHROPIC_API_KEY;
  if (value === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = value;
  t.after(() => {
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  });
}

function bodyOf(init: RequestInit | undefined) {
  const body = JSON.parse(String(init?.body));
  const content = body.messages[0].content;
  const part = content.find(({ type }: { type: string }) => type === "text");
  return { body, content, prompt: JSON.parse(part.text.split("\n\nRespond with one JSON object", 1)[0]) };
}

function modelResponse(value: unknown) {
  const events = [
    { type: "message_start", message: {
      id: "msg_concept_test", type: "message", role: "assistant", model: MODELS.llm, content: [],
      stop_reason: null, stop_sequence: null, usage: { input_tokens: 200, output_tokens: 0 },
    } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(value) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 80 } },
    { type: "message_stop" },
  ];
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

function examplePitch(branch: Branch) {
  return {
    sourceBrief: branch.genre ? "Stage the brief as a tiny rehearsal." : "",
    categoryLabels: ["meeting notepad", "note-taking app"],
    archetype: branch.archetype ?? "ui-demo",
    title: branch.id,
    logline: "A note turns a muddled handover into a clear action.",
    hook: "0–2s: A single word on an otherwise empty note, with overlapping voices.",
    beats: ["A meeting trails off.", "A rough note resolves into an action.", "One task sits alone on screen."],
    visualLanguage: "Locked frame and typeset copy over a flat background.",
    audio: { voiceover: false, music: "None", sfx: "Dry keyboard tap." },
    onScreenText: ["Thursday?", "Priya sends the deck on Thursday."],
    factNumbers: [1, 2],
    durationSec: 15,
    aspectRatio: "9:16",
  };
}

test("a seed replays distinct genre, format and constraint draws", () => {
  const { input } = fixture();
  const first = drawBranches(input);
  assert.equal(first.length, 4);
  assert.ok(first.every((branch) => branch.id.startsWith("seeded-")), "no free-choice original branch");
  assert.deepEqual(drawBranches(input), first);
  assert.notDeepEqual(drawBranches({ ...input, seed: 43 }), first);
  for (const key of ["archetype", "genre", "constraint"] as const) {
    assert.equal(new Set(first.map((branch) => branch[key])).size, 4);
  }
  assert.equal(first.filter(({ antiBrief }) => antiBrief).length, 1);
  assert.equal(first[0].actionLed, true);
  assert.ok(first[0].archetype !== "macro-product-cinema" && first[0].archetype !== "lofi-ugc");
  assert.equal(first.find(({ antiBrief }) => antiBrief)?.antiBrief?.trope, null);
  input.research.overusedTropes = ["Calendar montage"];
  assert.equal(drawBranches(input).find(({ antiBrief }) => antiBrief)?.antiBrief?.trope, "Calendar montage");
});

test("format routing cites brief evidence while preserving format variety", () => {
  const { input } = fixture();
  const route = routeFormats(input);
  assert.deepEqual(route, {
    id: "software", preferred: ["ui-demo", "screen-record", "micro-story"], cues: ["ai notepad"],
    assets: { count: 0, uiIndexes: [], collageIndexes: [] },
  });
  const runs = Array.from({ length: 256 }, (_, seed) => drawBranches({ ...input, seed }));
  const draws = runs.map((branches) => branches[0].archetype);
  assert.equal(new Set(runs.flatMap((branches) => branches.map(({ archetype }) => archetype))).size, Object.keys(formats).length);
  const preferredCount = draws.filter((archetype) => archetype && route.preferred.includes(archetype)).length;
  assert.ok(preferredCount > draws.length / 2);
  input.research.references = [
    { path: "style.png", kind: "ui", description: "Reference-only screen", onScreen: false },
    { path: "notes.png", kind: "ui", description: "Approved screenshot", onScreen: true },
    { path: "product.png", kind: "product", description: "Approved product shot", onScreen: true },
  ];
  assert.deepEqual(routeFormats(input).assets, { count: 2, uiIndexes: [1], collageIndexes: [2] });
  const withScreenshot = Array.from({ length: 256 }, (_, seed) => drawBranches({ ...input, seed })[0].archetype);
  assert.ok(withScreenshot.filter((format) => format === "ui-demo").length > draws.filter((format) => format === "ui-demo").length);
});

test("the production contract accepts 12–25 seconds and rejects voiceover reliance", () => {
  const { input } = fixture();
  const [branch] = drawBranches(input);
  const pitch = examplePitch(branch);
  const facts = input.research.facts;
  for (const durationSec of [12, 25]) {
    assert.equal(parsePitch({ ...pitch, durationSec }, branch, facts).concept.durationSec, durationSec);
  }
  for (const durationSec of [11, 26]) {
    assert.throws(() => parsePitch({ ...pitch, durationSec }, branch, facts), /breaks the assigned format/);
  }
  assert.throws(() => parsePitch({ ...pitch, audio: { ...pitch.audio, voiceover: true } }, branch, facts),
    /breaks the assigned format/);
});

test("pitches overlap and one failed branch does not prevent selection", { timeout: 5000 }, async (t) => {
  const { input, steps } = fixture();
  setKey(t, "mock-key-for-tests");
  resetLedger();
  const directory = await mkdtemp(join(tmpdir(), "concept-reference-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const image = join(directory, "screen.png");
  await writeFile(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCy8AAAAASUVORK5CYII=", "base64"));
  input.research.references = [
    { path: join(directory, "missing.png"), kind: "product", description: "Stale catalogue entry", onScreen: false },
    { path: image, kind: "ui", description: "Actual app notes panel", onScreen: true },
  ];
  input.research.angles = ["The only thing typed was a question mark."];
  input.research.overusedTropes = ["Stacking calendars on screen"];
  let pending = 0;
  let peak = 0;
  let releasePitches!: () => void;
  const allPitchesArrived = new Promise<void>((resolve) => { releasePitches = resolve; });
  mockRequest = async (init) => {
    const { body, content, prompt } = bodyOf(init);
    assert.equal(body.model, MODELS.llm);
    assert.equal(body.output_config.effort, "low");
    if (prompt.branch) {
      assert.equal(content[0].type, "image");
      assert.equal(prompt.attachedReferenceIndex, 1);
      assert.deepEqual(prompt.references[1], { index: 1, kind: "ui", description: "Actual app notes panel", onScreen: true });
      assert.deepEqual(prompt.freshAngles, input.research.angles);
      assert.deepEqual(prompt.overusedTropes, input.research.overusedTropes);
      assert.equal(prompt.production.imageToVideoShots, 1);
      pending += 1;
      peak = Math.max(peak, pending);
      if (pending === 4) releasePitches();
      await allPitchesArrived;
      pending -= 1;
      if (prompt.branch.id === "seeded-3") return new Response(null, { status: 400 });
      const pitch = examplePitch(prompt.branch);
      if (prompt.branch.id === "seeded-1") {
        pitch.onScreenText.push("Unleash your potential", "Not just a notepad. It’s a movement.");
      }
      return modelResponse(pitch);
    }

    if (prompt.storyboards) {
      assert.equal(content.length, 1);
      assert.deepEqual(Object.keys(prompt), ["storyboards"]);
      assert.deepEqual(prompt.storyboards.map(({ id }: { id: string }) => id), ["A", "B", "C"]);
      return modelResponse({ reviews: ["A", "B", "C"].map((conceptId) => ({
        conceptId,
        verdict: conceptId === "A" ? "unclear" : "clear",
        advertisedThing: "Meeting notepad",
        evidence: "A rough note becomes an action after the call.",
      })) });
    }

    assert.equal(prompt.originalBrief, input.brief.raw);
    assert.deepEqual(prompt.candidates.map(({ id }: { id: string }) => id), ["A", "B", "C"]);
    assert.ok(prompt.candidates.every((c: { sourceBrief?: string }) => !c.sourceBrief));
    // Each candidate carries its own format's check (the first is a seeded draw, not a fixed format).
    assert.ok(prompt.candidates.every((c: { formatCheck: string }) => Object.values(formatChecks).includes(c.formatCheck)));
    assert.deepEqual(prompt.overusedTropes, input.research.overusedTropes);
    const reviews = ["A", "B", "C"].map((conceptId, index) => ({
      conceptId,
      hook: [10, 6, 8][index],
      specificity: [10, 6, 8][index],
      surprise: [10, 6, 8][index],
      feasibility: [10, 6, 8][index],
      briefFit: [10, 6, 2][index],
      visualProgression: true,
      swipeAtSec: conceptId === "A" ? 1.4 : null,
      swipeReason: conceptId === "A" ? "The opening has no change." : "A specific detail pulls focus.",
      notes: "The last beat resolves the handover.",
    }));
    return modelResponse({ reviews });
  };

  const result = await selectConcept(input);
  assert.equal(peak, 4);
  // Winner is a seeded draw among near-top eligible pitches; the brand-unclear pitch (seeded-1) never wins.
  assert.notEqual(result.chosen.id, "seeded-1");
  assert.ok(result.candidates.some(({ id }) => id === result.chosen.id));
  assert.equal(result.candidates.length, 3);
  // seeded-1 carries the injected stock copy: it must be penalised and flagged, whatever its anonymised slot.
  const s1 = result.scores.find(({ conceptId }) => conceptId === "seeded-1");
  assert.ok(s1);
  assert.match(s1.notes, /Cliché penalty: -4.*not-just construction/);
  assert.ok(result.scores.every(({ total }) => Number.isFinite(total)));
  assert.equal(steps.filter(({ name }) => name === "concept-pitch").length, 4);
  assert.equal(steps.filter(({ name }) => name === "concept-critic").length, 1);
  assert.equal(steps.filter(({ name }) => name === "concept-redacted-brand-test").length, 1);
  const costs = ledger().entries;
  assert.equal(costs.length, 5);
  assert.ok(costs.some(({ step, usd }) => step === "concept-critic" && usd > 0));
  assert.ok(costs.every(({ model }) => model === MODELS.llm));
  assert.doesNotMatch(JSON.stringify(steps), /mock-key-for-tests/);
});

test("draft uses the reference catalogue without attachments or motion", async () => {
  const { input } = fixture("draft");
  const branches = drawBranches(input);
  assert.equal(branches.length, 2);
  assert.equal(await pickPitchReference(input), undefined);
  const prompt = JSON.parse(pitchPrompt(input, branches[0], input.research.facts));
  assert.equal(prompt.production.imageToVideoShots, 0);
  assert.equal(prompt.production.generatedShotsArePlaceholders, true);
  assert.deepEqual(prompt.references, []);
});

test("the blind brand test redacts model codes and brand variants while keeping product behaviour", async (t) => {
  const { input } = fixture("fast");
  setKey(t);
  const { chosen } = await selectConcept(input);
  const brief = { ...input.brief, name: "Teenage Engineering EP-133 K.O. II", url: "https://teenage.engineering/products/ep-133" };
  const prompt = brandTestPrompt(brief, [{ ...chosen,
    hook: "A sound is recorded on the EP–133 and the KO II repeats it on a pad.",
    beats: ["The Teenage Engineering sampler is shown.", "The pad triggers a sample."],
    onScreenText: [brief.name, "teenage.engineering", "A giveaway caption"],
    sourceBrief: "Do not send the source brief.",
  }], ["sampler"]);
  assert.doesNotMatch(prompt, /Teenage Engineering|EP[–-]133|KO II|teenage\.engineering|source brief|sampler|giveaway caption/i);
  assert.match(prompt, /triggers a sample/);
  assert.match(prompt, /\[BRAND\]/);
});

test("a successful blind judge can eliminate every generic pitch", async (t) => {
  const { input } = fixture("fast");
  setKey(t, "mock-key-for-tests");
  mockRequest = (init) => {
    const { prompt } = bodyOf(init);
    if (prompt.branch) return modelResponse(examplePitch(prompt.branch));
    if (prompt.storyboards) return modelResponse({ reviews: ["A", "B"].map((conceptId) => ({
      conceptId, verdict: "unclear", advertisedThing: "Unclear", evidence: "The scene has no specific action.",
    })) });
    return modelResponse({ reviews: ["A", "B"].map((conceptId) => ({
      conceptId, hook: 8, specificity: 8, surprise: 8, feasibility: 8, briefFit: 8, visualProgression: true,
      swipeAtSec: null, swipeReason: "The opening is clean.", notes: "A tight ending.",
    })) });
  };
  const result = await selectConcept(input);
  assert.equal(result.chosen.id, "fallback");
  assert.match(result.rationale, /blind visual test/);
});

test("the critic excludes static zoom-only pitches even when their scores are higher", async (t) => {
  const { input } = fixture("fast");
  setKey(t, "mock-key-for-tests");
  mockRequest = (init) => {
    const { prompt } = bodyOf(init);
    if (prompt.branch) return modelResponse(examplePitch(prompt.branch));
    if (prompt.storyboards) return modelResponse({ reviews: ["A", "B"].map((conceptId) => ({
      conceptId, verdict: "clear", advertisedThing: "Meeting notes app", evidence: "A note turns into a task.",
    })) });
    return modelResponse({ reviews: ["A", "B"].map((conceptId, index) => ({
      conceptId, hook: 9 - index, specificity: 8, surprise: 8, feasibility: 8, briefFit: 8,
      visualProgression: index === 1, swipeAtSec: null, swipeReason: "Clear framing.", notes: "Readable payoff.",
    })) });
  };
  const result = await selectConcept(input);
  assert.ok(result.scores[0].total > result.scores[1].total);
  assert.equal(result.chosen.id, "seeded-2");
});

test("fast budget uses two pitches and retains a candidate if the critic fails", async (t) => {
  const { input, steps } = fixture("fast");
  setKey(t, "mock-key-for-tests");
  mockRequest = (init) => {
    const { prompt } = bodyOf(init);
    return prompt.branch
      ? modelResponse(examplePitch(prompt.branch))
      : new Response(null, { status: 400 });
  };

  const result = await selectConcept(input);
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.some(({ id }) => id === result.chosen.id));
  assert.match(result.rationale, /Provisional ranking/);
  assert.ok(steps.some(({ name }) => name === "concept-critic-fallback"));
});

test("the offline fallback carries through supplied product facts", async (t) => {
  const { input } = fixture();
  setKey(t);
  const result = await selectConcept(input);
  assert.equal(result.chosen.id, "fallback");
  assert.equal(result.chosen.archetype, "kinetic-typography");
  assert.deepEqual(result.chosen.factsUsed, input.research.facts);
  assert.deepEqual(result.chosen.onScreenText, ["Granola"]);
  assert.match(result.rationale, /ANTHROPIC_API_KEY/);
});
