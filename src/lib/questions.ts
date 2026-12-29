export const QUESTION_TYPES = [
  "text",
  "long_text",
  "select",
  "checkbox",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type Question = {
  // Stable across label edits, so old answers stay attached.
  id: string;
  label: string;
  type: QuestionType;
  required: boolean;
  // Only used by "select".
  options: string[];
};

export type Answers = Record<string, string | boolean>;

export const MAX_QUESTIONS = 10;
export const LABEL_MAX = 100;
export const MAX_OPTIONS = 20;
export const OPTION_MAX = 60;
export const ANSWER_MAX: Record<"text" | "long_text", number> = {
  text: 200,
  long_text: 2000,
};

const ID = /^[a-z0-9]{1,16}$/;

function clean(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

// Tolerant, like parseTheme: drops anything malformed so a bad row never
// breaks the public page.
export function parseQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const questions: Question[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const q = item as Record<string, unknown>;
    const id = typeof q.id === "string" ? q.id : "";
    const label = clean(q.label, LABEL_MAX);
    const type = QUESTION_TYPES.find((t) => t === q.type);
    if (!ID.test(id) || seen.has(id) || !label || !type) continue;
    const options =
      type === "select" && Array.isArray(q.options)
        ? [...new Set(q.options.map((o) => clean(o, OPTION_MAX)))]
            .filter(Boolean)
            .slice(0, MAX_OPTIONS)
        : [];
    if (type === "select" && options.length === 0) continue;
    seen.add(id);
    questions.push({ id, label, type, required: q.required === true, options });
    if (questions.length === MAX_QUESTIONS) break;
  }
  return questions;
}

export type AnswersResult =
  | { ok: true; answers: Answers }
  | { ok: false; errors: Record<string, string> };

// Strict: values come from the RSVP form, keyed by question id. Unknown keys
// are ignored; a checkbox counts as ticked when its value is "on".
export function validateAnswers(
  questions: Question[],
  values: Record<string, string | undefined>,
): AnswersResult {
  const answers: Answers = {};
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const raw = values[q.id] ?? "";
    if (q.type === "checkbox") {
      const ticked = raw === "on";
      if (q.required && !ticked) errors[q.id] = "Tick this box to continue.";
      else answers[q.id] = ticked;
      continue;
    }
    const value = q.type === "long_text" ? raw.trim() : clean(raw, Infinity);
    if (!value) {
      if (q.required) errors[q.id] = "This question is required.";
      continue;
    }
    if (q.type === "select") {
      if (q.options.includes(value)) answers[q.id] = value;
      else errors[q.id] = "Pick one of the options.";
      continue;
    }
    const max = ANSWER_MAX[q.type];
    if (value.length > max)
      errors[q.id] = `Keep it under ${max + 1} characters.`;
    else answers[q.id] = value;
  }
  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, answers };
}

// Everything someone answered on one line: "XL · octocat · Taking the bus". A
// ticked box goes by its label, since "Yes" alone says nothing.
export function answerSummary(questions: Question[], answers: Answers): string {
  return questions
    .map(({ id, label }) => (answers[id] === true ? label : answers[id]))
    .filter((answer) => typeof answer === "string" && answer !== "")
    .join(" · ");
}

// The way back: saved answers as the form values that would post them. An
// answer its question can't show any more, like a removed option, is left out.
export function answersToForm(
  questions: Question[],
  answers: Answers,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const q of questions) {
    const answer = answers[q.id];
    if (q.type === "checkbox") {
      if (answer === true) values[q.id] = "on";
    } else if (
      typeof answer === "string" &&
      (q.type !== "select" || q.options.includes(answer))
    ) {
      values[q.id] = answer;
    }
  }
  return values;
}

// API callers send real JSON: strings, and booleans for checkboxes. Turns
// that into the form values validateAnswers takes; null means a wrong shape.
export function answersFromJson(
  raw: unknown,
): Record<string, string | undefined> | null {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const values: Record<string, string | undefined> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value === "boolean") values[id] = value ? "on" : undefined;
    else if (typeof value === "string") values[id] = value;
    else return null;
  }
  return values;
}

export type ParsedQuestionsForm =
  { ok: true; questions: Question[] } | { ok: false; error: string };

// Strict: the organizer's editor posts its question list as JSON. Unlike
// parseQuestions, anything wrong is reported instead of dropped.
export function parseQuestionsForm(json: string): ParsedQuestionsForm {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: "Couldn't read the questions. Reload and try again.",
    };
  }
  if (raw.length > MAX_QUESTIONS) {
    return { ok: false, error: `Add up to ${MAX_QUESTIONS} questions.` };
  }

  const questions: Question[] = [];
  const ids = new Set<string>();
  for (const [index, item] of raw.entries()) {
    const fail = (problem: string) => ({
      ok: false as const,
      error: `Question ${index + 1} ${problem}`,
    });
    const q = (item && typeof item === "object" ? item : {}) as Record<
      string,
      unknown
    >;
    const id = typeof q.id === "string" ? q.id : "";
    const type = QUESTION_TYPES.find((t) => t === q.type);
    if (!ID.test(id) || ids.has(id) || !type) {
      return {
        ok: false,
        error: "Couldn't read the questions. Reload and try again.",
      };
    }
    ids.add(id);

    const label = clean(q.label, Infinity);
    if (!label) return fail("needs a label.");
    if (label.length > LABEL_MAX) {
      return fail(`label is over ${LABEL_MAX} characters.`);
    }

    let options: string[] = [];
    if (type === "select") {
      options = (Array.isArray(q.options) ? q.options : [])
        .map((o) => clean(o, Infinity))
        .filter(Boolean);
      if (options.length < 2) return fail("needs at least 2 options.");
      if (options.length > MAX_OPTIONS) {
        return fail(`has more than ${MAX_OPTIONS} options.`);
      }
      if (options.some((o) => o.length > OPTION_MAX)) {
        return fail(`has an option over ${OPTION_MAX} characters.`);
      }
      if (new Set(options).size !== options.length) {
        return fail("has the same option twice.");
      }
    }

    questions.push({ id, label, type, required: q.required === true, options });
  }
  return { ok: true, questions };
}
