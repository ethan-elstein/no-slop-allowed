import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import type { Tracer } from "./contracts.js";
import { recordClaude } from "./cost.js";
import { MODELS } from "./models.js";

let client: Anthropic | null = null;
function anthropic() {
  if (!client) client = new Anthropic({ maxRetries: 3 });
  return client;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface JsonCallOpts {
  name: string;
  system: string;
  prompt: string;
  model?: string;
  effort?: Effort;
  maxTokens?: number;
  /** Local image paths to attach (jpeg/png/webp/gif) for vision calls */
  images?: string[];
  inputs?: unknown;
  meta?: Record<string, unknown>;
}

async function imageBlock(p: string): Promise<Anthropic.Beta.BetaImageBlockParam> {
  const data = (await readFile(p)).toString("base64");
  const media_type = p.endsWith(".png")
    ? "image/png"
    : p.endsWith(".webp")
      ? "image/webp"
      : p.endsWith(".gif")
        ? "image/gif"
        : "image/jpeg";
  return { type: "image", source: { type: "base64", media_type, data } };
}

function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function checkStop(msg: Anthropic.Beta.BetaMessage, name: string) {
  if (msg.stop_reason === "refusal") throw new Error(`${name}: model declined (${msg.stop_details?.category ?? "unknown"})`);
  if (msg.stop_reason === "max_tokens") throw new Error(`${name}: hit max_tokens before finishing`);
}

/** One traced Claude call that must return a single JSON object. */
export async function llmJson<T>(tracer: Tracer, opts: JsonCallOpts): Promise<T> {
  const model = opts.model ?? MODELS.llm;
  const effort = opts.effort ?? "medium";
  return tracer.step(
    opts.name,
    { model, inputs: opts.inputs ?? {}, prompt: `${opts.system}\n\n---\n\n${opts.prompt}`, meta: { effort, ...opts.meta } },
    async (rec) => {
      const content: Anthropic.Beta.BetaContentBlockParam[] = [];
      for (const p of opts.images ?? []) content.push(await imageBlock(p));
      content.push({ type: "text", text: `${opts.prompt}\n\nRespond with one JSON object only, no prose and no code fences.` });

      const msg = await anthropic()
        .beta.messages.stream({
          model,
          max_tokens: opts.maxTokens ?? 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort },
          system: opts.system,
          messages: [{ role: "user", content }],
        })
        .finalMessage();
      checkStop(msg, opts.name);
      const usd = recordClaude(opts.name, model, msg.usage);
      rec.toolCall({
        tool: "anthropic.messages.stream",
        arguments: { model, effort, images: opts.images ?? [] },
        result: { stop_reason: msg.stop_reason, usage: msg.usage, cost_usd: usd },
      });
      return parseJson<T>(textOf(msg.content));
    },
  );
}

/**
 * Claude with server-side web search + fetch. Resumes pause_turn until done,
 * then parses the final JSON object from the last text.
 */
export async function llmWebJson<T>(
  tracer: Tracer,
  opts: JsonCallOpts & { maxSearches?: number; maxFetches?: number },
): Promise<T> {
  const model = opts.model ?? MODELS.llm;
  const effort = opts.effort ?? "medium";
  return tracer.step(
    opts.name,
    { model, inputs: opts.inputs ?? {}, prompt: `${opts.system}\n\n---\n\n${opts.prompt}`, meta: { effort, ...opts.meta } },
    async (rec) => {
      const messages: Anthropic.Beta.BetaMessageParam[] = [
        { role: "user", content: `${opts.prompt}\n\nWhen you are done researching, end with one JSON object only (no code fences).` },
      ];
      let msg: Anthropic.Beta.BetaMessage | null = null;
      for (let turn = 0; turn < 5; turn++) {
        msg = await anthropic()
          .beta.messages.stream({
            model,
            max_tokens: opts.maxTokens ?? 32000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort },
            system: opts.system,
            tools: [
              { type: "web_search_20260209", name: "web_search", max_uses: opts.maxSearches ?? 8 },
              { type: "web_fetch_20260209", name: "web_fetch", max_uses: opts.maxFetches ?? 6, max_content_tokens: 5000 },
            ],
            messages,
          })
          .finalMessage();
        recordClaude(`${opts.name}#${turn + 1}`, model, msg.usage);

        for (const b of msg.content) {
          if (b.type === "server_tool_use") rec.toolCall({ tool: b.name, arguments: b.input, result: null });
          if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
            rec.toolCall({
              tool: "web_search_results",
              arguments: {},
              result: b.content.map((r: any) => ({ title: r.title, url: r.url })),
            });
          }
        }
        if (msg.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content: msg.content });
      }
      checkStop(msg!, opts.name);
      return parseJson<T>(textOf(msg!.content));
    },
  );
}

export function parseJson<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Take the last balanced {...} block (web research ends with the JSON after prose).
    const end = cleaned.lastIndexOf("}");
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      if (cleaned[i] === "}") depth++;
      else if (cleaned[i] === "{" && --depth === 0) {
        try {
          return JSON.parse(cleaned.slice(i, end + 1)) as T;
        } catch {
          break;
        }
      }
    }
    throw new Error(`Model did not return JSON: ${cleaned.slice(0, 200)}`);
  }
}
