// Bounded test: does a music model follow the BPM in its prompt? Generates one track per BPM and runs beat detection.
// usage: npx tsx src/tools/music-tempo-test.ts <endpoint> <bpm> [bpm...]
import "dotenv/config";
import { mkdir } from "node:fs/promises";
import { fal } from "@fal-ai/client";
import { detectBeatGrid } from "../stages/beat.js";
import { download } from "../util.js";
fal.config({ credentials: process.env.FAL_KEY });
const [endpoint, ...bpms] = process.argv.slice(2);
await mkdir("outputs/.tempo-test", { recursive: true });
await Promise.all(bpms.map(async (b) => {
  const bpm = Number(b);
  const t0 = Date.now();
  const prompt = `Instrumental lo-fi hip hop beat, dry punchy drums, ${bpm} BPM, steady four-on-the-floor kick on every beat, short bass stabs`;
  const input = endpoint.includes("cassette") ? { prompt, duration: 20 } : { prompt, duration: 20, output_format: "mp3" };
  const r: any = await fal.subscribe(endpoint, { input });
  const url = r.data.audio_file?.url ?? r.data.audio?.url;
  const file = `outputs/.tempo-test/${endpoint.replace(/\W+/g, "_")}-${bpm}.mp3`;
  await download(url, file);
  const g = await detectBeatGrid(file, bpm);
  console.log(`${endpoint} requested ${bpm} → detected ${g.bpm} verified=${g.verified} phase=${g.phaseConfidence} latency=${((Date.now() - t0) / 1000).toFixed(1)}s`);
}));
