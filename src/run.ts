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
import { makeAudio, placeVoice, VOICE_RATE } from "./stages/audio.js";
import { pickStyle } from "./style.js";
import { detectBeatGrid, snapToGrid, type BeatGrid } from "./stages/beat.js";
import { makeTransition } from "./stages/transition.js";
import { enforceFlatText } from "./stages/flattext.js";
import { contactSheetReview } from "./stages/review.js";
import { contactSheet } from "./stages/sheet.js";
import { ledger, loadFalPrices } from "./cost.js";
import { MODELS } from "./models.js";
import { bundleProject, renderVideo } from "./stages/render.js";
import { FileTracer } from "./tracer.js";
import type { CompositionProps } from "./types.js";
import { errMsg } from "./util.js";
import { setDeadline } from "./deadline.js";

const DIMENSIONS = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;

type History = Record<string, { runId: string; archetype: ArchetypeId; title: string; style?: string; logline?: string }[]>;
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
      // Minutes this run may take before it must render with whatever is ready (run-many passes the time left).
      "deadline-min": { type: "string", default: "13" },
    },
  });
  const briefPath = positionals[0];
  if (!briefPath || !existsSync(briefPath)) {
    console.error("usage: npm run run-brief -- <brief.md> [--seed N] [--budget draft|fast|standard|premium] [--fresh-research]");
    process.exit(2);
  }
  const seed = values.seed ? Number(values.seed) : Math.floor(Math.random() * 1e9);
  const budget: Budget = (["draft", "fast", "standard", "premium"] as const).find((b) => b === values.budget) ?? "standard";
  setDeadline(Number(values["deadline-min"]) || 13);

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
        : loadFalPrices([...Object.values(MODELS.image), "openrouter/router/vision", MODELS.imageToVideoCheap, MODELS.tts, MODELS.music, MODELS.musicPremium, MODELS.transition]);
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

    const style = pickStyle(
      concept.archetype,
      seed,
      (history[brief.slug] ?? []).slice(0, 2).map((h) => `${h.archetype}/${h.style ?? ""}`),
    );
    tracer.note("style", style);
    log(`style: ${style.archetype}/${style.id} (${style.display} + ${style.text}, ${style.caption} captions, ${style.typeLayout} type, ${style.grade} grade, shots ${style.shotSec.join("–")}s)`);

    const list = await makeShotList(brief, res, concept, budget, style, tracer);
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

    const endCardSec = 1.5;
    // Motion, the optional transition and audio are independent; run them together.
    // End card sits over the film's last picture, not flat colour.
    const endImage = [...assets.shots].reverse().find((s) => ["gen", "photo", "overlay"].includes(s.kind) && s.imageFile && !s.placeholder)?.imageFile ?? null;
    // Cap text on flat colour by converting excess cards into type-over-image (free: reuses pictures).
    const flat = enforceFlatText(assets.shots, style, endCardSec, !!endImage);
    tracer.note("flat_text", { budget: flat.budget, before: Math.round(flat.before * 100) / 100, after: Math.round(flat.after * 100) / 100, converted: flat.converted });
    log(`flat text: ${Math.round(flat.before * 100)}% → ${Math.round(flat.after * 100)}% of runtime (budget ${Math.round(flat.budget * 100)}%)${flat.converted.length ? `, converted ${flat.converted.join(", ")} to type-over-image` : ""}`);
    const pictured = flat.shots;

    const [moved, bridged, audio] = await Promise.all([
      makeMotion(pictured, assets.frameUrls, budget, workDir, tracer, fallbacks),
      makeTransition(pictured, assets.frameUrls, budget, workDir, tracer, fallbacks),
      makeAudio(brief, res, concept, pictured, endCardSec, budget, style, workDir, tracer, fallbacks),
    ]);
    // Merge: the transition clip wins over the single-shot motion clip for its shot; audio sets minimum lengths.
    const fittedDur = new Map((audio?.shots ?? []).map((s) => [s.id, s.durationSec]));
    const bridgedById = new Map(bridged.shots.map((s) => [s.id, s]));
    let shots = moved.map((s) => {
      const b = bridgedById.get(s.id);
      const viaTransition = bridged.log.from === s.id && !bridged.log.error ? b : undefined;
      const base = viaTransition ? { ...s, videoFile: viaTransition.videoFile } : s;
      return { ...base, durationSec: Math.max(fittedDur.get(s.id) ?? s.durationSec, viaTransition ? 3 : 0) };
    });
    tracer.note("transition", bridged.log);
    if (bridged.log.clip) log(`transition: ${bridged.log.reason} in ${((bridged.log.latencyMs ?? 0) / 1000).toFixed(0)}s`);
    const clips = shots.filter((s) => s.videoFile).map((s) => s.id);
    tracer.note("motion", { animated: clips, from_opening_winner: assets.opening?.winner ?? null });
    if (clips.length) log(`motion: animated ${clips.join(", ")}`);

    // Beat grid: snap cuts to the music only when the grid is verified on the track itself.
    let grid: BeatGrid | null = null;
    if (audio?.music) {
      const musicPath = join(workDir, audio.music.file);
      grid = await tracer.step("beat-grid", { inputs: { music: audio.music.file, requestedBpm: audio.plan.music.bpm } }, async () =>
        detectBeatGrid(musicPath, Number(audio.plan.music.bpm) || 0),
      );
      if (grid.verified) {
        const minById = new Map(audio.shots.map((s, i) => [s.id, audio.minDurations[i]]));
        const snapped = snapToGrid(
          shots.map((s) => s.durationSec),
          shots.map((s) => Math.max(minById.get(s.id) ?? 0.8, s.videoFile && bridged.log.from === s.id ? 3 : 0)),
          grid,
        );
        shots = shots.map((s, i) => ({ ...s, durationSec: snapped.durations[i] }));
        tracer.note("beat_snap", { grid, moves: snapped.moves });
      } else {
        tracer.note("beat_snap", { grid, moves: [], skipped: grid.reason });
      }
      log(`beat: ${grid.reason}`);
    }

    // Voice goes on the final timeline (with one J-cut onto the reveal); music dips before the reveal.
    const voice = audio ? placeVoice(shots, audio.clips) : [];
    // Lines may run on over later shots; if the last one outlasts the picture, hold the last shot a bit longer.
    {
      const pictureEnd = shots.reduce((a, s) => a + s.durationSec, 0);
      const voiceEnd = voice.reduce((a, v) => Math.max(a, v.startSec + v.durationSec), 0);
      if (voiceEnd + 0.25 > pictureEnd && shots.length) {
        const last = shots[shots.length - 1];
        shots = [...shots.slice(0, -1), { ...last, durationSec: Math.round((last.durationSec + voiceEnd + 0.25 - pictureEnd) * 100) / 100 }];
      }
    }
    // one-take: recompute each segment's offset into the shared clip from the final (snapped) durations
    {
      let off = 0;
      shots = shots.map((s) => {
        if (s.clipOffsetSec === undefined) return s;
        if (!s.continues) off = 0;
        const o = { ...s, clipOffsetSec: Math.round(off * 100) / 100 };
        off += s.durationSec;
        return o;
      });
    }
    let revealSec: number | null = null;
    {
      let t = 0;
      for (const s of shots) {
        if (s.beat === "reveal") revealSec = audio?.music ? Math.round(t * 100) / 100 : null;
        t += s.durationSec;
      }
    }
    if (audio) {
      tracer.note("audio", { plan: audio.plan, voice, music: audio.music, revealDipSec: revealSec });
      const jc = voice.find((v) => v.jcut);
      log(
        `audio: ${voice.length} VO lines (${audio.plan.voice})${jc ? `, J-cut "${jc.label}"` : ""}, music ${audio.music ? "yes" : "none"}${audio.plan.voiceover ? "" : " — music-led, no voiceover"}${revealSec != null ? `, dip before reveal at ${revealSec}s` : ""}`,
      );
    }

    const [width, height] = DIMENSIONS[concept.aspectRatio];
    let props: CompositionProps = {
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
      voice,
      beat: grid ? { periodSec: grid.periodSec, firstBeatSec: grid.firstBeatSec, verified: grid.verified } : null,
      revealSec,
      style,
      voiceRate: VOICE_RATE,
      endImage,
    };

    // Remotion copies the run dir into the bundle at bundle time, so bundle only once every asset exists.
    let serveUrl = await bundleProject(workDir);
    // Contact-sheet review before the one final render.
    const reviewed = await contactSheetReview(props, serveUrl, workDir, tracer);
    if (reviewed.props.shots.some((s) => s.holdFile)) serveUrl = await bundleProject(workDir); // new hold frames
    props = reviewed.props;
    tracer.note("contact_sheet", reviewed.log);
    log(
      `review: ${reviewed.log.error ? `skipped (${reviewed.log.error})` : `${reviewed.log.applied.length} fixes${reviewed.log.applied.length ? ` — ${reviewed.log.applied.join("; ")}` : ""}`}`,
    );
    await writeFile(join(workDir, "props.json"), JSON.stringify(props, null, 2));

    const runVideo = await renderVideo(props, workDir, join(workDir, "final.mp4"), tracer, serveUrl);
    log(`rendered ${runVideo}`);

    // Latest run is promoted to outputs/<slug>/final.mp4 + traces.json
    const finalVideo = join(outDir, "final.mp4");
    await copyFile(runVideo, finalVideo);
    // QA contact sheet next to the film (best effort; never fails the run).
    try {
      const sheet = await contactSheet(runVideo, join(workDir, "sheet.jpg"));
      await copyFile(sheet, join(outDir, "sheet.jpg"));
      tracer.note("contact_sheet_file", `outputs/${brief.slug}/sheet.jpg`);
    } catch (err) {
      fallbacks.push(`contact sheet: ${errMsg(err)}`);
    }
    tracer.note("fallbacks_used", fallbacks);
    tracer.note("elapsed_sec", Math.round((Date.now() - t0) / 1000));
    const cost = ledger();
    tracer.note("cost", cost);
    tracer.finish("ok", `outputs/${brief.slug}/final.mp4`);
    await copyFile(join(workDir, "traces.json"), join(outDir, "traces.json"));

    // Re-read just before writing: parallel runs each loaded history at start, and writing
    // that stale copy dropped the other runs' entries (so repeat penalties never fired).
    const latest = await loadHistory();
    latest[brief.slug] = [
      { runId, archetype: concept.archetype, title: concept.title, logline: concept.logline, style: style.id },
      ...(latest[brief.slug] ?? []),
    ].slice(0, 12);
    await writeFile(HISTORY_FILE, JSON.stringify(latest, null, 2));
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
