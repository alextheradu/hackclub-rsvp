import { describe, expect, it } from "vitest";
import {
  answersFromJson,
  answerSummary,
  answersToForm,
  MAX_QUESTIONS,
  parseQuestions,
  parseQuestionsForm,
  validateAnswers,
  type Question,
} from "@/lib/questions";

describe("parseQuestions", () => {
  it("returns [] for junk", () => {
    expect(parseQuestions(null)).toEqual([]);
    expect(parseQuestions({})).toEqual([]);
    expect(parseQuestions([1, "x", null])).toEqual([]);
  });

  it("keeps valid questions and normalizes them", () => {
    expect(
      parseQuestions([
        { id: "a1", label: "  Your   GitHub ", type: "text", required: true },
        {
          id: "b2",
          label: "Shirt size",
          type: "select",
          options: [" S ", "M", "M", "", 4],
          required: "yes",
        },
      ]),
    ).toEqual([
      {
        id: "a1",
        label: "Your GitHub",
        type: "text",
        required: true,
        options: [],
      },
      {
        id: "b2",
        label: "Shirt size",
        type: "select",
        required: false,
        options: ["S", "M"],
      },
    ]);
  });

  it("drops bad ids, duplicate ids, unknown types and empty selects", () => {
    expect(
      parseQuestions([
        { id: "Bad Id", label: "x", type: "text" },
        { id: "a", label: "first", type: "text" },
        { id: "a", label: "dupe", type: "text" },
        { id: "b", label: "x", type: "date" },
        { id: "c", label: "x", type: "select", options: [] },
        { id: "d", label: "   ", type: "text" },
      ]).map((q) => q.label),
    ).toEqual(["first"]);
  });

  it("caps the number of questions", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      id: `q${i}`,
      label: `Q${i}`,
      type: "checkbox",
    }));
    expect(parseQuestions(many)).toHaveLength(MAX_QUESTIONS);
  });
});

const QUESTIONS: Question[] = [
  { id: "gh", label: "GitHub", type: "text", required: true, options: [] },
  { id: "why", label: "Why?", type: "long_text", required: false, options: [] },
  {
    id: "size",
    label: "Size",
    type: "select",
    required: true,
    options: ["S", "M"],
  },
  {
    id: "coc",
    label: "I agree",
    type: "checkbox",
    required: true,
    options: [],
  },
  { id: "news", label: "News", type: "checkbox", required: false, options: [] },
];

describe("validateAnswers", () => {
  it("accepts a full valid form and cleans values", () => {
    expect(
      validateAnswers(QUESTIONS, {
        gh: "  octo   cat ",
        why: "  line one\nline two  ",
        size: "M",
        coc: "on",
        extra: "ignored",
      }),
    ).toEqual({
      ok: true,
      answers: {
        gh: "octo cat",
        why: "line one\nline two",
        size: "M",
        coc: true,
        news: false,
      },
    });
  });

  it("reports every missing required answer", () => {
    expect(validateAnswers(QUESTIONS, { gh: "  " })).toEqual({
      ok: false,
      errors: {
        gh: "This question is required.",
        size: "This question is required.",
        coc: "Tick this box to continue.",
      },
    });
  });

  it("rejects an option that is not on the list", () => {
    const result = validateAnswers(QUESTIONS, {
      gh: "x",
      size: "XL",
      coc: "on",
    });
    expect(result).toEqual({
      ok: false,
      errors: { size: "Pick one of the options." },
    });
  });

  it("rejects answers over the length limit", () => {
    const result = validateAnswers(QUESTIONS, {
      gh: "x".repeat(201),
      why: "y".repeat(2001),
      size: "S",
      coc: "on",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors)).toEqual(["gh", "why"]);
  });

  it("is ok with no questions", () => {
    expect(validateAnswers([], { anything: "x" })).toEqual({
      ok: true,
      answers: {},
    });
  });
});

describe("answersFromJson", () => {
  it("maps strings through and booleans to checkbox form values", () => {
    expect(answersFromJson({ a: "hi", b: true, c: false })).toEqual({
      a: "hi",
      b: "on",
      c: undefined,
    });
  });

  it("treats a missing answers field as no answers", () => {
    expect(answersFromJson(undefined)).toEqual({});
    expect(answersFromJson(null)).toEqual({});
  });

  it("rejects anything that isn't an object of strings and booleans", () => {
    expect(answersFromJson("a")).toBeNull();
    expect(answersFromJson(["a"])).toBeNull();
    expect(answersFromJson({ a: 1 })).toBeNull();
    expect(answersFromJson({ a: { nested: true } })).toBeNull();
  });
});

describe("parseQuestionsForm", () => {
  const form = (items: unknown) => parseQuestionsForm(JSON.stringify(items));
  const text = { id: "a", label: "GitHub", type: "text", required: true };

  it("accepts a valid list and cleans it", () => {
    expect(
      form([
        { ...text, label: "  Your   GitHub " },
        { id: "b", label: "Size", type: "select", options: [" S ", "M", ""] },
      ]),
    ).toEqual({
      ok: true,
      questions: [
        {
          id: "a",
          label: "Your GitHub",
          type: "text",
          required: true,
          options: [],
        },
        {
          id: "b",
          label: "Size",
          type: "select",
          required: false,
          options: ["S", "M"],
        },
      ],
    });
  });

  it("accepts an empty list", () => {
    expect(form([])).toEqual({ ok: true, questions: [] });
  });

  it("rejects input the editor would never send", () => {
    const unreadable = {
      ok: false,
      error: "Couldn't read the questions. Reload and try again.",
    };
    expect(parseQuestionsForm("not json")).toEqual(unreadable);
    expect(form({})).toEqual(unreadable);
    expect(form([{ ...text, id: "Bad Id" }])).toEqual(unreadable);
    expect(form([text, text])).toEqual(unreadable);
    expect(form([{ ...text, type: "date" }])).toEqual(unreadable);
  });

  it("explains what the organizer needs to fix", () => {
    const select = { id: "b", label: "Size", type: "select" };
    expect(form([text, { ...text, id: "b", label: " " }])).toEqual({
      ok: false,
      error: "Question 2 needs a label.",
    });
    expect(form([{ ...text, label: "x".repeat(101) }])).toMatchObject({
      error: "Question 1 label is over 100 characters.",
    });
    expect(form([{ ...select, options: ["S"] }])).toMatchObject({
      error: "Question 1 needs at least 2 options.",
    });
    expect(form([{ ...select, options: ["S", "S"] }])).toMatchObject({
      error: "Question 1 has the same option twice.",
    });
    expect(
      form([
        { ...select, options: Array.from({ length: 21 }, (_, i) => `${i}`) },
      ]),
    ).toMatchObject({ error: "Question 1 has more than 20 options." });
    expect(
      form(Array.from({ length: 11 }, (_, i) => ({ ...text, id: `q${i}` }))),
    ).toMatchObject({ error: "Add up to 10 questions." });
  });
});

describe("answersToForm", () => {
  const question = (id: string, over: Partial<Question>): Question => ({
    id,
    label: id,
    type: "text",
    required: false,
    options: [],
    ...over,
  });

  it("turns saved answers back into what the form posts", () => {
    const questions = [
      question("name", {}),
      question("bio", { type: "long_text" }),
      question("size", { type: "select", options: ["S", "M"] }),
      question("yes", { type: "checkbox" }),
      question("no", { type: "checkbox" }),
    ];
    const answers = {
      name: "Ada",
      bio: "Two\nlines",
      size: "M",
      yes: true,
      no: false,
    };
    const values = answersToForm(questions, answers);
    expect(values).toEqual({
      name: "Ada",
      bio: "Two\nlines",
      size: "M",
      yes: "on",
    });
    expect(validateAnswers(questions, values)).toEqual({ ok: true, answers });
  });

  it("leaves out answers today's questions can't show", () => {
    expect(
      answersToForm(
        [
          question("size", { type: "select", options: ["S", "M"] }),
          question("now-text", {}),
          question("now-box", { type: "checkbox" }),
        ],
        { size: "XL", "now-text": true, "now-box": "yes", removed: "x" },
      ),
    ).toEqual({});
  });
});

describe("answerSummary", () => {
  const questions = parseQuestions([
    { id: "size", label: "Shirt size", type: "select", options: ["S", "XL"] },
    { id: "gh", label: "GitHub", type: "text" },
    { id: "bus", label: "Taking the bus", type: "checkbox" },
  ]);
  it("puts the answers on one line, and a ticked box by its label", () => {
    expect(
      answerSummary(questions, { gh: "octocat", size: "XL", bus: true }),
    ).toBe("XL · octocat · Taking the bus");
  });
  it("skips blanks, unticked boxes and questions that are gone", () => {
    expect(answerSummary(questions, { gh: "", bus: false, old: "x" })).toBe("");
  });
});
