"use client";

import Image from "next/image";
import { startTransition, useActionState, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import buttons from "@/components/buttons.module.css";
import { applyPalette, matchingPalette, PALETTES } from "@/lib/palettes";
import {
  ACCENT_PRESETS,
  BUTTON_LABEL_MAX,
  DEFAULT_THEME,
  SLACK_BLURB_MAX,
  THEME_FONTS,
  customFontFace,
  normalizeHex,
  themeVars,
  type EventTheme,
  type ThemeFont,
} from "@/lib/theme";
import { FONT_LABELS, fontFamily } from "@/lib/theme-fonts";
import form from "../../_components/form.module.css";
import { updateThemeAction, type UpdateThemeState } from "../actions";
import { FileUpload } from "../FileUpload";
import styles from "../design.module.css";

type PreviewData = {
  title: string;
  orgName: string;
  date: string;
  time: string | null;
  capacity: number | null;
};

type Props = {
  slug: string;
  initial: EventTheme;
  url: string;
  preview: PreviewData;
  uploads: {
    // False when the server has no storage configured.
    enabled: boolean;
    // Paths of the current files, or null when the event has none.
    logo: { src: string | null; maxBytes: number };
    font: { src: string | null; maxBytes: number };
  };
};

type ChoiceKey =
  | "mode"
  | "layout"
  | "shape"
  | "backdrop"
  | "titleSize"
  | "titleWeight"
  | "titleCase"
  | "button"
  | "panel"
  | "logoSize"
  | "slackButton";

type Choice = {
  key: ChoiceKey;
  label: string;
  options: { value: string; label: string }[];
};

// Slack only has these three button colors.
const SLACK_BUTTON: Choice = {
  key: "slackButton",
  label: "Button color",
  options: [
    { value: "green", label: "Green" },
    { value: "red", label: "Red" },
    { value: "gray", label: "Gray" },
  ],
};

const MODE: Choice = {
  key: "mode",
  label: "Mode",
  options: [
    { value: "dark", label: "Dark" },
    { value: "light", label: "Light" },
  ],
};

const TITLE: Choice[] = [
  {
    key: "titleSize",
    label: "Title size",
    options: [
      { value: "sm", label: "Small" },
      { value: "md", label: "Medium" },
      { value: "lg", label: "Large" },
    ],
  },
  {
    key: "titleWeight",
    label: "Title weight",
    options: [
      { value: "regular", label: "Regular" },
      { value: "bold", label: "Bold" },
      { value: "black", label: "Heavy" },
    ],
  },
  {
    key: "titleCase",
    label: "Title case",
    options: [
      { value: "normal", label: "As typed" },
      { value: "upper", label: "ALL CAPS" },
    ],
  },
];

const LAYOUT: Choice[] = [
  {
    key: "layout",
    label: "Layout",
    options: [
      { value: "split", label: "Split" },
      { value: "center", label: "Centered" },
    ],
  },
  {
    key: "backdrop",
    label: "Backdrop",
    options: [
      { value: "none", label: "None" },
      { value: "grid", label: "Grid" },
      { value: "dots", label: "Dots" },
    ],
  },
  {
    key: "logoSize",
    label: "Logo size",
    options: [
      { value: "sm", label: "Small" },
      { value: "md", label: "Medium" },
      { value: "lg", label: "Large" },
    ],
  },
];

const BUTTON: Choice[] = [
  {
    key: "button",
    label: "Button style",
    options: [
      { value: "classic", label: "Classic" },
      { value: "flat", label: "Flat" },
      { value: "outline", label: "Outline" },
    ],
  },
  {
    key: "shape",
    label: "Corners",
    options: [
      { value: "pill", label: "Pill" },
      { value: "soft", label: "Soft" },
      { value: "sharp", label: "Sharp" },
    ],
  },
  {
    key: "panel",
    label: "RSVP box",
    options: [
      { value: "card", label: "Filled" },
      { value: "outline", label: "Outlined" },
      { value: "plain", label: "None" },
    ],
  },
];

// What the stock dark and light pages look like, for their swatches.
const STOCK = { dark: "#17171c", light: "#f7f7f8" } as const;

// The color a custom background starts on: warm paper.
const FIRST_BACKGROUND = "#f4efe6";

function Preview({
  theme,
  data,
  logoSrc,
  fontSrc,
}: {
  theme: EventTheme;
  data: PreviewData;
  logoSrc: string | null;
  fontSrc: string | null;
}) {
  const going = data.capacity === null ? 42 : Math.round(data.capacity * 0.6);
  return (
    <div
      className={styles.preview}
      data-base-theme
      data-layout={theme.layout}
      data-backdrop={theme.backdrop}
      data-button={theme.button}
      data-panel={theme.panel}
      style={
        {
          ...themeVars(theme),
          fontFamily: fontFamily(theme.font),
          "--title-font": theme.titleFont
            ? fontFamily(theme.titleFont)
            : "inherit",
        } as CSSProperties
      }
      aria-hidden="true"
    >
      <style>{customFontFace(fontSrc)}</style>
      <div className={styles.previewHead}>
        {logoSrc && (
          <Image
            className={styles.previewLogo}
            src={logoSrc}
            alt=""
            width={32}
            height={32}
            unoptimized
          />
        )}
        <p className={styles.previewTitle}>{data.title}</p>
        <p className={styles.previewDate}>{data.date}</p>
        {data.time && <p className={styles.previewTime}>{data.time}</p>}
        {theme.showHost && (
          <p className={styles.previewTime}>Hosted by {data.orgName}</p>
        )}
      </div>
      <div className={styles.previewPanel}>
        {theme.showCountdown && (
          <p className={styles.previewSmall}>Starts in 12 days</p>
        )}
        {theme.showCount && (
          <>
            <p className={styles.previewCount}>
              <strong>{going}</strong> going
            </p>
            {data.capacity !== null && (
              <span className={styles.previewMeter}>
                <span />
              </span>
            )}
          </>
        )}
        <span
          className={`${buttons.btn} ${buttons.primary} ${styles.previewCta}`}
        >
          {theme.buttonLabel ?? "RSVP"}
        </span>
      </div>
    </div>
  );
}

// One group of controls. Only Color starts open, so the tab is a short list
// of headings instead of every control at once.
function Section({
  title,
  open = false,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className={styles.section} open={open}>
      <summary className={styles.sectionTitle}>{title}</summary>
      <div className={styles.sectionBody}>{children}</div>
    </details>
  );
}

export function DesignForm({ slug, initial, url, preview, uploads }: Props) {
  const [state, formAction, pending] = useActionState<
    UpdateThemeState,
    FormData
  >(updateThemeAction.bind(null, slug), { error: null, saved: null });
  const [theme, setTheme] = useState(initial);
  const [dirty, setDirty] = useState(false);

  function set<K extends keyof EventTheme>(key: K, value: EventTheme[K]) {
    setTheme((current) => ({ ...current, [key]: value }));
    setDirty(true);
  }

  // "Your font" is only offered once a font file is uploaded.
  const fonts = THEME_FONTS.filter(
    (font) => font !== "custom" || uploads.font.src,
  );

  function choices(group: Choice) {
    return (
      <fieldset key={group.key} className={styles.group}>
        <legend className={form.label}>{group.label}</legend>
        <div className={styles.choices}>
          {group.options.map((option) => (
            <label key={option.value} className={styles.choice}>
              <input
                type="radio"
                name={group.key}
                value={option.value}
                checked={theme[group.key] === option.value}
                onChange={() => set(group.key, option.value as never)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  function fontChoices(
    key: "font" | "titleFont",
    label: string,
    options: (ThemeFont | null)[],
  ) {
    return (
      <div className={form.field}>
        <label className={form.label} htmlFor={key}>
          {label}
        </label>
        <select
          id={key}
          name={key}
          className={form.input}
          value={theme[key] ?? ""}
          onChange={(event) => set(key, (event.target.value || null) as never)}
        >
          {options.map((font) => (
            <option key={font ?? "same"} value={font ?? ""}>
              {font ? FONT_LABELS[font] : "Same as text"}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className={styles.design}>
      {/* Uploads have their own forms, and a form can't sit inside another,
          so they come first and the theme form follows. */}
      <div className={styles.controls}>
        {uploads.enabled && (
          <Section title="Brand">
            <FileUpload
              slug={slug}
              kind="logo"
              label="Logo"
              accept="image/png,image/jpeg,image/webp"
              hint="PNG, JPEG or WebP. Square or wide both work."
              has={uploads.logo.src !== null}
              maxBytes={uploads.logo.maxBytes}
              enabled={uploads.enabled}
            >
              {uploads.logo.src ? (
                <Image
                  className={styles.logoThumb}
                  src={uploads.logo.src}
                  alt="Current logo"
                  width={48}
                  height={48}
                  unoptimized
                />
              ) : (
                <span className={styles.logoThumb} aria-hidden="true" />
              )}
            </FileUpload>
            <FileUpload
              slug={slug}
              kind="font"
              label="Your own font"
              accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
              hint="WOFF2, WOFF, TTF or OTF. Pick it under Type once uploaded."
              has={uploads.font.src !== null}
              maxBytes={uploads.font.maxBytes}
              enabled={uploads.enabled}
            />
          </Section>
        )}

        <form
          method="post"
          className={styles.controls}
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            setDirty(false);
            const data = new FormData(event.currentTarget);
            startTransition(() => formAction(data));
          }}
        >
          <input type="hidden" name="accent" value={theme.accent} />
          <input
            type="hidden"
            name="background"
            value={theme.background ?? ""}
          />

          <Section title="Color" open>
            <fieldset className={styles.group}>
              <legend className={form.label}>
                Theme
                <span className={styles.paletteName}>
                  {matchingPalette(theme)?.name ?? "Custom"}
                </span>
              </legend>
              <div className={styles.palettes}>
                {PALETTES.map((palette) => (
                  <button
                    key={palette.id}
                    type="button"
                    className={styles.palette}
                    style={
                      {
                        "--swatch": palette.background ?? STOCK[palette.mode],
                        "--dot": palette.accent,
                      } as CSSProperties
                    }
                    title={palette.name}
                    aria-label={palette.name}
                    aria-pressed={matchingPalette(theme)?.id === palette.id}
                    onClick={() => {
                      setTheme((current) => applyPalette(current, palette));
                      setDirty(true);
                    }}
                  />
                ))}
              </div>
            </fieldset>
            <fieldset className={styles.group}>
              <legend className={form.label}>Accent</legend>
              <div className={styles.swatches}>
                {ACCENT_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className={styles.swatch}
                    style={{ background: preset.value }}
                    aria-label={preset.name}
                    aria-pressed={theme.accent === preset.value}
                    onClick={() => set("accent", preset.value)}
                  />
                ))}
                <label className={styles.custom}>
                  <input
                    type="color"
                    value={theme.accent}
                    aria-label="Custom accent color"
                    onChange={(event) => {
                      const hex = normalizeHex(event.target.value);
                      if (hex) set("accent", hex);
                    }}
                  />
                  <span className={form.mono}>{theme.accent}</span>
                </label>
              </div>
            </fieldset>

            <div className={styles.group}>
              <label className={form.check}>
                <input
                  type="checkbox"
                  checked={theme.background !== null}
                  onChange={(event) =>
                    set(
                      "background",
                      event.target.checked ? FIRST_BACKGROUND : null,
                    )
                  }
                />
                <span>Custom background color</span>
              </label>
              {theme.background !== null && (
                <div className={styles.swatches}>
                  <label className={styles.custom}>
                    <input
                      type="color"
                      value={theme.background}
                      aria-label="Background color"
                      onChange={(event) => {
                        const hex = normalizeHex(event.target.value);
                        if (hex) set("background", hex);
                      }}
                    />
                    <span className={form.mono}>{theme.background}</span>
                  </label>
                </div>
              )}
            </div>

            {/* A custom background decides dark or light text on its own. */}
            {theme.background === null && choices(MODE)}
          </Section>

          <Section title="Type">
            {fontChoices("font", "Text font", fonts)}
            {fontChoices("titleFont", "Title font", [null, ...fonts])}
            {TITLE.map(choices)}
          </Section>

          <Section title="Layout">{LAYOUT.map(choices)}</Section>

          <Section title="Button and RSVP box">
            {BUTTON.map(choices)}
            <div className={form.field}>
              <label className={form.label} htmlFor="buttonLabel">
                Button label
              </label>
              <input
                id="buttonLabel"
                name="buttonLabel"
                className={form.input}
                value={theme.buttonLabel ?? ""}
                placeholder="RSVP"
                maxLength={BUTTON_LABEL_MAX}
                autoComplete="off"
                onChange={(event) =>
                  set("buttonLabel", event.target.value || null)
                }
              />
            </div>
          </Section>

          <Section title="Show">
            <div className={styles.toggles}>
              <label className={form.check}>
                <input
                  type="checkbox"
                  name="showCount"
                  checked={theme.showCount}
                  onChange={(event) => set("showCount", event.target.checked)}
                />
                <span>RSVP count</span>
              </label>
              <label className={form.check}>
                <input
                  type="checkbox"
                  name="showCountdown"
                  checked={theme.showCountdown}
                  onChange={(event) =>
                    set("showCountdown", event.target.checked)
                  }
                />
                <span>Countdown</span>
              </label>
              <label className={form.check}>
                <input
                  type="checkbox"
                  name="showHost"
                  checked={theme.showHost}
                  onChange={(event) => set("showHost", event.target.checked)}
                />
                <span>Hosted by {preview.orgName}</span>
              </label>
            </div>
          </Section>

          <Section title="Slack preview">
            {choices(SLACK_BUTTON)}
            <div className={form.field}>
              <label className={form.label} htmlFor="slackBlurb">
                Blurb
              </label>
              <input
                id="slackBlurb"
                name="slackBlurb"
                className={form.input}
                value={theme.slackBlurb ?? ""}
                placeholder="First lines of the description"
                maxLength={SLACK_BLURB_MAX}
                autoComplete="off"
                onChange={(event) =>
                  set("slackBlurb", event.target.value || null)
                }
              />
            </div>
            <label className={form.check}>
              <input
                type="checkbox"
                name="slackImage"
                checked={theme.slackImage}
                onChange={(event) => set("slackImage", event.target.checked)}
              />
              <span>Big preview image</span>
            </label>
          </Section>

          {state.error && (
            <p className={form.error} role="alert">
              {state.error}
            </p>
          )}

          <div className={styles.save}>
            <button
              type="button"
              className={`${buttons.btn} ${buttons.ghost}`}
              onClick={() => {
                setTheme(DEFAULT_THEME);
                setDirty(true);
              }}
            >
              Reset
            </button>
            <p className={styles.saved} role="status">
              {!pending && !dirty && state.saved}
            </p>
            <button
              type="submit"
              className={`${buttons.btn} ${buttons.primary}`}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>

      <div className={styles.previewCol}>
        <div className={styles.previewBar}>
          <a
            className={styles.open}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open<span aria-hidden="true"> ↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
        <Preview
          theme={theme}
          data={preview}
          logoSrc={uploads.logo.src}
          fontSrc={uploads.font.src}
        />
      </div>
    </div>
  );
}
