"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useMemo,
  useState,
} from "react";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import type { EventFormValues } from "@/lib/event-form";
import type { OrgSummary } from "@/lib/events";
import {
  eventUrl,
  slugify,
  subRsvpUrl,
  validateSlug,
  type EventKind,
  type SlugStatus,
} from "@/lib/slug";
import {
  ErrorText,
  EventFields,
  invalidProps,
  useFocusError,
  type FieldError,
} from "../_components/EventFields";
import { FormRow } from "../_components/FormRow";
import styles from "../_components/form.module.css";
import { createEventAction } from "./actions";

const SLUG_PROBLEM: Partial<Record<SlugStatus, string>> = {
  reserved: "That URL name is reserved. Try another.",
  taken: "That URL name is already taken. Try another.",
};

// parent is the program's slug when the name is for a sub-RSVP of it.
function useSlugStatus(slug: string, parent?: string): SlugStatus | null {
  const [remote, setRemote] = useState<{
    slug: string;
    status: SlugStatus;
  } | null>(null);
  const sub = parent !== undefined;
  const local = slug ? validateSlug(slug, sub) : null;

  useEffect(() => {
    if (!slug || !validateSlug(slug, sub).ok) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          `/dashboard/events/new/slug-check?slug=${encodeURIComponent(slug)}${
            parent ? `&parent=${encodeURIComponent(parent)}` : ""
          }`,
          {
            signal: controller.signal,
          },
        );
        if (!response.ok) return;
        const body = (await response.json()) as { status: SlugStatus };
        setRemote({ slug, status: body.status });
      } catch {}
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [slug, parent, sub]);

  if (!local) return null;
  if (!local.ok) return local.reason;
  return remote?.slug === slug ? remote.status : null;
}

export function NewEventForm({
  orgs,
  root,
  parent,
  initial = {},
}: {
  orgs: OrgSummary[];
  root: string;
  // Set when the new event is a sub-RSVP of this program.
  parent?: { slug: string; title: string; customHost: string | null } | null;
  // What the fields start with when this duplicates an event.
  initial?: EventFormValues;
}) {
  const [state, formAction, pending] = useActionState(createEventAction, {
    values: initial,
  });
  const { values } = state;
  const error: FieldError = useMemo(
    () =>
      state.error && state.field
        ? { field: state.field, message: state.error }
        : null,
    [state],
  );
  useFocusError(error);

  const [kind, setKind] = useState<EventKind>(
    values.kind === "irl" ? "irl" : "ysws",
  );
  const [title, setTitle] = useState(values.title ?? "");
  const [slug, setSlug] = useState(values.slug ?? "");
  const [org, setOrg] = useState(values.org ?? String(orgs[0]?.id ?? "new"));

  useEffect(() => {
    const input = document.getElementById(
      "timezone",
    ) as HTMLInputElement | null;
    if (input && !input.value) {
      input.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    }
  }, []);

  const effectiveSlug = slug || slugify(title);
  const slugStatus = useSlugStatus(effectiveSlug, parent?.slug);
  const submittedSlug = values.slug?.trim() || slugify(values.title ?? "");
  const showServerSlugError =
    error?.field === "slug" && effectiveSlug === submittedSlug;
  const makingNewOrg = orgs.length === 0 || org === "new";
  const hiddenFields = [
    ...(kind === "ysws" ? ["locationDisplay", "onlineUrl"] : ["website"]),
    ...(makingNewOrg ? [] : ["orgName"]),
    // A sub-RSVP takes its program's organization, so there is none to pick.
    ...(parent ? ["org", "orgName", "parent"] : []),
  ];
  const errorAtBottom =
    Boolean(state.error) &&
    (!state.field || hiddenFields.includes(state.field));

  const slugField = (
    <FormRow label="URL name" htmlFor="slug">
      <input
        id="slug"
        name="slug"
        className={`${styles.input} ${styles.mono}`}
        value={slug}
        placeholder={slugify(title) || "my-event"}
        maxLength={40}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={
          showServerSlugError || Boolean(slugStatus && SLUG_PROBLEM[slugStatus])
        }
        aria-describedby="slug-hint"
        onChange={(event) => setSlug(event.target.value.toLowerCase())}
      />
      <p id="slug-hint" className={styles.hint} aria-live="polite">
        {showServerSlugError ? (
          <span className={styles.fieldError}>{error.message}</span>
        ) : slugStatus && SLUG_PROBLEM[slugStatus] ? (
          <span className={styles.fieldError}>{SLUG_PROBLEM[slugStatus]}</span>
        ) : slugStatus === "format" ? (
          // Only while the name breaks the rule, so it reads as the fix.
          "Lowercase letters, numbers and hyphens, 3 to 40 characters."
        ) : (
          effectiveSlug && (
            <>
              <span className={styles.mono}>
                {parent
                  ? subRsvpUrl(parent, { slug: effectiveSlug }, root)
                  : eventUrl({ kind, slug: effectiveSlug }, root)}
              </span>
              {slugStatus === "ok" && (
                <span className={styles.available}> · Available</span>
              )}
            </>
          )
        )}
      </p>
    </FormRow>
  );

  return (
    <form
      method="post"
      className={styles.sections}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {parent && <input type="hidden" name="parent" value={parent.slug} />}
      {values.copy && <input type="hidden" name="copy" value={values.copy} />}
      <section className={styles.section} aria-labelledby="kind-heading">
        <div className={styles.labelRow}>
          <h2 id="kind-heading" className={styles.sectionTitle}>
            Kind
          </h2>
          <Hint>Can&apos;t be changed later.</Hint>
        </div>
        <div className={styles.field}>
          <div
            className={styles.kinds}
            role="radiogroup"
            aria-labelledby="kind-heading"
          >
            <label className={styles.kind}>
              <input
                id="kind"
                type="radio"
                name="kind"
                value="ysws"
                checked={kind === "ysws"}
                onChange={() => setKind("ysws")}
              />
              <span className={styles.kindName}>
                {parent ? "Online" : "YSWS program"}
              </span>
            </label>
            <label className={styles.kind}>
              <input
                type="radio"
                name="kind"
                value="irl"
                checked={kind === "irl"}
                onChange={() => setKind("irl")}
              />
              <span className={styles.kindName}>
                {parent ? "In person" : "IRL event"}
              </span>
            </label>
          </div>
          <ErrorText name="kind" error={error} />
        </div>
      </section>

      <section className={styles.section} aria-labelledby="details-heading">
        <h2 id="details-heading" className="sr-only">
          Details
        </h2>
        <EventFields
          kind={kind}
          values={values}
          error={error}
          afterTitle={slugField}
          onTitleChange={(next) => {
            setTitle(next);
            // A copy's filled-in URL name goes with the old title.
            if (slug === initial.slug) setSlug("");
          }}
          compact
        />
      </section>

      {!parent && (
        <div className={styles.group}>
          {orgs.length > 0 && (
            <FormRow label="Organization" htmlFor="org">
              <select
                id="org"
                name="org"
                className={styles.input}
                value={org}
                onChange={(event) => setOrg(event.target.value)}
                {...invalidProps("org", error)}
              >
                {orgs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
                <option value="new">New organization…</option>
              </select>
              <ErrorText name="org" error={error} />
            </FormRow>
          )}

          {makingNewOrg && (
            <FormRow
              label={orgs.length > 0 ? "New organization" : "Organization"}
              htmlFor="orgName"
            >
              <input
                id="orgName"
                name="orgName"
                className={styles.input}
                defaultValue={values.orgName}
                placeholder="Defaults to your name"
                maxLength={80}
                {...invalidProps("orgName", error)}
              />
              <ErrorText name="orgName" error={error} />
            </FormRow>
          )}
        </div>
      )}

      <div className={styles.footer}>
        {errorAtBottom && (
          <p className={styles.error} role="alert">
            {state.error}
          </p>
        )}
        <div className={styles.actions}>
          <a
            className={`${buttons.btn} ${buttons.ghost}`}
            href={parent ? `/dashboard/events/${parent.slug}` : "/dashboard"}
          >
            Cancel
          </a>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.primary}`}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? "Creating…" : "Create event"}
          </button>
        </div>
      </div>
    </form>
  );
}
