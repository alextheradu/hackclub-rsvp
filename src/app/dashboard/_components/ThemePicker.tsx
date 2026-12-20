"use client";

import { useSyncExternalStore } from "react";
import {
  APP_THEME_EVENT,
  APP_THEME_STORAGE_KEY,
  BONUS_THEMES,
  DEFAULT_PALETTE_ID,
  isAppTheme,
  PALETTES,
  paletteMode,
} from "@/lib/palettes";
import styles from "./TopBar.module.css";

// The dashboard's own colors, remembered in this browser. It never changes
// an event's page: that has its own design.
function subscribe(onChange: () => void) {
  window.addEventListener(APP_THEME_EVENT, onChange);
  // Another tab changed it.
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(APP_THEME_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const current = () =>
  document.documentElement.dataset.theme ?? DEFAULT_PALETTE_ID;

function choose(id: string) {
  const root = document.documentElement;
  if (id === DEFAULT_PALETTE_ID) delete root.dataset.theme;
  else root.dataset.theme = id;
  try {
    if (id === DEFAULT_PALETTE_ID) {
      localStorage.removeItem(APP_THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(APP_THEME_STORAGE_KEY, id);
    }
  } catch {
    // Private mode: the theme still applies until the tab closes.
  }
  window.dispatchEvent(new Event(APP_THEME_EVENT));
}

const GROUPS: readonly {
  label: string;
  options: readonly { id: string; name: string }[];
}[] = [
  ...(["dark", "light"] as const).map((mode) => ({
    label: mode === "dark" ? "Dark" : "Light",
    options: PALETTES.filter((palette) => paletteMode(palette) === mode),
  })),
  {
    label: "Bonus",
    options: BONUS_THEMES,
  },
];

export function ThemePicker() {
  const theme = useSyncExternalStore(
    subscribe,
    current,
    () => DEFAULT_PALETTE_ID,
  );
  // A saved id this version no longer has shows as the default it falls to.
  const known = isAppTheme(theme);

  return (
    <label className={styles.themeRow}>
      <span>Theme</span>
      <select
        className={styles.themeSelect}
        value={known ? theme : DEFAULT_PALETTE_ID}
        onChange={(event) => choose(event.target.value)}
      >
        {GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
