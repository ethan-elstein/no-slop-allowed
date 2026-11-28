import type { Concept, ConceptScore, ConceptStageInput, SelectConcept } from "../contracts.js";
import { applyBrandReviews, brandTestPrompt, brandTestSchema, brandTestSystem, parseBrandReviews } from "./brand-test.js";
import { criticPrompt, criticSchema, criticSystem, parseReviews, provisionalScore } from "./critic.js";
import { drawBranches, formatChecks, routeFormats } from "./directions.js";
import { ask } from "./model.js";
import { fallbackPitch, parsePitch, pickPitchReference, pitchPrompt, pitchSchema, pitchSystem, sourceFacts } from "./pitch.js";
import { rng } from "../util.js";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function selectFallback(input: ConceptStageInput, facts: string[], reason: string) {
  return input.tracer.step("concept-fallback", { inputs: { reason } }, async () => ({
    concept: fallbackPitch(input, facts),
    reason,
  }));
}

/**
 * Variety across runs of the same brief. Once a brief has history, the free
 * "original" pitch loses 3 points (it already had its turn at the obvious idea),
 * formats used in the last two runs lose 6, and the winner is drawn (seeded) from
 * pitches within 8 points of the best, weighted by score (temperature 3).
 * Measured before this: three EP-133 runs all picked the original micro-story pitch.
 */
export function sampleWinner(
  eligible: ConceptScore[],
  candidates: Concept[],
  history: ConceptStageInput["history"],
  seed: number,
) {
  const recent = new Set(history.slice(0, 2).map((h) => h.archetype));
  const adjusted = eligible.map((s) => {
    const arch = candidates.find((c) => c.id === s.conceptId)?.archetype;
    const repeat = arch && recent.has(arch) ? 6 : 0;
    const penalty = repeat;
    // Surprise counts double: the critic's total weights it like the other four criteria.
    return { s, arch, penalty, adj: s.total + (s.surprise ?? 0) - penalty };
  });
  const best = Math.max(...adjusted.map((a) => a.adj));
  const pool = adjusted.filter((a) => a.adj >= best - 8);
  const weights = pool.map((a) => Math.exp((a.adj - best) / 3));
  const sum = weights.reduce((x, y) => x + y, 0);
  let r = rng(seed + 4242)() * sum;
  let chosen = pool[0];
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      chosen = pool[i];
      break;
    }
  }
  const log = {
    recentFormats: [...recent],
    pool: pool.map((a, i) => ({ id: a.s.conceptId, archetype: a.arch, score: a.s.total, penalty: a.penalty, weight: Math.round((weights[i] / sum) * 100) / 100 })),
    chosen: chosen.s.conceptId,
  };
  const top = [...adjusted].sort((a, b) => b.adj - a.adj)[0];
  const note =
    chosen.s.conceptId === eligible[0]?.conceptId
      ? "top-ranked"
      : chosen.s.conceptId === top.s.conceptId
        ? "ranked first after repeat/obvious penalties"
        : `drawn from the near-top pool (p=${log.pool.find((p) => p.id === chosen.s.conceptId)?.weight})`;
  return { winner: chosen.s, note, log };
}

function rank(left: ConceptScore, right: ConceptScore): number {
  return right.total - left.total
    || right.briefFit - left.briefFit
    || right.hook - left.hook
    || right.surprise - left.surprise;
}

export const selectConcept: SelectConcept = async (input) => {
  const { brief, budget, seed, history, tracer } = input;
  const fast = budget === "draft" || budget === "fast";
  const model = (fast ? process.env.CONCEPT_FAST_MODEL : undefined) || process.env.CONCEPT_MODEL || undefined;
  const criticModel = process.env.CONCEPT_CRITIC_MODEL || model;
  const facts = sourceFacts(input);
  const route = routeFormats(input);
  const branches = await tracer.step(
    "concept-branch-draw",
    { inputs: { brief: brief.slug, seed, budget, history, route } },
    async () => drawBranches(input, route),
  );

  const candidates: Concept[] = [];
  const categoryLabels = new Set<string>();
  let scores: ConceptScore[] = [];
  let reason = "No valid model pitch was returned.";
  let criticAvailable = false;
  let unclearBrandIds = new Set<string>();
  let staticIds = new Set<string>();
  let brandTestError: string | undefined;

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    const reference = await pickPitchReference(input);
    const attempts = await Promise.allSettled(branches.map((branch) => ask({
      tracer,
      name: "concept-pitch",
      model,
      system: pitchSystem,
      prompt: pitchPrompt(input, branch, facts, reference?.index),
      schema: pitchSchema,
      images: reference ? [reference.path] : undefined,
      maxTokens: 3000,
      meta: { seed, ...branch, attachedReferenceIndex: reference?.index },
    }, (value) => parsePitch(value, branch, facts))));

    const failures = attempts.flatMap((result, index) => {
      if (result.status === "rejected") {
        return [{ branch: branches[index].id, reason: describeError(result.reason) }];
      }
      candidates.push(result.value.concept);
      for (const label of result.value.categoryLabels) categoryLabels.add(label);
      return [];
    });
    await tracer.step("concept-pitch-results", { inputs: { seed } }, async () => ({
      candidates: candidates.map(({ id }) => id),
      categoryLabels: [...categoryLabels],
      failures,
    }));

    if (candidates.length) {
      const candidateOrder = candidates.map(({ id }) => id);
      const [editor, brand] = await Promise.allSettled([
        ask({
          tracer, name: "concept-critic", model: criticModel, maxTokens: 2500,
          system: criticSystem, prompt: criticPrompt(input, candidates, facts), schema: criticSchema,
          meta: { candidateOrder, formatChecks: candidates.map(({ archetype }) => formatChecks[archetype]) },
        }, (value) => parseReviews(value, candidates)),
        ask({
          tracer, name: "concept-redacted-brand-test", model: criticModel, maxTokens: 1800,
          system: brandTestSystem, prompt: brandTestPrompt(brief, candidates, [...categoryLabels]), schema: brandTestSchema,
          meta: { candidateOrder },
        }, (value) => parseBrandReviews(value, candidates)),
      ]);

      if (editor.status === "fulfilled") {
        scores = editor.value.map(({ score }) => score);
        staticIds = new Set(editor.value.filter(({ visualProgression }) => !visualProgression).map(({ conceptId }) => conceptId));
        criticAvailable = true;
        reason = "The critic flagged factual or brief-fit issues with every pitch.";
      } else {
        const message = describeError(editor.reason);
        scores = await tracer.step(
          "concept-critic-fallback",
          { inputs: { reason: message } },
          async () => candidates.map((concept) => provisionalScore(
            concept,
            `Critic unavailable (${message}). Provisional ranking uses cited facts and cliché penalties.`,
          )),
        );
      }
      if (brand.status === "fulfilled") {
        scores = applyBrandReviews(scores, brand.value);
        unclearBrandIds = new Set(brand.value.filter(({ verdict }) => verdict === "unclear").map(({ conceptId }) => conceptId));
      } else {
        brandTestError = describeError(brand.reason);
      }
    }
  } else {
    reason = "ANTHROPIC_API_KEY was unavailable, so model pitches were skipped.";
  }

  const briefFit = scores.filter((score) => !criticAvailable || score.briefFit > 2);
  const identifiable = briefFit.filter(({ conceptId }) => !unclearBrandIds.has(conceptId));
  const eligible = identifiable.filter(({ conceptId }) => !staticIds.has(conceptId)).sort(rank);
  if (!eligible.length) {
    if (identifiable.length) reason = "The identifiable pitches relied on static pictures or camera-only movement.";
    else if (briefFit.length) reason = "The blind visual test could not identify the product in any eligible pitch.";
    const fallback = await selectFallback(input, facts, reason);
    candidates.push(fallback.concept);
    const score = provisionalScore(fallback.concept, reason);
    scores.push(score);
    eligible.push(score);
  }

  return tracer.step(
    "concept-selection",
    { inputs: {
      candidateIds: candidates.map(({ id }) => id), criticAvailable, brandTestError,
      unclearBrandIds: [...unclearBrandIds], staticIds: [...staticIds], eligibleIds: eligible.map(({ conceptId }) => conceptId),
    } },
    async () => {
      const pick = sampleWinner(eligible, candidates, history, seed);
      const winner = pick.winner;
      const chosen = candidates.find(({ id }) => id === winner.conceptId)!;
      const runnerUp = eligible.find((s) => s.conceptId !== winner.conceptId);
      const rationale = chosen.id === "fallback"
        ? `${reason} Selected a brief-specific graphic treatment.`
        : `Selected “${chosen.title}” (${winner.total}/50${runnerUp ? `, next eligible pitch ${runnerUp.total}/50` : ""}; ${pick.note}). ${winner.notes}`;
      return { chosen, candidates, scores, rationale, selection: pick.log };
    },
  );
};
