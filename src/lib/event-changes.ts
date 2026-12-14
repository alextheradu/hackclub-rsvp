export type NoticeFields = {
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  locationDisplay: string | null;
  onlineUrl: string | null;
};

const FIELDS = [
  "startsAt",
  "endsAt",
  "timezone",
  "locationDisplay",
  "onlineUrl",
] as const satisfies readonly (keyof NoticeFields)[];

export type ChangedField = (typeof FIELDS)[number];


export function changedFields(
  before: NoticeFields,
  after: NoticeFields,
): ChangedField[] {
  return FIELDS.filter((field) => {
    const a = before[field];
    const b = after[field];
    if (a instanceof Date || b instanceof Date) {
      return (a as Date | null)?.getTime() !== (b as Date | null)?.getTime();
    }
    return a !== b;
  });
}
