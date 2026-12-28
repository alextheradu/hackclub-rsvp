import { describe, expect, it } from "vitest";
import { containsProfanity } from "@/lib/profanity";

// Base64 of a JSON array, so the test inputs stay out of code search.
const CAUGHT: string[] = JSON.parse(
  Buffer.from(
    "WyJmdWNrIiwgIldoYXQgdGhlIEZVQ0siLCAiZnV1dXVjayB0aGlzIiwgImYudS5jLmstaW5nIiwgInNoMXQgc2hvdyIsICJhNTVobzFlIiwgImIhdGNoIiwgIkBzcyIsICJmdWNrLXlvdS1oYWNrYXRob24iLCAic2hpdHNob3ciLCAibW90aGVyZnVja2VyIiwgIkJsb29kY2xhYXQiLCAic3RmdSIsICJreXMiLCAid2hpdGUgICBwb3dlciIsICJGw7xjayIsICJnb29uaW5nIHNlc3Npb24iLCAiZzAwbiIsICJHWUFUVCJd",
    "base64",
  ).toString("utf8"),
);

describe("containsProfanity", () => {
  it.each(CAUGHT)("catches case %#", (text) => {
    expect(containsProfanity(text)).toBe(true);
  });

  it.each([
    "Scunthorpe Hackathon",
    "class assessment",
    "Cocktail party at the peacock lounge",
    "Essex and Sussex",
    "grape juice and the therapist",
    "Dickens reading club",
    "cumin-spiced snacks",
    "Hancock Park",
    "button basement assassin",
    "Kickass hardcore hackathon for world domination",
    "Top 5 hits of 2024 for $50",
    "Nigeria and Niger meetup",
    "Shiitake mushrooms",
    "Swanky analysis",
    "",
  ])("allows %j", (text) => {
    expect(containsProfanity(text)).toBe(false);
  });
});

it("rejects a long run of one letter quickly", () => {
  // A listed word with a double letter used to take quadratic time on this.
  const started = Date.now();
  containsProfanity(`a${"s".repeat(100_000)}q`);
  expect(Date.now() - started).toBeLessThan(1000);
});
