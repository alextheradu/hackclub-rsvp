"use client";

import { useActionState, type ComponentProps } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import type { OrganizerState } from "@/lib/event-organizers";
import form from "../../_components/form.module.css";
import { REMOVED_STATUS_ID } from "./status-id";

const INITIAL: OrganizerState = { error: null, done: null };

// Remove, Leave or Cancel on one row. The row goes away when it works, so a
// success is announced in the section's live region, outside the row.
export function RemoveButton({
  action,
  ...button
}: {
  action: (prev: OrganizerState) => Promise<OrganizerState>;
} & Omit<ComponentProps<typeof ConfirmButton>, "tone">) {
  const [state, formAction] = useActionState(async (prev: OrganizerState) => {
    const next = await action(prev);
    const status = document.getElementById(REMOVED_STATUS_ID);
    if (next.done && status) status.textContent = next.done;
    return next;
  }, INITIAL);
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
