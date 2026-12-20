import {
  ACCENT_PRESETS,
  DEFAULT_THEME,
  themeMode,
  themeVars,
  type EventTheme,
  type ThemeMode,
} from "@/lib/theme";

// A named pair of page color and accent. The same list feeds the one-click
// presets on an event's Design tab and the dashboard's own theme picker.
export type Palette = {
  id: string;
  name: string;
  // null: the stock dark or light page, chosen by `mode`.
  background: string | null;
  accent: string;
  // Only read when background is null; a color decides dark or light itself.
  mode: ThemeMode;
};

const RED = ACCENT_PRESETS[0].value;

const stock = (id: string, name: string, mode: ThemeMode): Palette => ({
  id,
  name,
  background: null,
  accent: RED,
  mode,
});

const colored = (
  id: string,
  name: string,
  background: string,
  accent: string,
): Palette => ({ id, name, background, accent, mode: "dark" });

export const DEFAULT_PALETTE_ID = "hack-club";

export const PALETTES: readonly Palette[] = [
  stock(DEFAULT_PALETTE_ID, "Hack Club", "dark"),
  stock("light", "Light", "light"),

  colored("catppuccin-mocha", "Catppuccin Mocha", "#1e1e2e", "#cba6f7"),
  colored("catppuccin-macchiato", "Catppuccin Macchiato", "#24273a", "#c6a0f6"),
  colored("catppuccin-frappe", "Catppuccin Frappé", "#303446", "#ca9ee6"),
  colored("catppuccin-latte", "Catppuccin Latte", "#eff1f5", "#8839ef"),
  colored("nord", "Nord", "#2e3440", "#88c0d0"),
  colored("nord-snow", "Nord Snow", "#eceff4", "#5e81ac"),
  colored("dracula", "Dracula", "#282a36", "#bd93f9"),
  colored("gruvbox-dark", "Gruvbox Dark", "#282828", "#fabd2f"),
  colored("gruvbox-light", "Gruvbox Light", "#fbf1c7", "#d65d0e"),
  colored("solarized-dark", "Solarized Dark", "#002b36", "#2aa198"),
  colored("solarized-light", "Solarized Light", "#fdf6e3", "#268bd2"),
  colored("tokyo-night", "Tokyo Night", "#1a1b26", "#7aa2f7"),
  colored("tokyo-day", "Tokyo Day", "#e1e2e7", "#2e7de9"),
  colored("one-dark", "One Dark", "#282c34", "#61afef"),
  colored("one-light", "One Light", "#fafafa", "#4078f2"),
  colored("rose-pine", "Rosé Pine", "#191724", "#ebbcba"),
  colored("rose-pine-moon", "Rosé Pine Moon", "#232136", "#c4a7e7"),
  colored("rose-pine-dawn", "Rosé Pine Dawn", "#faf4ed", "#d7827e"),
  colored("everforest-dark", "Everforest Dark", "#2d353b", "#a7c080"),
  colored("everforest-light", "Everforest Light", "#f3ead3", "#8da101"),
  colored("monokai", "Monokai", "#272822", "#a6e22e"),
  colored("github-dark", "GitHub Dark", "#0d1117", "#58a6ff"),
  colored("github-light", "GitHub Light", "#f6f8fa", "#0969da"),
  colored("ayu-dark", "Ayu Dark", "#0b0e14", "#e6b450"),
  colored("ayu-mirage", "Ayu Mirage", "#1f2430", "#ffcc66"),
  colored("ayu-light", "Ayu Light", "#fcfcfc", "#e0700f"),
  colored("kanagawa", "Kanagawa", "#1f1f28", "#7e9cd8"),
  colored("night-owl", "Night Owl", "#011627", "#82aaff"),
  colored("cobalt", "Cobalt", "#193549", "#ffc600"),
  colored("synthwave", "Synthwave", "#262335", "#ff7edb"),

  colored("midnight", "Midnight", "#0a0a12", "#7c8cff"),
  colored("forest", "Forest", "#10201a", "#33d6a6"),
  colored("sunset", "Sunset", "#2a1420", "#ff8c37"),
  colored("paper", "Paper", "#f5efe2", "#c2410c"),
  colored("mint", "Mint", "#e8f6ef", "#0f9d74"),
  colored("lavender", "Lavender", "#efeafc", "#7c3aed"),
  colored("sky", "Sky", "#e6f2fb", "#0b6bcb"),
  colored("bubblegum", "Bubblegum", "#fde8f1", "#e11d74"),
];

// Full visual overhauls for the dashboard only — not color-only presets for
// event pages.
export type BonusTheme = {
  id: string;
  name: string;
};

export const BONUS_THEMES: readonly BonusTheme[] = [
  { id: "ai-overdrive", name: "AI Overdrive" },
];

export function isAppTheme(id: string): boolean {
  return (
    PALETTES.some((palette) => palette.id === id) ||
    BONUS_THEMES.some((theme) => theme.id === id)
  );
}

type Colors = Pick<EventTheme, "accent" | "background" | "mode">;

// Whether a palette's text is dark or light.
export function paletteMode(palette: Palette): ThemeMode {
  return themeMode({ ...DEFAULT_THEME, ...palette });
}

// The palette a theme's colors match exactly, if any.
export function matchingPalette(theme: Colors): Palette | null {
  return (
    PALETTES.find(
      (palette) =>
        palette.accent === theme.accent &&
        palette.background === theme.background &&
        (palette.background !== null || palette.mode === theme.mode),
    ) ?? null
  );
}

// What choosing a palette changes on an event's theme. With a background,
// `mode` is left alone: the color decides dark or light text.
export function applyPalette<T extends Colors>(theme: T, palette: Palette): T {
  return {
    ...theme,
    accent: palette.accent,
    background: palette.background,
    mode: palette.background === null ? palette.mode : theme.mode,
  };
}

// Where the dashboard remembers the visitor's pick, and the attribute on
// <html> that turns it on.
export const APP_THEME_STORAGE_KEY = "theme";
export const APP_THEME_EVENT = "rsvp:theme";

// CSS that restyles the dashboard for every palette but the default, keyed
// by <html data-theme>. Built from the same variables an event page uses, so
// a palette looks the same in both places. Every value comes from the fixed
// table above, so the result is safe to put in a style tag.
export function appThemeCss(): string {
  return PALETTES.filter((palette) => palette.id !== DEFAULT_PALETTE_ID)
    .map((palette) => {
      const vars = Object.entries(themeVars({ ...DEFAULT_THEME, ...palette }))
        // Title and logo sizing belong to event pages only.
        .filter(([name]) => !/^--(title|logo)-/.test(name))
        .map(([name, value]) => `${name}:${value}`)
        .join(";");
      return `html[data-theme="${palette.id}"]{${vars};color-scheme:${paletteMode(palette)}}`;
    })
    .join("");
}

// Runs before the page paints, so a saved theme never flashes the default.
export const APP_THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(APP_THEME_STORAGE_KEY)});if(t)document.documentElement.dataset.theme=t}catch(e){}`;
