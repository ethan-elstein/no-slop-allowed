/**
 * Small media helpers on top of the ffmpeg/ffprobe binaries Remotion already
 * ships (@remotion/compositor-<platform>-<arch>), so no system ffmpeg is needed.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

function compositorDir(): string {
  const pkg = `@remotion/compositor-${process.platform}-${process.arch}`;
  return dirname(require.resolve(`${pkg}/package.json`));
}

function run(bin: "ffmpeg" | "ffprobe", args: string[], encoding: "buffer" | "utf8" = "utf8"): Promise<Buffer | string> {
  const dir = compositorDir();
  return new Promise((resolve, reject) => {
    execFile(
      join(dir, bin),
      args,
      {
        env: { ...process.env, DYLD_LIBRARY_PATH: dir, LD_LIBRARY_PATH: dir },
        encoding: encoding === "buffer" ? "buffer" : "utf8",
        maxBuffer: 256 * 1024 * 1024,
      },
      (err, stdout, stderr) => (err ? reject(new Error(`${bin} failed: ${String(stderr).slice(0, 400)}`)) : resolve(stdout)),
    );
  });
}

/** Duration in seconds of an audio or video file. */
export async function probeDuration(file: string): Promise<number> {
  const out = (await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])) as string;
  return Number(out.trim());
}

/** Decode to mono 16-bit PCM at `sampleRate`. */
export async function decodePcm(file: string, sampleRate = 16000): Promise<Int16Array> {
  // Remotion's minimal ffmpeg has no raw s16le muxer, so decode to WAV and skip to the data chunk.
  const buf = (await run(
    "ffmpeg",
    ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(sampleRate), "-c:a", "pcm_s16le", "-f", "wav", "-"],
    "buffer",
  )) as Buffer;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") {
      // Piped WAV may carry a placeholder size; take whatever follows.
      const start = off + 8;
      const bytes = Math.floor((buf.length - start) / 2) * 2;
      return new Int16Array(buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + start + bytes));
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`no PCM data decoded from ${file}`);
}

/** Grab one frame of a video at `sec` as a jpeg, scaled to `width`. */
export async function extractFrame(video: string, sec: number, out: string, width = 540): Promise<string> {
  await run("ffmpeg", ["-v", "error", "-y", "-ss", sec.toFixed(3), "-i", video, "-frames:v", "1", "-vf", `scale=${width}:-2`, out]);
  return out;
}
