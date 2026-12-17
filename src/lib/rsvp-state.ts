export type RsvpButtonState =
  | "cancelled"
  | "closed"
  | "confirmed"
  | "waitlisted"
  | "signed_out"
  // A sub-RSVP whose program wants an RSVP to the program first.
  | "parent_required"
  | "full"
  | "open";

export type RsvpButtonInput = {
  cancelled: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  capacity: number | null;
  confirmedCount: number;
  myStatus: "confirmed" | "waitlisted" | null;
  signedIn: boolean;
  // True when this is a sub-RSVP the person can't join until they are
  // confirmed for its program.
  needsParent?: boolean;
  now: Date;
};

export function rsvpButtonState(input: RsvpButtonInput): RsvpButtonState {
  if (input.cancelled) return "cancelled";
  if (input.myStatus) return input.myStatus;

  const end = input.endsAt ?? input.startsAt;
  if (end && input.now > end) return "closed";

  if (!input.signedIn) return "signed_out";
  if (input.needsParent) return "parent_required";
  const isFull =
    input.capacity !== null && input.confirmedCount >= input.capacity;
  return isFull ? "full" : "open";
}
