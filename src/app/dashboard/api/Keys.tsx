"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import { ConfirmButton } from "@/components/ConfirmButton";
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

      <div className={form.group}>
        {keys.map((key) => (
          <div key={key.id} className={styles.key}>
            <div className={settings.keyInfo}>
              <span className={settings.keyName}>{key.name}</span>
              <span className={settings.keyMeta}>
                <code>{key.prefix}…</code>
                {key.readOnly ? ", read only, " : ", read and change, "}
                {key.lastUsed ? `last used ${key.lastUsed}` : "never used"}
              </span>
            </div>
            <form action={revokeKeyAction.bind(null, key.id)}>
              <ConfirmButton
                label="Revoke"
                confirmLabel="Revoke key"
                pendingLabel="Revoking…"
                ariaLabel={`Revoke ${key.name}`}
                tone="quiet"
              />
            </form>
          </div>
        ))}

        <form action={formAction} className={styles.newKey} aria-busy={pending}>
          <input
            name="name"
            className={form.input}
            placeholder="What it's for, like Slack bot"
            maxLength={60}
            required
            autoComplete="off"
            aria-label="What the new key is for"
            aria-invalid={state.error ? true : undefined}
          />
          <select
            name="access"
            className={form.input}
            aria-label="What the new key can do"
          >
            <option value="read">Only read</option>
            <option value="full">Read and change</option>
          </select>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.primary}`}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? "Creating…" : "Create key"}
          </button>
        </form>
      </div>
      {state.error && (
        <p className={form.fieldError} role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
