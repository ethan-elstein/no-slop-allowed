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

/** Pixel size from the file header (jpeg/png/gif/webp), or null if unreadable. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  const type = sniffImage(buf);
  try {
    if (type === "image/png") return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (type === "image/gif") return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (type === "image/webp") {
      const chunk = buf.toString("ascii", 12, 16);
      if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      if (chunk === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
      return null;
    }
    if (type === "image/jpeg") {
      // Walk segments to the first start-of-frame marker (SOF0..SOF15, except DHT/JPG/DAC).
      let off = 2;
      while (off + 9 < buf.length) {
        if (buf[off] !== 0xff) {
          off++;
          continue;
        }
        const marker = buf[off + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          off += 2;
          continue;
        }
        off += 2 + buf.readUInt16BE(off + 2);
      }
    }
  } catch {
    // Truncated or odd header
  }
  return null;
}

/**
 * Reference image size limits. fal image models reject < 256px and Kling < 300px,
 * so anything with a side under 300 is unusable; under 600 on the long side it
 * still guides generation but looks soft full-screen, so it isn't shown on screen.
 */
export const REF_MIN_SIDE = 300;
export const REF_MIN_ONSCREEN_LONG_SIDE = 600;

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
