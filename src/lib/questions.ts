export const QUESTION_TYPES = ["text", "long_text", "select", "checkbox"] as const;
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
    if (value.length > max) errors[q.id] = `Keep it under ${max + 1} characters.`;
    else answers[q.id] = value;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, answers };
}
