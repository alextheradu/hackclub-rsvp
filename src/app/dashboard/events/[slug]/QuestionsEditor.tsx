"use client";

import { useActionState, useState } from "react";
import buttons from "@/components/buttons.module.css";
import {
  LABEL_MAX,
  MAX_QUESTIONS,
  type Question,
  type QuestionType,
} from "@/lib/questions";
import form from "../_components/form.module.css";
import { updateQuestionsAction, type UpdateQuestionsState } from "./actions";
import styles from "./settings.module.css";

const TYPE_LABELS: Record<QuestionType, string> = {
  text: "Short answer",
  long_text: "Paragraph",
  select: "Dropdown",
  checkbox: "Checkbox",
};

// Options are edited as one per line and split on save.
type Draft = Omit<Question, "options"> & { optionsText: string };

function toDraft(question: Question): Draft {
  const { options, ...rest } = question;
  return { ...rest, optionsText: options.join("\n") };
}

function toQuestion({ optionsText, ...rest }: Draft): Question {
  return {
    ...rest,
    options:
      rest.type === "select"
        ? optionsText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
        : [],
  };
}

// A ready-made question, since nearly every event wants it.
const NOTE_LABEL = "Anything the organizers should know?";

function newId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

export function QuestionsEditor({
  slug,
  initial,
}: {
  slug: string;
  initial: Question[];
}) {
  const [drafts, setDrafts] = useState(() => initial.map(toDraft));
  const [dirty, setDirty] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (prev: UpdateQuestionsState, data: FormData) => {
      const next = await updateQuestionsAction(slug, prev, data);
      if (!next.error) setDirty(false);
      return next;
    },
    { error: null, saved: null },
  );

  function update(next: Draft[]) {
    setDrafts(next);
    setDirty(true);
  }

  function set<K extends keyof Draft>(index: number, key: K, value: Draft[K]) {
    update(drafts.map((d, i) => (i === index ? { ...d, [key]: value } : d)));
  }

  function add(question: Pick<Draft, "label" | "type">) {
    update([
      ...drafts,
      { id: newId(), required: false, optionsText: "", ...question },
    ]);
  }

  function move(index: number, by: -1 | 1) {
    const next = [...drafts];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    update(next);
  }

  return (
    <form
      action={formAction}
      // React's post-action reset would show Short answer for every type.
      onReset={(event) => event.preventDefault()}
      className={form.form}
      aria-busy={pending}
    >
      <input
        type="hidden"
        name="questions"
        value={JSON.stringify(drafts.map(toQuestion))}
      />

      <div className={form.group}>
        {drafts.length > 0 && (
          <ol className={styles.questionList}>
            {drafts.map((draft, index) => {
              const n = index + 1;
              return (
                <li key={draft.id} className={styles.questionCard}>
                  <div className={form.row}>
                    <div className={form.field}>
                      <label
                        className={form.label}
                        htmlFor={`q-label-${draft.id}`}
                      >
                        Question {n}
                      </label>
                      <input
                        id={`q-label-${draft.id}`}
                        className={form.input}
                        value={draft.label}
                        maxLength={LABEL_MAX}
                        placeholder={
                          draft.type === "checkbox"
                            ? "I agree to the code of conduct"
                            : "What's your GitHub username?"
                        }
                        onChange={(e) => set(index, "label", e.target.value)}
                      />
                    </div>
                    <div className={form.field}>
                      <label
                        className={form.label}
                        htmlFor={`q-type-${draft.id}`}
                      >
                        Type
                      </label>
                      <select
                        id={`q-type-${draft.id}`}
                        className={form.input}
                        value={draft.type}
                        onChange={(e) =>
                          set(index, "type", e.target.value as QuestionType)
                        }
                      >
                        {Object.entries(TYPE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {draft.type === "select" && (
                    <div className={form.field}>
                      <label
                        className={form.label}
                        htmlFor={`q-options-${draft.id}`}
                      >
                        Options
                      </label>
                      <textarea
                        id={`q-options-${draft.id}`}
                        className={`${form.input} ${form.textarea}`}
                        rows={3}
                        value={draft.optionsText}
                        placeholder={"S\nM\nL"}
                        onChange={(e) =>
                          set(index, "optionsText", e.target.value)
                        }
                      />
                    </div>
                  )}

                  <div className={styles.questionActions}>
                    <label className={form.check}>
                      <input
                        type="checkbox"
                        checked={draft.required}
                        onChange={(e) =>
                          set(index, "required", e.target.checked)
                        }
                      />
                      <span>
                        {draft.type === "checkbox"
                          ? "Must be ticked"
                          : "Required"}
                      </span>
                    </label>
                    <div className={styles.questionButtons}>
                      <button
                        type="button"
                        className={`${buttons.btn} ${buttons.ghost}`}
                        disabled={index === 0}
                        aria-label={`Move question ${n} up`}
                        onClick={() => move(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={`${buttons.btn} ${buttons.ghost}`}
                        disabled={index === drafts.length - 1}
                        aria-label={`Move question ${n} down`}
                        onClick={() => move(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
                        aria-label={`Remove question ${n}`}
                        onClick={() =>
                          update(drafts.filter((_, i) => i !== index))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <button
          type="button"
          className={form.addRow}
          disabled={drafts.length >= MAX_QUESTIONS}
          onClick={() => add({ label: "", type: "text" })}
        >
          Add question
        </button>
        {!drafts.some((draft) => draft.label === NOTE_LABEL) && (
          <button
            type="button"
            className={form.addRow}
            disabled={drafts.length >= MAX_QUESTIONS}
            onClick={() => add({ label: NOTE_LABEL, type: "long_text" })}
          >
            {`Add “${NOTE_LABEL}”`}
          </button>
        )}
      </div>

      {state.error && (
        <p className={form.error} role="alert">
          {state.error}
        </p>
      )}

      {(dirty || pending || state.saved) && (
        <div className={styles.saveRow}>
          <p className={styles.saved} role="status">
            {!pending && !dirty && state.saved}
          </p>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.primary}`}
            disabled={pending || !dirty}
            aria-busy={pending}
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </form>
  );
}
