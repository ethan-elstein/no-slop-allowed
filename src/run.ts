import "dotenv/config";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseBrief } from "./brief.js";
import { selectConcept } from "./concepts/index.js";
import type { ArchetypeId, Budget } from "./contracts.js";
import { research } from "./stages/research.js";
import { makeShotList } from "./stages/shotlist.js";
import { makeKeyframes } from "./stages/keyframes.js";
import { renderVideo } from "./stages/render.js";
import { FileTracer } from "./tracer.js";
import type { CompositionProps } from "./types.js";
import { errMsg } from "./util.js";

const DIMENSIONS = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;

type History = Record<string, { runId: string; archetype: ArchetypeId; title: string }[]>;
const HISTORY_FILE = resolve("outputs/.history.json");

async function loadHistory(): Promise<History> {
  try {
    return JSON.parse(await readFile(HISTORY_FILE, "utf8"));
  } catch {
    return {};
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seed: { type: "string" },
      budget: { type: "string", default: "standard" },
    },
  });
  const briefPath = positionals[0];
  if (!briefPath || !existsSync(briefPath)) {
    console.error("usage: npm run run-brief -- <brief.md> [--seed N] [--budget fast|standard]");
    process.exit(2);
  }
  const seed = values.seed ? Number(values.seed) : Math.floor(Math.random() * 1e9);
  const budget = (values.budget === "fast" ? "fast" : "standard") as Budget;

  const brief = await parseBrief(briefPath);
  const runId = `${new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-")}-${seed % 10000}`;
  const outDir = resolve("outputs", brief.slug);
  const workDir = join(outDir, "runs", runId);
  await mkdir(workDir, { recursive: true });

  const tracer = new FileTracer(join(workDir, "traces.json"), { brief: brief.path, run_id: runId, seed, budget });
  const fallbacks: string[] = [];
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`);

  try {
    log(`brief: ${brief.name} (seed ${seed}, budget ${budget}) → ${workDir}`);

    const res = await research(brief, workDir, tracer);
    tracer.note("research", res);
    log(`research: ${res.facts.length} facts, palette ${res.palette.join(" ")}${res.degraded ? " (degraded: site not fetched)" : ""}`);

    const history = await loadHistory();
    const conceptOut = await selectConcept({
      brief,
      research: res,
      seed,
      budget,
      history: history[brief.slug] ?? [],
      workDir,
      tracer,
    });
    const concept = conceptOut.chosen;
    tracer.note("concept", conceptOut);
    log(`concept: [${concept.archetype}] "${concept.title}" — ${concept.logline}`);

    const list = await makeShotList(brief, res, concept, tracer);
    tracer.note("shot_list", list);
    log(`shot list: ${list.shots.length} shots`);

    const shots = await makeKeyframes(list, concept, workDir, tracer, fallbacks);
    log(`keyframes: ${shots.filter((s) => s.imageFile).length}/${shots.length} generated`);

    const [width, height] = DIMENSIONS[concept.aspectRatio];
    const props: CompositionProps = {
      width,
      height,
      fps: 30,
      brandName: brief.name,
      palette: res.palette,
      type: list.type,
      shots,
      endCard: list.endCard,
      endCardSec: 2,
      musicFile: null,
      voiceFile: null,
    };
    await writeFile(join(workDir, "props.json"), JSON.stringify(props, null, 2));

    const runVideo = await renderVideo(props, workDir, join(workDir, "final.mp4"), tracer);
    log(`rendered ${runVideo}`);

    // Latest run is promoted to outputs/<slug>/final.mp4 + traces.json
    const finalVideo = join(outDir, "final.mp4");
    await copyFile(runVideo, finalVideo);
    tracer.note("fallbacks_used", fallbacks);
    tracer.note("elapsed_sec", Math.round((Date.now() - t0) / 1000));
    tracer.finish("ok", `outputs/${brief.slug}/final.mp4`);
    await copyFile(join(workDir, "traces.json"), join(outDir, "traces.json"));

    history[brief.slug] = [{ runId, archetype: concept.archetype, title: concept.title }, ...(history[brief.slug] ?? [])];
    await writeFile(HISTORY_FILE, JSON.stringify(history, null, 2));
    log(`done → outputs/${brief.slug}/final.mp4`);
  } catch (err) {
    tracer.note("fallbacks_used", fallbacks);
    tracer.finish("failed", null, errMsg(err));
    console.error(err);
    process.exit(1);
  }
}

main();
