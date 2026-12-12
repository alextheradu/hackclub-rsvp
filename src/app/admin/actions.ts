"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { joinEventOrg } from "@/lib/admin";
import { removeDomain } from "@/lib/domains";
import { isOutboxChannel, requeueFailed } from "@/lib/outbox";
import { validateSlug } from "@/lib/slug";
import { requireAdmin } from "./data";

export async function manageEventAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const slug = String(formData.get("slug") ?? "");
  if (!validateSlug(slug).ok || !(await joinEventOrg(admin.id, slug))) {
    notFound();
  }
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
