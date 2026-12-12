"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";

type Props = {
  label: string;
  confirmLabel: string;
  pendingLabel: string;
  // Screen reader label for the first click, e.g. "Delete Ada's RSVP".
  ariaLabel: string;
  danger?: boolean;
};

// A submit button for destructive server actions: the first click arms it,
// the second submits the form it sits in. Moving focus away disarms it.
export function ConfirmButton({
  label,
  confirmLabel,
  pendingLabel,
  ariaLabel,
  danger = true,
}: Props) {
  const [armed, setArmed] = useState(false);
  const { pending } = useFormStatus();
  return (
    <button
      type={armed ? "submit" : "button"}
      className={`${buttons.btn} ${buttons.ghost} ${danger ? buttons.danger : ""}`}
      onClick={armed ? undefined : () => setArmed(true)}
      onBlur={pending ? undefined : () => setArmed(false)}
      disabled={pending}
      aria-label={armed ? `${confirmLabel}: ${ariaLabel}` : ariaLabel}
    >
      {pending ? pendingLabel : armed ? confirmLabel : label}
    </button>
  );
}
