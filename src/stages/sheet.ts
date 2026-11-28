/**
 * QA contact sheet: a labelled grid of frames sampled from the rendered film every
 * `stepSec`, saved next to final.mp4 so every run can be checked at a glance.
 */
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { extractFrame, probeDuration } from "../media.js";

export async function contactSheet(video: string, out: string, stepSec = 0.5, cols = 8): Promise<string> {
  const dur = await probeDuration(video);
  const dir = await mkdtemp(join(tmpdir(), "nsa-sheet-"));
  const files: string[] = [];
  const labels: string[] = [];
  for (let t = 0.05, i = 0; t < dur; t += stepSec, i++) {
    const f = `f${String(i).padStart(3, "0")}.jpg`;
    await extractFrame(video, t, join(dir, f), 360);
    files.push(f);
    labels.push(`${t.toFixed(1)}s`);
  }
  const serveUrl = await bundle({
    entryPoint: resolve("remotion/index.ts"),
    publicDir: dir,
    outDir: await mkdtemp(join(tmpdir(), "nsa-sheet-bundle-")),
    webpackOverride: (c) => ({ ...c, resolve: { ...c.resolve, extensionAlias: { ".js": [".tsx", ".ts", ".js"] } } }),
  });
  const props = {
    files,
    labels,
    cols,
    cellW: 300,
    cellH: 169,
    title: `${basename(dirname(video))}/${basename(video)} · every ${stepSec}s · ${dur.toFixed(1)}s`,
  };
  const composition = await selectComposition({ serveUrl, id: "Sheet", inputProps: props });
  await mkdir(dirname(out), { recursive: true });
  await renderStill({ composition, serveUrl, inputProps: props, output: out, imageFormat: "jpeg", jpegQuality: 85 });
  return out;
}
