import { describe, expect, it } from "vitest";
import { addOrganizerMessage, removeMessage } from "@/lib/event-organizers";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";

describe("addOrganizerMessage", () => {
  const email = "sam@school.org";

  it("confirms an add or an invite", () => {
    expect(addOrganizerMessage("added", email)).toEqual({
      error: null,
      done: "Added sam@school.org.",
    });
    expect(addOrganizerMessage("invited", email)).toEqual({
      error: null,
      done: "Invited sam@school.org. They join when they open the dashboard signed in with it.",
    });
  });

  it("explains why nothing happened", () => {
    expect(addOrganizerMessage("already", email)).toEqual({
      error: "They're already an organizer or invited.",
      done: null,
    });
    expect(addOrganizerMessage("invalid", email).error).toBe(
      "That doesn't look like an email address.",
    );
    expect(addOrganizerMessage("not_member", email).error).toBe(
      "You can't edit an event you don't organize.",
    );
    expect(addOrganizerMessage("rate_limited", email).error).toBe(
      RATE_LIMIT_MESSAGE,
    );
  });
});

describe("removeMessage", () => {
  it("confirms a removal or a cancelled invite", () => {
    expect(removeMessage("ok", "organizer")).toEqual({
      error: null,
      done: "Removed.",
    });
    expect(removeMessage("ok", "invite")).toEqual({
      error: null,
      done: "Invite cancelled.",
    });
  });

  it("explains why nothing happened", () => {
    expect(removeMessage("not_found", "organizer").error).toBe(
      "Only people added to this event can be removed here.",
    );
    expect(removeMessage("not_found", "invite").error).toBe(
      "That invite is already gone.",
    );
    expect(removeMessage("not_member", "invite").error).toBe(
      "You can't edit an event you don't organize.",
    );
  });
});
