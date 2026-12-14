import { describe, expect, it } from "vitest";
import {
  MAX_QUESTIONS,
  parseQuestions,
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
      { id: "a1", label: "Your GitHub", type: "text", required: true, options: [] },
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
  { id: "coc", label: "I agree", type: "checkbox", required: true, options: [] },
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
    const result = validateAnswers(QUESTIONS, { gh: "x", size: "XL", coc: "on" });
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
