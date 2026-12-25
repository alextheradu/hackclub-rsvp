// JSON Schema for the event fields the API takes, shared by the OpenAPI
// document and the MCP tools. src/lib/api/event-input.ts does the checking.

const text = { type: "string" };
const clearable = { type: ["string", "null"] };
const time = {
  type: ["string", "null"],
  format: "date-time",
  description: "With an offset, like 2027-01-15T18:00:00-05:00.",
};

export const eventProperties = {
  title: text,
  description: clearable,
  starts_at: {
    ...time,
    description: `Required for irl events. ${time.description}`,
  },
  ends_at: time,
  timezone: {
    ...text,
    description: "Shown to attendees, like America/New_York. Default UTC.",
  },
  capacity: {
    type: ["integer", "null"],
    minimum: 1,
    maximum: 100000,
    description: "null means no limit. Past it, people join the waitlist.",
  },
  website: { ...clearable, description: "Only for ysws events." },
  online_url: {
    ...clearable,
    description: "Only for irl events. Shown only to people who are going.",
  },
  location: { ...clearable, description: "Only for irl events." },
  rsvps_open_at: time,
  rsvps_close_at: time,
  requires_verification: {
    type: "boolean",
    description: "Only let in people verified by Hack Club.",
  },
};

export const newEventProperties = {
  ...eventProperties,
  kind: {
    type: "string",
    enum: ["ysws", "irl"],
    description:
      "ysws for an online program (You Ship, We Ship), irl for an in-person event.",
  },
  slug: {
    ...text,
    description:
      "The event's address: 3 to 40 lowercase letters, numbers and hyphens. Made from the title if left out. Can't be changed later here.",
  },
  parent: {
    ...text,
    description: "Slug of your YSWS, to put this event under it.",
  },
  organizer: {
    ...text,
    description:
      "Slug of the organization running it. Only needed if you have more than one.",
  },
};
