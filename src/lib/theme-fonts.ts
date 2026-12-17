import {
  Anton,
  Bricolage_Grotesque,
  Caveat,
  Fraunces,
  Nunito,
  Outfit,
  Pixelify_Sans,
  Playfair_Display,
  Source_Serif_4,
  Space_Grotesk,
  Unbounded,
} from "next/font/google";
import { CUSTOM_FONT_FAMILY, type ThemeFont } from "@/lib/theme";

// preload: false so an event page only downloads the font it actually uses.
const serif = Source_Serif_4({ subsets: ["latin"], preload: false });
const rounded = Nunito({ subsets: ["latin"], preload: false });
const grotesk = Space_Grotesk({ subsets: ["latin"], preload: false });
const display = Bricolage_Grotesque({ subsets: ["latin"], preload: false });
const fraunces = Fraunces({ subsets: ["latin"], preload: false });
const playfair = Playfair_Display({ subsets: ["latin"], preload: false });
const outfit = Outfit({ subsets: ["latin"], preload: false });
const unbounded = Unbounded({ subsets: ["latin"], preload: false });
// Anton ships one weight; the title weight setting has no effect on it.
const anton = Anton({ weight: "400", subsets: ["latin"], preload: false });
const caveat = Caveat({ subsets: ["latin"], preload: false });
const pixel = Pixelify_Sans({ subsets: ["latin"], preload: false });

export const FONT_LABELS: Record<ThemeFont, string> = {
  geist: "Geist",
  serif: "Serif",
  rounded: "Rounded",
  grotesk: "Grotesk",
  display: "Display",
  mono: "Mono",
  fraunces: "Fraunces",
  playfair: "Playfair",
  outfit: "Outfit",
  unbounded: "Unbounded",
  anton: "Anton",
  caveat: "Caveat",
  pixel: "Pixel",
  custom: "Your font",
};

const FONT_FAMILY: Record<ThemeFont, string> = {
  geist: "var(--font-sans)",
  serif: serif.style.fontFamily,
  rounded: rounded.style.fontFamily,
  grotesk: grotesk.style.fontFamily,
  display: display.style.fontFamily,
  mono: "var(--font-mono)",
  fraunces: fraunces.style.fontFamily,
  playfair: playfair.style.fontFamily,
  outfit: outfit.style.fontFamily,
  unbounded: unbounded.style.fontFamily,
  anton: anton.style.fontFamily,
  caveat: caveat.style.fontFamily,
  pixel: pixel.style.fontFamily,
  // Geist until the uploaded file loads, and when there isn't one.
  custom: `"${CUSTOM_FONT_FAMILY}", var(--font-sans)`,
};

export function fontFamily(font: ThemeFont): string {
  return FONT_FAMILY[font];
}
