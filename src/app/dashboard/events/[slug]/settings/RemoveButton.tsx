"use client";

import { useActionState, type ComponentProps } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import type { OrganizerState } from "@/lib/event-organizers";
import form from "../../_components/form.module.css";

const INITIAL: OrganizerState = { error: null, done: null };

// Remove, Leave or Cancel on one row. The row goes away when it works, so only
// a problem needs showing.
export function RemoveButton({
  action,
  ...button
}: {
  action: (prev: OrganizerState) => Promise<OrganizerState>;
} & Omit<ComponentProps<typeof ConfirmButton>, "danger">) {
  const [state, formAction] = useActionState(action, INITIAL);
  return (
    <form action={formAction}>
      <ConfirmButton {...button} />
      {state.error && (
        <p className={form.fieldError} role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
