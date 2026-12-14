"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getEventBySlug } from "@/lib/events";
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
  const event = await getEventBySlug(slug);
  if (!event) return null;
  const user = await getCurrentUser();
  if (!user) redirect(signInUrl((await headers()).get("host") ?? "", slug));
  return { event, user };
}

export type RsvpFormState = { message: string | null };

async function allowed(userId: number): Promise<boolean> {
  return (await hit(`rsvp:user:${userId}`, 10, 60)).allowed;
}

export async function rsvpAction(
  slug: string,
  _prev: RsvpFormState,
): Promise<RsvpFormState> {
  const ctx = await resolve(slug);
  if (!ctx) return { message: "Event not found." };
  if (!(await allowed(ctx.user.id))) return { message: RATE_LIMIT_MESSAGE };
  const result = await createRsvp(ctx.event.id, ctx.user.id);
  revalidatePath(`/e/${slug}`);
  return {
    message: "error" in result ? RSVP_ERROR_MESSAGES[result.error] : null,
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
