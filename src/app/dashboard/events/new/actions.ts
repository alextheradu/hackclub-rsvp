"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createEventFromValues } from "@/lib/event-create";

export type FormState = {
  error?: string;
  field?: string;
  values: Record<string, string>;
};

export async function createEventAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/dashboard/events/new");

  const values = Object.fromEntries(
    [...formData.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const result = await createEventFromValues(user, values);
  if (!result.ok) return { error: result.error, field: result.field, values };
  redirect(`/dashboard/events/${result.key}`);
}
