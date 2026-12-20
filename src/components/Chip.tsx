import type { ReactNode } from "react";
import styles from "./Chip.module.css";

export type ChipTone =
  | "neutral"
  | "green"
  | "yellow"
  | "cyan"
  | "orange"
  | "red";

type Props = {
  tone?: ChipTone;
  children: ReactNode;
};

export function Chip({ tone = "neutral", children }: Props) {
  return (
    <span className={styles.chip} data-tone={tone}>
      {children}
    </span>
  );
}
