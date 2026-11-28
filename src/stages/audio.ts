import { join } from "node:path";
import pLimit from "p-limit";
import type { Brief, Budget, Concept, Research, Tracer } from "../contracts.js";
import { falRun } from "../fal.js";
import { llmJson } from "../llm.js";
import { MODELS } from "../models.js";
import type { AudioTrack, RenderedShot } from "../types.js";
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
  seconds: number;
  text: string;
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

Shots (id, kind, seconds, on-screen copy, purpose, max VO words):
${shots
  .map(
    (s) =>
      `${s.id} | ${s.kind} | ${s.durationSec}s | ${[s.caption, ...(s.lines ?? [])].filter(Boolean).join(" / ") || "-"} | ${s.purpose} | ${wordBudget(s)}`,
  )
  .join("\n")}
End card: ${endCardSec}s

Decide:
- voiceover: true when a speaker adds a specific point of view, useful tension or a payoff. Otherwise false, with takes: [].
- voice: one of ${Object.entries(VOICES)
      .map(([k, v]) => `${k} (${v})`)
      .join("; ")}.
- takes: when voiceover is true, write two genuinely different short scripts. Describe who is speaking and why in pointOfView and the pace and attitude in voiceDirection. Use one to four short lines across the whole film. Each line must fit its shot's max words. Read each line aloud mentally and cut whatever reads like an ad headline. Leave some shots silent and land the turn before the end card.
- preferredTake: zero-based index of the take with the more natural spoken rhythm and the stronger payoff. Use -1 for a music-led film. Give the reason in rationale.
- music: prompt (genre, instruments, tempo, texture, build to a button ending), negative (what to avoid, e.g. "vocals, generic corporate ukulele"), bpm, energyCurve (one sentence).

Return { "voiceover": boolean, "voice": string, "takes": [{ "pointOfView": string, "voiceDirection": string, "lines": [{ "shotId": string, "text": string }] }], "preferredTake": number, "music": { "prompt": string, "negative": string, "bpm": number, "energyCurve": string }, "rationale": string }`,
  });
  const draftTakes = draft.voiceover && Array.isArray(draft.takes) ? draft.takes.slice(0, 2) : [];
  const selected = await tracer.step(
    "voice-copy-selection",
    { inputs: { preferredTake: draft.preferredTake, takes: draftTakes, shotWordBudgets: shots.map((shot) => ({ id: shot.id, words: wordBudget(shot) })) } },
    async () => selectVoiceTake(draftTakes, draft.preferredTake, shots),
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

  // 3. Fit picture to voice: a shot is at least as long as its line (+ breath).
  const minDurations = shots.map((s) => {
    const c = clips.get(s.id);
    return c ? Math.round((c.seconds + 0.45) * 10) / 10 : 0.8;
  });
  const fitted = shots.map((s, i) => (minDurations[i] > s.durationSec ? { ...s, durationSec: minDurations[i] } : s));
  // Margin so later beat-snapping (which can push cuts later by up to a beat) never runs past the music.
  const total = fitted.reduce((a, s) => a + s.durationSec, 0) + endCardSec + 2.5;

  // 4. Music bed for the whole film
  let music: AudioTrack | null = null;
  try {
    const premium = budget === "premium";
    const prompt = `${plan.music.prompt}. Around ${plan.music.bpm} BPM. ${plan.music.energyCurve}. Instrumental.`;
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
      let start = Math.max(t + 0.15, prevEnd + 0.15);
      let jcut = false;
      if (s.id === jcutId && order.length > 0 && t - 0.35 >= prevEnd + 0.15 && t > 0.5) {
        start = t - 0.35;
        jcut = true;
      }
      voice.push({ file: c.file, startSec: Math.round(start * 100) / 100, durationSec: c.seconds, label: c.text, ...(jcut ? { jcut } : {}) });
      prevEnd = start + c.seconds;
    }
    t += s.durationSec;
  }
  return voice;
}
