import { rsvpWindow, type RsvpDates } from "@/lib/rsvp-window";

export type RsvpButtonState =
  | "cancelled"
  | "closed"
  // RSVPs open later, at the time the organizer set.
  | "soon"
  | "confirmed"
  | "waitlisted"
  | "signed_out"
  // A sub-RSVP whose program wants an RSVP to the program first.
  | "parent_required"
  | "full"
  | "open";

export type RsvpButtonInput = RsvpDates & {
  cancelled: boolean;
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

  const window = rsvpWindow(input, input.now);
  if (window !== "open") return window;

  if (!input.signedIn) return "signed_out";
  if (input.needsParent) return "parent_required";
  const isFull =
    input.capacity !== null && input.confirmedCount >= input.capacity;
  return isFull ? "full" : "open";
}

// The online link is for people who are going, so the waitlist doesn't get it.
export function canSeeOnlineLink(
  myStatus: RsvpButtonInput["myStatus"],
  isOrganizer: boolean,
): boolean {
  return isOrganizer || myStatus === "confirmed";
}
