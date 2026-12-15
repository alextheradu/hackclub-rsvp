import { toCsv } from "@/lib/csv";
import type { Question } from "@/lib/questions";
import type { RosterEntry } from "@/lib/roster";

const HEADER = ["name", "email", "slack_id", "status", "rsvped_at"];

// One extra column per current question. Answers to deleted questions stay
// in the database but aren't exported.
export function rosterCsv(
  entries: RosterEntry[],
  questions: Question[] = [],
): string {
  return toCsv(
    [...HEADER, ...questions.map((q) => q.label)],
    entries.map((e) => [
      e.name,
      e.email,
      e.slackId,
      e.status,
      e.rsvpedAt.toISOString(),
      ...questions.map((q) => {
        const answer = e.answers[q.id];
        if (typeof answer === "boolean") return answer ? "yes" : "no";
        return answer;
      }),
    ]),
  );
}
