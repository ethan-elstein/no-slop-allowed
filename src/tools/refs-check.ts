// Show what sanitizeRefs keeps for each brief's cached research. usage: npx tsx src/tools/refs-check.ts
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { sanitizeRefs } from "../stages/research.js";
for (const slug of (await readdir("outputs")).sort()) {
  const f = `outputs/${slug}/research/research.json`;
  if (!existsSync(f)) continue;
  const r = JSON.parse(await readFile(f, "utf8"));
  const s = await sanitizeRefs(r);
  const before = r.references?.length ?? 0;
  const onBefore = (r.references ?? []).filter((x: any) => x.onScreen).length;
  const onAfter = (s.references ?? []).filter((x) => x.onScreen).length;
  console.log(`${slug.padEnd(22)} refs ${before} → ${s.references?.length}   on-screen ${onBefore} → ${onAfter}`);
}
