"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getPublishedEventBySlug } from "@/lib/events";
import { signInUrl } from "@/lib/handoff";
import {
  cancelRsvp,
  createRsvp,
  RSVP_ERROR_MESSAGES,
  setNotifications,
} from "@/lib/rsvps";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { validateSlug } from "@/lib/slug";

async function resolve(slug: string) {
  if (!validateSlug(slug).ok) return null;
  const event = await getPublishedEventBySlug(slug);
  if (!event) return null;
  const user = await getCurrentUser();
  if (!user) redirect(signInUrl((await headers()).get("host") ?? "", slug));
  return { event, user };
}

export type RsvpFormState = {
  message: string | null;
  fieldErrors?: Record<string, string>;
  // Echoed back so a rejected form keeps what the person typed.
  values?: Record<string, string>;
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
  _prev: RsvpFormState,
  formData: FormData,
): Promise<RsvpFormState> {
  const ctx = await resolve(slug);
  if (!ctx) return { message: "Event not found." };
  const values = answerValues(formData);
  if (!(await allowed(ctx.user.id))) {
    return { message: RATE_LIMIT_MESSAGE, values };
  }
  const result = await createRsvp(ctx.event.id, ctx.user.id, values);
  revalidatePath(`/e/${slug}`);
  if (!("error" in result)) return { message: null };
  return {
    message: RSVP_ERROR_MESSAGES[result.error],
    fieldErrors:
      result.error === "invalid_answers" ? result.fieldErrors : undefined,
    values,
  };
}

export async function cancelAction(slug: string): Promise<void> {
  const ctx = await resolve(slug);
  if (!ctx) return;
  if (!(await allowed(ctx.user.id))) return;
  await cancelRsvp(ctx.event.id, ctx.user.id);
  revalidatePath(`/e/${slug}`);
}

export async function notificationsAction(
  slug: string,
  enabled: boolean,
): Promise<void> {
  const ctx = await resolve(slug);
  if (!ctx) return;
  if (!(await allowed(ctx.user.id))) return;
  await setNotifications(ctx.event.id, ctx.user.id, enabled);
  revalidatePath(`/e/${slug}`);
}
