"use client";

import { useEffect, type InputHTMLAttributes, type ReactNode } from "react";
import type { EventFormValues } from "@/lib/event-form";
import type { EventKind } from "@/lib/slug";
import { useTimeZones } from "@/lib/use-time-zones";
import { FormRow } from "./FormRow";
import styles from "./form.module.css";

export type FieldError = { field: string; message: string } | null;

export function invalidProps(name: string, error: FieldError) {
  return error?.field === name
    ? { "aria-invalid": true, "aria-describedby": `${name}-error` }
    : {};
}

export function ErrorText({
  name,
  error,
}: {
  name: string;
  error: FieldError;
}) {
  if (error?.field !== name) return null;
  return (
    <p id={`${name}-error`} className={styles.fieldError}>
      {error.message}
    </p>
  );
}

export function useFocusError(error: FieldError) {
  useEffect(() => {
    if (error) document.getElementById(error.field)?.focus();
  }, [error]);
}

type Props = {
  kind: EventKind;
  values: EventFormValues;
  error: FieldError;
  // Rows to put right under the title (the new-event form's URL name).
  afterTitle?: ReactNode;
  onTitleChange?: (title: string) => void;
  // The settings tab edits capacity on the Registration tab instead.
  showCapacity?: boolean;
  // The new-event form: everything past the title and dates folds away.
  compact?: boolean;
};

const EXTRA_FIELDS = [
  "capacity",
  "website",
  "locationDisplay",
  "onlineUrl",
  "description",
] as const;

export function EventFields({
  kind,
  values,
  error,
  afterTitle,
  onTitleChange,
  showCapacity = true,
  compact = false,
}: Props) {
  const zones = useTimeZones();

  // One plain text row.
  const text = (
    name: string,
    label: string,
    props: InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <FormRow label={label} htmlFor={name}>
      <input
        id={name}
        name={name}
        className={styles.input}
        defaultValue={values[name]}
        {...props}
        {...invalidProps(name, error)}
      />
      <ErrorText name={name} error={error} />
    </FormRow>
  );

  const extra = (
    <>
      {showCapacity && (
        <FormRow
          label="Capacity"
          htmlFor="capacity"
          hint="Extra RSVPs join a waitlist."
        >
          <input
            id="capacity"
            name="capacity"
            type="number"
            inputMode="numeric"
            min={1}
            max={100000}
            className={`${styles.input} ${styles.short}`}
            defaultValue={values.capacity}
            placeholder="No limit"
            {...invalidProps("capacity", error)}
          />
          <ErrorText name="capacity" error={error} />
        </FormRow>
      )}
      {kind === "ysws" ? (
        text("website", "Website", {
          inputMode: "url",
          placeholder: "example.com",
        })
      ) : (
        <>
          {text("locationDisplay", "Where", {
            placeholder: "Brooklyn, NY",
            maxLength: 160,
          })}
          {text("onlineUrl", "Online link", {
            inputMode: "url",
            placeholder: "example.com/join",
          })}
        </>
      )}
      <FormRow label="Description" htmlFor="description" stack>
        <textarea
          id="description"
          name="description"
          className={`${styles.input} ${styles.textarea}`}
          defaultValue={values.description}
          rows={4}
          maxLength={4000}
          {...invalidProps("description", error)}
        />
        <ErrorText name="description" error={error} />
      </FormRow>
    </>
  );

  return (
    <div className={styles.fields}>
      <div className={styles.group}>
        {text("title", "Title", {
          maxLength: 120,
          required: true,
          autoComplete: "off",
          onChange:
            onTitleChange && ((event) => onTitleChange(event.target.value)),
        })}
        {afterTitle}
        {text("startsLocal", "Starts", {
          type: "datetime-local",
          className: `${styles.input} ${styles.medium}`,
          required: kind === "irl",
        })}
        {text("endsLocal", "Ends", {
          type: "datetime-local",
          className: `${styles.input} ${styles.medium}`,
        })}
        <FormRow label="Timezone" htmlFor="timezone">
          <input
            id="timezone"
            name="timezone"
            list="timezones"
            className={`${styles.input} ${styles.medium}`}
            defaultValue={values.timezone}
            autoComplete="off"
            spellCheck={false}
            required
            {...invalidProps("timezone", error)}
          />
          <datalist id="timezones">
            {zones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
          <ErrorText name="timezone" error={error} />
        </FormRow>
        {!compact && extra}
      </div>

      {compact && (
        // Open when it holds something: a value sent back, or the error.
        <details
          className={styles.more}
          open={
            EXTRA_FIELDS.some(
              (name) => values[name] || error?.field === name,
            ) || undefined
          }
        >
          <summary>More</summary>
          <div className={styles.group}>{extra}</div>
        </details>
      )}
    </div>
  );
}
