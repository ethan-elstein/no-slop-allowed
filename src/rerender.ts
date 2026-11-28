/** Re-render an existing run from its props.json without regenerating assets. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderVideo } from "./stages/render.js";
import { FileTracer } from "./tracer.js";
import type { CompositionProps } from "./types.js";

const runDir = process.argv[2];
if (!runDir) {
  console.error("usage: npx tsx src/rerender.ts outputs/<slug>/runs/<run-id>");
  process.exit(2);
}
const props = JSON.parse(await readFile(join(runDir, "props.json"), "utf8")) as CompositionProps;
const tracer = new FileTracer(join(runDir, "rerender-trace.json"), { brief: "rerender", run_id: "rerender", seed: 0, budget: "standard" });
const out = await renderVideo(props, runDir, join(runDir, "final.mp4"), tracer);
console.log(`rendered ${out}`);
