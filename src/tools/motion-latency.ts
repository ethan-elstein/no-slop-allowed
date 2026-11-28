// Time image-to-video candidates on one small frame. usage: npx tsx src/tools/motion-latency.ts <frame.jpg>
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fal } from "@fal-ai/client";
fal.config({ credentials: process.env.FAL_KEY });
const url = await fal.storage.upload(new Blob([await readFile(process.argv[2])], { type: "image/jpeg" }));
const runs: [string, Record<string, unknown>][] = [
  ["kling/v4/flash/image-to-video", { start_image_url: url, prompt: "slow push-in", duration: 3, resolution: "720p" }],
  ["minimax/h3-max-turbo/image-to-video", { image_url: url, prompt: "slow push-in", duration: 5, resolution: "768P", prompt_expansion_mode: "balanced" }],
];
await Promise.all(runs.map(async ([ep, input]) => {
  const t0 = Date.now();
  try {
    await fal.subscribe(ep, { input, timeout: 200_000 } as any);
    console.log(`${ep.padEnd(40)} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  } catch (e: any) {
    console.log(`${ep.padEnd(40)} ERROR ${((Date.now() - t0) / 1000).toFixed(0)}s ${e?.message}`);
  }
}));
