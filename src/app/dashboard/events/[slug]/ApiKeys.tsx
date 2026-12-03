"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import form from "../_components/form.module.css";
import {
  createApiKeyAction,
  revokeApiKeyAction,
  type CreateApiKeyState,
} from "./actions";
import styles from "./settings.module.css";

const INITIAL: CreateApiKeyState = { error: null, created: null };

type Key = {
  id: number;
  name: string;
  prefix: string;
  lastUsed: string | null;
};

export function ApiKeys({ slug, keys }: { slug: string; keys: Key[] }) {
  const [state, formAction, pending] = useActionState(
    createApiKeyAction.bind(null, slug),
    INITIAL,
  );

  return (
    <div className={styles.apiKeys}>
      {state.created && (
        <div className={styles.newKey} role="status">
          <p>
            Copy the key for <strong>{state.created.name}</strong> now. It
            won&apos;t be shown again.
          </p>
          <code className={styles.keyValue}>{state.created.key}</code>
        </div>
      )}

      {keys.length > 0 && (
        <ul className={styles.keyList}>
          {keys.map((key) => (
            <li key={key.id} className={styles.keyRow}>
              <div className={styles.keyInfo}>
                <span className={styles.keyName}>{key.name}</span>
                <span className={styles.keyMeta}>
                  <code>{key.prefix}…</code>
                  {" · "}
                  {key.lastUsed ? `last used ${key.lastUsed}` : "never used"}
                </span>
              </div>
              <form action={revokeApiKeyAction.bind(null, slug, key.id)}>
                <button
                  type="submit"
                  className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
                  aria-label={`Revoke ${key.name}`}
                >
                  Revoke
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <form action={formAction} className={styles.keyForm} aria-busy={pending}>
        <label className={form.field}>
          <span className={form.label}>Key name</span>
          <input
            name="name"
            className={form.input}
            placeholder="Website server"
            maxLength={60}
            required
            autoComplete="off"
            aria-invalid={state.error ? true : undefined}
          />
        </label>
        <button
          type="submit"
          className={`${buttons.btn} ${buttons.ghost}`}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Creating…" : "Create key"}
        </button>
      </form>
      {state.error && (
        <p className={form.fieldError} role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
