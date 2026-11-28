/**
 * Run-wide deadline, so a slow fal queue degrades the film instead of blowing the
 * 15-minute window. Stages ask how long they may wait and take whatever is ready.
 */
let endsAt = Date.now() + 13 * 60_000;

export function setDeadline(minutes: number) {
  endsAt = Date.now() + minutes * 60_000;
}

/** Milliseconds left before the run must start its final render (keeps `reserveMs` back). */
export function timeLeft(reserveMs = 0): number {
  return Math.max(0, endsAt - Date.now() - reserveMs);
}

/** A wait cap: the smaller of `capMs` and what's left after the reserve, never below `floorMs`. */
export function waitCap(capMs: number, reserveMs: number, floorMs = 10_000): number {
  return Math.max(floorMs, Math.min(capMs, timeLeft(reserveMs)));
}

/** Resolve with the promise's value, or null if it isn't ready within `ms` (the request keeps running). */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      () => (clearTimeout(t), resolve(null)),
    );
  });
}
