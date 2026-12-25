"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import settings from "../events/[slug]/settings.module.css";
import form from "../events/_components/form.module.css";
import {
  createKeyAction,
  revokeKeyAction,
  type CreateKeyState,
} from "./actions";
import styles from "./page.module.css";

const INITIAL: CreateKeyState = { error: null, created: null };

type Key = {
  id: number;
  name: string;
  prefix: string;
  readOnly: boolean;
  lastUsed: string | null;
};

export function Keys({ keys }: { keys: Key[] }) {
  const [state, formAction, pending] = useActionState(createKeyAction, INITIAL);

  return (
    <div className={settings.apiKeys}>
      {state.created && (
        <div className={settings.newKey} role="status">
          <p>
            Copy <strong>{state.created.name}</strong> now. It won&apos;t be
            shown again.
          </p>
          <code className={settings.keyValue}>{state.created.key}</code>
        </div>
      )}

      {keys.length > 0 && (
        <ul className={settings.keyList}>
          {keys.map((key) => (
            <li key={key.id} className={settings.keyRow}>
              <div className={settings.keyInfo}>
                <span className={settings.keyName}>{key.name}</span>
                <span className={settings.keyMeta}>
                  <code>{key.prefix}…</code>
                  {key.readOnly ? ", read only, " : ", read and change, "}
                  {key.lastUsed ? `last used ${key.lastUsed}` : "never used"}
                </span>
              </div>
              <form action={revokeKeyAction.bind(null, key.id)}>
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

      <form action={formAction} className={styles.newKey} aria-busy={pending}>
        <label className={form.field}>
          <span className={styles.label}>New key</span>
          <input
            name="name"
            className={form.input}
            placeholder="What it's for, like Slack bot"
            maxLength={60}
            required
            autoComplete="off"
            aria-invalid={state.error ? true : undefined}
          />
        </label>
        <fieldset className={styles.access}>
          <legend className={styles.label}>It can</legend>
          <label>
            <input type="radio" name="access" value="read" defaultChecked />
            <span>
              <strong>Only read</strong>
              See your events and who registered.
            </span>
          </label>
          <label>
            <input type="radio" name="access" value="full" />
            <span>
              <strong>Read and change</strong>
              Also create, edit and publish events, and add or cancel RSVPs.
            </span>
          </label>
        </fieldset>
        <button
          type="submit"
          className={buttons.btn}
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
