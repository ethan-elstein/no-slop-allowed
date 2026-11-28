import { writeFileSync } from "node:fs";
import type { TraceStep, TraceToolCall, Tracer } from "./contracts.js";

export interface TraceDoc {
  brief: string;
  output_video: string | null;
  run_id: string;
  seed: number;
  budget: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "ok" | "failed";
  error?: string;
  steps: TraceStep[];
  /** Free-form run-level facts: chosen concept, fallbacks, asset paths… */
  summary: Record<string, unknown>;
}

/** Records steps and rewrites traces.json after every one, so crashes keep a trace. */
export class FileTracer implements Tracer {
  readonly doc: TraceDoc;
  private n = 0;

  constructor(private file: string, init: Pick<TraceDoc, "brief" | "run_id" | "seed" | "budget">) {
    this.doc = {
      ...init,
      output_video: null,
      started_at: new Date().toISOString(),
      finished_at: null,
      status: "running",
      steps: [],
      summary: {},
    };
    this.flush();
  }

  async step<T>(
    name: string,
    info: { model?: string | null; inputs?: unknown; prompt?: string | null; meta?: Record<string, unknown> },
    fn: (rec: { toolCall(call: TraceToolCall): void }) => Promise<T>,
  ): Promise<T> {
    const step: TraceStep = {
      id: `step-${++this.n}`,
      name,
      model: info.model ?? null,
      inputs: info.inputs ?? {},
      prompt: info.prompt ?? null,
      tool_calls: [],
      outputs: null,
      duration_ms: 0,
      meta: info.meta,
    };
    const t0 = Date.now();
    try {
      const out = await fn({ toolCall: (c) => step.tool_calls.push(c) });
      step.outputs = out;
      return out;
    } catch (err) {
      step.outputs = { error: String(err instanceof Error ? err.message : err) };
      throw err;
    } finally {
      step.duration_ms = Date.now() - t0;
      this.doc.steps.push(step);
      this.flush();
    }
  }

  note(key: string, value: unknown) {
    this.doc.summary[key] = value;
    this.flush();
  }

  finish(status: "ok" | "failed", outputVideo: string | null, error?: string) {
    this.doc.status = status;
    this.doc.output_video = outputVideo;
    this.doc.finished_at = new Date().toISOString();
    if (error) this.doc.error = error;
    this.flush();
  }

  flush() {
    writeFileSync(this.file, JSON.stringify(this.doc, null, 2));
  }
}
