import { join } from "node:path";
import pLimit from "p-limit";
import type { Brief, Budget, Concept, Research, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { llmJson } from "../llm.js";
import { MODELS } from "../models.js";
import type { AudioTrack, RenderedShot } from "../types.js";
import type { StylePack } from "../style.js";
import { download, errMsg } from "../util.js";
import { selectVoiceTake, SPOKEN_WORDS_PER_SEC, wordBudget, type VoiceLine, type VoiceTake } from "./voice-copy.js";

/**
 * ElevenLabs v3 preset voices the planner may use. Deliberately limited to the
 * less-heard presets: the popular ones (Rachel, Adam, Brian, Liam, Jessica,
 * Matilda, Sarah) and the ubiquitous "warm narrator" voices (George, Daniel,
 * Charlotte, Aria) are what people recognise as "the AI voice", so they're out.
 */
const VOICES: Record<string, string> = {
  River: "non-binary, calm, neutral, informative",
  Lily: "female, British, raspy, intimate",
  Callum: "male, intense, husky, gritty",
  Bill: "male, older, wise, mature",
  Chris: "male, natural, down-to-earth, casual",
  Laura: "female, upbeat, quirky",
  Alice: "female, British, clear",
};
const DEFAULT_VOICE = "River";

export interface AudioPlan {
  voiceover: boolean;
  voice: string;
  voiceDirection: string;
  /** One optional line per shot; shots without a line are left to music and picture */
  lines: VoiceLine[];
  music: { prompt: string; negative: string; bpm: number; energyCurve: string };
  rationale: string;
}

type AudioDraft = Omit<AudioPlan, "lines" | "voiceDirection"> & {
  takes: VoiceTake[];
  preferredTake: number;
};

export interface VoiceClip {
  shotId: string;
  file: string;
  /** Timeline seconds (first to last spoken sound, at VOICE_RATE) */
  seconds: number;
  text: string;
  /** Leading silence in the source file */
  trimStartSec?: number;
}

export interface AudioResult {
  plan: AudioPlan;
  /** Shots lengthened to fit their voice lines */
  shots: RenderedShot[];
  /** Minimum length per shot (its voice line + breath), in shot order */
  minDurations: number[];
  /** Generated voice clips; place them with placeVoice() once cuts are final */
  clips: VoiceClip[];
  music: AudioTrack | null;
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
  return text.split(/\s+/).length / SPOKEN_WORDS_PER_SEC + 0.3;
}

/** Time of the first spoken character (leading silence to skip), from the same timestamps. */
export function clipStartSeconds(out: any): number {
  const ts = out?.timestamps;
  const chunks: any[] = Array.isArray(ts) ? ts : ts ? [ts] : [];
  const starts: number[] = [];
  for (const c of chunks) {
    const chars: string[] = Array.isArray(c?.characters) ? c.characters : [];
    const st: number[] = Array.isArray(c?.character_start_times_seconds) ? c.character_start_times_seconds.map(Number) : [];
    st.forEach((t, i) => {
      if (chars[i] === undefined || /\S/.test(chars[i])) starts.push(t);
    });
  }
  const valid = starts.filter((n) => Number.isFinite(n) && n >= 0);
  return valid.length ? Math.max(0, Math.min(...valid) - 0.03) : 0;
}

/** Voice plays this much faster than generated (pitch-preserving); everything is a bit quicker. */
export const VOICE_RATE = 1.12;

/** How many lines, and how much of the runtime, the voice should carry for each density. */
const DENSITY: Record<StylePack["voice"], string> = {
  dense: "Write 3–5 lines spread across the film so the voice carries at least half the runtime, quick and direct.",
  medium: "Write 2–4 lines; the voice carries about a third of the runtime.",
  light: "Write 1–2 short lines at most (a hook and/or a payoff), or none if the music should lead.",
};

/**
 * A line attached to a shot may run on over the next shots (until the next line), so with
 * fast cuts the word budget comes from a span of up to 3 shots / 3.5s, at the sped-up rate.
 */
function budgetView(shots: RenderedShot[]): RenderedShot[] {
  return shots.map((s, i) => {
    let span = 0;
    for (let k = i; k < Math.min(shots.length, i + 3) && span < 3.5; k++) span += shots[k].durationSec;
    return { ...s, durationSec: Math.round(Math.min(3.5, span) * VOICE_RATE * 100) / 100 };
  });
}

export async function makeAudio(
  brief: Brief,
  research: Research,
  concept: Concept,
  shots: RenderedShot[],
  endCardSec: number,
  budget: Budget,
  style: StylePack,
  workDir: string,
  tracer: Tracer,
  fallbacks: string[],
): Promise<AudioResult | null> {
  if (budget === "draft") return null;
  const view = budgetView(shots);

  // 1. Plan: does this film want a voice, what does it say per shot, what's the music?
  const draft = await llmJson<AudioDraft>(tracer, {
    name: "audio-plan",
    effort: "medium",
    inputs: { archetype: concept.archetype, shots: shots.length },
    system: `You write short films for the ear. Give the speaker a concrete reason to say these words to one person. Find the odd observation, small friction or turn in this particular brief. Let the image carry the explanation. Let the voice add subtext or finish the joke.

Write exact words a person would say in one breath. Fragments, contractions, plain verbs and unequal sentence lengths are welcome. Use pauses and a few silent shots. Never repeat a caption, list benefits, use announcer copy, imitate a real person, invent a testimonial or include performance tags in spoken text. Avoid stock intros, tidy slogans and rhetorical filler. A small real detail should carry more weight than the brand name.

For a sense of rhythm: “I wrote ‘Thursday.’ There were three Thursdays.” The first line admits something and the second changes its meaning. Use the principle for this film's own subject and voice. The two takes must have different ideas and payoffs, not two readings of the same copy.`,
    prompt: `Product: ${brief.name}. ${brief.description}
Brand voice lines: ${research.brandVoice.join(" | ")}
${research.brandStyle ? `Their usual style: ${research.brandStyle}` : ""}
Verified facts: ${research.facts.join(" | ")}
Fresh angles: ${(research.angles ?? []).join(" | ")}
Tropes to avoid: ${(research.overusedTropes ?? []).join(" | ")}

Concept (${concept.archetype}): "${concept.title}" — ${concept.logline}
Hook: ${concept.hook}
Concept audio notes (non-binding): music: ${concept.audio.music}; sfx: ${concept.audio.sfx ?? "none"}

Shots (id, kind, seconds, on-screen copy, purpose, max VO words for a line starting here — a line may run on over the next shots):
${shots
  .map(
    (s, i) =>
      `${s.id} | ${s.kind} | ${s.durationSec}s | ${[s.caption, ...(s.lines ?? [])].filter(Boolean).join(" / ") || "-"} | ${s.purpose} | ${wordBudget(view[i])}`,
  )
  .join("\n")}
End card: ${endCardSec}s

PACE: this is a fast film (cuts every ${style.shotSec[0]}–${style.shotSec[1]}s). ${DENSITY[style.voice]} Delivery is quick and energetic, never languid; no long pauses inside or between lines.
Music: ${style.bpm[0]}–${style.bpm[1]} BPM, starting on beat one at full energy (no intro, no fade-in), driving and punchy, ending on a hard button.

Decide:
- voiceover: true when a speaker adds a specific point of view, useful tension or a payoff. Otherwise false, with takes: [].
- voice: one of ${Object.entries(VOICES)
      .map(([k, v]) => `${k} (${v})`)
      .join("; ")}.
- takes: when voiceover is true, write two genuinely different short scripts. Describe who is speaking and why in pointOfView and the pace and attitude in voiceDirection. Follow the PACE line-count guidance above. Each line must fit its shot's max words. Read each line aloud mentally and cut whatever reads like an ad headline. Leave some shots silent and land the turn before the end card.
- preferredTake: zero-based index of the take with the more natural spoken rhythm and the stronger payoff. Use -1 for a music-led film. Give the reason in rationale.
- music: prompt (genre, instruments, tempo, texture, build to a button ending), negative (what to avoid, e.g. "vocals, generic corporate ukulele"), bpm, energyCurve (one sentence).

Return { "voiceover": boolean, "voice": string, "takes": [{ "pointOfView": string, "voiceDirection": string, "lines": [{ "shotId": string, "text": string }] }], "preferredTake": number, "music": { "prompt": string, "negative": string, "bpm": number, "energyCurve": string }, "rationale": string }`,
  });
  const draftTakes = draft.voiceover && Array.isArray(draft.takes) ? draft.takes.slice(0, 2) : [];
  const selected = await tracer.step(
    "voice-copy-selection",
    { inputs: { preferredTake: draft.preferredTake, takes: draftTakes, shotWordBudgets: shots.map((shot) => ({ id: shot.id, words: wordBudget(shot) })) } },
    async () => selectVoiceTake(draftTakes, draft.preferredTake, view),
  );
  const plan: AudioPlan = {
    voiceover: selected.take !== null,
    voice: draft.voice,
    voiceDirection: selected.take?.voiceDirection ?? "",
    lines: selected.take?.lines ?? [],
    music: draft.music,
    rationale: draft.voiceover && !selected.take
      ? "No voiceover take passed the spoken copy checks. The film uses music and picture."
      : selected.take && selected.chosenIndex !== draft.preferredTake
        ? `Used the alternate take after copy checks. Point of view: ${selected.take.pointOfView}`
        : draft.rationale,
  };
  if (!Object.hasOwn(VOICES, plan.voice)) plan.voice = DEFAULT_VOICE;

  // 2. Voice clips, one per line, in parallel
  const limit = pLimit(4);
  const clips = new Map<string, { file: string; seconds: number; text: string; trimStartSec: number }>();
  await Promise.all(
    plan.lines.map((line) =>
      limit(async () => {
        try {
          // Measured normal latency is ~3s; a call that takes longer is stuck, so cap it and fall
          // back to the faster turbo model rather than waiting minutes (seen under fal load).
          const input = { text: line.text, voice: plan.voice, stability: 0.5, timestamps: true, output_format: "mp3_44100_128" };
          let out: { audio?: { url: string }; timestamps?: unknown };
          try {
            out = await falRun(tracer, `vo-${line.shotId}`, MODELS.tts, input, { timeoutMs: 45_000, tries: 2, meta: { voiceDirection: plan.voiceDirection } });
          } catch (err) {
            fallbacks.push(`vo-${line.shotId}: ${errMsg(err)}; retried on ${MODELS.ttsFallback}`);
            // turbo-v2.5 has no output_format field (its schema rejects it), so send only what it accepts
            const { output_format: _fmt, ...turboInput } = input;
            out = await falRun(tracer, `vo-${line.shotId}-turbo`, MODELS.ttsFallback, turboInput, { timeoutMs: 45_000, tries: 1, meta: { voiceDirection: plan.voiceDirection } });
          }
          if (!out.audio?.url) throw new Error("no audio returned");
          const file = join("audio", `vo-${line.shotId}.mp3`);
          await download(out.audio.url, join(workDir, file));
          // Timeline length: from the first spoken sound to the last, at the sped-up rate.
          const trimStartSec = clipStartSeconds(out);
          const seconds = Math.round(((clipSeconds(out, line.text) - trimStartSec) / VOICE_RATE) * 100) / 100;
          clips.set(line.shotId, { file, seconds, text: line.text, trimStartSec });
        } catch (err) {
          fallbacks.push(`vo-${line.shotId}: ${errMsg(err)}; line dropped`);
        }
      }),
    ),
  );

  // 3. Lines may run on over the following shots, so picture isn't stretched to fit voice here;
  //    run.ts only extends the last shot if the final line would outlast the film.
  const minDurations = shots.map((s) => Math.min(s.durationSec, Math.max(0.3, style.shotSec[0] * 0.8)));
  const fitted = shots;
  // Margin so later beat-snapping (which can push cuts later by up to a beat) never runs past the music.
  const total = fitted.reduce((a, s) => a + s.durationSec, 0) + endCardSec + 2.5;

  // 4. Music bed for the whole film
  let music: AudioTrack | null = null;
  try {
    const premium = budget === "premium";
    const prompt = `${plan.music.prompt}. Around ${plan.music.bpm} BPM. ${plan.music.energyCurve}. Starts immediately on beat one at full energy, no intro, no fade-in; tight and punchy. Instrumental.`;
    const out = premium
      ? await falRun<{ audio?: { url: string } }>(tracer, "music", MODELS.musicPremium, {
          prompt,
          music_length_ms: Math.ceil(total) * 1000,
          force_instrumental: true,
          output_format: "mp3_44100_128",
        })
      : await falRun<{ audio?: { url: string } }>(tracer, "music", MODELS.music, {
          prompt,
          negative_prompt: `${plan.music.negative}, vocals, singing, speech`,
          duration: Math.ceil(total),
          output_format: "mp3",
        });
    if (!out.audio?.url) throw new Error("no audio returned");
    const file = join("audio", "music.mp3");
    await download(out.audio.url, join(workDir, file), 60_000);
    music = { file, startSec: 0, durationSec: total, label: plan.music.prompt };
  } catch (err) {
    fallbacks.push(`music: ${errMsg(err)}; rendered without music`);
  }

  return { plan, shots: fitted, minDurations, clips: [...clips.entries()].map(([shotId, c]) => ({ shotId, ...c })), music };
}

/**
 * Place voice lines on the final timeline (after any beat snapping). Each line
 * starts 0.15s into its shot and never overlaps the previous one. One deliberate
 * J-cut: the line on the reveal shot (else the last line) starts 0.35s before
 * its cut, so the voice pulls the viewer across it — only if that doesn't collide.
 */
export function placeVoice(shots: RenderedShot[], clips: VoiceClip[]): AudioTrack[] {
  const byShot = new Map(clips.map((c) => [c.shotId, c]));
  const order = shots.filter((s) => byShot.has(s.id)).map((s) => s.id);
  const jcutId = shots.find((s) => s.beat === "reveal" && byShot.has(s.id))?.id ?? order[order.length - 1];
  const voice: AudioTrack[] = [];
  let t = 0;
  let prevEnd = 0;
  for (const s of shots) {
    const c = byShot.get(s.id);
    if (c) {
      let start = Math.max(t + 0.05, prevEnd + 0.1);
      let jcut = false;
      if (s.id === jcutId && order.length > 0 && t - 0.3 >= prevEnd + 0.1 && t > 0.5) {
        start = t - 0.3;
        jcut = true;
      }
      voice.push({ file: c.file, startSec: Math.round(start * 100) / 100, durationSec: c.seconds, label: c.text, trimStartSec: c.trimStartSec, ...(jcut ? { jcut } : {}) });
      prevEnd = start + c.seconds;
    }
    t += s.durationSec;
  }
  return voice;
}
