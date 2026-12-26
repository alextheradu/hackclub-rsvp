"use client";

import { useId, type ReactNode, type SyntheticEvent } from "react";
import styles from "./Hint.module.css";

type Props = {
  children: ReactNode;
  /** Names the button for screen readers. */
  label?: string;
};

// Slides the tip left just enough to stay on screen.
function fit(event: SyntheticEvent<HTMLSpanElement>) {
  const hint = event.currentTarget;
  const tip = hint.lastElementChild as HTMLElement;
  const over =
    hint.getBoundingClientRect().left -
    8 +
    tip.offsetWidth -
    (document.documentElement.clientWidth - 16);
  hint.style.setProperty("--shift", `${Math.max(0, over)}px`);
}

/** A small "?" that shows its text on hover, keyboard focus or tap. */
export function Hint({ children, label = "More info" }: Props) {
  const id = useId();
  return (
    <span className={styles.hint} onPointerEnter={fit} onFocus={fit}>
      <button
        type="button"
        className={styles.trigger}
        aria-label={label}
        aria-describedby={id}
      >
        ?
      </button>
      <span role="tooltip" id={id} className={styles.tip}>
        {children}
      </span>
    </span>
  );
}
