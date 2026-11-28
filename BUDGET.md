# Budget plan

fal credits left at the start of planning: **$147**. Claude is billed separately to the Anthropic API key and is tracked here too, because it's the bigger line.

## Measured costs (28 Nov, from `traces.json` cost ledgers)

| Run type | fal per run | Claude per run | Time | Source |
|---|---|---|---|---|
| draft | $0 | ~$0.25 | ~1.5 min | Granola seed 71 |
| standard | $0.22–0.27 | ~$0.50 | 2–3 min | EP-133 seeds 33–61 |
| **premium** | **$0.54–0.64** | ~$0.55 | 5.6 min with first-time research | Brompton, Minor Figures, Nike (parallel) |
| + Kling transition (opt-in) | +$0.47 | — | +3 min | Nike: 178s, then frozen by review for morphing |
| Research (once per brand, cached) | $0 | $1.2–1.6 | ~100s | every new brand |

Premium fal breakdown (Nike, without the transition): FLUX-3 frames 3 × $0.048, Nano Banana 2 for the opening A/B $0.08, vision judge $0.01, motion clips 2 × $0.094, ElevenLabs music ~$0.21, voiceover ~$0.01.

**Hidden-brief simulation:** 3 uncached briefs, premium, in parallel, finished in **8.0 min** (5.6 min without the transition). The 15-minute window has room for a retry.

## Plan

| Phase | Runs | Budget | fal | Claude |
|---|---|---|---|---|
| Done: premium parallel test (Nike, Minor Figures, Brompton) | 3 | premium | $2.26 | $5.13 |
| A. First pass on the other 7 briefs (01, 04, 06–10) | 7 | premium | ~$4.20 | ~$11 (5 new brands to research) |
| B. Iteration: 4 rounds × ~4 briefs (draft first where possible: free fal) | ~16 | premium | ~$9.60 | ~$9 |
| C. Hidden-day dry run, ~1 hour before (3 briefs, parallel, deadline 15) | 3 | premium | ~$1.80 | ~$2 |
| D. Hidden briefs + one retry each in reserve | 3 (+3) | premium | ~$3.60 | ~$6 |
| Buffer: re-runs, one-off experiments | — | — | $20 | $10 |
| **Total** | | | **~$41** | **~$43** |

That leaves **~$105 of fal credits unused**. fal isn't the constraint; the 15-minute window and quality are. Candidate uses for that headroom, each to be tried in an iteration round before it goes near the hidden briefs:

- **Better motion model** on the 2 animated shots: Kling v4 instead of minimax h3-max-turbo, about +$1.40/run. Latency is ~3 min per clip but runs in parallel; the window stays OK. Biggest likely quality jump, since review froze motion tails on all three test films.
- **Best-of-2 opening frames** per model (4 candidates into the blind judge): about +$0.13/run.
- **Animate a third shot** (premium cap 2 → 3): about +$0.09/run with minimax.

## How to run

```bash
# Phase A (3 at a time)
npm run run-many -- briefs/01-ep-133.md briefs/04-granola.md briefs/06-letterboxd.md briefs/07-who-gives-a-crap.md briefs/08-hidden-london.md briefs/09-be-my-eyes.md briefs/10-parkrun.md --budget premium --concurrency 3

# Cheap iteration on one brief: free fal, then premium once the shot list looks right
npm run run-brief -- briefs/04-granola.md --budget draft
npm run run-brief -- briefs/04-granola.md --budget premium

# Hidden briefs: all in parallel; a failed run retries once at standard if time remains
npm run run-many -- briefs/hidden/*.md --budget premium --deadline-min 15
```

Every run prints its estimated cost, and `outputs/run-many-*.json` records time and cost per brief. The Kling transition stays off unless `NSA_TRANSITION=1` is set.
