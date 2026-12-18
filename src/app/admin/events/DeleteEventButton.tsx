"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";
import { deleteEventAction } from "../actions";
import styles from "../admin.module.css";

function SubmitDelete({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
      disabled={!ready || pending}
      aria-busy={pending}
    >
      {pending ? "Deleting…" : "Delete forever"}
    </button>
  );
}

// Deleting can't be undone, so the admin has to type the slug. The server
// action checks the typed slug too, so a stray request can't skip this.
export function DeleteEventButton({
  slug,
  title,
}: {
  slug: string;
  title: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const inputId = `delete-confirm-${slug}`;

  return (
    <>
      <button
        type="button"
        className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
        onClick={() => dialog.current?.showModal()}
        aria-label={`Delete ${title} and all its RSVPs`}
      >
        Delete
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={`${inputId}-title`}
        onClose={() => setTyped("")}
      >
        <form action={deleteEventAction} className={styles.dialogBody}>
          <h2 id={`${inputId}-title`} className={styles.sectionTitle}>
            Delete {title}?
          </h2>
          <p className={styles.note}>
            This removes the event, every RSVP and its custom domain for good,
            along with any events under it. Nobody is notified. It can&apos;t be
            undone.
          </p>
          <label htmlFor={inputId} className={styles.note}>
            Type <span className={styles.mono}>{slug}</span> to confirm.
          </label>
          <input type="hidden" name="slug" value={slug} />
          <input
            id={inputId}
            name="confirm"
            className={styles.dialogInput}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <div className={styles.actions}>
            <button
              type="button"
              className={`${buttons.btn} ${buttons.ghost}`}
              onClick={() => dialog.current?.close()}
            >
              Keep it
            </button>
            <SubmitDelete ready={typed.trim() === slug} />
          </div>
        </form>
      </dialog>
    </>
  );
}
