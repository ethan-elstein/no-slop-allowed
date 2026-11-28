/** Google fonts used by the style packs, loaded once when the bundle starts (latin only, few weights). */
import { loadFont as anton } from "@remotion/google-fonts/Anton";
import { loadFont as archivoBlack } from "@remotion/google-fonts/ArchivoBlack";
import { loadFont as bebas } from "@remotion/google-fonts/BebasNeue";
import { loadFont as oswald } from "@remotion/google-fonts/Oswald";
import { loadFont as inter } from "@remotion/google-fonts/Inter";
import { loadFont as montserrat } from "@remotion/google-fonts/Montserrat";
import { loadFont as spaceGrotesk } from "@remotion/google-fonts/SpaceGrotesk";
import { loadFont as bricolage } from "@remotion/google-fonts/BricolageGrotesque";
import { loadFont as syne } from "@remotion/google-fonts/Syne";
import { loadFont as dmSerif } from "@remotion/google-fonts/DMSerifDisplay";
import { loadFont as instrumentSerif } from "@remotion/google-fonts/InstrumentSerif";
import { loadFont as fraunces } from "@remotion/google-fonts/Fraunces";
import { loadFont as playfair } from "@remotion/google-fonts/PlayfairDisplay";
import { loadFont as spaceMono } from "@remotion/google-fonts/SpaceMono";
import { loadFont as plexMono } from "@remotion/google-fonts/IBMPlexMono";
import { loadFont as courier } from "@remotion/google-fonts/CourierPrime";
import { loadFont as caveat } from "@remotion/google-fonts/Caveat";
import { loadFont as marker } from "@remotion/google-fonts/PermanentMarker";
import type { FontKey } from "../src/style.js";

const opts = { subsets: ["latin"] } as const;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (fn: (...a: any[]) => { fontFamily: string }, weights?: string[]) =>
  fn("normal", weights ? { ...opts, weights } : opts).fontFamily;

export const FAMILY: Record<FontKey, string> = {
  anton: load(anton),
  archivoBlack: load(archivoBlack),
  bebas: load(bebas),
  oswald: load(oswald, ["500", "700"]),
  inter: load(inter, ["400", "600", "800"]),
  montserrat: load(montserrat, ["600", "800"]),
  spaceGrotesk: load(spaceGrotesk, ["500", "700"]),
  bricolage: load(bricolage, ["600", "800"]),
  syne: load(syne, ["700", "800"]),
  dmSerif: load(dmSerif),
  instrumentSerif: load(instrumentSerif),
  fraunces: load(fraunces, ["600", "800"]),
  playfair: load(playfair, ["600", "800"]),
  spaceMono: load(spaceMono, ["400", "700"]),
  plexMono: load(plexMono, ["500", "700"]),
  courier: load(courier, ["400", "700"]),
  caveat: load(caveat, ["600", "700"]),
  marker: load(marker),
};

/** Fonts that are display faces with one weight (don't ask them for 800). */
export const SINGLE_WEIGHT = new Set<FontKey>(["anton", "archivoBlack", "bebas", "dmSerif", "instrumentSerif", "marker"]);
