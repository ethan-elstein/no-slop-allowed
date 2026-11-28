import { readFile } from "node:fs/promises";
import { basename, relative } from "node:path";
import type { Brief } from "./contracts.js";
import { slugify } from "./util.js";

/** Accepts the starter format (H1, `URL:` line, description) and anything looser. */
export async function parseBrief(path: string): Promise<Brief> {
  const raw = await readFile(path, "utf8");
  const lines = raw.split(/\r?\n/);
  const h1 = lines.find((l) => /^#\s+/.test(l));
  const name = h1 ? h1.replace(/^#\s+/, "").trim() : basename(path).replace(/\.\w+$/, "");
  const urlMatch = raw.match(/^\s*URL:\s*(\S+)/im) ?? raw.match(/https?:\/\/\S+/);
  const url = urlMatch ? (urlMatch[1] ?? urlMatch[0]).replace(/[)>.,]+$/, "") : null;
  const description = lines
    .filter((l) => l !== h1 && !/^\s*URL:/i.test(l))
    .join("\n")
    .trim();
  return {
    path: relative(process.cwd(), path),
    slug: slugify(basename(path).replace(/\.\w+$/, "")),
    name,
    url,
    description,
    raw,
  };
}
