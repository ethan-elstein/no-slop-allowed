/** All model IDs in one place so they can be swapped during the day. Prices from fal's pricing API, 2026-11-28. */
export const MODELS = {
  /** Reasoning, writing, critique, research (effort set per call) */
  llm: "claude-opus-5-5",

  /** Keyframes. draft budget makes none; standard uses klein; premium uses flux-3. */
  image: {
    /** $0.009/MP (~$0.02 per 9:16 frame) — text-to-image */
    cheap: "blackforestlabs/flux-3/klein/text-to-image",
    /** $0.009/MP — same model, conditioned on up to 10 reference images */
    cheapRef: "blackforestlabs/flux-3/klein/edit-image",
    /** $0.048/image */
    premium: "blackforestlabs/flux-3/text-to-image",
    /** $0.048/image, with references */
    premiumRef: "blackforestlabs/flux-3/edit-image",
    /** $0.08/image — only used in the blind opening-frame comparison */
    nano: "fal-ai/nano-banana-2",
    nanoRef: "fal-ai/nano-banana-2/edit",
  },

  /** Blind judge for the opening frame, via fal's openrouter/router/vision ($0.01 + tokens) */
  judge: process.env.OPENING_JUDGE_MODEL || "anthropic/claude-opus-5.5",

  /** Motion pass on the opening frame: $0.019/s × 5s */
  imageToVideoCheap: "minimax/h3-max-turbo/image-to-video",
  /** Start/end-frame transition between two approved frames: $0.157/s × 3s, ~3 min (opt in: NSA_TRANSITION=1) */
  transition: "kling/v4/image-to-video",
  /** Voiceover, $0.10 / 1k characters (returns word timestamps) */
  tts: "fal-ai/elevenlabs/tts/eleven-v3",
  /** Faster fallback voice (~5s normal), used when v3 stalls. Same input shape with timestamps. */
  ttsFallback: "fal-ai/elevenlabs/tts/turbo-v2.5",
  /** Music bed on fast/standard, $0.02 per track */
  music: "fal-ai/stable-audio-3/small/music/text-to-audio",
  /** Music bed on premium, $0.60 / min */
  musicPremium: "elevenlabs/music/v2.5",

  /** Premium motion on key shots and one-take films: Kling v4, $0.157/s (3s clips ≈ $0.47) */
  imageToVideo: "kling/v4/image-to-video",
} as const;
