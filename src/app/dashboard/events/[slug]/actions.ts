"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createApiKey,
  KEY_NAME_MAX_LENGTH,
  MAX_KEYS_PER_EVENT,
  revokeApiKey,
} from "@/lib/api-keys";
import { isAdminEmail } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { reinviteEvent } from "@/lib/channel-invites";
import { getPool } from "@/lib/db";
import {
  ADD_DOMAIN_MESSAGES,
  addDomain,
  REMOVE_DOMAIN_MESSAGES,
  removeDomain,
} from "@/lib/domains";
import {
  canManageEvent,
  cancelEvent,
  getEventByKey,
  getTopLevelEventByKey,
  publishEvent,
  updateEventQuestions,
  updateEventTheme,
} from "@/lib/events";
import { broadcastToAttendees } from "@/lib/event-broadcast";
import {
  addOrganizer,
  addOrganizerMessage,
  cancelInvite,
  removeMessage,
  removeOrganizer,
  type OrganizerState,
} from "@/lib/event-organizers";
import { eventFormValues, mergeEventForm } from "@/lib/event-form";
import { updateEventFromValues } from "@/lib/event-update";
import {
  FONT_MAX_BYTES,
  LOGO_MAX_BYTES,
  removeEventFont,
  removeEventLogo,
  setEventFont,
  setEventLogo,
} from "@/lib/logo";
import { containsProfanity, PROFANITY_MESSAGE } from "@/lib/profanity";
import { parseQuestionsForm } from "@/lib/questions";
import { r2FromEnv } from "@/lib/r2";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { deleteRsvp, letIn, removeGuest } from "@/lib/rsvps";
import { CHANNEL_CHECK_MESSAGES, checkSlackChannel } from "@/lib/slack-channel";
import {
  createWebhook,
  MAX_WEBHOOKS_PER_EVENT,
  revokeWebhook,
  sendTestWebhook,
} from "@/lib/webhooks";
import { parseThemeForm } from "@/lib/theme";

// Every action's slug is the dashboard key: "my-ysws", or "my-ysws.kickoff"
// for a sub-RSVP, whose public page is /e/my-ysws/kickoff.
const publicPath = (key: string) => `/e/${key.replace(".", "/")}`;

// Site admins only: organizers can't delete RSVPs, so this checks the admin
// list rather than org membership.
export async function deleteRsvpAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  const user = await getCurrentUser();
  if (!user || !isAdminEmail(user.email)) return;
  const rsvpId = Number(formData.get("rsvpId"));
  if (!Number.isSafeInteger(rsvpId) || rsvpId <= 0) return;
  const event = await getEventByKey(slug);
  if (!event || !(await deleteRsvp(event.id, rsvpId))) return;
  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath("/dashboard");
}

// The page is refreshed even when nothing changed: then what it showed was
// out of date, e.g. the person had just cancelled.
async function changeGuest(
  slug: string,
  formData: FormData,
  change: typeof letIn,
): Promise<void> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/roster`);
  const rsvpId = Number(formData.get("rsvpId"));
  if (!Number.isSafeInteger(rsvpId) || rsvpId <= 0) return;
  const event = await getEventByKey(slug);
  if (!event) return;
  await change(user.id, event.id, rsvpId);
  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath("/dashboard");
  revalidatePath(publicPath(slug));
}

export async function letInAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  await changeGuest(slug, formData, letIn);
}

export async function removeGuestAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  await changeGuest(slug, formData, removeGuest);
}

export type CancelEventState = { error: string | null };

export async function cancelEventAction(
  slug: string,
  _prev: CancelEventState,
): Promise<CancelEventState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}`);
  if (!(await hit(`cancel-event:user:${user.id}`, 10, 60)).allowed) {
    return { error: RATE_LIMIT_MESSAGE };
  }

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found." };

  const result = await cancelEvent(user.id, event.id);
  if (result === "not_member")
    return { error: "You can't cancel an event you don't organize." };

  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath("/dashboard");
  revalidatePath(publicPath(slug));
  return { error: null };
}

export type PublishEventState = { error: string | null };

export async function publishEventAction(
  slug: string,
  _prev: PublishEventState,
): Promise<PublishEventState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}`);
  if (!(await hit(`publish-event:user:${user.id}`, 10, 60)).allowed) {
    return { error: RATE_LIMIT_MESSAGE };
  }

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found." };
  if (event.cancelled) return { error: "Cancelled events can't be published." };

  const result = await publishEvent(user.id, event.id);
  if (result === "not_member")
    return { error: "You can't publish an event you don't organize." };

  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath("/dashboard");
  revalidatePath(publicPath(slug));
  return { error: null };
}

export type UpdateEventState = {
  error: string | null;
  field?: string;
  saved: string | null;
};

export async function updateEventAction(
  slug: string,
  _prev: UpdateEventState,
  formData: FormData,
): Promise<UpdateEventState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);

  const sent = Object.fromEntries(
    [...formData.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const fail = (error: string, field?: string): UpdateEventState => ({
    error,
    field,
    saved: null,
  });

  const event = await getEventByKey(slug);
  if (!event) return fail("Event not found.");

  const values = mergeEventForm(eventFormValues(event), sent);
  const result = await updateEventFromValues(user.id, event, values);
  if (!result.ok) return fail(result.error, result.field);

  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath("/dashboard");
  revalidatePath(publicPath(slug));
  return { error: null, saved: result.saved };
}

export type ReinviteState = { error: string | null; done: string | null };

export async function reinviteChannelAction(
  slug: string,
  _prev: ReinviteState,
): Promise<ReinviteState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  const fail = (error: string): ReinviteState => ({ error, done: null });
  if (!(await hit(`reinvite-channel:user:${user.id}`, 5, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const event = await getEventByKey(slug);
  if (!event || !(await canManageEvent(user.id, event.id)))
    return fail("Event not found.");
  if (event.cancelled) return fail("This event is cancelled.");
  if (!event.slackChannelId) return fail("Set a Slack channel first.");

  const check = await checkSlackChannel(event.slackChannelId);
  if (check !== "ok") return fail(CHANNEL_CHECK_MESSAGES[check]);

  const count = await reinviteEvent(getPool(), event.id);
  return {
    error: null,
    done:
      count === 0
        ? "Everyone going is already invited."
        : `Inviting ${count} ${count === 1 ? "person" : "people"}. It can take a few minutes.`,
  };
}

export type BroadcastState = { error: string | null; done: string | null };

export async function broadcastAction(
  slug: string,
  _prev: BroadcastState,
  formData: FormData,
): Promise<BroadcastState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found.", done: null };

  // Missing or empty is everyone. Anything unknown must not become everyone.
  const to = formData.get("to") || null;
  if (to !== null && to !== "confirmed" && to !== "waitlisted")
    return { error: "Pick who gets the message.", done: null };

  const message = formData.get("message");
  const result = await broadcastToAttendees(
    user.id,
    event.id,
    typeof message === "string" ? message : "",
    to ? [to] : undefined,
  );
  return result.ok
    ? { error: null, done: result.done }
    : { error: result.error, done: null };
}

export type UpdateThemeState = {
  error: string | null;
  field?: string;
  saved: string | null;
};

export async function updateThemeAction(
  slug: string,
  _prev: UpdateThemeState,
  formData: FormData,
): Promise<UpdateThemeState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/design`);
  const fail = (error: string, field?: string): UpdateThemeState => ({
    error,
    field,
    saved: null,
  });
  if (!(await hit(`update-theme:user:${user.id}`, 30, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const event = await getTopLevelEventByKey(slug);
  if (!event) return fail("Event not found.");

  const values = Object.fromEntries(
    [...formData.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const parsed = parseThemeForm(values);
  if (!parsed.ok) return fail(parsed.error, parsed.field);
  if (containsProfanity(parsed.theme.buttonLabel ?? ""))
    return fail(PROFANITY_MESSAGE, "buttonLabel");
  if (containsProfanity(parsed.theme.slackBlurb ?? ""))
    return fail(PROFANITY_MESSAGE, "slackBlurb");

  const result = await updateEventTheme(user.id, event.id, parsed.theme);
  if (result === "not_member")
    return fail("You can't edit an event you don't organize.");

  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath(publicPath(slug));
  return { error: null, saved: "Saved." };
}

export type UpdateQuestionsState = {
  error: string | null;
  saved: string | null;
};

// The editor posts the whole list as JSON in a "questions" field, so a save
// replaces every question at once.
export async function updateQuestionsAction(
  slug: string,
  _prev: UpdateQuestionsState,
  formData: FormData,
): Promise<UpdateQuestionsState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  const fail = (error: string): UpdateQuestionsState => ({
    error,
    saved: null,
  });
  if (!(await hit(`update-questions:user:${user.id}`, 30, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const event = await getEventByKey(slug);
  if (!event) return fail("Event not found.");

  const json = formData.get("questions");
  const parsed = parseQuestionsForm(typeof json === "string" ? json : "");
  if (!parsed.ok) return fail(parsed.error);
  const text = parsed.questions.flatMap((q) => [q.label, ...q.options]);
  if (text.some(containsProfanity)) return fail(PROFANITY_MESSAGE);

  const result = await updateEventQuestions(
    user.id,
    event.id,
    parsed.questions,
  );
  if (result === "not_member")
    return fail("You can't edit an event you don't organize.");

  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath(publicPath(slug));
  return { error: null, saved: "Saved." };
}

export type CreateApiKeyState = {
  error: string | null;
  // Shown once. It can't be read back after this response.
  created: { name: string; key: string } | null;
};

export async function createApiKeyAction(
  slug: string,
  _prev: CreateApiKeyState,
  formData: FormData,
): Promise<CreateApiKeyState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  const fail = (error: string): CreateApiKeyState => ({ error, created: null });
  if (!(await hit(`api-key:user:${user.id}`, 10, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const event = await getTopLevelEventByKey(slug);
  if (!event) return fail("Event not found.");

  const name = formData.get("name");
  const result = await createApiKey(
    user.id,
    event.id,
    typeof name === "string" ? name : "",
  );
  if (!result.ok) {
    switch (result.reason) {
      case "name":
        return fail(
          `Name the key, in ${KEY_NAME_MAX_LENGTH} characters or fewer.`,
        );
      case "limit":
        return fail(
          `An event can have ${MAX_KEYS_PER_EVENT} keys. Revoke one first.`,
        );
      case "not_member":
        return fail("Event not found.");
    }
  }

  revalidatePath(`/dashboard/events/${slug}/settings`);
  return {
    error: null,
    created: { name: (name as string).trim(), key: result.key },
  };
}

export async function revokeApiKeyAction(
  slug: string,
  keyId: number,
): Promise<void> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  if (!(await hit(`api-key:user:${user.id}`, 10, 60)).allowed) return;

  const event = await getEventByKey(slug);
  if (!event) return;
  await revokeApiKey(user.id, event.id, keyId);
  revalidatePath(`/dashboard/events/${slug}/settings`);
}

export type DomainState = { error: string | null; done: string | null };

// Both domain actions share one budget: each one calls Cloudflare.
async function manageDomain(
  slug: string,
): Promise<
  | { ok: true; eventId: number; cancelled: boolean }
  | { ok: false; error: string }
> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  if (!(await hit(`domain:user:${user.id}`, 10, 60)).allowed) {
    return { ok: false, error: RATE_LIMIT_MESSAGE };
  }
  // addDomain and removeDomain don't check membership themselves.
  const event = await getTopLevelEventByKey(slug);
  if (!event || !(await canManageEvent(user.id, event.id))) {
    return { ok: false, error: "Event not found." };
  }
  return { ok: true, eventId: event.id, cancelled: event.cancelled };
}

function revalidateDomain(slug: string): void {
  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath(publicPath(slug));
}

export async function addDomainAction(
  slug: string,
  _prev: DomainState,
  formData: FormData,
): Promise<DomainState> {
  const fail = (error: string): DomainState => ({ error, done: null });
  const ctx = await manageDomain(slug);
  if (!ctx.ok) return fail(ctx.error);
  if (ctx.cancelled) return fail("This event is cancelled.");

  const host = formData.get("host");
  const result = await addDomain(
    ctx.eventId,
    typeof host === "string" ? host : "",
  );
  if (!result.ok) return fail(ADD_DOMAIN_MESSAGES[result.reason]);

  revalidateDomain(slug);
  return { error: null, done: `Added ${result.host}.` };
}

export async function removeDomainAction(
  slug: string,
  _prev: DomainState,
): Promise<DomainState> {
  const fail = (error: string): DomainState => ({ error, done: null });
  const ctx = await manageDomain(slug);
  if (!ctx.ok) return fail(ctx.error);

  const result = await removeDomain(ctx.eventId);
  if (!result.ok) return fail(REMOVE_DOMAIN_MESSAGES[result.reason]);

  revalidateDomain(slug);
  return { error: null, done: `Removed ${result.host}.` };
}

export type CreateWebhookState = {
  error: string | null;
  // Shown once. It can't be read back after this response.
  created: { url: string; secret: string } | null;
};

const WEBHOOK_ERRORS = {
  format: "Enter a URL, like example.com/hooks/rsvp.",
  https: "Use an https:// URL.",
  host: "Use a public hostname on port 443. Local, private and IP addresses aren't allowed.",
  limit: `An event can have ${MAX_WEBHOOKS_PER_EVENT} webhooks. Remove one first.`,
  not_member: "Event not found.",
} as const;

async function webhookContext(slug: string) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);
  const allowed = (await hit(`webhook:user:${user.id}`, 10, 60)).allowed;
  const event = await getTopLevelEventByKey(slug);
  return { user, allowed, event };
}

export async function createWebhookAction(
  slug: string,
  _prev: CreateWebhookState,
  formData: FormData,
): Promise<CreateWebhookState> {
  const fail = (error: string): CreateWebhookState => ({
    error,
    created: null,
  });
  const { user, allowed, event } = await webhookContext(slug);
  if (!allowed) return fail(RATE_LIMIT_MESSAGE);
  if (!event) return fail("Event not found.");

  const url = formData.get("url");
  const result = await createWebhook(
    user.id,
    event.id,
    typeof url === "string" ? url : "",
  );
  if (!result.ok) return fail(WEBHOOK_ERRORS[result.reason]);

  revalidatePath(`/dashboard/events/${slug}/settings`);
  return { error: null, created: { url: result.url, secret: result.secret } };
}

export async function revokeWebhookAction(
  slug: string,
  webhookId: number,
): Promise<void> {
  const { user, allowed, event } = await webhookContext(slug);
  if (!allowed || !event) return;
  await revokeWebhook(user.id, event.id, webhookId);
  revalidatePath(`/dashboard/events/${slug}/settings`);
}

export type TestWebhookState = { message: string | null };

export async function testWebhookAction(
  slug: string,
  webhookId: number,
): Promise<TestWebhookState> {
  const { user, allowed, event } = await webhookContext(slug);
  if (!allowed) return { message: RATE_LIMIT_MESSAGE };
  if (!event || !(await sendTestWebhook(user.id, event.id, webhookId))) {
    return { message: "That webhook is gone. Refresh the page." };
  }
  return { message: "Test queued. It arrives within a few seconds." };
}

export type UploadState = { error: string | null; saved: string | null };

// The two files an organizer can upload on the Design tab.
const UPLOADS = {
  logo: {
    max: LOGO_MAX_BYTES,
    set: setEventLogo,
    remove: removeEventLogo,
    wrongType: "Use a PNG, JPEG or WebP image.",
    saved: "Logo saved.",
  },
  font: {
    max: FONT_MAX_BYTES,
    set: setEventFont,
    remove: removeEventFont,
    wrongType: "Use a WOFF2, WOFF, TTF or OTF font file.",
    saved: "Font saved.",
  },
} as const;
export type UploadKind = keyof typeof UPLOADS;

const UPLOADS_OFF = "File uploads aren't set up on this server.";

async function uploadContext(slug: string) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/design`);
  const allowed = (await hit(`upload:user:${user.id}`, 10, 60)).allowed;
  const event = await getTopLevelEventByKey(slug);
  return { user, allowed, event, storage: r2FromEnv() };
}

function uploadChanged(slug: string) {
  revalidatePath(`/dashboard/events/${slug}`, "layout");
  revalidatePath(publicPath(slug));
}

// `kind` arrives from the browser like any other argument, so it is checked.
const uploadKind = (kind: string) =>
  Object.hasOwn(UPLOADS, kind) ? UPLOADS[kind as UploadKind] : null;

export async function uploadFileAction(
  slug: string,
  kind: UploadKind,
  _prev: UploadState,
  formData: FormData,
): Promise<UploadState> {
  const fail = (error: string): UploadState => ({ error, saved: null });
  const upload = uploadKind(kind);
  if (!upload) return fail("Unknown upload.");
  const { user, allowed, event, storage } = await uploadContext(slug);
  if (!allowed) return fail(RATE_LIMIT_MESSAGE);
  if (!event) return fail("Event not found.");
  if (!storage) return fail(UPLOADS_OFF);

  const tooBig = `Keep the file under ${upload.max / 1024} KB.`;
  const file = formData.get("file");
  if (!(file instanceof File)) return fail("Choose a file first.");
  // Before reading it into memory.
  if (file.size > upload.max) return fail(tooBig);
  const result = await upload.set(
    user.id,
    event.id,
    new Uint8Array(await file.arrayBuffer()),
    storage,
  );
  if (!result.ok) {
    return fail(
      {
        empty: "Choose a file first.",
        too_big: tooBig,
        type: upload.wrongType,
        not_member: "You can't edit an event you don't organize.",
        storage: "The upload didn't go through. Try again.",
      }[result.reason],
    );
  }

  uploadChanged(slug);
  return { error: null, saved: upload.saved };
}

export async function removeFileAction(
  slug: string,
  kind: UploadKind,
): Promise<void> {
  const upload = uploadKind(kind);
  const { user, allowed, event, storage } = await uploadContext(slug);
  if (!upload || !allowed || !event || !storage) return;
  if (await upload.remove(user.id, event.id, storage)) uploadChanged(slug);
}

export async function addOrganizerAction(
  slug: string,
  _prev: OrganizerState,
  formData: FormData,
): Promise<OrganizerState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found.", done: null };

  const email = formData.get("email");
  const typed = typeof email === "string" ? email.trim() : "";
  const result = await addOrganizer(user.id, event.id, typed);
  if (result === "added" || result === "invited") {
    revalidatePath(`/dashboard/events/${slug}`, "layout");
  }
  return addOrganizerMessage(result, typed);
}

// Also how someone leaves: targetUserId is then their own id.
export async function removeOrganizerAction(
  slug: string,
  targetUserId: number,
  _prev: OrganizerState,
): Promise<OrganizerState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found.", done: null };

  const result = await removeOrganizer(user.id, event.id, targetUserId);
  if (result === "ok") {
    revalidatePath(`/dashboard/events/${slug}`, "layout");
    revalidatePath("/dashboard");
    // Left for good, unless they still run it through the org or program.
    if (
      targetUserId === user.id &&
      !(await canManageEvent(user.id, event.id))
    ) {
      redirect("/dashboard");
    }
  }
  return removeMessage(result, "organizer");
}

export async function cancelInviteAction(
  slug: string,
  inviteId: number,
  _prev: OrganizerState,
): Promise<OrganizerState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?returnTo=/dashboard/events/${slug}/settings`);

  const event = await getEventByKey(slug);
  if (!event) return { error: "Event not found.", done: null };

  const result = await cancelInvite(user.id, event.id, inviteId);
  if (result === "ok") revalidatePath(`/dashboard/events/${slug}`, "layout");
  return removeMessage(result, "invite");
}
