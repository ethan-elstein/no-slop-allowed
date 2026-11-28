import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Tracer } from "../contracts.js";
import type { CompositionProps } from "../types.js";

export async function renderVideo(props: CompositionProps, workDir: string, outFile: string, tracer: Tracer): Promise<string> {
  return tracer.step(
    "render",
    { model: "remotion", inputs: { width: props.width, height: props.height, shots: props.shots.length } },
    async (rec) => {
      const serveUrl = await bundle({
        entryPoint: resolve("remotion/index.ts"),
        publicDir: resolve(workDir),
        // Must live outside publicDir, or the bundler copies the bundle into itself.
        outDir: await mkdtemp(join(tmpdir(), "nsa-bundle-")),
        // Source uses NodeNext-style ".js" imports for .ts/.tsx files.
        webpackOverride: (config) => ({
          ...config,
          resolve: {
            ...config.resolve,
            extensionAlias: { ".js": [".tsx", ".ts", ".js"] },
          },
        }),
      });
      const composition = await selectComposition({ serveUrl, id: "Main", inputProps: props });
      let lastPct = -10;
      await renderMedia({
        composition,
        serveUrl,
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
    },
  ).then((r) => r.outFile);
}
