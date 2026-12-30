"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getVisitor } from "@/lib/auth";
import { getPublishedEventBySlug } from "@/lib/events";
import { HANDOFF_COOKIE, handoffNonce, signInUrl } from "@/lib/handoff";
import { cachedActiveHost } from "@/lib/host-cache";
import { hostnameOf, isAppHost } from "@/lib/hosts";
import {
  cancelRsvp,
  createRsvp,
  RSVP_ERROR_MESSAGES,
  setNotifications,
  updateAnswers,
} from "@/lib/rsvps";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { validateSlug } from "@/lib/slug";
import { parseRef, refQuery } from "@/lib/views";

// sub names a sub-RSVP of the event at slug; null is the event itself.
type Sub = string | null;

const pathOf = (slug: string, sub: Sub) => (sub ? `${slug}/${sub}` : slug);

async function resolve(slug: string, sub: Sub, ref: string | null = null) {
  if (!validateSlug(slug).ok) return null;
  if (sub !== null && !validateSlug(sub, true).ok) return null;
  const event = await getPublishedEventBySlug(slug, sub);
  if (!event) return null;
  const host = (await headers()).get("host") ?? "";
  const custom = !isAppHost(host);
  // A sign-in on a custom domain only counts for the event it belongs to.
  if (custom) {
    const served = await cachedActiveHost(hostnameOf(host));
    if (!served || ![event.id, event.parentId].includes(served.eventId)) {
      return null;
    }
  }
  const user = await getVisitor();
  if (user) return { event, user };

  const store = await cookies();
  const nonce = handoffNonce(store.get(HANDOFF_COOKIE)?.value);
  if (custom) {
    store.set(HANDOFF_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 3600,
    });
  }
  redirect(signInUrl(host, pathOf(slug, sub) + refQuery(ref), nonce));
}

export type RsvpFormState = {
  message: string | null;
  fieldErrors?: Record<string, string>;
  // Echoed back so a rejected form keeps what the person typed.
  values?: Record<string, string>;
  // When answers were last edited from this page.
  savedAt?: number;
  // What the RSVP just made here got them.
  joined?: "confirmed" | "waitlisted";
};

// Question inputs are named "q_<id>"; the prefix keeps them apart from
// anything React adds to the form.
function answerValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, value] of formData) {
    if (name.startsWith("q_") && typeof value === "string") {
      values[name.slice(2)] = value;
    }
  }
  return values;
}

async function allowed(userId: number): Promise<boolean> {
  return (await hit(`rsvp:user:${userId}`, 10, 60)).allowed;
}

export async function rsvpAction(
  slug: string,
  sub: Sub,
  _prev: RsvpFormState,
  formData: FormData,
): Promise<RsvpFormState> {
  const ref = parseRef(formData.get("ref"));
  const ctx = await resolve(slug, sub, ref);
  if (!ctx) return { message: "Event not found." };
  const values = answerValues(formData);
  if (!(await allowed(ctx.user.id))) {
    return { message: RATE_LIMIT_MESSAGE, values };
  }
  const result = await createRsvp(ctx.event.id, ctx.user.id, values, ref);
  revalidatePath(`/e/${pathOf(slug, sub)}`);
  if (!("error" in result)) return { message: null, joined: result.status };
  return {
    message: RSVP_ERROR_MESSAGES[result.error],
    fieldErrors:
      result.error === "invalid_answers" ? result.fieldErrors : undefined,
    values,
  };
}

const UPDATE_ERROR_MESSAGES = {
  closed: RSVP_ERROR_MESSAGES.closed,
  cancelled: RSVP_ERROR_MESSAGES.cancelled,
  not_going: "You don't have an RSVP to this event.",
  invalid_answers: "Check your answers and try again.",
};

export async function updateAnswersAction(
  slug: string,
  sub: Sub,
  { savedAt }: RsvpFormState,
  formData: FormData,
): Promise<RsvpFormState> {
  const ctx = await resolve(slug, sub);
  if (!ctx) return { message: "Event not found.", savedAt };
  const values = answerValues(formData);
  if (!(await allowed(ctx.user.id))) {
    return { message: RATE_LIMIT_MESSAGE, values, savedAt };
  }
  const result = await updateAnswers(ctx.event.id, ctx.user.id, values);
  revalidatePath(`/e/${pathOf(slug, sub)}`);
  if (!("error" in result)) return { message: null, savedAt: Date.now() };
  return {
    message: UPDATE_ERROR_MESSAGES[result.error],
    fieldErrors:
      result.error === "invalid_answers" ? result.fieldErrors : undefined,
    values,
    savedAt,
  };
}

// True once their RSVP is cancelled.
export async function cancelAction(slug: string, sub: Sub): Promise<boolean> {
  const ctx = await resolve(slug, sub);
  if (!ctx) return false;
  if (!(await allowed(ctx.user.id))) return false;
  await cancelRsvp(ctx.event.id, ctx.user.id);
  revalidatePath(`/e/${pathOf(slug, sub)}`);
  return true;
}

export async function notificationsAction(
  slug: string,
  sub: Sub,
  enabled: boolean,
): Promise<void> {
  const ctx = await resolve(slug, sub);
  if (!ctx) return;
  if (!(await allowed(ctx.user.id))) return;
  await setNotifications(ctx.event.id, ctx.user.id, enabled);
  revalidatePath(`/e/${pathOf(slug, sub)}`);
}
