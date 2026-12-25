import {
  isValidTimeZone,
  parseLocalDateTime,
  toLocalDateTime,
} from "@/lib/datetime";
import type { EventFormValues } from "@/lib/event-form";

// Turns an event sent as JSON into the values the dashboard's own form sends,
// so the API, the MCP server and the dashboard all run the same checks.

type Field = { form: string; type: "string" | "time" | "count" | "boolean" };

const FIELDS: Record<string, Field> = {
  title: { form: "title", type: "string" },
  description: { form: "description", type: "string" },
  starts_at: { form: "startsLocal", type: "time" },
  ends_at: { form: "endsLocal", type: "time" },
  timezone: { form: "timezone", type: "string" },
  capacity: { form: "capacity", type: "count" },
  website: { form: "website", type: "string" },
  online_url: { form: "onlineUrl", type: "string" },
  location: { form: "locationDisplay", type: "string" },
  rsvps_open_at: { form: "rsvpsOpenLocal", type: "time" },
  rsvps_close_at: { form: "rsvpsCloseLocal", type: "time" },
  requires_verification: { form: "requiresVerification", type: "boolean" },
};

// Fixed once the event exists.
const CREATE_FIELDS: Record<string, Field> = {
  kind: { form: "kind", type: "string" },
  slug: { form: "slug", type: "string" },
  parent: { form: "parent", type: "string" },
  organizer: { form: "organizer", type: "string" },
};

// The dashboard drops these for the other kind without a word. Someone sending
// JSON would never find out, so say it.
const ONLY_FOR: Record<string, "ysws" | "irl"> = {
  website: "ysws",
  online_url: "irl",
  location: "irl",
};

const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || !ISO_TIME.test(value)) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  // new Date reads February 30 as March 2.
  const day = value.slice(0, 10);
  return new Date(day).toISOString().startsWith(day) ? at : null;
}

// The form works in local minutes. Once a year an hour happens twice, and the
// second one can't be written that way, so it gives null.
export function toFormTime(at: Date, timezone: string): string | null {
  const local = toLocalDateTime(at, timezone);
  const minute = Math.floor(at.getTime() / 60_000) * 60_000;
  return parseLocalDateTime(local, timezone)?.getTime() === minute
    ? local
    : null;
}

export type EventInputResult =
  | { ok: true; values: EventFormValues }
  | { ok: false; field?: string; message: string };

export function apiField(formField: string | undefined): string | undefined {
  return Object.entries({ ...FIELDS, ...CREATE_FIELDS }).find(
    ([, { form }]) => form === formField,
  )?.[0];
}

export function parseEventInput(
  body: unknown,
  // What the event is now; for a new one, only the defaults.
  saved: { kind: string | null; timezone: string },
): EventInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, message: "The body must be a JSON object." };
  }
  const creating = saved.kind === null;
  const allowed = creating ? { ...FIELDS, ...CREATE_FIELDS } : FIELDS;
  const input = body as Record<string, unknown>;
  const fail = (field: string, message: string): EventInputResult => ({
    ok: false,
    field,
    message,
  });

  const kind = creating ? input.kind : saved.kind;
  // Not ??: null isn't a timezone, and the form would read it as UTC.
  const timezone =
    input.timezone === undefined ? saved.timezone : input.timezone;
  if (typeof timezone !== "string" || !isValidTimeZone(timezone)) {
    return fail(
      "timezone",
      "timezone must be a timezone name, like America/New_York.",
    );
  }

  const values: EventFormValues = { timezone };
  for (const [name, value] of Object.entries(input)) {
    if (!Object.hasOwn(allowed, name)) {
      return fail(
        name,
        creating || !Object.hasOwn(CREATE_FIELDS, name)
          ? `There is no field called ${name}. Use: ${Object.keys(allowed).join(", ")}.`
          : `${name} can't be changed once the event exists.`,
      );
    }
    const { form, type } = allowed[name];
    if (value === null) {
      values[form] = "";
      continue;
    }
    if (ONLY_FOR[name] && ONLY_FOR[name] !== kind) {
      return fail(name, `Only ${ONLY_FOR[name]} events have ${name}.`);
    }
    if (type === "string") {
      if (typeof value !== "string") return fail(name, `${name} must be text.`);
      values[form] = value;
    } else if (type === "boolean") {
      if (typeof value !== "boolean")
        return fail(name, `${name} must be true or false.`);
      values[form] = value ? "on" : "";
    } else if (type === "count") {
      if (typeof value !== "number")
        return fail(name, `${name} must be a number, or null for no limit.`);
      values[form] = String(value);
    } else {
      const at = parseInstant(value);
      if (!at) {
        return fail(
          name,
          `${name} must be a time with an offset, like 2027-01-15T18:00:00-05:00.`,
        );
      }
      const local = toFormTime(at, timezone);
      if (local === null) {
        return fail(
          name,
          `${name} falls in the hour ${timezone} repeats when clocks change. Pick another time.`,
        );
      }
      values[form] = local;
    }
  }
  return { ok: true, values };
}
