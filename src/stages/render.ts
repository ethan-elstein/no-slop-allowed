import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Tracer } from "../contracts.js";
import type { CompositionProps } from "../types.js";

/** Bundle the Remotion project once per run; the run dir is served as public/. */
export async function bundleProject(workDir: string): Promise<string> {
  return bundle({
    entryPoint: resolve("remotion/index.ts"),
    publicDir: resolve(workDir),
    // Must live outside publicDir, or the bundler copies the bundle into itself.
    outDir: await mkdtemp(join(tmpdir(), "nsa-bundle-")),
    // Source uses NodeNext-style ".js" imports for .ts/.tsx files.
    webpackOverride: (config) => ({
      ...config,
      resolve: { ...config.resolve, extensionAlias: { ".js": [".tsx", ".ts", ".js"] } },
    }),
  });
}

/** Render single frames (for the contact-sheet review). Returns the written paths. */
export async function renderStills(
  serveUrl: string,
  props: CompositionProps,
  frames: { frame: number; out: string }[],
  scale = 0.5,
): Promise<string[]> {
  const composition = await selectComposition({ serveUrl, id: "Main", inputProps: props });
  const out: string[] = [];
  for (const f of frames) {
    await renderStill({ composition, serveUrl, inputProps: props, frame: f.frame, output: f.out, imageFormat: "jpeg", jpegQuality: 80, scale });
    out.push(f.out);
  }
  return out;
}

export async function renderVideo(
  props: CompositionProps,
  workDir: string,
  outFile: string,
  tracer: Tracer,
  serveUrl?: string,
): Promise<string> {
  return tracer
    .step("render", { model: "remotion", inputs: { width: props.width, height: props.height, shots: props.shots.length } }, async (rec) => {
      const url = serveUrl ?? (await bundleProject(workDir));
      const composition = await selectComposition({ serveUrl: url, id: "Main", inputProps: props });
      let lastPct = -10;
      await renderMedia({
        composition,
        serveUrl: url,
        codec: "h264",
        outputLocation: outFile,
        inputProps: props,
        crf: 18,
        onProgress: ({ progress }) => {
          const pct = Math.floor(progress * 100);
          if (pct >= lastPct + 10) {
            lastPct = pct;
            process.stdout.write(`  render ${pct}%\r`);
          }
        },
      });
      process.stdout.write("\n");
      rec.toolCall({
        tool: "remotion.renderMedia",
        arguments: { composition: "Main", codec: "h264", durationInFrames: composition.durationInFrames },
        result: { outFile },
      });
      return { outFile, durationInFrames: composition.durationInFrames, fps: composition.fps };
    })
    .then((r) => r.outFile);
}
