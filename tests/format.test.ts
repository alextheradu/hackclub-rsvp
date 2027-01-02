import { describe, expect, it } from "vitest";
import { dateTile, formatEventWhen, isMidnight, timeAgo } from "@/lib/format";

describe("formatEventWhen", () => {
  describe("dates saved without a time (midnight)", () => {
    const tz = "America/New_York";
    const at = (iso: string) => new Date(iso);
    it("leaves the time out of a lone start or end", () => {
      expect(formatEventWhen(at("2027-01-10T05:00:00Z"), null, tz)).toBe(
        "Sun, Jan 10, 2027",
      );
      expect(formatEventWhen(null, at("2027-01-10T05:00:00Z"), tz)).toBe(
        "Until Sun, Jan 10, 2027",
      );
    });

    it("shows just the days of a midnight-to-midnight range", () => {
      expect(
        formatEventWhen(
          at("2027-01-10T05:00:00Z"),
          at("2027-02-01T05:00:00Z"),
          tz,
        ),
      ).toBe("Jan 10 – Feb 1, 2027");
    });

    it("keeps the times when only one end is midnight", () => {
      expect(
        formatEventWhen(
          at("2027-01-10T05:00:00Z"),
          at("2027-01-10T07:00:00Z"),
          tz,
        ),
      ).toBe("Sun, Jan 10, 2027 · 12:00 AM – 2:00 AM EST");
    });

    it("goes by the event's own timezone", () => {
      expect(isMidnight(at("2027-01-10T05:00:00Z"), tz)).toBe(true);
      expect(isMidnight(at("2027-01-10T05:00:00Z"), "UTC")).toBe(false);
    });
  });

  it("shows a start with its timezone abbreviation", () => {
    expect(
      formatEventWhen(
        new Date("2026-12-01T23:30:00Z"),
        null,
        "America/New_York",
      ),
    ).toBe("Tue, Dec 1, 2026 · 6:30 PM EST");
  });

  it("shows a same-day end as a time range", () => {
    expect(
      formatEventWhen(
        new Date("2026-12-01T23:30:00Z"),
        new Date("2026-12-02T01:30:00Z"),
        "America/New_York",
      ),
    ).toBe("Tue, Dec 1, 2026 · 6:30 PM – 8:30 PM EST");
  });

  it("shows both dates when the event spans days", () => {
    expect(
      formatEventWhen(
        new Date("2026-12-01T23:30:00Z"),
        new Date("2026-12-03T15:00:00Z"),
        "America/New_York",
      ),
    ).toBe("Dec 1 – 3, 2026 · Tue 6:30 PM – Thu 10:00 AM EST");
  });

  it("names both months, years and zones only when they differ", () => {
    const when = (start: string, end: string) =>
      formatEventWhen(new Date(start), new Date(end), "America/New_York");
    expect(when("2026-11-30T17:00:00Z", "2026-12-02T17:00:00Z")).toBe(
      "Nov 30 – Dec 2, 2026 · Mon 12:00 PM – Wed 12:00 PM EST",
    );
    expect(when("2026-12-31T17:00:00Z", "2027-01-01T17:00:00Z")).toBe(
      "Dec 31, 2026 – Jan 1, 2027 · Thu 12:00 PM – Fri 12:00 PM EST",
    );
    // The clocks go forward in between.
    expect(when("2027-03-13T17:00:00Z", "2027-03-14T16:00:00Z")).toBe(
      "Mar 13 – 14, 2027 · Sat 12:00 PM EST – Sun 12:00 PM EDT",
    );
  });

  it("uses the event's timezone, not the server's", () => {
    expect(
      formatEventWhen(new Date("2026-12-01T10:00:00Z"), null, "Asia/Kolkata"),
    ).toContain("3:30 PM");
  });

  it("falls back to UTC for an unknown timezone instead of throwing", () => {
    expect(
      formatEventWhen(new Date("2026-12-01T10:00:00Z"), null, "Mars/Olympus"),
    ).toBe("Tue, Dec 1, 2026 · 10:00 AM UTC");
  });

  it("handles an event without a start", () => {
    expect(formatEventWhen(null, null, "UTC")).toBe("Date to be announced");
    expect(
      formatEventWhen(
        null,
        new Date("2026-12-21T04:59:00Z"),
        "America/New_York",
      ),
    ).toBe("Until Sun, Dec 20, 2026 · 11:59 PM EST");
  });
});

describe("dateTile", () => {
  it("splits a date into tile parts in the event's timezone", () => {
    expect(
      dateTile(new Date("2026-12-01T03:30:00Z"), "America/New_York"),
    ).toEqual({
      weekday: "Mon",
      month: "Nov",
      day: "30",
      year: "2026",
      time: "10:30 PM",
      zone: "EST",
    });
  });

  it("falls back to UTC for an unknown timezone", () => {
    expect(
      dateTile(new Date("2026-12-01T03:30:00Z"), "Not/AZone"),
    ).toMatchObject({
      month: "Dec",
      day: "1",
      zone: "UTC",
    });
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-11-03T18:00:00Z");
  const ago = (s: number) => new Date(now.getTime() - s * 1000);

  it("counts up through minutes, hours and days", () => {
    expect(timeAgo(ago(10), now)).toBe("just now");
    expect(timeAgo(ago(5 * 60), now)).toBe("5m ago");
    expect(timeAgo(ago(3 * 3600), now)).toBe("3h ago");
    expect(timeAgo(ago(2 * 86400), now)).toBe("2d ago");
  });

  it("switches to a date after a week, in the given timezone", () => {
    expect(
      timeAgo(new Date("2026-10-01T02:00:00Z"), now, "America/New_York"),
    ).toBe("Sep 30");
  });

  it("treats future dates as just now", () => {
    expect(timeAgo(ago(-60), now)).toBe("just now");
  });
});
