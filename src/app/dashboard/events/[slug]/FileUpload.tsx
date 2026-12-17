"use client";

import type { ReactNode } from "react";
import { useActionState, useId, useState } from "react";
import buttons from "@/components/buttons.module.css";
import form from "../_components/form.module.css";
import {
  removeFileAction,
  uploadFileAction,
  type UploadKind,
  type UploadState,
} from "./actions";
import styles from "./design.module.css";

const INITIAL: UploadState = { error: null, saved: null };

type Props = {
  slug: string;
  kind: UploadKind;
  label: string;
  // File types for the picker, e.g. "image/png,image/webp".
  accept: string;
  // One line under the control: accepted types and what works best.
  hint: string;
  // True when the event already has this file.
  has: boolean;
  maxBytes: number;
  // False when the server has no storage configured.
  enabled: boolean;
  // Shown beside the picker, e.g. a thumbnail of the current logo.
  children?: ReactNode;
};

export function FileUpload({
  slug,
  kind,
  label,
  accept,
  hint,
  has,
  maxBytes,
  enabled,
  children,
}: Props) {
  const id = useId();
  const [upload, uploadAction, uploading] = useActionState(
    uploadFileAction.bind(null, slug, kind),
    INITIAL,
  );
  // Set before anything is sent, so an oversized file never leaves the browser.
  const [tooBig, setTooBig] = useState(false);
  const limit = `${maxBytes / 1024} KB`;
  const error = tooBig ? `Keep the file under ${limit}.` : upload.error;

  return (
    <div className={styles.group}>
      <span className={form.label} id={`${id}-label`}>
        {label}
      </span>
      <div className={styles.logoRow}>
        {children}
        <form
          action={uploadAction}
          className={styles.logoForm}
          aria-busy={uploading}
          onSubmit={(event) => {
            const file = new FormData(event.currentTarget).get("file");
            const over = file instanceof File && file.size > maxBytes;
            setTooBig(over);
            if (over) event.preventDefault();
          }}
        >
          <input
            type="file"
            name="file"
            accept={accept}
            required
            disabled={!enabled}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-hint`}
            className={styles.logoFile}
          />
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.ghost}`}
            disabled={!enabled || uploading}
            aria-busy={uploading}
          >
            {uploading ? "Uploading…" : has ? "Replace" : "Upload"}
          </button>
        </form>
        {has && (
          <form action={removeFileAction.bind(null, slug, kind)}>
            <button
              type="submit"
              className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
              aria-label={`Remove ${label.toLowerCase()}`}
            >
              Remove
            </button>
          </form>
        )}
      </div>
      <p className={form.hint} id={`${id}-hint`}>
        {enabled
          ? `${hint} Up to ${limit}.`
          : "File uploads aren't set up on this server."}
      </p>
      {error && (
        <p className={form.fieldError} role="alert">
          {error}
        </p>
      )}
      <p className="sr-only" role="status">
        {!error && !uploading && upload.saved}
      </p>
    </div>
  );
}
