/**
 * Style packs: one look per creative format, two seeded variants each, so the
 * format chosen by the concept stage actually changes how the film looks,
 * moves and sounds. Shared by the shot list (rules and quotas), the audio plan
 * (tempo, voice density) and the renderer (fonts, captions, grade, motion feel).
 */
import type { ArchetypeId } from "./contracts.js";
import type { ShotKind } from "./types.js";
import { rng } from "./util.js";

export type FontKey =
  | "anton"
  | "archivoBlack"
  | "bebas"
  | "oswald"
  | "inter"
  | "montserrat"
  | "spaceGrotesk"
  | "bricolage"
  | "syne"
  | "dmSerif"
  | "instrumentSerif"
  | "fraunces"
  | "playfair"
  | "spaceMono"
  | "plexMono"
  | "courier"
  | "caveat"
  | "marker";

export interface StylePack {
  id: string;
  archetype: ArchetypeId;
  /** Headline / kinetic type font and body / caption font */
  display: FontKey;
  text: FontKey;
  case: "upper" | "lower" | "sentence";
  /** How overlay captions look */
  caption: "chip" | "subtitle" | "sticker" | "lowerThird" | "tiktok";
  /** How full-frame type scenes are laid out */
  typeLayout: "stack" | "crop" | "typewriter" | "ransom";
  /** Whole-film image treatment */
  grade: "none" | "grain" | "warm" | "bw" | "duotone" | "paper";
  /** Letterbox bars for a cinematic frame */
  letterbox: boolean;
  /** Hold each animation pose for N frames (stop-motion feel); 0 = smooth */
  stepped: number;
  /** Handheld shake amplitude as a fraction of frame width; 0 = locked off */
  shake: number;
  /** 2-frame white flash on every cut */
  flashCuts: boolean;
  /** Typical shot length range in seconds */
  shotSec: [number, number];
  /** Max shots of each kind (0 = not allowed); kinds not listed are unlimited */
  quotas: Partial<Record<ShotKind, number>>;
  /** Music tempo range */
  bpm: [number, number];
  /** How much of the runtime the voice should carry */
  voice: "dense" | "medium" | "light";
  /** Director's note handed to the shot-list writer */
  note: string;
}

type Variant = Omit<StylePack, "archetype">;

const PACKS: Record<ArchetypeId, [Variant, Variant]> = {
  "macro-product-cinema": [
    {
      id: "cinema",
      display: "instrumentSerif",
      text: "inter",
      case: "sentence",
      caption: "subtitle",
      typeLayout: "stack",
      grade: "grain",
      letterbox: true,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.7, 1.6],
      quotas: { stat: 0, type: 1, split: 0, ui: 0, grid: 1 },
      bpm: [100, 124],
      voice: "medium",
      note: "Cinematic product film: almost every shot is a full-bleed image (gen or real photo) of a tactile detail or action. Words live in small subtitles, not cards. At most one type card, as the final line.",
    },
    {
      id: "studio",
      display: "syne",
      text: "spaceGrotesk",
      case: "upper",
      caption: "lowerThird",
      typeLayout: "crop",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: true,
      shotSec: [0.5, 1.2],
      quotas: { stat: 0, type: 1, split: 0, ui: 0 },
      bpm: [118, 138],
      voice: "medium",
      note: "Clean studio packshot edit: hard, rhythmic cuts between product details from different angles, each a full-bleed image. One oversized word card is allowed as a punctuation mark.",
    },
  ],
  "kinetic-typography": [
    {
      id: "poster",
      display: "anton",
      text: "inter",
      case: "upper",
      caption: "chip",
      typeLayout: "crop",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.4, 1.0],
      quotas: { type: 6, stat: 1, split: 1, ui: 1 },
      bpm: [120, 140],
      voice: "dense",
      note: "Type-led: one or two huge words per card, cut fast on the beat, alternating with real images. Words are the rhythm section; every card says something new.",
    },
    {
      id: "editorial",
      display: "dmSerif",
      text: "inter",
      case: "sentence",
      caption: "lowerThird",
      typeLayout: "stack",
      grade: "paper",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.6, 1.3],
      quotas: { type: 4, stat: 1, split: 2, ui: 1 },
      bpm: [104, 124],
      voice: "dense",
      note: "Magazine-editorial: serif headlines set like a spread, split screens pairing an image with a line, a confident written voice.",
    },
  ],
  "micro-story": [
    {
      id: "film",
      display: "fraunces",
      text: "inter",
      case: "sentence",
      caption: "subtitle",
      typeLayout: "stack",
      grade: "warm",
      letterbox: true,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.7, 1.6],
      quotas: { type: 1, stat: 0, split: 0, grid: 0, ui: 1 },
      bpm: [100, 122],
      voice: "dense",
      note: "A tiny short film: a sequence of full-bleed generated or real images of one person in one situation, cut like a scene (wide, close, reaction, detail). Story told by images and voice; captions are film subtitles. No stat cards.",
    },
    {
      id: "doc",
      display: "playfair",
      text: "inter",
      case: "sentence",
      caption: "lowerThird",
      typeLayout: "stack",
      grade: "grain",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.7, 1.5],
      quotas: { type: 1, stat: 0, split: 0, grid: 1 },
      bpm: [98, 118],
      voice: "dense",
      note: "Observational documentary: handheld-feeling full-bleed images, a lower-third naming the place or person, one fact allowed. Images carry it.",
    },
  ],
  "ui-demo": [
    {
      id: "product",
      display: "spaceGrotesk",
      text: "inter",
      case: "sentence",
      caption: "chip",
      typeLayout: "stack",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.6, 1.5],
      quotas: { ui: 4, type: 1, stat: 0, split: 1 },
      bpm: [108, 128],
      voice: "dense",
      note: "Product demo: the interface does the work. Each UI shot shows one action and its result; cut between UI moments and real-world images of why it matters.",
    },
    {
      id: "terminal",
      display: "plexMono",
      text: "spaceMono",
      case: "lower",
      caption: "lowerThird",
      typeLayout: "typewriter",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: true,
      shotSec: [0.5, 1.2],
      quotas: { ui: 4, type: 2, stat: 0, split: 0 },
      bpm: [116, 136],
      voice: "medium",
      note: "Technical, monospace: typed commands and results, fast cuts, deadpan. UI and typewriter cards alternate with sharp real images.",
    },
  ],
  "surreal-metaphor": [
    {
      id: "dream",
      display: "playfair",
      text: "inter",
      case: "sentence",
      caption: "subtitle",
      typeLayout: "stack",
      grade: "duotone",
      letterbox: true,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.8, 1.8],
      quotas: { type: 1, stat: 0, split: 0, ui: 0, grid: 0 },
      bpm: [90, 112],
      voice: "medium",
      note: "One striking impossible image idea, developed across several generated shots. Almost no words on screen; the image is the argument.",
    },
    {
      id: "gallery",
      display: "instrumentSerif",
      text: "inter",
      case: "lower",
      caption: "lowerThird",
      typeLayout: "stack",
      grade: "bw",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: true,
      shotSec: [0.6, 1.4],
      quotas: { type: 1, stat: 0, split: 1, ui: 0 },
      bpm: [104, 126],
      voice: "light",
      note: "Black-and-white art-gallery surrealism: stark generated images, captions like exhibit labels.",
    },
  ],
  "lofi-ugc": [
    {
      id: "phone",
      display: "montserrat",
      text: "montserrat",
      case: "sentence",
      caption: "tiktok",
      typeLayout: "stack",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0.006,
      flashCuts: false,
      shotSec: [0.5, 1.2],
      quotas: { type: 1, stat: 0, split: 0, ui: 2, grid: 1 },
      bpm: [110, 130],
      voice: "dense",
      note: "Phone-native creator video: first-person, handheld, candid images with bold centred captions; the voice talks fast and directly to camera. No polished cards.",
    },
    {
      id: "diary",
      display: "caveat",
      text: "montserrat",
      case: "lower",
      caption: "sticker",
      typeLayout: "ransom",
      grade: "warm",
      letterbox: false,
      stepped: 0,
      shake: 0.004,
      flashCuts: false,
      shotSec: [0.5, 1.3],
      quotas: { type: 1, stat: 0, split: 0, ui: 2 },
      bpm: [100, 122],
      voice: "dense",
      note: "Scrapbook-diary UGC: warm candid images with handwritten sticker captions, quick and personal.",
    },
  ],
  "stop-motion-collage": [
    {
      id: "paper",
      display: "marker",
      text: "courier",
      case: "upper",
      caption: "sticker",
      typeLayout: "ransom",
      grade: "paper",
      letterbox: false,
      stepped: 3,
      shake: 0,
      flashCuts: false,
      shotSec: [0.5, 1.2],
      quotas: { grid: 3, type: 1, stat: 0, ui: 0, split: 1 },
      bpm: [104, 124],
      voice: "medium",
      note: "Handmade stop-motion: paper cutout collages that hop in steps, ransom-note type, real product photos used as cut-outs. Generated shots should look like tabletop paper/craft scenes.",
    },
    {
      id: "zine",
      display: "archivoBlack",
      text: "courier",
      case: "upper",
      caption: "sticker",
      typeLayout: "ransom",
      grade: "bw",
      letterbox: false,
      stepped: 4,
      shake: 0,
      flashCuts: true,
      shotSec: [0.4, 1.0],
      quotas: { grid: 3, type: 2, stat: 0, ui: 0 },
      bpm: [118, 140],
      voice: "light",
      note: "Photocopied punk zine: black-and-white cutouts, stamped ransom type, jerky stepped motion, fast.",
    },
  ],
  "music-video": [
    {
      id: "beat",
      display: "bebas",
      text: "inter",
      case: "upper",
      caption: "chip",
      typeLayout: "crop",
      grade: "grain",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: true,
      shotSec: [0.3, 0.8],
      quotas: { grid: 3, type: 2, stat: 0, ui: 0, split: 1 },
      bpm: [120, 145],
      voice: "light",
      note: "Cut to the beat: very short shots, flashes on cuts, collages and full-bleed images, single huge words on the drops. The music leads; the voice is a hook line or two at most.",
    },
    {
      id: "strobe",
      display: "oswald",
      text: "inter",
      case: "upper",
      caption: "lowerThird",
      typeLayout: "crop",
      grade: "bw",
      letterbox: true,
      stepped: 2,
      shake: 0,
      flashCuts: true,
      shotSec: [0.3, 0.7],
      quotas: { grid: 2, type: 2, stat: 0, ui: 0 },
      bpm: [124, 150],
      voice: "light",
      note: "Monochrome strobe edit: stuttering stepped motion, letterboxed, relentless cuts.",
    },
  ],
  "one-take": [
    {
      id: "take",
      display: "instrumentSerif",
      text: "inter",
      case: "sentence",
      caption: "subtitle",
      typeLayout: "stack",
      grade: "grain",
      letterbox: true,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [2.5, 4],
      quotas: { type: 0, stat: 0, split: 0, ui: 0, grid: 0 },
      bpm: [96, 118],
      voice: "medium",
      note: "ONE continuous take, no cuts. Write 3–4 \"gen\" shots that are consecutive segments of the same camera move: shot 1 carries the imagePrompt for the opening frame and its purpose describes the whole move; every later shot sets \"continues\": true and its purpose says what the camera reaches by then (no imagePrompt needed). Words only as short captions on segments. No cards.",
    },
    {
      id: "take-mono",
      display: "playfair",
      text: "inter",
      case: "lower",
      caption: "lowerThird",
      typeLayout: "stack",
      grade: "bw",
      letterbox: true,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [2.5, 4],
      quotas: { type: 0, stat: 0, split: 0, ui: 0, grid: 0 },
      bpm: [90, 112],
      voice: "light",
      note: "ONE continuous black-and-white take, no cuts. Write 3–4 \"gen\" shots that are consecutive segments of the same camera move: shot 1 has the imagePrompt and describes the whole move; later shots set \"continues\": true. Captions as lower-thirds only.",
    },
  ],
  "screen-record": [
    {
      id: "capture",
      display: "spaceGrotesk",
      text: "inter",
      case: "sentence",
      caption: "lowerThird",
      typeLayout: "stack",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: false,
      shotSec: [0.9, 1.8],
      quotas: { ui: 6, type: 1, stat: 0, split: 0, grid: 0 },
      bpm: [108, 126],
      voice: "dense",
      note: "Screen recording: most shots are \"ui\" scenes that fill the whole frame like a capture of the real app — items appear, the view zooms toward the action as the cursor arrives, the click lands, the result shows. Cut in one or two real-world images of why it matters.",
    },
    {
      id: "capture-mono",
      display: "plexMono",
      text: "inter",
      case: "lower",
      caption: "chip",
      typeLayout: "typewriter",
      grade: "none",
      letterbox: false,
      stepped: 0,
      shake: 0,
      flashCuts: true,
      shotSec: [0.8, 1.5],
      quotas: { ui: 6, type: 1, stat: 0, split: 0, grid: 0 },
      bpm: [116, 134],
      voice: "medium",
      note: "Fast screen-capture montage: full-frame UI moments with zooms, cut on the beat, monospace labels. One real-world image as the payoff.",
    },
  ],
};

/** Close relatives a look can swap to, so a repeated format still varies. */
const DISPLAY_ALTS: Partial<Record<FontKey, FontKey[]>> = {
  anton: ["bebas", "archivoBlack", "oswald"],
  bebas: ["anton", "oswald"],
  oswald: ["bebas", "anton"],
  archivoBlack: ["anton", "syne"],
  playfair: ["fraunces", "dmSerif"],
  fraunces: ["playfair", "dmSerif"],
  dmSerif: ["playfair", "instrumentSerif"],
  instrumentSerif: ["dmSerif", "fraunces"],
  spaceGrotesk: ["bricolage", "syne"],
  syne: ["bricolage", "spaceGrotesk"],
  montserrat: ["bricolage", "inter"],
  marker: ["caveat", "archivoBlack"],
  caveat: ["marker"],
  plexMono: ["spaceMono", "courier"],
};
const CAPTION_ALTS: Record<StylePack["caption"], StylePack["caption"][]> = {
  subtitle: ["lowerThird"],
  lowerThird: ["subtitle", "chip"],
  chip: ["lowerThird", "sticker"],
  sticker: ["chip"],
  tiktok: ["sticker", "chip"],
};
const LAYOUT_ALTS: Record<StylePack["typeLayout"], StylePack["typeLayout"][]> = {
  stack: ["crop"],
  crop: ["stack"],
  typewriter: ["stack"],
  ransom: ["crop"],
};
const GRADE_ALTS: Record<StylePack["grade"], StylePack["grade"][]> = {
  none: ["grain"],
  grain: ["none", "warm"],
  warm: ["grain"],
  bw: ["duotone", "grain"],
  duotone: ["bw"],
  paper: ["grain"],
};

/**
 * Pick a look for this format: one of its two variants (avoiding the one this brief
 * got last time), then seeded small swaps (font, captions, type layout, grade) so the
 * same brief and format still come out different run to run.
 */
export function pickStyle(archetype: ArchetypeId, seed: number, recentStyles: string[] = []): StylePack {
  const pair = PACKS[archetype] ?? PACKS["kinetic-typography"];
  const r = rng(seed + 7);
  let idx = r() < 0.5 ? 0 : 1;
  const key = (i: number) => `${archetype}/${pair[i].id}`;
  if (recentStyles.some((s) => s.startsWith(key(idx))) && !recentStyles.some((s) => s.startsWith(key(1 - idx)))) idx = 1 - idx;
  const v: Variant = { ...pair[idx] };
  const swaps: string[] = [];
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  if (r() < 0.4 && DISPLAY_ALTS[v.display]) {
    v.display = pick(DISPLAY_ALTS[v.display]!);
    swaps.push(`font:${v.display}`);
  }
  if (r() < 0.35) {
    v.caption = pick(CAPTION_ALTS[v.caption]);
    swaps.push(`captions:${v.caption}`);
  }
  if (r() < 0.3) {
    v.typeLayout = pick(LAYOUT_ALTS[v.typeLayout]);
    swaps.push(`type:${v.typeLayout}`);
  }
  if (r() < 0.3) {
    v.grade = pick(GRADE_ALTS[v.grade]);
    swaps.push(`grade:${v.grade}`);
  }
  return { ...v, id: swaps.length ? `${v.id}+${swaps.join(",")}` : v.id, archetype };
}

/** The shot-list writer's brief for this pack. */
export function styleBrief(s: StylePack): string {
  const quota = Object.entries(s.quotas)
    .map(([k, n]) => (n === 0 ? `no "${k}"` : `at most ${n} "${k}"`))
    .join(", ");
  return `Style pack "${s.archetype}/${s.id}": ${s.note}
Shots run ${s.shotSec[0]}–${s.shotSec[1]}s each. Scene limits: ${quota}. Captions render as ${s.caption}; type cards as ${s.typeLayout}; grade ${s.grade}${s.letterbox ? ", letterboxed" : ""}${s.stepped ? ", stepped stop-motion" : ""}${s.flashCuts ? ", flash on cuts" : ""}.`;
}
