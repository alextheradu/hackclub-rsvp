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
  "fraunces",
  "playfair",
  "outfit",
  "unbounded",
  "anton",
  "caveat",
  "pixel",
  // The font file the organizer uploaded. Falls back to Geist without one.
  "custom",
] as const;
export const THEME_LAYOUTS = ["split", "center"] as const;
export const THEME_SHAPES = ["pill", "soft", "sharp"] as const;
export const THEME_BACKDROPS = ["none", "grid", "dots"] as const;
export const THEME_TITLE_SIZES = ["sm", "md", "lg"] as const;
export const THEME_TITLE_WEIGHTS = ["regular", "bold", "black"] as const;
export const THEME_TITLE_CASES = ["normal", "upper"] as const;
// "classic" is the house button: a lip underneath and a faint halftone.
export const THEME_BUTTONS = ["classic", "flat", "outline"] as const;
export const THEME_PANELS = ["card", "outline", "plain"] as const;
export const THEME_LOGO_SIZES = ["sm", "md", "lg"] as const;
// Slack buttons come in only these: primary (green), danger (red) or plain.
export const THEME_SLACK_BUTTONS = ["green", "red", "gray"] as const;

export type ThemeMode = (typeof THEME_MODES)[number];
export type ThemeFont = (typeof THEME_FONTS)[number];
export type ThemeLayout = (typeof THEME_LAYOUTS)[number];
export type ThemeShape = (typeof THEME_SHAPES)[number];
export type ThemeBackdrop = (typeof THEME_BACKDROPS)[number];
export type ThemeTitleSize = (typeof THEME_TITLE_SIZES)[number];
export type ThemeTitleWeight = (typeof THEME_TITLE_WEIGHTS)[number];
export type ThemeTitleCase = (typeof THEME_TITLE_CASES)[number];
export type ThemeButton = (typeof THEME_BUTTONS)[number];
export type ThemePanel = (typeof THEME_PANELS)[number];
export type ThemeLogoSize = (typeof THEME_LOGO_SIZES)[number];

export type EventTheme = {
  accent: string;
  // A custom page color. When set it replaces `mode`: the text turns dark or
  // light to suit it.
  background: string | null;
  mode: ThemeMode;
  font: ThemeFont;
  // null: the title uses the text font.
  titleFont: ThemeFont | null;
  titleSize: ThemeTitleSize;
  titleWeight: ThemeTitleWeight;
  titleCase: ThemeTitleCase;
  layout: ThemeLayout;
  shape: ThemeShape;
  backdrop: ThemeBackdrop;
  button: ThemeButton;
  panel: ThemePanel;
  logoSize: ThemeLogoSize;
  buttonLabel: string | null;
  showCount: boolean;
  showCountdown: boolean;
  // The "Hosted by" line with the organizer's name.
  showHost: boolean;
  // How a link to the event unfurls in Slack (src/lib/unfurl.ts).
  slackButton: (typeof THEME_SLACK_BUTTONS)[number];
  slackImage: boolean;
  // Replaces the description in the unfurl.
  slackBlurb: string | null;
};

export const BUTTON_LABEL_MAX = 24;
export const SLACK_BLURB_MAX = 200;

export const DEFAULT_THEME: EventTheme = {
  accent: ACCENT_PRESETS[0].value,
  background: null,
  mode: "dark",
  font: "geist",
  titleFont: null,
  titleSize: "md",
  titleWeight: "bold",
  titleCase: "normal",
  layout: "split",
  shape: "pill",
  backdrop: "none",
  button: "classic",
  panel: "card",
  logoSize: "md",
  buttonLabel: null,
  showCount: true,
  showCountdown: true,
  showHost: true,
  slackButton: "green",
  slackImage: false,
  slackBlurb: null,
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

function cleanLabel(value: unknown, max = BUTTON_LABEL_MAX): string | null {
  if (typeof value !== "string") return null;
  const label = value.replace(/\s+/g, " ").trim();
  return label ? label.slice(0, max) : null;
}

// Tolerant: anything missing or invalid falls back to the default, so a bad
// row can never break the public page.
export function parseTheme(raw: unknown): EventTheme {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_THEME;
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  return {
    accent: normalizeHex(t.accent) ?? d.accent,
    background: normalizeHex(t.background),
    mode: oneOf(THEME_MODES, t.mode, d.mode),
    font: oneOf(THEME_FONTS, t.font, d.font),
    titleFont: THEME_FONTS.includes(t.titleFont as ThemeFont)
      ? (t.titleFont as ThemeFont)
      : null,
    titleSize: oneOf(THEME_TITLE_SIZES, t.titleSize, d.titleSize),
    titleWeight: oneOf(THEME_TITLE_WEIGHTS, t.titleWeight, d.titleWeight),
    titleCase: oneOf(THEME_TITLE_CASES, t.titleCase, d.titleCase),
    layout: oneOf(THEME_LAYOUTS, t.layout, d.layout),
    shape: oneOf(THEME_SHAPES, t.shape, d.shape),
    backdrop: oneOf(THEME_BACKDROPS, t.backdrop, d.backdrop),
    button: oneOf(THEME_BUTTONS, t.button, d.button),
    panel: oneOf(THEME_PANELS, t.panel, d.panel),
    logoSize: oneOf(THEME_LOGO_SIZES, t.logoSize, d.logoSize),
    buttonLabel: cleanLabel(t.buttonLabel),
    showCount: flag(t.showCount, d.showCount),
    showCountdown: flag(t.showCountdown, d.showCountdown),
    showHost: flag(t.showHost, d.showHost),
    slackButton: oneOf(THEME_SLACK_BUTTONS, t.slackButton, d.slackButton),
    slackImage: flag(t.slackImage, d.slackImage),
    slackBlurb: cleanLabel(t.slackBlurb, SLACK_BLURB_MAX),
  };
}

export type ParsedThemeForm =
  | { ok: true; theme: EventTheme }
  | {
      ok: false;
      error: string;
      field: "accent" | "background" | "buttonLabel" | "slackBlurb";
    };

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
  // Blank means "no custom background"; anything else must be a color.
  const rawBackground = (values.background ?? "").trim();
  const background = rawBackground ? normalizeHex(rawBackground) : null;
  if (rawBackground && !background) {
    return {
      ok: false,
      field: "background",
      error: "Background must be a hex color like #f4efe6.",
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
  const blurb = (values.slackBlurb ?? "").replace(/\s+/g, " ").trim();
  if (blurb.length > SLACK_BLURB_MAX) {
    return {
      ok: false,
      field: "slackBlurb",
      error: `Keep the Slack blurb under ${SLACK_BLURB_MAX + 1} characters.`,
    };
  }
  return {
    ok: true,
    theme: {
      ...parseTheme({ ...values, accent, background }),
      buttonLabel: label || null,
      slackBlurb: blurb || null,
      slackImage: values.slackImage === "on",
      showCount: values.showCount === "on",
      showCountdown: values.showCountdown === "on",
      showHost: values.showHost === "on",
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

// What a button is filled with: the accent, darkened only as far as a white
// label needs to be read at 4.5:1. Dark labels already are.
export function accentFill(hex: string): string {
  if (onAccent(hex) !== ON_ACCENT_LIGHT) return hex;
  let fill = hex;
  while (1.05 / (luminance(fill) + 0.05) < 4.5) {
    fill = `#${[1, 3, 5]
      .map((i) => Math.floor(parseInt(fill.slice(i, i + 2), 16) * 0.98))
      .map((channel) => channel.toString(16).padStart(2, "0"))
      .join("")}`;
  }
  return fill;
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

// Dark or light text. A custom background decides it: dark text once the
// color is light enough that near-black beats white for contrast.
export function themeMode(theme: EventTheme): ThemeMode {
  if (!theme.background) return theme.mode;
  return luminance(theme.background) > 0.19 ? "light" : "dark";
}

// Surfaces and lines for a custom background: the color itself, stepped
// toward the text color so they stay visible on any hue.
function backgroundVars(
  background: string,
  mode: ThemeMode,
): Record<string, string> {
  const toward = mode === "light" ? "black" : "white";
  // sRGB keeps the color's own tint; oklch washed warm colors toward gray.
  const step = (keep: number) =>
    `color-mix(in srgb, ${background} ${keep}%, ${toward})`;
  return {
    "--background": background,
    "--surface": step(94),
    "--raised": step(88),
    "--border": step(84),
    "--line-strong": step(70),
  };
}

const TITLE_SCALE: Record<ThemeTitleSize, string> = {
  sm: "0.78",
  md: "1",
  lg: "1.3",
};
const TITLE_WEIGHT: Record<ThemeTitleWeight, string> = {
  regular: "400",
  bold: "700",
  black: "900",
};
const LOGO_HEIGHT: Record<ThemeLogoSize, string> = {
  sm: "40px",
  md: "56px",
  lg: "84px",
};

// CSS custom properties for a theme. Every value is from a fixed table or a
// validated hex, so the result is safe to put in a style tag.
export function themeVars(theme: EventTheme): Record<string, string> {
  const mode = themeMode(theme);
  const upper = theme.titleCase === "upper";
  return {
    ...(mode === "light" ? LIGHT_VARS : {}),
    ...(theme.background ? backgroundVars(theme.background, mode) : {}),
    ...SHAPE_VARS[theme.shape],
    "--title-scale": TITLE_SCALE[theme.titleSize],
    "--title-weight": TITLE_WEIGHT[theme.titleWeight],
    "--title-transform": upper ? "uppercase" : "none",
    // Capitals set tight collide; lowercase at this size wants it tight.
    "--title-tracking": upper ? "-0.01em" : "-0.04em",
    "--logo-height": LOGO_HEIGHT[theme.logoSize],
    "--accent": theme.accent,
    "--accent-fill": accentFill(theme.accent),
    "--accent-lip": `color-mix(in oklch, ${theme.accent} 62%, black)`,
    "--on-accent": onAccent(theme.accent),
  };
}

export const CUSTOM_FONT_FAMILY = "Event Custom";

// customFontUrl is the organizer's uploaded font, built by fontUrl() from a
// validated host and a key this app generated; anything else is refused so
// nothing can break out of the style tag.
export function customFontFace(url: string | null): string {
  if (!url || !/^(https:\/\/[a-z0-9.-]+)?\/[A-Za-z0-9/._-]+$/.test(url)) {
    return "";
  }
  return `@font-face{font-family:"${CUSTOM_FONT_FAMILY}";src:url("${url}");font-display:swap}`;
}

export function themeCss(
  theme: EventTheme,
  customFontUrl: string | null = null,
): string {
  const vars = Object.entries(themeVars(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  return `${customFontFace(customFontUrl)}:root{${vars};color-scheme:${themeMode(theme)}}`;
}
