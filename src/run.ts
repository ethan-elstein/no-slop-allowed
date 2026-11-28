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
import { makeAssets } from "./stages/assets.js";
import { makeMotion } from "./stages/motion.js";
import { makeAudio } from "./stages/audio.js";
import { ledger, loadFalPrices } from "./cost.js";
import { MODELS } from "./models.js";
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
      "fresh-research": { type: "boolean", default: false },
    },
  });
  const briefPath = positionals[0];
  if (!briefPath || !existsSync(briefPath)) {
    console.error("usage: npm run run-brief -- <brief.md> [--seed N] [--budget draft|fast|standard|premium] [--fresh-research]");
    process.exit(2);
  }
  const seed = values.seed ? Number(values.seed) : Math.floor(Math.random() * 1e9);
  const budget: Budget = (["draft", "fast", "standard", "premium"] as const).find((b) => b === values.budget) ?? "standard";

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

    const pricesLoaded =
      budget === "draft"
        ? Promise.resolve()
        : loadFalPrices([...Object.values(MODELS.image), "openrouter/router/vision", MODELS.imageToVideoCheap, MODELS.tts, MODELS.music, MODELS.musicPremium]);
    const res = await research(brief, outDir, tracer, { fresh: values["fresh-research"] });
    tracer.note("research", res);
    log(
      `research: ${res.facts.length} facts, ${res.references?.length ?? 0} reference images, ${res.existingVideos?.length ?? 0} existing videos, palette ${res.palette.join(" ")}`,
    );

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

    const list = await makeShotList(brief, res, concept, budget, tracer);
    tracer.note("shot_list", list);
    log(`shot list: ${list.shots.map((s) => s.kind).join(" ")}`);

    await pricesLoaded;
    const assets = await makeAssets(list, concept, res, budget, seed, workDir, tracer, fallbacks);
    const generated = assets.shots.filter((s) => s.kind === "gen" && !s.placeholder && s.imageFile).length;
    log(`assets: ${generated} generated, ${assets.shots.filter((s) => s.placeholder).length} placeholders`);
    if (assets.opening) {
      tracer.note("opening_comparison", assets.opening);
      const o = assets.opening;
      log(
        `opening A/B: winner ${o.winner.label} = ${o.winner.model} (A ${JSON.stringify(o.scores.A ?? {})}, B ${JSON.stringify(o.scores.B ?? {})}) — ${o.winner.reason}`,
      );
    }

    const endCardSec = 2;
    // Motion and audio are independent; audio may lengthen shots to fit their voice lines.
    const [moved, audio] = await Promise.all([
      makeMotion(assets.shots, assets.frameUrls, budget, workDir, tracer, fallbacks),
      makeAudio(brief, res, concept, assets.shots, endCardSec, budget, workDir, tracer, fallbacks),
    ]);
    const fittedDur = new Map((audio?.shots ?? []).map((s) => [s.id, s.durationSec]));
    const shots = moved.map((s) => ({ ...s, durationSec: fittedDur.get(s.id) ?? s.durationSec }));
    const clips = shots.filter((s) => s.videoFile).map((s) => s.id);
    tracer.note("motion", { animated: clips, from_opening_winner: assets.opening?.winner ?? null });
    if (clips.length) log(`motion: animated ${clips.join(", ")}`);
    if (audio) {
      tracer.note("audio", { plan: audio.plan, voice: audio.voice, music: audio.music });
      log(
        `audio: ${audio.voice.length} VO lines (${audio.plan.voice}), music ${audio.music ? "yes" : "none"}${audio.plan.voiceover ? "" : " — music-led, no voiceover"}`,
      );
    }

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
      endCardSec,
      music: audio?.music ?? null,
      voice: audio?.voice ?? [],
    };
    await writeFile(join(workDir, "props.json"), JSON.stringify(props, null, 2));

    const runVideo = await renderVideo(props, workDir, join(workDir, "final.mp4"), tracer);
    log(`rendered ${runVideo}`);

    // Latest run is promoted to outputs/<slug>/final.mp4 + traces.json
    const finalVideo = join(outDir, "final.mp4");
    await copyFile(runVideo, finalVideo);
    tracer.note("fallbacks_used", fallbacks);
    tracer.note("elapsed_sec", Math.round((Date.now() - t0) / 1000));
    const cost = ledger();
    tracer.note("cost", cost);
    tracer.finish("ok", `outputs/${brief.slug}/final.mp4`);
    await copyFile(join(workDir, "traces.json"), join(outDir, "traces.json"));

    history[brief.slug] = [{ runId, archetype: concept.archetype, title: concept.title }, ...(history[brief.slug] ?? [])];
    await writeFile(HISTORY_FILE, JSON.stringify(history, null, 2));
    log(
      `done → outputs/${brief.slug}/final.mp4 · est. cost $${cost.total_usd.toFixed(3)} (fal $${cost.fal_usd.toFixed(3)}, Claude $${cost.anthropic_usd.toFixed(3)})`,
    );
  } catch (err) {
    tracer.note("fallbacks_used", fallbacks);
    tracer.note("cost", ledger());
    tracer.finish("failed", null, errMsg(err));
    console.error(err);
    process.exit(1);
  }
}

main();
