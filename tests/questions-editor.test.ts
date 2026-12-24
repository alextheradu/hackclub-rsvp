import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionsEditor } from "@/app/dashboard/events/[slug]/QuestionsEditor";
import { MAX_QUESTIONS, type Question } from "@/lib/questions";

const NOTE = "Anything the organizers should know?";

const question = (over: Partial<Question> = {}): Question => ({
  id: "q1",
  label: "T-shirt size",
  type: "text",
  required: false,
  options: [],
  ...over,
});

const html = (initial: Question[]) =>
  renderToStaticMarkup(
    createElement(QuestionsEditor, { slug: "hack-night", initial }),
  );

// The preset is the only button that names the note question.
const preset = (out: string) =>
  out.match(
    /<button[^>]*>Add “Anything the organizers should know\?”<\/button>/,
  )?.[0];

describe("QuestionsEditor note preset", () => {
  it("offers the note question next to Add question", () => {
    const out = html([question()]);
    expect(out).toContain("Add question");
    expect(preset(out)).toBeDefined();
  });

  it("goes away once the event has that question", () => {
    expect(preset(html([question({ label: NOTE, type: "long_text" })]))).toBe(
      undefined,
    );
  });

  it("is off when the event is at the question limit", () => {
    const full = Array.from({ length: MAX_QUESTIONS }, (_, i) =>
      question({ id: `q${i}` }),
    );
    expect(preset(html(full))).toContain("disabled");
  });
});
