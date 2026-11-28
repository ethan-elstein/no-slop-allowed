// Check clipSeconds against the TTS outputs recorded in a run's trace.
// usage: npx tsx src/tools/vo-check.ts outputs/<slug>/runs/<run-id>
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { clipSeconds } from "../stages/audio.js";
const t = JSON.parse(await readFile(join(process.argv[2], "traces.json"), "utf8"));
for (const s of t.steps.filter((s: any) => s.name.startsWith("vo-"))) {
  console.log(s.name, clipSeconds(s.outputs, String(s.inputs.text)).toFixed(2), "s —", s.inputs.text);
}
