import assert from "node:assert/strict";
import { test } from "node:test";
import type { Concept, ConceptScore } from "./contracts.js";
import { sampleWinner } from "./concepts/index.js";
import { pickStyle } from "./style.js";

test("the same format gets many different looks across seeds, and avoids the last look", () => {
  const ids = new Set<string>();
  for (let seed = 0; seed < 30; seed++) ids.add(pickStyle("micro-story", seed).id);
  assert.ok(ids.size >= 8, `expected varied looks, got ${ids.size}: ${[...ids].join(" | ")}`);

  for (let seed = 0; seed < 30; seed++) {
    const first = pickStyle("micro-story", seed);
    const base = first.id.split("+")[0];
    const next = pickStyle("micro-story", seed, [`micro-story/${first.id}`]);
    assert.notEqual(next.id.split("+")[0], base, "a brief's next run uses the other variant");
  }
});

const concept = (id: string, archetype: Concept["archetype"]) => ({ id, archetype }) as Concept;
const score = (conceptId: string, total: number) => ({ conceptId, total, hook: 0, specificity: 0, surprise: 0, feasibility: 0, briefFit: 5, notes: "" }) as ConceptScore;

test("winner is drawn from the near-top pool, never a weak pitch, and repeats are penalised", () => {
  const candidates = [concept("a", "macro-product-cinema"), concept("b", "music-video"), concept("c", "ui-demo"), concept("d", "lofi-ugc")];
  const eligible = [score("a", 40), score("b", 38), score("c", 37), score("d", 28)];
  const winners = new Set<string>();
  for (let seed = 0; seed < 60; seed++) {
    const { winner } = sampleWinner(eligible, candidates, [], seed);
    assert.notEqual(winner.conceptId, "d", "a pitch 12 points behind never wins");
    winners.add(winner.conceptId);
  }
  assert.ok(winners.size >= 2, "more than one strong pitch gets picked across seeds");

  // If this brief just ran macro-product-cinema twice, "a" (40−4=36) should rarely beat "b" (38).
  const history = [
    { runId: "1", archetype: "macro-product-cinema" as const, title: "x" },
    { runId: "2", archetype: "macro-product-cinema" as const, title: "y" },
  ];
  let aWins = 0;
  for (let seed = 0; seed < 60; seed++) if (sampleWinner(eligible, candidates, history, seed).winner.conceptId === "a") aWins++;
  assert.ok(aWins < 20, `repeat format should be demoted (won ${aWins}/60)`);
});
