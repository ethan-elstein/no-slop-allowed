/** All model IDs in one place so they can be swapped during the day. */
export const MODELS = {
  /** Reasoning, writing, critique */
  llm: "claude-opus-5-5",
  /** Cheaper extraction work */
  llmFast: "claude-sonnet-5-5",

  /** Keyframes. Input: prompt, aspect_ratio, resolution. Output: images[].url */
  image: "blackforestlabs/flux-3/text-to-image",
  imageFallback: "bytedance/seedream/v5.5/text-to-image",

  // Used from phase 2 on
  imageToVideo: "kling/v4/image-to-video",
  imageToVideoFast: "kling/v4/flash/image-to-video",
  tts: "fal-ai/elevenlabs/tts/eleven-v3",
  music: "elevenlabs/music/v2.5",
} as const;
