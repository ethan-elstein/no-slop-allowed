/**
 * Run several briefs in parallel (e.g. the hidden briefs) and summarise.
 *
 *   npm run run-many -- briefs/hidden/*.md --budget premium --deadline-min 15
 *
 * Each brief runs as its own process (src/run.ts). If a run fails and there's
 * still time before the deadline, it is retried once at --fallback-budget.
 * Writes outputs/run-many-<timestamp>.json with status, time and cost per brief.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { slugify } from "./util.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    budget: { type: "string", default: "premium" },
    "fallback-budget": { type: "string", default: "standard" },
    "deadline-min": { type: "string", default: "15" },
    concurrency: { type: "string", default: "3" },
    "seed-base": { type: "string" },
  },
});

const briefs = positionals.filter((p) => existsSync(p));
if (!briefs.length) {
  console.error("usage: npm run run-many -- <brief.md>... [--budget premium] [--fallback-budget standard] [--deadline-min 15] [--concurrency 3]");
  process.exit(2);
}
const t0 = Date.now();
const deadlineMs = Number(values["deadline-min"]) * 60_000;
const seedBase = values["seed-base"] ? Number(values["seed-base"]) : Math.floor(Math.random() * 1e6);
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(0);

interface Result {
  brief: string;
  budget: string;
  status: "ok" | "failed";
  seconds: number;
  costUsd: number | null;
  falUsd: number | null;
  video: string | null;
  attempts: number;
}

function runOne(brief: string, budget: string, seed: number): Promise<{ code: number; seconds: number }> {
  const tag = basename(brief, ".md");
  const start = Date.now();
  return new Promise((done) => {
    // Each run gets the time left before the batch deadline, minus a minute of margin for the last render.
    const minutesLeft = Math.max(4, (deadlineMs - (Date.now() - t0)) / 60_000 - 1);
    const child = spawn("npx", ["tsx", "src/run.ts", brief, "--budget", budget, "--seed", String(seed), "--deadline-min", minutesLeft.toFixed(1)], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const prefix = (buf: Buffer) =>
      buf
        .toString()
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.includes("render ") && !l.includes("mise"))
        .forEach((l) => console.log(`[${elapsed().padStart(4)}s ${tag}] ${l}`));
    child.stdout.on("data", prefix);
    child.stderr.on("data", prefix);
    child.on("close", (code) => done({ code: code ?? 1, seconds: Math.round((Date.now() - start) / 1000) }));
  });
}

async function summary(brief: string) {
  try {
    const t = JSON.parse(await readFile(resolve("outputs", slugify(basename(brief, ".md")), "traces.json"), "utf8"));
    return { costUsd: t.summary?.cost?.total_usd ?? null, falUsd: t.summary?.cost?.fal_usd ?? null, video: t.output_video ?? null };
  } catch {
    return { costUsd: null, falUsd: null, video: null };
  }
}

async function worker(brief: string, i: number): Promise<Result> {
  const seed = seedBase + i;
  let budget = values.budget!;
  let attempts = 1;
  let r = await runOne(brief, budget, seed);
  // One retry at the fallback budget if there's still room before the deadline (~6 min for a standard run).
  if (r.code !== 0 && Date.now() - t0 < deadlineMs - 6 * 60_000 && values["fallback-budget"] !== budget) {
    budget = values["fallback-budget"]!;
    attempts++;
    console.log(`[${elapsed().padStart(4)}s ${basename(brief, ".md")}] failed — retrying at ${budget}`);
    const again = await runOne(brief, budget, seed + 1000);
    r = { code: again.code, seconds: r.seconds + again.seconds };
  }
  const s = await summary(brief);
  return { brief, budget, status: r.code === 0 ? "ok" : "failed", seconds: r.seconds, attempts, ...s };
}

// Simple concurrency pool
const limit = Math.max(1, Number(values.concurrency));
const results: Result[] = new Array(briefs.length);
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(limit, briefs.length) }, async () => {
    while (next < briefs.length) {
      const i = next++;
      results[i] = await worker(briefs[i], i);
    }
  }),
);

const totalSec = Math.round((Date.now() - t0) / 1000);
console.log(`\n=== ${briefs.length} briefs in ${totalSec}s (deadline ${values["deadline-min"]} min) ===`);
for (const r of results) {
  console.log(
    `${r.status === "ok" ? "✓" : "✗"} ${basename(r.brief).padEnd(28)} ${r.budget.padEnd(8)} ${String(r.seconds).padStart(4)}s  fal $${(r.falUsd ?? 0).toFixed(2)}  total $${(r.costUsd ?? 0).toFixed(2)}  ${r.video ?? ""}`,
  );
}
const fal = results.reduce((a, r) => a + (r.falUsd ?? 0), 0);
const all = results.reduce((a, r) => a + (r.costUsd ?? 0), 0);
console.log(`fal $${fal.toFixed(2)} · Claude $${(all - fal).toFixed(2)} · total $${all.toFixed(2)}`);
if (totalSec * 1000 > deadlineMs) console.log(`⚠ over the ${values["deadline-min"]}-minute deadline`);
const out = resolve("outputs", `run-many-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
await writeFile(out, JSON.stringify({ seedBase, totalSec, budget: values.budget, results }, null, 2));
console.log(`summary → ${out}`);
process.exit(results.every((r) => r.status === "ok") ? 0 : 1);
