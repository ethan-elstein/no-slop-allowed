import { fal } from "@fal-ai/client";
import type { Tracer } from "./contracts.js";
import { recordFal } from "./cost.js";
import { withRetry, withTimeout } from "./util.js";

/** Upload a local file to fal storage so models can use it as a reference. Cached per path. */
const uploaded = new Map<string, Promise<string>>();
export function falUpload(path: string): Promise<string> {
  ensureFal();
  if (!uploaded.has(path)) {
    uploaded.set(
      path,
      (async () => {
        const { readFile } = await import("node:fs/promises");
        const buf = await readFile(path);
        const type = path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg";
        return fal.storage.upload(new Blob([buf], { type }));
      })(),
    );
  }
  return uploaded.get(path)!;
}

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
        () =>
          withTimeout(fal.subscribe(endpoint, { input, logs: false }), timeoutMs, `${endpoint}`).catch((e: any) => {
            // Surface fal's validation detail (e.g. which input failed) instead of a bare status text.
            const detail = e?.body?.detail ? JSON.stringify(e.body.detail).slice(0, 500) : "";
            throw new Error(`${e?.message ?? e}${detail ? `: ${detail}` : ""}`);
          }),
        { tries, label: name },
      );
      const usd = recordFal(name, endpoint, input, result.data);
      rec.toolCall({
        tool: `fal.subscribe:${endpoint}`,
        arguments: input,
        result: { requestId: result.requestId, cost_usd: usd },
      });
      return result.data as T;
    },
  );
}
