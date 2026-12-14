import { describe, expect, it } from "vitest";
import { changedFields, type NoticeFields } from "@/lib/event-changes";

const base: NoticeFields = {
  startsAt: new Date("2027-01-10T18:00:00Z"),
  endsAt: new Date("2027-01-10T21:00:00Z"),
  timezone: "America/New_York",
  locationDisplay: "Library, room 2",
  onlineUrl: null,
};

describe("changedFields", () => {
  it("returns nothing when nothing changed", () => {
    expect(changedFields(base, { ...base })).toEqual([]);
  });

  it("compares dates by value, not identity", () => {
    const copy = {
      ...base,
      startsAt: new Date(base.startsAt!.getTime()),
      endsAt: new Date(base.endsAt!.getTime()),
    };
    expect(changedFields(base, copy)).toEqual([]);
  });

  it("reports a moved start time", () => {
    const after = { ...base, startsAt: new Date("2027-01-10T19:00:00Z") };
    expect(changedFields(base, after)).toEqual(["startsAt"]);
  });

  it("reports a date being added or removed", () => {
    expect(changedFields(base, { ...base, endsAt: null })).toEqual(["endsAt"]);
    expect(changedFields({ ...base, startsAt: null }, base)).toEqual([
      "startsAt",
    ]);
  });

  it("treats two missing dates as unchanged", () => {
    const noDates = { ...base, startsAt: null, endsAt: null };
    expect(changedFields(noDates, { ...noDates })).toEqual([]);
  });

  it("reports timezone, location and online link changes", () => {
    const after = {
      ...base,
      timezone: "Europe/London",
      locationDisplay: "Gym",
      onlineUrl: "https://meet.example.com/x",
    };
    expect(changedFields(base, after)).toEqual([
      "timezone",
      "locationDisplay",
      "onlineUrl",
    ]);
  });

  it("reports a location being cleared", () => {
    expect(changedFields(base, { ...base, locationDisplay: null })).toEqual([
      "locationDisplay",
    ]);
  });
});
