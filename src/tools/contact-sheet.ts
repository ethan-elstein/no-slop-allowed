// QA: sample a rendered film every N seconds into one labelled contact sheet image.
// usage: npx tsx src/tools/contact-sheet.ts <video.mp4> <out.jpg> [stepSec=0.5] [cols=8]
import { contactSheet } from "../stages/sheet.js";

const [video, out, step, cols] = process.argv.slice(2);
console.log(await contactSheet(video, out, Number(step ?? 0.5), Number(cols ?? 8)));
