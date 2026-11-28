// Print header-read sizes for images. usage: npx tsx src/tools/image-size-check.ts <files...>
import { readFile } from "node:fs/promises";
import { imageSize } from "../util.js";
for (const f of process.argv.slice(2)) console.log(f.split("/").slice(-3).join("/"), JSON.stringify(imageSize(await readFile(f))));
