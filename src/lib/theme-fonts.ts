import {
  Bricolage_Grotesque,
  Nunito,
  Source_Serif_4,
  Space_Grotesk,
} from "next/font/google";
import type { ThemeFont } from "@/lib/theme";

// preload: false so an event page only downloads the font it actually uses.
const serif = Source_Serif_4({ subsets: ["latin"], preload: false });
const rounded = Nunito({ subsets: ["latin"], preload: false });
const grotesk = Space_Grotesk({ subsets: ["latin"], preload: false });
const display = Bricolage_Grotesque({ subsets: ["latin"], preload: false });

export const FONT_LABELS: Record<ThemeFont, string> = {
  geist: "Geist",
  serif: "Serif",
  rounded: "Rounded",
  grotesk: "Grotesk",
  display: "Display",
  mono: "Mono",
};

const FONT_FAMILY: Record<ThemeFont, string> = {
  geist: "var(--font-sans)",
  serif: serif.style.fontFamily,
  rounded: rounded.style.fontFamily,
  grotesk: grotesk.style.fontFamily,
  display: display.style.fontFamily,
  mono: "var(--font-mono)",
};

export function fontFamily(font: ThemeFont): string {
  return FONT_FAMILY[font];
}
