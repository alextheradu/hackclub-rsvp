"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import {
  deleteEventForever,
  isAdminEmail,
  joinEventOrg,
  leaveEventOrg,
  setUserBanned,
} from "@/lib/admin";
import { q, sql } from "@/lib/db";
import { removeDomain } from "@/lib/domains";
import { cancelEvent, getEventByKey } from "@/lib/events";
import { isOutboxChannel, requeueFailed } from "@/lib/outbox";
import { parseEventKey } from "@/lib/slug";
import { requireAdmin } from "./data";

// Every form's "slug" field is the event's key: "my-ysws", or
// "my-ysws.kickoff" for a sub-RSVP.
export async function manageEventAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const slug = slugFrom(formData);
  if (!slug || !(await joinEventOrg(admin.id, slug))) notFound();
  redirect(`/dashboard/events/${slug}`);
}

export async function retryOutboxAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const channel = String(formData.get("channel") ?? "");
  if (!isOutboxChannel(channel)) return;
  await requeueFailed([channel]);
  revalidatePath("/admin");
}

export async function removeDomainAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const eventId = Number(formData.get("eventId"));
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return;
  const result = await removeDomain(eventId);
  if (!result.ok)
    console.error(`admin: remove domain failed: ${result.reason}`);
  revalidatePath("/admin");
}

function slugFrom(formData: FormData): string | null {
  const slug = String(formData.get("slug") ?? "");
  return parseEventKey(slug) ? slug : null;
}

function revalidateEvent(slug: string): void {
  revalidatePath("/admin", "layout");
  revalidatePath("/dashboard", "layout");
  revalidatePath(`/e/${slug.replace(".", "/")}`);
}

export async function leaveEventAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const slug = slugFrom(formData);
  if (!slug) return;
  await leaveEventOrg(admin.id, slug);
  revalidateEvent(slug);
}

// Same as an organizer cancelling: the event stays, everyone going or
// waitlisted gets a cancellation email and DM.
export async function cancelEventAdminAction(
  formData: FormData,
): Promise<void> {
  await requireAdmin();
  const slug = slugFrom(formData);
  const event = slug ? await getEventByKey(slug) : null;
  if (!slug || !event) return;
  await cancelEvent(null, event.id);
  revalidateEvent(slug);
}

export async function deleteEventAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const slug = slugFrom(formData);
  // The dialog makes the admin type the slug; checked here too so a request
  // without it can't delete anything.
  if (!slug || String(formData.get("confirm") ?? "").trim() !== slug) return;
  const result = await deleteEventForever(slug);
  if (result === "cloudflare_error")
    console.error(`admin: delete event ${slug}: custom domain removal failed`);
  revalidateEvent(slug);
}

async function banTarget(
  formData: FormData,
): Promise<{ userId: number; slackId: string | null } | null> {
  const admin = await requireAdmin();
  const userId = Number(formData.get("userId"));
  if (!Number.isSafeInteger(userId) || userId <= 0 || userId === admin.id)
    return null;
  const slackId = String(formData.get("slackId") ?? "") || null;
  const targets = await q().many<{ id: string; email: string | null }>(sql`
    SELECT id, email FROM users
    WHERE id = ${userId} OR slack_id = ${slackId}`);
  // Admins come from ADMIN_EMAILS; one can't lock another out from here.
  if (
    targets.some(
      (target) => Number(target.id) === admin.id || isAdminEmail(target.email),
    )
  )
    return null;
  return { userId, slackId };
}

export async function banUserAction(formData: FormData): Promise<void> {
  const target = await banTarget(formData);
  if (!target) return;
  await setUserBanned(target.userId, true, target.slackId);
  revalidatePath("/admin", "layout");
}

export async function unbanUserAction(formData: FormData): Promise<void> {
  const target = await banTarget(formData);
  if (!target) return;
  await setUserBanned(target.userId, false, target.slackId);
  revalidatePath("/admin", "layout");
}
