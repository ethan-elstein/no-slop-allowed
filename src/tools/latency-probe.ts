// Measure current fal latency for the calls the pipeline depends on.
// usage: npx tsx src/tools/latency-probe.ts
import "dotenv/config";
import { fal } from "@fal-ai/client";
fal.config({ credentials: process.env.FAL_KEY });
const time = async (name: string, endpoint: string, input: Record<string, unknown>) => {
  const t0 = Date.now();
  try {
    await fal.subscribe(endpoint, { input });
    console.log(`${name.padEnd(14)} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e: any) {
    console.log(`${name.padEnd(14)} ERROR after ${((Date.now() - t0) / 1000).toFixed(1)}s: ${e?.message}`);
  }
};
await Promise.all([
  time("eleven-v3", "fal-ai/elevenlabs/tts/eleven-v3", { text: "Quick latency check.", voice: "River" }),
  time("eleven-turbo", "fal-ai/elevenlabs/tts/turbo-v2.5", { text: "Quick latency check.", voice: "River" }),
  time("minimax-tts", "fal-ai/minimax/speech-2.8-turbo", { text: "Quick latency check." }),
  time("klein", "blackforestlabs/flux-3/klein/text-to-image", { prompt: "a red apple on a table", image_size: { width: 512, height: 512 } }),
]);
