import { describe, expect, it } from "vitest";
import { eventEnded, rsvpWindow } from "@/lib/rsvp-window";

const NOW = new Date("2026-12-01T12:00:00Z");
const PAST = new Date("2026-11-30T12:00:00Z");
const FUTURE = new Date("2026-12-02T12:00:00Z");

describe("eventEnded", () => {
  it("keeps a YSWS with no end date open after it starts", () => {
    expect(
      eventEnded(
        { kind: "ysws", parentId: null, startsAt: PAST, endsAt: null },
        NOW,
      ),
    ).toBe(false);
  });

  it("closes an in-person event with no end date once it starts", () => {
    expect(
      eventEnded(
        { kind: "irl", parentId: null, startsAt: PAST, endsAt: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      eventEnded(
        { kind: "irl", parentId: null, startsAt: FUTURE, endsAt: null },
        NOW,
      ),
    ).toBe(false);
  });

  it("closes a YSWS's own event with no end date once it starts", () => {
    expect(
      eventEnded(
        { kind: "ysws", parentId: 1, startsAt: PAST, endsAt: null },
        NOW,
      ),
    ).toBe(true);
  });

  it.each(["ysws", "irl"] as const)(
    "closes a %s once its end passes",
    (kind) => {
      expect(
        eventEnded(
          { kind, parentId: null, startsAt: PAST, endsAt: FUTURE },
          NOW,
        ),
      ).toBe(false);
      expect(
        eventEnded({ kind, parentId: null, startsAt: PAST, endsAt: PAST }, NOW),
      ).toBe(true);
    },
  );

  it("is still open at the exact closing moment", () => {
    expect(
      eventEnded(
        { kind: "ysws", parentId: null, startsAt: null, endsAt: NOW },
        NOW,
      ),
    ).toBe(false);
  });

  it("never closes an event with no dates", () => {
    expect(
      eventEnded(
        { kind: "ysws", parentId: null, startsAt: null, endsAt: null },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("rsvpWindow", () => {
  const program = {
    kind: "ysws" as const,
    parentId: null,
    startsAt: PAST,
    endsAt: null as Date | null,
    rsvpsOpenAt: null as Date | null,
    rsvpsCloseAt: null as Date | null,
  };
  const at = (overrides: Partial<typeof program>) =>
    rsvpWindow({ ...program, ...overrides }, NOW);

  it("follows the event's own dates when no RSVP dates are set", () => {
    expect(at({})).toBe("open");
    expect(at({ endsAt: PAST })).toBe("closed");
  });

  it("is soon until RSVPs open", () => {
    expect(at({ rsvpsOpenAt: FUTURE })).toBe("soon");
    expect(at({ rsvpsOpenAt: PAST })).toBe("open");
    expect(at({ rsvpsOpenAt: NOW })).toBe("open");
  });

  it("closes at the set time, before the event does", () => {
    expect(at({ endsAt: FUTURE, rsvpsCloseAt: PAST })).toBe("closed");
    expect(at({ endsAt: FUTURE, rsvpsCloseAt: FUTURE })).toBe("open");
  });

  it("can stay open past the start, but never past the end", () => {
    const irl = { ...program, kind: "irl" as const, rsvpsCloseAt: FUTURE };
    expect(rsvpWindow(irl, NOW)).toBe("open");
    expect(rsvpWindow({ ...irl, endsAt: PAST }, NOW)).toBe("closed");
  });
});
