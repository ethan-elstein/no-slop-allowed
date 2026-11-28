import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  { tries = 3, baseMs = 1500, label = "call" }: { tries?: number; baseMs?: number; label?: string } = {},
): Promise<T> {
  let last: unknown;
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn(i);
    } catch (err) {
      last = err;
      if (i < tries) {
        const wait = baseMs * 2 ** (i - 1);
        console.warn(`  ↻ ${label} failed (attempt ${i}/${tries}): ${errMsg(err)} — retrying in ${wait}ms`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
  throw last;
}

export function withTimeout<T>(p: Promise<T>, ms: number, label = "call"): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

export async function download(url: string, dest: string, timeoutMs = 60_000): Promise<string> {
  const res = await withTimeout(fetch(url), timeoutMs, `download ${url}`);
  if (!res.ok) throw new Error(`download ${url} → HTTP ${res.status}`);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

/** Real image type from magic bytes (file extensions on the web lie). Null if not jpeg/png/gif/webp. */
export function sniffImage(buf: Buffer): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return "image/png";
  if (buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Small deterministic PRNG so a seed reproduces choices. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
