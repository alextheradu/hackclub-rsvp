import { describe, expect, it } from "vitest";
import { eventCountdown } from "@/lib/format";
import {
  DEFAULT_THEME,
  accentFill,
  onAccent,
  parseTheme,
  parseThemeForm,
  themeCss,
  themeMode,
  themeVars,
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
      ...DEFAULT_THEME,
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

  it("keeps the newer options, and drops junk in them", () => {
    const set = {
      background: "#F4EFE6",
      titleFont: "anton",
      titleSize: "lg",
      titleWeight: "black",
      titleCase: "upper",
      button: "outline",
      panel: "plain",
      logoSize: "sm",
      showHost: false,
    };
    expect(parseTheme(set)).toEqual({
      ...DEFAULT_THEME,
      ...set,
      background: "#f4efe6",
    });
    expect(
      parseTheme({
        background: "beige",
        titleFont: "comic sans",
        titleSize: "huge",
        button: "glass",
        panel: 3,
        showHost: "no",
      }),
    ).toEqual(DEFAULT_THEME);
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

  it("reads the background, title font and host toggle", () => {
    const base = { accent: "#338eda" };
    expect(
      parseThemeForm({
        ...base,
        background: "#F4EFE6",
        titleFont: "caveat",
        showHost: "on",
      }),
    ).toMatchObject({
      ok: true,
      theme: { background: "#f4efe6", titleFont: "caveat", showHost: true },
    });
    // Blank means none, and an unticked box is off.
    expect(
      parseThemeForm({ ...base, background: "", titleFont: "" }),
    ).toMatchObject({
      ok: true,
      theme: { background: null, titleFont: null, showHost: false },
    });
    expect(parseThemeForm({ ...base, background: "beige" })).toMatchObject({
      ok: false,
      field: "background",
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

describe("custom background", () => {
  const on = (background: string) => ({ ...DEFAULT_THEME, background });

  it("picks dark or light text for the color, whatever the mode says", () => {
    expect(themeMode(on("#f4efe6"))).toBe("light");
    expect(themeMode(on("#ffd166"))).toBe("light");
    expect(themeMode(on("#0b1d3a"))).toBe("dark");
    expect(themeMode({ ...on("#0b1d3a"), mode: "light" })).toBe("dark");
    expect(themeMode({ ...DEFAULT_THEME, mode: "light" })).toBe("light");
    expect(themeCss(on("#f4efe6"))).toContain("color-scheme:light");
  });

  it("builds the surfaces from the color", () => {
    const vars = themeVars(on("#0b1d3a"));
    expect(vars["--background"]).toBe("#0b1d3a");
    expect(vars["--surface"]).toBe("color-mix(in srgb, #0b1d3a 94%, white)");
    expect(themeVars(on("#f4efe6"))["--border"]).toContain("black");
  });

  it("can't break out of the style tag", () => {
    const theme = parseTheme({ background: "#fff;}</style><script>" });
    expect(theme.background).toBeNull();
  });
});

describe("title and logo options", () => {
  it("turn into CSS variables", () => {
    expect(themeVars(DEFAULT_THEME)).toMatchObject({
      "--title-scale": "1",
      "--title-weight": "700",
      "--title-transform": "none",
      "--logo-height": "56px",
    });
    expect(
      themeVars({
        ...DEFAULT_THEME,
        titleSize: "lg",
        titleWeight: "black",
        titleCase: "upper",
        logoSize: "lg",
      }),
    ).toMatchObject({
      "--title-scale": "1.3",
      "--title-weight": "900",
      "--title-transform": "uppercase",
      "--logo-height": "84px",
    });
  });
});

describe("custom font", () => {
  it("adds a font-face for the uploaded file", () => {
    const url = "https://hackclub.rsvp/my-ysws/font/ab12cd34ef56ab78.woff2";
    const css = themeCss(DEFAULT_THEME, url);
    expect(css).toContain(
      `@font-face{font-family:"Event Custom";src:url("${url}")`,
    );
    expect(themeCss(DEFAULT_THEME, "/e/my-ysws/font/ab12.ttf")).toContain(
      "@font-face",
    );
    expect(themeCss(DEFAULT_THEME)).not.toContain("@font-face");
  });

  it("refuses a URL that could break out of the style tag", () => {
    for (const url of [
      'https://x.org/a");}</style><script>',
      "javascript:alert(1)",
      "http://hackclub.rsvp/font/a.woff2",
      "https://x.org/a b.woff2",
    ]) {
      expect(themeCss(DEFAULT_THEME, url), url).not.toContain("@font-face");
    }
  });
});

describe("eventCountdown", () => {
  const start = new Date("2030-06-10T18:00:00Z");
  const end = new Date("2030-06-10T20:00:00Z");
  const irl = { kind: "irl" as const, parentId: null };
  const at = (iso: string) =>
    eventCountdown({ ...irl, startsAt: start, endsAt: end }, new Date(iso));

  it("counts down in days, hours, then minutes", () => {
    expect(at("2030-06-01T18:00:00Z")).toBe("Starts in 9 days");
    expect(at("2030-06-09T17:00:00Z")).toBe("Starts in 25 hours");
    expect(at("2030-06-10T17:00:00Z")).toBe("Starts in 1 hour");
    expect(at("2030-06-10T17:48:00Z")).toBe("Starts in 12 min");
  });

  it("says when it is live or over", () => {
    expect(at("2030-06-10T19:00:00Z")).toBe("Happening now");
    expect(at("2030-06-10T21:00:00Z")).toBe("Ended");
    const noEnd = { ...irl, startsAt: start, endsAt: null };
    const after = new Date("2030-06-10T18:00:01Z");
    expect(eventCountdown(noEnd, after)).toBe("Ended");
  });

  it("never says a YSWS with no end date is over, only an event under it", () => {
    const program = {
      kind: "ysws" as const,
      parentId: null,
      startsAt: start,
      endsAt: null,
    };
    const later = new Date("2030-08-01T00:00:00Z");
    expect(eventCountdown(program, later)).toBe("Happening now");
    expect(eventCountdown({ ...program, parentId: 1 }, later)).toBe("Ended");
  });

  it("shows nothing for an undated event until its end passes", () => {
    const now = new Date("2030-06-10T19:00:00Z");
    const undated = (endsAt: Date | null) =>
      eventCountdown({ ...irl, startsAt: null, endsAt }, now);
    expect(undated(null)).toBeNull();
    expect(undated(end)).toBeNull();
    expect(undated(start)).toBe("Ended");
  });
});

describe("Slack preview settings", () => {
  it("default to a green button, no big image and no blurb", () => {
    expect(parseTheme({})).toMatchObject({
      slackButton: "green",
      slackImage: false,
      slackBlurb: null,
    });
    expect(
      parseTheme({ slackButton: "pink", slackImage: "yes", slackBlurb: 3 }),
    ).toMatchObject({
      slackButton: "green",
      slackImage: false,
      slackBlurb: null,
    });
  });

  it("keep valid values, with the blurb tidied and capped", () => {
    expect(
      parseTheme({
        slackButton: "red",
        slackImage: true,
        slackBlurb: "  Ship   it\nget stickers ",
      }),
    ).toMatchObject({
      slackButton: "red",
      slackImage: true,
      slackBlurb: "Ship it get stickers",
    });
    expect(parseTheme({ slackBlurb: "x".repeat(300) }).slackBlurb).toHaveLength(
      200,
    );
  });

  it("are read from the design form", () => {
    expect(
      parseThemeForm({
        accent: "#338eda",
        slackButton: "gray",
        slackImage: "on",
        slackBlurb: "  Build a bot ",
      }),
    ).toMatchObject({
      ok: true,
      theme: {
        slackButton: "gray",
        slackImage: true,
        slackBlurb: "Build a bot",
      },
    });
    expect(
      parseThemeForm({ accent: "#338eda", slackBlurb: " " }),
    ).toMatchObject({
      ok: true,
      theme: { slackButton: "green", slackImage: false, slackBlurb: null },
    });
    expect(
      parseThemeForm({ accent: "#338eda", slackBlurb: "x".repeat(201) }),
    ).toMatchObject({ ok: false, field: "slackBlurb" });
  });
});

describe("accentFill", () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  it("lets every label be read at 4.5:1, changing the accent only if it has to", () => {
    for (const hex of ["#ec3750", "#338eda", "#a633d6", "#f1c40f", "#ff8c37"]) {
      const [a, b] = [light(accentFill(hex)), light(onAccent(hex))];
      expect(Math.max(a, b) / Math.min(a, b), hex).toBeGreaterThanOrEqual(4.5);
    }
    expect(accentFill("#a633d6")).toBe("#a633d6");
    expect(accentFill("#f1c40f")).toBe("#f1c40f");
    expect(accentFill("#ec3750")).not.toBe("#ec3750");
  });
});
