import type { ReactNode } from "react";
import { Hint } from "@/components/Hint";
import styles from "../settings.module.css";

// A titled block on the Registration and Settings tabs: the title (with a "?"
// saying what it does) on the left, its controls on the right.
export function SettingsSection({
  id,
  title,
  description,
  level = 2,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  level?: 2 | 3;
  children: ReactNode;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.sectionHead}>
        <Heading id={id} className={styles.sectionTitle}>
          {title}
        </Heading>
        {description && <Hint>{description}</Hint>}
      </div>
      {children}
    </section>
  );
}
