"use client";

import Image from "next/image";
import { useActionState, useState } from "react";
import buttons from "@/components/buttons.module.css";
import form from "../_components/form.module.css";
import { removeLogoAction, uploadLogoAction, type LogoState } from "./actions";
import styles from "./design.module.css";

const INITIAL: LogoState = { error: null, saved: null };

type Props = {
  slug: string;
  // Path of the current logo image, or null when the event has none.
  logoSrc: string | null;
  maxBytes: number;
  // False when the server has no storage configured.
  enabled: boolean;
};

export function LogoUpload({ slug, logoSrc, maxBytes, enabled }: Props) {
  const [upload, uploadAction, uploading] = useActionState(
    uploadLogoAction.bind(null, slug),
    INITIAL,
  );
  // Set before anything is sent, so an oversized file never leaves the browser.
  const [tooBig, setTooBig] = useState(false);
  const limit = `${maxBytes / 1024} KB`;
  const error = tooBig ? `Keep the logo under ${limit}.` : upload.error;

  return (
    <div className={styles.group}>
      <span className={form.label} id="logo-label">
        Logo
      </span>
      <div className={styles.logoRow}>
        {logoSrc ? (
          <Image
            className={styles.logoThumb}
            src={logoSrc}
            alt="Current logo"
            width={48}
            height={48}
          />
        ) : (
          <span className={styles.logoThumb} aria-hidden="true" />
        )}
        <form
          action={uploadAction}
          className={styles.logoForm}
          aria-busy={uploading}
          onSubmit={(event) => {
            const file = new FormData(event.currentTarget).get("logo");
            const over = file instanceof File && file.size > maxBytes;
            setTooBig(over);
            if (over) event.preventDefault();
          }}
        >
          <input
            type="file"
            name="logo"
            accept="image/png,image/jpeg,image/webp"
            required
            disabled={!enabled}
            aria-labelledby="logo-label"
            aria-describedby="logo-hint"
            className={styles.logoFile}
          />
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.ghost}`}
            disabled={!enabled || uploading}
            aria-busy={uploading}
          >
            {uploading ? "Uploading…" : logoSrc ? "Replace" : "Upload"}
          </button>
        </form>
        {logoSrc && (
          <form action={removeLogoAction.bind(null, slug)}>
            <button
              type="submit"
              className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
            >
              Remove
            </button>
          </form>
        )}
      </div>
      <p className={form.hint} id="logo-hint">
        {enabled
          ? `PNG, JPEG or WebP, up to ${limit}. Square works best.`
          : "Logo uploads aren't set up on this server."}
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
