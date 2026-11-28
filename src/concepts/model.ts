import type { Tracer } from "../contracts.js";

interface Request {
  tracer: Tracer;
  name: string;
  model: string;
  system: string;
  prompt: string;
  schema: object;
  timeoutMs: number;
  meta?: Record<string, unknown>;
}

export function ask<T>(request: Request, parse: (value: unknown) => T): Promise<T> {
  const { tracer, name, model, system, prompt, schema, timeoutMs, meta } = request;
  return tracer.step(name, { model, prompt: `${system}\n\n${prompt}`, meta }, async ({ toolCall }) => {
    const payload = {
      model,
      max_tokens: 1500,
      system,
      messages: [{ role: "user", content: prompt }],
      output_config: { format: { type: "json_schema", schema } },
    };

    let recorded = false;
    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const result = response.ok
        ? await response.json() as {
          id?: string;
          model?: string;
          usage?: unknown;
          stop_reason?: string;
          content?: { type: string; text?: string }[];
        }
        : null;

      toolCall({
        tool: "anthropic.messages.create",
        arguments: payload,
        result: {
          status: response.status,
          requestId: response.headers.get("request-id"),
          id: result?.id,
          model: result?.model,
          usage: result?.usage,
          stopReason: result?.stop_reason,
          content: result?.content,
        },
      });
      recorded = true;

      if (!response.ok) throw new Error(`Anthropic HTTP ${response.status}`);
      const text = result?.content?.find((item) => item.type === "text")?.text;
      if (!text || result?.stop_reason === "max_tokens" || result?.stop_reason === "refusal") {
        throw new Error("Anthropic did not return a complete structured response");
      }
      return parse(JSON.parse(text));
    } catch (error) {
      if (!recorded) {
        const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
        const message = error instanceof Error ? error.message : String(error);
        const detail = cause?.code ? `${message} (${cause.code})` : message;
        toolCall({
          tool: "anthropic.messages.create",
          arguments: payload,
          result: { error: detail },
        });
        throw new Error(detail, { cause: error });
      }
      throw error;
    }
  });
}
