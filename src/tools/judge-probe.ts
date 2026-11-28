// Debug helper: upload local images, call fal's vision router, print the result or error body.
// usage: npx tsx src/tools/judge-probe.ts <model> <image> [image...]
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fal } from "@fal-ai/client";
fal.config({ credentials: process.env.FAL_KEY });
const [model, ...paths] = process.argv.slice(2);
const image_urls = await Promise.all(
  paths.map(async (p) => fal.storage.upload(new Blob([await readFile(p)], { type: p.endsWith(".webp") ? "image/webp" : "image/jpeg" }))),
);
try {
  const r = await fal.subscribe("openrouter/router/vision", {
    input: { model, prompt: 'Describe each image in five words. Reply as JSON {"images":[...]}', image_urls, reasoning: true },
  });
  console.log(model, "→", JSON.stringify(r.data).slice(0, 400));
} catch (e: any) {
  console.log(model, "ERROR", e?.status, JSON.stringify(e?.body ?? e?.message).slice(0, 600));
}
