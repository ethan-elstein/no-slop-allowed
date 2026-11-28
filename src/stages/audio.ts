import { join } from "node:path";
import pLimit from "p-limit";
import type { Brief, Budget, Concept, Research, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { llmJson } from "../llm.js";
import { MODELS } from "../models.js";
import type { AudioTrack, RenderedShot } from "../types.js";
import { download, errMsg } from "../util.js";

/** ElevenLabs v3 preset voices, with a hint the planner can choose from. */
const VOICES: Record<string, string> = {
  Aria: "female, warm, expressive, mid-30s",
  Sarah: "female, soft, reassuring",
  Laura: "female, upbeat, quirky",
  Charlotte: "female, smooth, slightly British, confident",
  Alice: "female, British, clear, newsreader",
  Matilda: "female, friendly, warm",
  Jessica: "female, young, playful, conversational",
  Lily: "female, British, raspy, intimate",
  Roger: "male, laid-back, casual, resonant",
  Charlie: "male, Australian, natural, conversational",
  George: "male, British, warm storyteller",
  Callum: "male, intense, husky, gritty",
  River: "non-binary, calm, neutral, informative",
  Liam: "male, young, energetic, articulate",
  Will: "male, friendly, chill, optimistic",
  Eric: "male, smooth, trustworthy, classy",
  Chris: "male, natural, down-to-earth, casual",
  Brian: "male, deep, resonant, comforting",
  Daniel: "male, British, authoritative, broadcaster",
  Bill: "male, older, wise, mature",
};

export interface AudioPlan {
  voiceover: boolean;
  voice: string;
  voiceDirection: string;
  /** One optional line per shot; shots without a line are left to music and picture */
  lines: { shotId: string; text: string }[];
  music: { prompt: string; negative: string; bpm: number; energyCurve: string };
  rationale: string;
}

export interface AudioResult {
  plan: AudioPlan;
  shots: RenderedShot[];
  voice: AudioTrack[];
  music: AudioTrack | null;
}

const WORDS_PER_SEC = 2.6;

/** Words-per-second budget per shot, so the planner writes lines that fit. */
function wordBudget(s: RenderedShot) {
  return Math.max(2, Math.floor((s.durationSec - 0.3) * WORDS_PER_SEC));
}

/** Duration of a TTS clip from ElevenLabs word timestamps, else estimated from length. */
export function clipSeconds(out: any, text: string): number {
  // fal's ElevenLabs v3 returns an array of chunks: { characters[], character_end_times_seconds[] }.
  // Also accept a single chunk object or word-level { end } entries.
  const ts = out?.timestamps;
  const chunks: any[] = Array.isArray(ts) ? ts : ts ? [ts] : [];
  const ends: number[] = [];
  for (const c of chunks) {
    if (Array.isArray(c?.character_end_times_seconds)) ends.push(...c.character_end_times_seconds.map(Number));
    for (const k of ["end", "end_time", "endTime"]) if (c?.[k] != null) ends.push(Number(c[k]));
    if (Array.isArray(c?.words)) ends.push(...c.words.map((w: any) => Number(w.end ?? w.end_time ?? 0)));
  }
  const valid = ends.filter((n) => Number.isFinite(n) && n > 0);
  if (valid.length) return Math.max(...valid);
  return text.split(/\s+/).length / WORDS_PER_SEC + 0.3;
}

export async function makeAudio(
  brief: Brief,
  research: Research,
  concept: Concept,
  shots: RenderedShot[],
  endCardSec: number,
  budget: Budget,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<AudioResult | null> {
  if (budget === "draft") return null;

  // 1. Plan: does this film want a voice, what does it say per shot, what's the music?
  const plan = await llmJson<AudioPlan>(tracer, {
    name: "audio-plan",
    effort: "medium",
    inputs: { archetype: concept.archetype, shots: shots.length },
    system:
      "You are the sound designer and copywriter on a short brand film. A voiceover must add something the picture and on-screen captions don't already say: a point of view, a turn, a punchline. Fewer, sharper words beat narration of what's on screen. Write music prompts like a music supervisor: genre, instrumentation, tempo, texture, how it builds. Instrumental only.",
    prompt: `Product: ${brief.name}. ${brief.description}
Brand voice lines: ${research.brandVoice.join(" | ")}
${research.brandStyle ? `Their usual style: ${research.brandStyle}` : ""}

Concept (${concept.archetype}): "${concept.title}" — ${concept.logline}
Hook: ${concept.hook}
Concept audio notes (non-binding): music: ${concept.audio.music}; sfx: ${concept.audio.sfx ?? "none"}

Shots (id, kind, seconds, on-screen copy, purpose, max VO words):
${shots
  .map(
    (s) =>
      `${s.id} | ${s.kind} | ${s.durationSec}s | ${[s.caption, ...(s.lines ?? [])].filter(Boolean).join(" / ") || "-"} | ${s.purpose} | ${wordBudget(s)}`,
  )
  .join("\n")}
End card: ${endCardSec}s

Decide:
- voiceover: true for most formats; false only if the film is genuinely music-led (e.g. a beat built on screen) where a voice would get in the way.
- voice: one of ${Object.entries(VOICES)
      .map(([k, v]) => `${k} (${v})`)
      .join("; ")}.
- voiceDirection: delivery in a few words (pace, attitude).
- lines: for SOME shots (not all — leave room to breathe), one line each, within that shot's max words. Lines must not repeat the on-screen copy verbatim. The last line may land on the final shot. ElevenLabs v3 audio tags like [whispers], [laughs], [sighs] are allowed sparingly.
- music: prompt (genre, instruments, tempo, texture, build to a button ending), negative (what to avoid, e.g. "vocals, generic corporate ukulele"), bpm, energyCurve (one sentence).

Return { "voiceover": boolean, "voice": string, "voiceDirection": string, "lines": [{ "shotId": string, "text": string }], "music": { "prompt": string, "negative": string, "bpm": number, "energyCurve": string }, "rationale": string }`,
  });
  if (!VOICES[plan.voice]) plan.voice = "George";
  plan.lines = plan.voiceover ? (plan.lines ?? []).filter((l) => l.text?.trim() && shots.some((s) => s.id === l.shotId)) : [];

  // 2. Voice clips, one per line, in parallel
  const limit = pLimit(4);
  const clips = new Map<string, { file: string; seconds: number; text: string }>();
  await Promise.all(
    plan.lines.map((line) =>
      limit(async () => {
        try {
          const out = await falRun<{ audio?: { url: string }; timestamps?: unknown }>(
            tracer,
            `vo-${line.shotId}`,
            MODELS.tts,
            { text: line.text, voice: plan.voice, stability: 0.5, timestamps: true, output_format: "mp3_44100_128" },
            { meta: { voiceDirection: plan.voiceDirection } },
          );
          if (!out.audio?.url) throw new Error("no audio returned");
          const file = join("audio", `vo-${line.shotId}.mp3`);
          await download(out.audio.url, join(workDir, file));
          clips.set(line.shotId, { file, seconds: clipSeconds(out, line.text), text: line.text });
        } catch (err) {
          fallbacks.push(`vo-${line.shotId}: ${errMsg(err)}; line dropped`);
        }
      }),
    ),
  );

  // 3. Fit picture to voice: a shot is at least as long as its line (+ breath). Lines never overlap.
  const fitted = shots.map((s) => {
    const c = clips.get(s.id);
    const need = c ? Math.round((c.seconds + 0.45) * 10) / 10 : 0;
    return need > s.durationSec ? { ...s, durationSec: need } : s;
  });
  const voice: AudioTrack[] = [];
  let t = 0;
  let prevEnd = 0;
  for (const s of fitted) {
    const c = clips.get(s.id);
    if (c) {
      const start = Math.max(t + 0.15, prevEnd + 0.15);
      voice.push({ file: c.file, startSec: Math.round(start * 100) / 100, durationSec: c.seconds, label: c.text });
      prevEnd = start + c.seconds;
    }
    t += s.durationSec;
  }
  const total = t + endCardSec;

  // 4. Music bed for the whole film
  let music: AudioTrack | null = null;
  try {
    const premium = budget === "premium";
    const prompt = `${plan.music.prompt}. Around ${plan.music.bpm} BPM. ${plan.music.energyCurve}. Instrumental.`;
    const out = premium
      ? await falRun<{ audio?: { url: string } }>(tracer, "music", MODELS.musicPremium, {
          prompt,
          music_length_ms: Math.ceil(total + 1) * 1000,
          force_instrumental: true,
          output_format: "mp3_44100_128",
        })
      : await falRun<{ audio?: { url: string } }>(tracer, "music", MODELS.music, {
          prompt,
          negative_prompt: `${plan.music.negative}, vocals, singing, speech`,
          duration: Math.ceil(total + 1),
          output_format: "mp3",
        });
    if (!out.audio?.url) throw new Error("no audio returned");
    const file = join("audio", "music.mp3");
    await download(out.audio.url, join(workDir, file), 60_000);
    music = { file, startSec: 0, durationSec: total, label: plan.music.prompt };
  } catch (err) {
    fallbacks.push(`music: ${errMsg(err)}; rendered without music`);
  }

  return { plan, shots: fitted, voice, music };
}
