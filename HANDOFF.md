# Handoff: brief → video harness

Use this to pick up the work from any agent. Repo: `~/code/no-slop-allowed`. Work on the branch `pace-and-variety` (not yet merged to `main`).

## Run it
- Single brief: `npm run run-brief -- briefs/<brief>.md --budget draft|fast|standard|premium [--seed N] [--deadline-min N]`
- Several briefs in parallel: `npm run run-many -- <briefs...> --budget premium --concurrency 3 --deadline-min 15`
- Force a format for testing: `NSA_FORCE_FORMAT=one-take|screen-record|...`
- Re-render a run without regenerating assets: `npx tsx src/rerender.ts outputs/<slug>/runs/<run-id>`
- Contact sheet of a film: `npx tsx src/tools/contact-sheet.ts <video.mp4> <out.jpg>`
- Tests: `npx tsx --test src/variety.test.ts src/util.test.ts src/concepts/index.test.ts src/stages/voice-copy.test.ts src/stages/timing.test.ts src/stages/render-review.test.ts` (22 pass)
- Typecheck: `npx tsc --noEmit`

## Pipeline (src/run.ts)
1. Research (site + web, cached per brand) → 2. Concepts (Codex's stage: seeded reworks, critic, brand test) → 3. Style pack (src/style.ts) → 4. Shot list → 5. Assets (FLUX/Nano Banana, opening A/B judge, approved refs only) → 6. Flat-text budget (src/stages/flattext.ts) → 7. Motion (Kling vs minimax race, deadline-aware) + transition (opt-in) + audio → 8. Beat grid + J-cut → 9. Contact-sheet review → 10. Render (Remotion) → 11. Contact sheet saved as `outputs/<slug>/sheet.jpg`.

## Budgets and costs (measured)
- Draft: about $0.3 Claude, $0 fal. Animatic only.
- Standard: about $0.25 fal, $0.5 Claude.
- Premium: about $0.6–0.9 fal, $0.6–2 Claude per run, 5–15 minutes depending on fal load.
- fal credits: about $140 left at last check. Plan in `BUDGET.md`.

## Known open issues
- fal latency is very variable. Under load, voice calls took about 5 minutes and Kling clips timed out. Hardening is partly in: Kling and minimax race, deadline-aware waits. Still to do: one TTS call per film split by timestamps, and per-call timeouts sized to each model (`src/stages/audio.ts` line ~199 is the per-line TTS block being changed).
- The one-take draft still reuses one picture across segments. This is only an animatic. Premium generates a frame per segment.
- Not yet verified on a paid run: the fixes from the last round (measured text fit, approved-only references, judge prompt, static one-take fallback).

## Codex's branch not taken
- Stable-frame screen UI option, generic fallback pitch rewrite, independent reveal/payoff selection. Each needs a decision before adopting.

## Next steps (in order)
1. Finish the TTS hardening in `src/stages/audio.ts`.
2. Paid premium run of 3 briefs (about $4 fal). Check every contact sheet and at least one full-size frame per film before reporting.
3. Merge `pace-and-variety` to `main` via PR once the paid run looks right.

## Rules that matter
- Verify visually before reporting: frames from the rendered video (full size), not only contact-sheet thumbnails.
- No paid run without the user's go-ahead.
- Commit messages end with the Co-Authored-By line for the model in use.
