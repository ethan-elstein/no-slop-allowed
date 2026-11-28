// Run beat detection on a music file. usage: npx tsx src/tools/beat-check.ts <music.mp3> <requestedBpm>
import { detectBeatGrid } from "../stages/beat.js";
const t0 = Date.now();
console.log(await detectBeatGrid(process.argv[2], Number(process.argv[3] ?? 0)), `${Date.now() - t0}ms`);
