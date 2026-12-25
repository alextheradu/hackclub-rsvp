"use client";

import { useEffect, useState } from "react";
import styles from "./page.module.css";

// An id is a section on this page. One that starts with / is another page.
type Group = {
  label: string;
  items: readonly (readonly [id: string, label: string])[];
};

const isSection = (id: string) => !id.startsWith("/");

// How far below the top of the window a section counts as the one being read.
const READING_LINE = 140;

// A column beside the docs, or a menu under the header on small screens.
export function Sidebar({ groups }: { groups: readonly Group[] }) {
  const [current, setCurrent] = useState<string>(groups[0].items[0][0]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const ids = groups
      .flatMap((group) => group.items.map(([id]) => id))
      .filter(isSection);
    function update() {
      const { scrollHeight } = document.documentElement;
      // The last sections are too short to ever reach the reading line.
      const atEnd = window.scrollY + window.innerHeight >= scrollHeight - 2;
      const reached = ids.filter((id) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top <= READING_LINE;
      });
      setCurrent((atEnd ? ids.at(-1) : reached.at(-1)) ?? ids[0]);
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [groups]);

  const label = groups
    .flatMap((group) => group.items)
    .find(([id]) => id === current)?.[1];

  return (
    <nav className={styles.sidebar} aria-label="On this page">
      <button
        type="button"
        className={styles.menuButton}
        aria-expanded={open}
        aria-controls="docs-menu"
        onClick={() => setOpen(!open)}
      >
        <span className="sr-only">Sections, now at </span>
        {label}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path
            d="M2.5 4.5 6 8l3.5-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </button>
      <div id="docs-menu" className={styles.menu} data-open={open}>
        {groups.map((group) => (
          <div key={group.label}>
            <p className={styles.groupLabel}>{group.label}</p>
            <ul>
              {group.items.map(([id, text]) => (
                <li key={id}>
                  <a
                    href={isSection(id) ? `#${id}` : id}
                    aria-current={id === current ? "location" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
