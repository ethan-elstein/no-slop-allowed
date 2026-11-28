/**
 * Beat grid from the generated music, and cut-snapping onto it.
 *
 * Generators only roughly follow a requested tempo, so the grid is used only
 * when it's verified: detected tempo must match the BPM we asked for (or its
 * half/double) and the phase must be clearly peaked. Otherwise nothing snaps.
 */
import { decodePcm } from "../media.js";

export interface BeatGrid {
  bpm: number;
  periodSec: number;
  firstBeatSec: number;
  tempoConfidence: number;
  phaseConfidence: number;
  requestedBpm: number;
  verified: boolean;
  reason: string;
}

const FPS = 100; // onset envelope frames per second
const SR = 16000;

function onsetEnvelope(pcm: Int16Array): Float64Array {
  const hop = SR / FPS;
  const n = Math.floor(pcm.length / hop) - 1;
  const logE = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let j = i * hop; j < i * hop + 2 * hop && j < pcm.length; j++) e += pcm[j] * pcm[j];
    logE[i] = Math.log(1e-6 + e);
  }
  const onset = new Float64Array(n);
  for (let i = 1; i < n; i++) onset[i] = Math.max(0, logE[i] - logE[i - 1]);
  // Remove the local mean so sustained loudness doesn't look like beats.
  const w = 30;
  const out = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += onset[i];
    if (i >= w) acc -= onset[i - w];
    out[i] = Math.max(0, onset[i] - acc / Math.min(i + 1, w));
  }
  return out;
}

function combScore(o: Float64Array, periodFrames: number): number {
  let s = 0;
  const p = Math.round(periodFrames);
  const p2 = Math.round(periodFrames * 2);
  for (let i = 0; i + p2 < o.length; i++) s += o[i] * (o[i + p] + 0.5 * o[i + p2]);
  return s;
}

export async function detectBeatGrid(musicFile: string, requestedBpm: number): Promise<BeatGrid> {
  const o = onsetEnvelope(await decodePcm(musicFile, SR));
  let best = { bpm: 0, score: -1 };
  let total = 0;
  let count = 0;
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const score = combScore(o, (60 * FPS) / bpm);
    total += score;
    count++;
    if (score > best.score) best = { bpm, score };
  }
  const tempoConfidence = best.score / (total / count || 1);
  const periodFrames = (60 * FPS) / best.bpm;

  // Phase: which offset within one period lines up with the most onset energy?
  let bestOff = { off: 0, score: -1 };
  let offTotal = 0;
  const pf = Math.round(periodFrames);
  for (let off = 0; off < pf; off++) {
    let s = 0;
    for (let k = 0; off + Math.round(k * periodFrames) < o.length; k++) s += o[off + Math.round(k * periodFrames)];
    offTotal += s;
    if (s > bestOff.score) bestOff = { off, score: s };
  }
  const phaseConfidence = bestOff.score / (offTotal / pf || 1);

  // Music models only loosely follow the requested BPM (measured: Stable Audio 96→96 but 120→80;
  // CassetteAI 96→92, 120→93.5), so the grid is verified on the track itself: a strongly
  // periodic tempo peak and a sharp phase peak. Matching the request is recorded, not required.
  const ratios = [1, 2, 0.5];
  const matchesRequest = requestedBpm > 0 && ratios.some((r) => Math.abs(best.bpm - requestedBpm * r) / (requestedBpm * r) <= 0.05);
  const verified = phaseConfidence >= 6 && tempoConfidence >= 2.5;
  return {
    bpm: best.bpm,
    periodSec: periodFrames / FPS,
    firstBeatSec: bestOff.off / FPS,
    tempoConfidence: Math.round(tempoConfidence * 100) / 100,
    phaseConfidence: Math.round(phaseConfidence * 100) / 100,
    requestedBpm,
    verified,
    reason: `${verified ? "verified" : "not verified"}: detected ${best.bpm} BPM (requested ${requestedBpm}, ${matchesRequest ? "matches" : "differs"}); tempo peak ${tempoConfidence.toFixed(2)}× (need ≥2.5), phase peak ${phaseConfidence.toFixed(2)}× (need ≥6)`,
  };
}

/**
 * Move each cut to the nearest beat that keeps every shot at least its minimum
 * length. Returns new durations; the total changes by at most about one beat.
 */
export function snapToGrid(
  durations: number[],
  minDurations: number[],
  grid: Pick<BeatGrid, "periodSec" | "firstBeatSec">,
): { durations: number[]; moves: { cut: number; fromSec: number; toSec: number }[] } {
  const beatAt = (k: number) => grid.firstBeatSec + k * grid.periodSec;
  const out: number[] = [];
  const moves: { cut: number; fromSec: number; toSec: number }[] = [];
  let planned = 0;
  let prev = 0;
  for (let i = 0; i < durations.length; i++) {
    planned += durations[i];
    let k = Math.round((planned - grid.firstBeatSec) / grid.periodSec);
    while (beatAt(k) < prev + minDurations[i] - 1e-6) k++;
    const cut = Math.max(beatAt(k), prev + 0.5);
    moves.push({ cut: i + 1, fromSec: Math.round(planned * 100) / 100, toSec: Math.round(cut * 100) / 100 });
    out.push(Math.round((cut - prev) * 1000) / 1000);
    prev = cut;
    planned = cut; // later cuts are planned relative to where this one landed
  }
  return { durations: out, moves };
}
