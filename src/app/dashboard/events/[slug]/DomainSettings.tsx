"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import form from "../_components/form.module.css";
import {
  addDomainAction,
  removeDomainAction,
  type DomainState,
} from "./actions";
import styles from "./settings.module.css";

const INITIAL: DomainState = { error: null, done: null };

export type DomainView = {
  host: string;
  status: "pending" | "active" | "failed";
  failureReason: string | null;
  // YYYY-MM-DD
  expires: string;
};

function statusLine(domain: DomainView): string {
  switch (domain.status) {
    case "active":
      return `Live · expires ${domain.expires}`;
    case "pending":
      return "Waiting for DNS";
    case "failed":
      return `Failed · ${domain.failureReason ?? "couldn't be set up"}`;
  }
}

export function DomainSettings({
  slug,
  domain,
  cnameTarget,
  canAdd,
}: {
  slug: string;
  domain: DomainView | null;
  // Where the organizer points their CNAME, e.g. domains.hackclub.rsvp.
  cnameTarget: string;
  canAdd: boolean;
}) {
  const [addState, addAction, adding] = useActionState(
    addDomainAction.bind(null, slug),
    INITIAL,
  );
  const [removeState, removeAction, removing] = useActionState(
    removeDomainAction.bind(null, slug),
    INITIAL,
  );
  const error = addState.error ?? removeState.error;

  return (
    <div className={styles.apiKeys}>
      {domain && (
        <div className={styles.keyRow}>
          <div className={styles.keyInfo}>
            {domain.status === "active" ? (
              <a
                className={styles.keyName}
                href={`https://${domain.host}`}
                target="_blank"
                rel="noreferrer"
              >
                {domain.host} <span aria-hidden="true">↗</span>
              </a>
            ) : (
              <span className={styles.keyName}>{domain.host}</span>
            )}
            <span className={styles.keyMeta}>{statusLine(domain)}</span>
          </div>
          <form action={removeAction} aria-busy={removing}>
            <button
              type="submit"
              className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
              disabled={removing}
              aria-busy={removing}
              aria-label={`Remove ${domain.host}`}
            >
              {removing ? "Removing…" : "Remove"}
            </button>
          </form>
        </div>
      )}

      {domain?.status === "pending" && (
        <div className={styles.newKey} role="status">
          <p>
            Point a CNAME for <strong>{domain.host}</strong> to
          </p>
          <code className={styles.keyValue}>{cnameTarget}</code>
        </div>
      )}

      {!domain && canAdd && (
        <>
          <form
            action={addAction}
            className={styles.keyForm}
            aria-busy={adding}
          >
            <div className={form.field}>
              <div className={form.labelRow}>
                <label className={form.label} htmlFor="domain-host">
                  Domain
                </label>
                <Hint>
                  Then add a CNAME record pointing it to{" "}
                  <code>{cnameTarget}</code>. We check every 5 minutes for 24
                  hours.
                </Hint>
              </div>
              <input
                id="domain-host"
                name="host"
                className={form.input}
                placeholder="rsvp.yourysws.org"
                maxLength={253}
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="url"
                aria-invalid={addState.error ? true : undefined}
              />
            </div>
            <button
              type="submit"
              className={buttons.btn}
              disabled={adding}
              aria-busy={adding}
            >
              {adding ? "Adding…" : "Add domain"}
            </button>
          </form>
        </>
      )}

      {error && !adding && !removing && (
        <p className={form.fieldError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
