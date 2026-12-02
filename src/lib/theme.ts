export const ACCENT_PRESETS = [
  { name: "Red", value: "#ec3750" },
  { name: "Orange", value: "#ff8c37" },
  { name: "Yellow", value: "#f1c40f" },
  { name: "Green", value: "#33d6a6" },
  { name: "Cyan", value: "#5bc0de" },
  { name: "Blue", value: "#338eda" },
  { name: "Purple", value: "#a633d6" },
  { name: "Pink", value: "#ff5fa2" },
] as const;

export const THEME_MODES = ["dark", "light"] as const;
export const THEME_FONTS = [
  "geist",
  "serif",
  "rounded",
  "grotesk",
  "display",
  "mono",
] as const;
export const THEME_LAYOUTS = ["split", "center"] as const;
export const THEME_SHAPES = ["pill", "soft", "sharp"] as const;
export const THEME_BACKDROPS = ["none", "grid", "dots"] as const;

export type ThemeMode = (typeof THEME_MODES)[number];
export type ThemeFont = (typeof THEME_FONTS)[number];
export type ThemeLayout = (typeof THEME_LAYOUTS)[number];
export type ThemeShape = (typeof THEME_SHAPES)[number];
export type ThemeBackdrop = (typeof THEME_BACKDROPS)[number];

export type EventTheme = {
  accent: string;
  mode: ThemeMode;
  font: ThemeFont;
  layout: ThemeLayout;
  shape: ThemeShape;
  backdrop: ThemeBackdrop;
  buttonLabel: string | null;
  showCount: boolean;
  showCountdown: boolean;
};

export const BUTTON_LABEL_MAX = 24;

export const DEFAULT_THEME: EventTheme = {
  accent: ACCENT_PRESETS[0].value,
  mode: "dark",
  font: "geist",
  layout: "split",
  shape: "pill",
  backdrop: "none",
  buttonLabel: null,
  showCount: true,
  showCountdown: true,
};

const HEX = /^#[0-9a-f]{6}$/;

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().toLowerCase();
  return HEX.test(hex) ? hex : null;
}

function oneOf<T extends string>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function cleanLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.replace(/\s+/g, " ").trim();
  return label ? label.slice(0, BUTTON_LABEL_MAX) : null;
}

// Tolerant: anything missing or invalid falls back to the default, so a bad
// row can never break the public page.
export function parseTheme(raw: unknown): EventTheme {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    accent: normalizeHex(t.accent) ?? DEFAULT_THEME.accent,
    mode: oneOf(THEME_MODES, t.mode, DEFAULT_THEME.mode),
    font: oneOf(THEME_FONTS, t.font, DEFAULT_THEME.font),
    layout: oneOf(THEME_LAYOUTS, t.layout, DEFAULT_THEME.layout),
    shape: oneOf(THEME_SHAPES, t.shape, DEFAULT_THEME.shape),
    backdrop: oneOf(THEME_BACKDROPS, t.backdrop, DEFAULT_THEME.backdrop),
    buttonLabel: cleanLabel(t.buttonLabel),
    showCount:
      typeof t.showCount === "boolean" ? t.showCount : DEFAULT_THEME.showCount,
    showCountdown:
      typeof t.showCountdown === "boolean"
        ? t.showCountdown
        : DEFAULT_THEME.showCountdown,
  };
}

export type ParsedThemeForm =
  | { ok: true; theme: EventTheme }
  | { ok: false; error: string; field: "accent" | "buttonLabel" };

// Strict: form input that isn't valid is an error, not a silent default.
export function parseThemeForm(
  values: Record<string, string>,
): ParsedThemeForm {
  const accent = normalizeHex(values.accent ?? "");
  if (!accent) {
    return {
      ok: false,
      field: "accent",
      error: "Accent must be a hex color like #ec3750.",
    };
  }
  const label = (values.buttonLabel ?? "").replace(/\s+/g, " ").trim();
  if (label.length > BUTTON_LABEL_MAX) {
    return {
      ok: false,
      field: "buttonLabel",
      error: `Keep the button label under ${BUTTON_LABEL_MAX + 1} characters.`,
    };
  }
  return {
    ok: true,
    theme: {
      ...parseTheme({ ...values, accent }),
      buttonLabel: label || null,
      showCount: values.showCount === "on",
      showCountdown: values.showCountdown === "on",
    },
  };
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

const ON_ACCENT_DARK = "#17171c";
const ON_ACCENT_LIGHT = "#ffffff";

// White wherever it clears 3:1 for the bold button label, near-black on
// accents too light for it (yellow, mint).
export function onAccent(hex: string): string {
  const withWhite = 1.05 / (luminance(hex) + 0.05);
  return withWhite >= 3 ? ON_ACCENT_LIGHT : ON_ACCENT_DARK;
}

const LIGHT_VARS: Record<string, string> = {
  "--background": "oklch(0.985 0.002 285)",
  "--surface": "oklch(0.955 0.003 285)",
  "--raised": "oklch(0.925 0.004 285)",
  "--border": "oklch(0.89 0.005 285)",
  "--line-strong": "oklch(0.78 0.007 285)",
  "--foreground": "oklch(0.2 0.005 285)",
  "--muted": "oklch(0.42 0.008 285)",
  "--faint": "oklch(0.5 0.008 285)",
  "--danger": "oklch(0.55 0.2 22)",
  "--danger-text": "oklch(0.45 0.17 22)",
  "--green": "oklch(0.5 0.13 165)",
  "--yellow": "oklch(0.52 0.11 85)",
  "--btn-shadow": "rgb(0 0 0 / 0.18)",
};

const SHAPE_VARS: Record<ThemeShape, Record<string, string>> = {
  pill: {},
  soft: { "--btn-radius": "12px" },
  sharp: { "--btn-radius": "2px", "--radius": "2px", "--radius-card": "4px" },
};

// CSS custom properties for a theme. Every value is from a fixed table or a
// validated hex, so the result is safe to put in a style tag.
export function themeVars(theme: EventTheme): Record<string, string> {
  return {
    ...(theme.mode === "light" ? LIGHT_VARS : {}),
    ...SHAPE_VARS[theme.shape],
    "--accent": theme.accent,
    "--accent-hover": `color-mix(in oklch, ${theme.accent} 86%, white)`,
    "--accent-lip": `color-mix(in oklch, ${theme.accent} 62%, black)`,
    "--on-accent": onAccent(theme.accent),
  };
}

export function themeCss(theme: EventTheme): string {
  const vars = Object.entries(themeVars(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  return `:root{${vars};color-scheme:${theme.mode}}`;
}
