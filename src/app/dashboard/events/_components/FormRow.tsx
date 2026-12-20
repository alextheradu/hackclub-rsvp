import type { ReactNode } from "react";
import { Hint } from "@/components/Hint";
import styles from "./form.module.css";

// One setting in a grouped form: its name on the leading side, its control on
// the trailing side. "stack" puts a tall control (a textarea, a list) under
// the name instead. Rows sit in a `form.group`.
export function FormRow({
  label,
  htmlFor,
  hint,
  stack = false,
  inline = false,
  children,
}: {
  label: string;
  // The id of the control this names; leave out when the row holds several.
  htmlFor?: string;
  hint?: ReactNode;
  stack?: boolean;
  // A switch or button: stays beside the name on a phone too.
  inline?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={styles.item}
      data-stack={stack || undefined}
      data-inline={inline || undefined}
    >
      <div className={styles.itemLabel}>
        {htmlFor ? (
          <label htmlFor={htmlFor}>{label}</label>
        ) : (
          <span>{label}</span>
        )}
        {hint && <Hint>{hint}</Hint>}
      </div>
      <div className={styles.itemControl}>{children}</div>
    </div>
  );
}
