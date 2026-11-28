# Harness plan: brief → finished video

One command takes a brief, decides what to make and outputs `outputs/<brief>/final.mp4` plus `traces.json`.

```bash
npx tsx src/run.ts briefs/01-ep-133.md [--seed 42] [--budget standard]
```

## Who owns what

| Area | Owner | Files |
|---|---|---|
| Harness: CLI, tracer, research, shot list, fal calls, critics on frames/final, Remotion, outputs | Claude | everything except below |
| Concept generation and selection (stages 3–4): seeded brief rewrites, parallel pitches, scoring against the original brief, archetype choice from history | Codex | `src/concepts/**` |
| The contract between them | both agree before changing | `src/contracts.ts` |

**Integration point:** the harness calls `selectConcept(input)` from `src/concepts/index.ts` and gets back a `ConceptStageOutput`. Its `chosen` concept feeds the shot-list stage. Until Codex's version lands, a stub returns [fixtures/concept-output.example.json](fixtures/concept-output.example.json), so neither side blocks the other.

Rules for working in parallel:
- Codex works in its own checkout on a branch off `harness-plan` and only touches `src/concepts/**` (plus new prompt or test files under it).
- The concept stage logs through the `Tracer` it is given, so its steps land in the same `traces.json`.
- `archetype` must be one of the `ArchetypeId` values, because each has a Remotion template on the harness side. Proposing a new archetype means adding it to the contract first.
- Concepts must not ask for text inside generated images; on-screen copy goes in `onScreenText`.
- The concept stage should finish within ~90s on `standard` and ~30s on `fast`.

## Core idea

Images are cheap and video is expensive, so the creative work happens before any video gets generated. The harness drafts several **divergent** concepts, has a critic pick one, mocks it up as keyframes, critiques those, and only then spends on motion. Every decision goes into the trace.

## Pipeline

| # | Stage | What it does | Model / tool |
|---|---|---|---|
| 1 | **Ingest** | Parse the brief markdown (name, URL, description) | — |
| 2 | **Research** | Fetch the URL. Pull out product facts, distinctive details, real copy/voice, brand colours, and 2–4 hero images where available | fetch + LLM extraction |
| 3 | **Concepts** *(Codex)* | Generate 3 concepts, each forced onto a *different* **format archetype** (see below) chosen by seed and run history. Each includes a hook (first 2s), a narrative arc, a visual language, an audio plan, a length (15–30s) and an aspect ratio | Claude Opus |
| 4 | **Critic: pick** *(Codex)* | Score the concepts on attention (hook strength, specificity to *this* product, surprise, feasibility with the available models) and pick one, logging the reasoning | Claude (separate prompt/persona) |
| 5 | **Shot list** | Split the chosen concept into 4–8 shots, each with a type (`gen-video`, `gen-image+motion`, `code-motion`, `real-asset`), a prompt, duration, VO/caption text and transition | Claude |
| 6 | **Keyframes** | Generate one keyframe per shot in parallel, with brand palette and product reference images as conditioning where the model supports it | fal image model |
| 7 | **Critic: frames** | A vision model reviews the keyframes against the shot list and an anti-slop checklist. Weak frames get rerolled with a revised prompt (max 2 rounds) | Claude vision |
| 8 | **Motion** | Run image-to-video on the approved keyframes (parallel, with timeouts). If one fails, fall back to Ken Burns or parallax on the still | fal video model |
| 9 | **Audio** | VO (TTS) if the concept calls for it, plus a music bed or SFX. Time VO lines to shot durations | fal TTS + music models |
| 10 | **Assemble** | A Remotion composition puts the clips together with kinetic type, captions, logo/end card, brand colours and audio mix | Remotion (bundles its own ffmpeg) |
| 11 | **Critic: final** | Sample frames from the render and review them. If a shot is broken, re-do that one shot and re-render once | Claude vision |
| 12 | **Write outputs** | `final.mp4`, `traces.json`, plus intermediate assets under `outputs/<brief>/<run-id>/` | — |

## Format archetypes (the diversity engine)

The diversity criterion only gets met if variety is enforced in the system rather than left to chance. Archetypes live in a small library; each run draws 3 distinct ones, weighted against what earlier runs used for the same brief (stored in `outputs/.history.json`):

- **Macro product cinema**: extreme close-ups, tactile detail, slow push-ins
- **Kinetic typography**: copy-led, code-driven, rhythmic cuts to the beat
- **Micro-story**: a 3-beat character moment where the product resolves the tension
- **UI/demo-forward**: animated product interface (suits software like Granola)
- **Surreal metaphor**: one striking visual idea that is impossible to film
- **Lo-fi / UGC**: handheld, phone-native vertical, captions, direct address
- **Stop-motion / collage**: paper, cut-outs, stepped frames
- **Music-video**: cut to an audio track, with the product as instrument/rhythm (good for the EP-133)

Each archetype comes with default shot-type mixes, pacing and Remotion templates, so the assembly stage can actually deliver what it promises.

## Anti-slop rules (fed to every prompt and every critic)

- **Specificity over adjectives**: every concept must use at least 2 concrete facts from research (e.g. the EP-133's segmented display and punch-in FX), never just "sleek" or "innovative"
- **Banned list**: generic city timelapses, slow-mo hair flips, "unlock your potential" copy, morphing faces, glowing particles, stock-y smiling people looking at laptops
- **Hook in the first 2 seconds**: the critic rejects anything that opens on a logo or a slow fade
- **No AI text in generated frames**: all on-screen text is rendered in Remotion, never baked into image/video generations (avoids garbled lettering)
- **Short, cohesive palette**: 2–3 brand-derived colours applied consistently across shots

## traces.json

A `Tracer` wraps every LLM call, fal call and decision, and records `{ id, name, model, inputs, prompt, tool_calls, outputs, duration_ms }` as in `traces.example.json`. On top of that it also records:
- `seed`, `archetypes_offered`, `concept_candidates`, `critic_scores`, `rerolls`, `fallbacks_used`, `cost_estimate_usd`
- `run_id` and paths to every intermediate asset

The trace is written incrementally, so a crashed run still leaves a usable trace.

## Stack

- **TypeScript + tsx**: one language from orchestration to Remotion
- `@fal-ai/client` for image, video and audio, `@anthropic-ai/sdk` for reasoning and vision
- **Remotion** for assembly, rendered from the CLI with `@remotion/renderer`
- Concurrency with `p-limit`; every external call gets retry with backoff and a timeout
- fal model IDs live in one `models.ts` config, so they can be swapped as the day goes on (check fal.ai/models for current image-to-video, TTS and music endpoints)

```
src/
  run.ts            # CLI entry, arg parsing, run orchestration
  tracer.ts         # trace recorder
  stages/           # one file per pipeline stage
  archetypes/       # archetype definitions + prompt fragments
  critics/          # rubric prompts
  fal.ts, llm.ts    # thin wrappers with retry + tracing
  models.ts         # model ID config
remotion/           # compositions per archetype + shared components
```

## Build order (ship end to end early, then deepen)

1. **Skeleton (~1h)**: CLI, tracer, brief parse, research, a single concept, keyframes, Ken Burns, a basic Remotion render, outputs written. *Runs end to end on all 4 briefs.*
2. **Motion + audio (~1h)**: image-to-video on keyframes with fallback, VO and music, captions.
3. **Critics (~1h)**: concept picker, keyframe reroll loop, final review.
4. **Diversity (~45m)**: archetype library, history weighting, per-archetype Remotion templates.
5. **Hardening (~30m)**: run all 4 briefs twice, fix failures, time the full run (it has to fit comfortably inside the 20-min hidden-brief window), and add a `--budget fast` mode as a safety net.
6. **Submission**: fill in `SUBMISSION.md` and prep the 2-min presentation.

## Hidden-brief day-of safety

- The full run must finish in **under ~8 min** per brief; hidden briefs run in parallel
- `--budget fast` skips rerolls and uses image+motion only, guaranteeing a video in about 3 min
- A dry-run of the exact submission flow (run → commit outputs → update SUBMISSION.md) happens at least an hour before the deadline

## Setup still needed

- `FAL_KEY` and `ANTHROPIC_API_KEY` in `.env` (already gitignored)
- `brew install ffmpeg` (optional; Remotion bundles its own, but ffprobe is handy for QA)
