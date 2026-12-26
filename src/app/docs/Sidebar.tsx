"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { MethodTag } from "@/components/api/parts";
import type { Method } from "@/lib/api/endpoints";
import styles from "./page.module.css";

// An id is a section on this page. One that starts with / is another page.
type Item = readonly [id: string, label: string, method?: Method];
type Group = { label: string; items: readonly Item[] };

const isSection = (id: string) => !id.startsWith("/");

// How far below the top of the window a section counts as the one being read.
const READING_LINE = 220;

// The docs as a tree: every group branches off a trunk, and a line runs to the
// section being read. A column beside the docs, or a menu under the header on
// small screens.
export function Sidebar({ groups }: { groups: readonly Group[] }) {
  const [current, setCurrent] = useState(groups[0].items[0][0]);
  const [menuOpen, setMenuOpen] = useState(false);
  // Groups opened or closed by hand. The others are open while being read.
  const [byHand, setByHand] = useState<Record<string, boolean>>({});
  const nav = useRef<HTMLElement>(null);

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

  // With groups opened by hand the tree can be taller than the window. Once it
  // has finished folding, bring the section being read back into view.
  useEffect(() => {
    const timer = setTimeout(() => {
      const bar = nav.current;
      const link = bar?.querySelector<HTMLElement>("[aria-current]");
      if (!bar || !link) return;
      const box = bar.getBoundingClientRect();
      const { top, bottom } = link.getBoundingClientRect();
      if (top < box.top + 40 || bottom > box.bottom - 40)
        bar.scrollBy({
          top: (top + bottom - box.top - box.bottom) / 2,
          behavior: "smooth",
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [current]);

  const label = groups
    .flatMap((group) => group.items)
    .find(([id]) => id === current)?.[1];

  return (
    <nav ref={nav} className={styles.sidebar} aria-label="On this page">
      <button
        type="button"
        className={styles.menuButton}
        aria-expanded={menuOpen}
        aria-controls="docs-menu"
        onClick={() => setMenuOpen(!menuOpen)}
      >
        <span className="sr-only">Sections, now at </span>
        {label}
        <Chevron />
      </button>
      <div id="docs-menu" className={styles.menu} data-open={menuOpen}>
        {groups.map((group, g) => {
          const reading = group.items.findIndex(([id]) => id === current);
          const open = byHand[group.label] ?? reading >= 0;
          return (
            <div
              key={group.label}
              className={styles.group}
              data-reading={reading >= 0}
            >
              <button
                type="button"
                className={styles.groupLabel}
                aria-expanded={open}
                aria-controls={`docs-group-${g}`}
                onClick={() => setByHand({ ...byHand, [group.label]: !open })}
              >
                {group.label}
                <Chevron />
              </button>
              <div
                id={`docs-group-${g}`}
                className={styles.fold}
                data-open={open}
                inert={!open}
              >
                <ul style={{ "--at": reading } as CSSProperties}>
                  {group.items.map(([id, text, method]) => (
                    <li key={id}>
                      <a
                        href={isSection(id) ? `#${id}` : id}
                        aria-current={id === current ? "location" : undefined}
                        onClick={() => setMenuOpen(false)}
                      >
                        {text}
                        {method && <MethodTag method={method} />}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

function Chevron() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M2.5 4.5 6 8l3.5-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
