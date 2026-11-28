/**
 * Concept stage — owned by Codex.
 *
 * This is a placeholder so the harness can run end to end before the real
 * implementation lands. It returns the example concept unchanged. Replace the
 * body of `selectConcept`; keep the export name and signature from
 * src/contracts.ts.
 */
import { readFile } from "node:fs/promises";
import type { ConceptStageOutput, SelectConcept } from "../contracts.js";

export const selectConcept: SelectConcept = async (input) => {
  return input.tracer.step(
    "concept-stub",
    { model: null, inputs: { brief: input.brief.slug, seed: input.seed } },
    async () => {
      const example = JSON.parse(
        await readFile(new URL("../../fixtures/concept-output.example.json", import.meta.url), "utf8"),
      ) as ConceptStageOutput;
      return example;
    },
  );
};
