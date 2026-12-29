"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";

const TONES = {
  danger: `${buttons.ghost} ${buttons.danger}`,
  quiet: buttons.ghost,
  primary: buttons.primary,
  default: "",
};

type Props = {
  label: string;
  confirmLabel: string;
  pendingLabel: string;
  // Screen reader label for the first click, e.g. "Delete Ada's RSVP".
  ariaLabel: string;
  tone?: keyof typeof TONES;
  // Replaces the house button's look, for a place with its own.
  className?: string;
};

// A submit button for actions that are hard to take back: the first click
// arms it, the second submits the form it sits in. Moving focus away disarms
// it.
export function ConfirmButton({
  label,
  confirmLabel,
  pendingLabel,
  ariaLabel,
  tone = "danger",
  className = `${buttons.btn} ${TONES[tone]}`,
}: Props) {
  const [armed, setArmed] = useState(false);
  const { pending } = useFormStatus();
  return (
    <button
      type={armed ? "submit" : "button"}
      className={className}
      data-armed={armed || undefined}
      onClick={(event) => {
        if (armed) {
          // The second half of a double-click isn't a confirmation.
          if (event.detail > 1) event.preventDefault();
          return;
        }
        // It becomes a submit button before this click is over, so without
        // this the first click would already submit.
        event.preventDefault();
        // Safari doesn't focus a clicked button, and onBlur disarms it.
        event.currentTarget.focus();
        setArmed(true);
      }}
      // Holding Enter clicks again and again.
      onKeyDown={(event) => {
        if (event.repeat) event.preventDefault();
      }}
      onBlur={pending ? undefined : () => setArmed(false)}
      disabled={pending}
      aria-label={armed ? `${confirmLabel}: ${ariaLabel}` : ariaLabel}
    >
      {pending ? pendingLabel : armed ? confirmLabel : label}
    </button>
  );
}
