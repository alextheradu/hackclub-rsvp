import { describe, expect, it } from "vitest";
import { eventCountdown } from "@/lib/format";
import {
  DEFAULT_THEME,
  onAccent,
  parseTheme,
  parseThemeForm,
  themeCss,
} from "@/lib/theme";

describe("parseTheme", () => {
  it("falls back to defaults for junk", () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme("nope")).toEqual(DEFAULT_THEME);
    expect(parseTheme({ accent: "red", mode: "neon", font: 3 })).toEqual(
      DEFAULT_THEME,
    );
  });

  it("keeps valid values and normalizes hex", () => {
    const theme = parseTheme({
      accent: "#33D6A6",
      mode: "light",
      font: "serif",
      layout: "center",
      shape: "sharp",
      backdrop: "dots",
      buttonLabel: "  Count   me in ",
      showCount: false,
      showCountdown: false,
    });
    expect(theme).toEqual({
      accent: "#33d6a6",
      mode: "light",
      font: "serif",
      layout: "center",
      shape: "sharp",
      backdrop: "dots",
      buttonLabel: "Count me in",
      showCount: false,
      showCountdown: false,
    });
  });

  it("rejects anything that could break out of a style tag", () => {
    const theme = parseTheme({ accent: "#fff;}</style><script>" });
    expect(theme.accent).toBe(DEFAULT_THEME.accent);
    expect(themeCss(theme)).not.toContain("<");
  });
});

describe("parseThemeForm", () => {
  it("reads checkboxes and blank labels", () => {
    const parsed = parseThemeForm({
      accent: "#338eda",
      mode: "light",
      showCount: "on",
      buttonLabel: " ",
    });
    expect(parsed).toMatchObject({
      ok: true,
      theme: {
        accent: "#338eda",
        mode: "light",
        showCount: true,
        showCountdown: false,
        buttonLabel: null,
      },
    });
  });

  it("errors on a bad accent or a long label", () => {
    expect(parseThemeForm({ accent: "blue" })).toMatchObject({
      ok: false,
      field: "accent",
    });
    expect(
      parseThemeForm({ accent: "#338eda", buttonLabel: "x".repeat(25) }),
    ).toMatchObject({ ok: false, field: "buttonLabel" });
  });
});

describe("onAccent", () => {
  it("picks dark text on light accents and white on dark ones", () => {
    expect(onAccent("#f1c40f")).toBe("#17171c");
    expect(onAccent("#33d6a6")).toBe("#17171c");
    expect(onAccent("#a633d6")).toBe("#ffffff");
    expect(onAccent("#ec3750")).toBe("#ffffff");
    expect(onAccent("#000000")).toBe("#ffffff");
  });
});

describe("themeCss", () => {
  it("only overrides surfaces in light mode", () => {
    expect(themeCss(DEFAULT_THEME)).not.toContain("--background");
    expect(themeCss({ ...DEFAULT_THEME, mode: "light" })).toContain(
      "color-scheme:light",
    );
  });
});

describe("eventCountdown", () => {
  const start = new Date("2030-06-10T18:00:00Z");
  const end = new Date("2030-06-10T20:00:00Z");
  const at = (iso: string) => eventCountdown(start, end, new Date(iso));

  it("counts down in days, hours, then minutes", () => {
    expect(at("2030-06-01T18:00:00Z")).toBe("Starts in 9 days");
    expect(at("2030-06-09T17:00:00Z")).toBe("Starts in 25 hours");
    expect(at("2030-06-10T17:00:00Z")).toBe("Starts in 1 hour");
    expect(at("2030-06-10T17:48:00Z")).toBe("Starts in 12 min");
  });

  it("says when it is live or over", () => {
    expect(at("2030-06-10T19:00:00Z")).toBe("Happening now");
    expect(at("2030-06-10T21:00:00Z")).toBe("Ended");
    expect(eventCountdown(start, null, new Date("2030-06-10T18:00:01Z"))).toBe(
      "Ended",
    );
  });

  it("shows nothing for an undated event until its end passes", () => {
    const now = new Date("2030-06-10T19:00:00Z");
    expect(eventCountdown(null, null, now)).toBeNull();
    expect(eventCountdown(null, end, now)).toBeNull();
    expect(eventCountdown(null, start, now)).toBe("Ended");
  });
});
