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

// A submit button for actions that are hard to take back: the first click
// arms it, the second submits the form it sits in. Moving focus away disarms
// it. danger={false} makes it the form's main (primary) button instead.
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
      className={`${buttons.btn} ${danger ? `${buttons.ghost} ${buttons.danger}` : buttons.primary}`}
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
