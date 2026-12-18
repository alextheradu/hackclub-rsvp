"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import form from "../_components/form.module.css";
import {
  createWebhookAction,
  revokeWebhookAction,
  testWebhookAction,
  type CreateWebhookState,
  type TestWebhookState,
} from "./actions";
import styles from "./settings.module.css";

const INITIAL: CreateWebhookState = { error: null, created: null };
const TEST_INITIAL: TestWebhookState = { message: null };

type Webhook = { id: number; url: string; added: string };

function WebhookRow({ slug, hook }: { slug: string; hook: Webhook }) {
  const [test, testAction, testing] = useActionState(
    testWebhookAction.bind(null, slug, hook.id),
    TEST_INITIAL,
  );
  return (
    <li className={styles.keyRow}>
      <div className={styles.keyInfo}>
        <span className={styles.keyName}>{hook.url}</span>
        <span className={styles.keyMeta} aria-live="polite">
          {test.message ?? `added ${hook.added}`}
        </span>
      </div>
      <div className={styles.keyActions}>
        <form action={testAction}>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.ghost}`}
            disabled={testing}
            aria-busy={testing}
            aria-label={`Send a test to ${hook.url}`}
          >
            {testing ? "Sending…" : "Send test"}
          </button>
        </form>
        <form action={revokeWebhookAction.bind(null, slug, hook.id)}>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
            aria-label={`Remove ${hook.url}`}
          >
            Remove
          </button>
        </form>
      </div>
    </li>
  );
}

export function Webhooks({ slug, hooks }: { slug: string; hooks: Webhook[] }) {
  const [state, formAction, pending] = useActionState(
    createWebhookAction.bind(null, slug),
    INITIAL,
  );

  return (
    <div className={styles.apiKeys}>
      {state.created && (
        <div className={styles.newKey} role="status">
          <p>
            Copy the signing secret for <strong>{state.created.url}</strong>{" "}
            now. It won&apos;t be shown again.
          </p>
          <code className={styles.keyValue}>{state.created.secret}</code>
        </div>
      )}

      {hooks.length > 0 && (
        <ul className={styles.keyList}>
          {hooks.map((hook) => (
            <WebhookRow key={hook.id} slug={slug} hook={hook} />
          ))}
        </ul>
      )}

      <form action={formAction} className={styles.keyForm} aria-busy={pending}>
        <label className={form.field}>
          <span className={form.label}>Endpoint URL</span>
          <input
            name="url"
            inputMode="url"
            className={form.input}
            placeholder="https://example.com/hooks/rsvp"
            maxLength={2048}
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
          {pending ? "Adding…" : "Add webhook"}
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
