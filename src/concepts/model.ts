import { llmJson, type JsonCallOpts } from "../llm.js";
import type { Tracer } from "../contracts.js";

interface Request extends JsonCallOpts {
  tracer: Tracer;
  schema: object;
}

export async function ask<T>({ tracer, schema, ...options }: Request, parse: (value: unknown) => T): Promise<T> {
  const value = await llmJson<unknown>(tracer, {
    ...options,
    effort: options.effort ?? "low",
    system: `${options.system}\n\nReturn JSON matching this schema: ${JSON.stringify(schema)}`,
  });
  return parse(value);
}
