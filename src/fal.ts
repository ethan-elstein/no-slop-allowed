import { fal } from "@fal-ai/client";
import type { Tracer } from "./contracts.js";
import { withRetry, withTimeout } from "./util.js";

let configured = false;
function ensureFal() {
  if (configured) return;
  if (!process.env.FAL_KEY) throw new Error("FAL_KEY is not set (add it to .env)");
  fal.config({ credentials: process.env.FAL_KEY });
  configured = true;
}

/** One traced fal call (queue + wait), with retries and a hard timeout. */
export async function falRun<T = any>(
  tracer: Tracer,
  name: string,
  endpoint: string,
  input: Record<string, unknown>,
  { timeoutMs = 180_000, tries = 2, meta }: { timeoutMs?: number; tries?: number; meta?: Record<string, unknown> } = {},
): Promise<T> {
  ensureFal();
  return tracer.step(
    name,
    { model: endpoint, inputs: input, prompt: typeof input.prompt === "string" ? input.prompt : null, meta },
    async (rec) => {
      const result = await withRetry(
        () => withTimeout(fal.subscribe(endpoint, { input, logs: false }), timeoutMs, `${endpoint}`),
        { tries, label: name },
      );
      rec.toolCall({ tool: `fal.subscribe:${endpoint}`, arguments: input, result: { requestId: result.requestId } });
      return result.data as T;
    },
  );
}
