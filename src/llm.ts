import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import type { Tracer } from "./contracts.js";
import { MODELS } from "./models.js";
import { withRetry } from "./util.js";

let client: Anthropic | null = null;
function anthropic() {
  if (!client) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set (add it to .env)");
    client = new Anthropic();
  }
  return client;
}

export interface JsonCallOpts {
  name: string;
  system: string;
  prompt: string;
  model?: string;
  maxTokens?: number;
  /** Local image paths to attach (jpeg/png/webp) for vision calls */
  images?: string[];
  inputs?: unknown;
  meta?: Record<string, unknown>;
}

/** One traced Claude call that must return a single JSON object. */
export async function llmJson<T>(tracer: Tracer, opts: JsonCallOpts): Promise<T> {
  const model = opts.model ?? MODELS.llm;
  return tracer.step(
    opts.name,
    { model, inputs: opts.inputs ?? {}, prompt: `${opts.system}\n\n---\n\n${opts.prompt}`, meta: opts.meta },
    async (rec) => {
      const content: Anthropic.ContentBlockParam[] = [];
      for (const p of opts.images ?? []) {
        const data = (await readFile(p)).toString("base64");
        const media_type = p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "image/jpeg";
        content.push({ type: "image", source: { type: "base64", media_type, data } });
      }
      content.push({
        type: "text",
        text: `${opts.prompt}\n\nRespond with one JSON object only, no prose and no code fences.`,
      });

      const res = await withRetry(
        () =>
          anthropic().messages.create({
            model,
            max_tokens: opts.maxTokens ?? 4000,
            system: opts.system,
            messages: [{ role: "user", content }],
          }),
        { label: opts.name },
      );
      const text = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      rec.toolCall({
        tool: "anthropic.messages.create",
        arguments: { model, max_tokens: opts.maxTokens ?? 4000, images: opts.images ?? [] },
        result: { stop_reason: res.stop_reason, usage: res.usage },
      });
      return parseJson<T>(text);
    },
  );
}

export function parseJson<T>(text: string): T {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T;
    throw new Error(`Model did not return JSON: ${cleaned.slice(0, 200)}`);
  }
}
