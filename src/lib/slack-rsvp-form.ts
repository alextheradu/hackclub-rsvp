import { ANSWER_MAX, type Question } from "@/lib/questions";

export const RSVP_CALLBACK_ID = "rsvp_answers";

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function element(question: Question): Record<string, unknown> {
  switch (question.type) {
    case "text":
    case "long_text":
      return {
        type: "plain_text_input",
        multiline: question.type === "long_text",
        max_length: ANSWER_MAX[question.type],
      };
    case "select":
      return {
        type: "static_select",
        options: question.options.map((value) => ({
          text: plain(value),
          value,
        })),
      };
    case "checkbox":
      return {
        type: "checkboxes",
        options: [{ text: plain("Yes"), value: "on" }],
      };
  }
}

// block_id is the question's id, so validateAnswers' errors land under the
// right question.
export function rsvpView(
  eventId: number,
  title: string,
  questions: Question[],
) {
  return {
    type: "modal",
    callback_id: RSVP_CALLBACK_ID,
    private_metadata: String(eventId),
    title: plain("RSVP"),
    submit: plain("RSVP"),
    close: plain("Cancel"),
    blocks: [
      // plain_text, so an event title can't inject Slack formatting.
      { type: "section", text: plain(title) },
      ...questions.map((question) => ({
        type: "input",
        block_id: question.id,
        label: plain(question.label),
        optional: !question.required,
        element: { action_id: "value", ...element(question) },
      })),
    ],
  };
}

// text is mrkdwn; the caller escapes anything an organizer wrote.
export function rsvpDoneView(text: string) {
  return {
    type: "modal",
    title: plain("RSVP"),
    close: plain("Close"),
    blocks: [{ type: "section", text: { type: "mrkdwn", text } }],
  };
}

type FormState = {
  values?: Record<
    string,
    {
      value?: {
        value?: string | null;
        selected_option?: { value?: string } | null;
        selected_options?: { value?: string }[];
      };
    }
  >;
};

// As createRsvp takes them. A question left empty is still a key, so the
// keys are exactly the questions the form showed.
export function readAnswers(state: unknown): Record<string, string> {
  const blocks = (state as FormState | undefined)?.values ?? {};
  return Object.fromEntries(
    Object.entries(blocks).map(([id, block]) => [
      id,
      block.value?.value ??
        block.value?.selected_option?.value ??
        block.value?.selected_options?.[0]?.value ??
        "",
    ]),
  );
}
