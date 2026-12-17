"use client";

import Image from "next/image";
import { startTransition, useActionState, useState } from "react";
import type { CSSProperties } from "react";
import buttons from "@/components/buttons.module.css";
import {
  ACCENT_PRESETS,
  BUTTON_LABEL_MAX,
  DEFAULT_THEME,
  THEME_FONTS,
  normalizeHex,
  themeVars,
  type EventTheme,
} from "@/lib/theme";
import { FONT_LABELS, fontFamily } from "@/lib/theme-fonts";
import form from "../../_components/form.module.css";
import { updateThemeAction, type UpdateThemeState } from "../actions";
import { LogoUpload } from "../LogoUpload";
import styles from "../design.module.css";

type PreviewData = {
  title: string;
  orgName: string;
  kind: string;
  date: string;
  time: string | null;
  capacity: number | null;
};

type Props = {
  slug: string;
  initial: EventTheme;
  url: string;
  preview: PreviewData;
  logo: { src: string | null; maxBytes: number; enabled: boolean };
};

type ChoiceKey = "mode" | "layout" | "shape" | "backdrop";

const CHOICES: {
  key: ChoiceKey;
  label: string;
  options: { value: string; label: string }[];
}[] = [
  {
    key: "mode",
    label: "Mode",
    options: [
      { value: "dark", label: "Dark" },
      { value: "light", label: "Light" },
    ],
  },
  {
    key: "layout",
    label: "Layout",
    options: [
      { value: "split", label: "Split" },
      { value: "center", label: "Centered" },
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
    key: "backdrop",
    label: "Backdrop",
    options: [
      { value: "none", label: "None" },
      { value: "grid", label: "Grid" },
      { value: "dots", label: "Dots" },
    ],
  },
];

function Preview({
  theme,
  data,
  logoSrc,
}: {
  theme: EventTheme;
  data: PreviewData;
  logoSrc: string | null;
}) {
  const going = data.capacity === null ? 42 : Math.round(data.capacity * 0.6);
  return (
    <div
      className={styles.preview}
      data-layout={theme.layout}
      data-backdrop={theme.backdrop}
      style={
        {
          ...themeVars(theme),
          fontFamily: fontFamily(theme.font),
          colorScheme: theme.mode,
        } as CSSProperties
      }
      aria-hidden="true"
    >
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
        <p className={styles.previewEyebrow}>
          {!logoSrc && <span className={styles.previewMark} />}
          {data.orgName}
          <span className={styles.previewKind}>{data.kind}</span>
        </p>
        <p className={styles.previewTitle}>{data.title}</p>
        <p className={styles.previewDate}>{data.date}</p>
        {data.time && <p className={styles.previewTime}>{data.time}</p>}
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

export function DesignForm({ slug, initial, url, preview, logo }: Props) {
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

  return (
    <div className={styles.design}>
      {/* The logo has its own forms, and a form can't sit inside another. */}
      <div className={styles.controls}>
        <LogoUpload
          slug={slug}
          logoSrc={logo.src}
          maxBytes={logo.maxBytes}
          enabled={logo.enabled}
        />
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
                  onChange={(event) => {
                    const hex = normalizeHex(event.target.value);
                    if (hex) set("accent", hex);
                  }}
                />
                <span className={form.mono}>{theme.accent}</span>
              </label>
            </div>
          </fieldset>

          {CHOICES.map((group) => (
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
          ))}

          <fieldset className={styles.group}>
            <legend className={form.label}>Font</legend>
            <div className={styles.choices}>
              {THEME_FONTS.map((font) => (
                <label key={font} className={styles.choice}>
                  <input
                    type="radio"
                    name="font"
                    value={font}
                    checked={theme.font === font}
                    onChange={() => set("font", font)}
                  />
                  <span style={{ fontFamily: fontFamily(font) }}>
                    {FONT_LABELS[font]}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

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

          <div className={styles.toggles}>
            <label className={form.check}>
              <input
                type="checkbox"
                name="showCount"
                checked={theme.showCount}
                onChange={(event) => set("showCount", event.target.checked)}
              />
              <span>Show RSVP count</span>
            </label>
            <label className={form.check}>
              <input
                type="checkbox"
                name="showCountdown"
                checked={theme.showCountdown}
                onChange={(event) => set("showCountdown", event.target.checked)}
              />
              <span>Show countdown</span>
            </label>
          </div>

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
          <span className={form.label}>Preview</span>
          <a
            className={styles.open}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open page<span aria-hidden="true"> ↗</span>
          </a>
        </div>
        <Preview theme={theme} data={preview} logoSrc={logo.src} />
      </div>
    </div>
  );
}
