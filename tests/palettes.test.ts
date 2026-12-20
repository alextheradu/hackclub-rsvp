import { describe, expect, it } from "vitest";
import {
  APP_THEME_SCRIPT,
  appThemeCss,
  applyPalette,
  BONUS_THEMES,
  DEFAULT_PALETTE_ID,
  isAppTheme,
  matchingPalette,
  PALETTES,
  paletteMode,
} from "@/lib/palettes";
import { DEFAULT_THEME, normalizeHex, onAccent, parseTheme } from "@/lib/theme";

const byId = (id: string) => {
  const palette = PALETTES.find((p) => p.id === id);
  if (!palette) throw new Error(`no palette ${id}`);
  return palette;
};

// WCAG contrast ratio between two #rrggbb colors.
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = (o: number) => {
      const v = parseInt(hex.slice(o, o + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * c(1) + 0.7152 * c(3) + 0.0722 * c(5);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("PALETTES", () => {
  it("has many, with unique ids and names", () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(PALETTES.length);
    expect(new Set(PALETTES.map((p) => p.name)).size).toBe(PALETTES.length);
  });

  it("uses ids that are safe inside a CSS attribute selector", () => {
    for (const palette of PALETTES) expect(palette.id).toMatch(/^[a-z0-9-]+$/);
  });

  it("stores colors exactly as an event theme saves them", () => {
    // Otherwise a saved preset would never match again after a reload.
    for (const palette of PALETTES) {
      expect(normalizeHex(palette.accent)).toBe(palette.accent);
      if (palette.background !== null) {
        expect(normalizeHex(palette.background)).toBe(palette.background);
      }
    }
  });

  it("keeps the RSVP button readable in every palette", () => {
    for (const palette of PALETTES) {
      const label = onAccent(palette.accent);
      expect(contrast(palette.accent, label), palette.name).toBeGreaterThan(3);
      // The button must also stand out from the page it sits on.
      if (palette.background) {
        expect(
          contrast(palette.accent, palette.background),
          palette.name,
        ).toBeGreaterThan(2.4);
      }
    }
  });

  it("includes the ones asked for, light and dark", () => {
    expect(paletteMode(byId("catppuccin-mocha"))).toBe("dark");
    expect(paletteMode(byId("catppuccin-latte"))).toBe("light");
    expect(paletteMode(byId("light"))).toBe("light");
    expect(paletteMode(byId(DEFAULT_PALETTE_ID))).toBe("dark");
  });
});

describe("applyPalette and matchingPalette", () => {
  it("starts on the default palette", () => {
    expect(matchingPalette(DEFAULT_THEME)?.id).toBe(DEFAULT_PALETTE_ID);
  });

  it("changes only the colors, and is found again afterwards", () => {
    const before = { ...DEFAULT_THEME, font: "mono" as const, showHost: false };
    for (const palette of PALETTES) {
      const after = applyPalette(before, palette);
      expect(after).toMatchObject({ font: "mono", showHost: false });
      expect(matchingPalette(after)?.id).toBe(palette.id);
      // And it survives being saved and read back.
      expect(
        matchingPalette(parseTheme(JSON.parse(JSON.stringify(after))))?.id,
      ).toBe(palette.id);
    }
  });

  it("switches the stock page between dark and light", () => {
    const light = applyPalette(DEFAULT_THEME, byId("light"));
    expect(light).toMatchObject({ background: null, mode: "light" });
    expect(applyPalette(light, byId(DEFAULT_PALETTE_ID)).mode).toBe("dark");
  });

  it("matches nothing once a color is changed by hand", () => {
    const mocha = applyPalette(DEFAULT_THEME, byId("catppuccin-mocha"));
    expect(matchingPalette({ ...mocha, accent: "#123456" })).toBeNull();
  });
});

describe("appThemeCss", () => {
  const css = appThemeCss();

  it("has one rule per palette except the default", () => {
    expect(css.match(/html\[data-theme="/g)).toHaveLength(PALETTES.length - 1);
    expect(css).not.toContain(`data-theme="${DEFAULT_PALETTE_ID}"`);
  });

  it("sets the page color, the accent and the color scheme", () => {
    const rule = css
      .split("html[")
      .find((part) => part.startsWith('data-theme="catppuccin-latte"'));
    expect(rule).toContain("--background:#eff1f5");
    expect(rule).toContain("--accent:#8839ef");
    expect(rule).toContain("color-scheme:light");
    // Light palettes also get dark text.
    expect(rule).toContain("--foreground:");
  });

  it("leaves event-page sizing out", () => {
    expect(css).not.toMatch(/--(title|logo)-/);
  });

  it("can't break out of a style tag", () => {
    expect(css).not.toMatch(/[<>]/);
    expect(APP_THEME_SCRIPT).not.toMatch(/<\/script/i);
  });
});

describe("BONUS_THEMES and isAppTheme", () => {
  it("includes AI Overdrive with unique, CSS-safe ids", () => {
    expect(BONUS_THEMES).toContainEqual({
      id: "ai-overdrive",
      name: "AI Overdrive",
    });
    const paletteIds = new Set(PALETTES.map((p) => p.id));
    for (const theme of BONUS_THEMES) {
      expect(theme.id).toMatch(/^[a-z0-9-]+$/);
      expect(paletteIds.has(theme.id)).toBe(false);
    }
  });

  it("recognizes palettes and bonus themes, rejecting unknown ids", () => {
    expect(isAppTheme(DEFAULT_PALETTE_ID)).toBe(true);
    expect(isAppTheme("catppuccin-mocha")).toBe(true);
    expect(isAppTheme("ai-overdrive")).toBe(true);
    expect(isAppTheme("does-not-exist")).toBe(false);
  });
});
