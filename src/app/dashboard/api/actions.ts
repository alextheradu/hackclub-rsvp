"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createAccountKey,
  KEY_NAME_MAX_LENGTH,
  MAX_KEYS_PER_ACCOUNT,
  revokeAccountKey,
} from "@/lib/api-keys";
import { getCurrentUser } from "@/lib/auth";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";

export type CreateKeyState = {
  error: string | null;
  // Shown once. It can't be read back after this response.
  created: { name: string; key: string } | null;
};

export async function createKeyAction(
  _prev: CreateKeyState,
  formData: FormData,
): Promise<CreateKeyState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/dashboard/api");
  const fail = (error: string): CreateKeyState => ({ error, created: null });
  if (!(await hit(`api-key:user:${user.id}`, 10, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const raw = formData.get("name");
  const name = typeof raw === "string" ? raw.trim() : "";
  const result = await createAccountKey(user.id, name, {
    // Anything but an explicit "full" gets the key that can do less.
    readOnly: formData.get("access") !== "full",
  });
  if (!result.ok) {
    return fail(
      result.reason === "name"
        ? `Name the key, in ${KEY_NAME_MAX_LENGTH} characters or fewer.`
        : `You can have ${MAX_KEYS_PER_ACCOUNT} keys. Revoke one first.`,
    );
  }
  revalidatePath("/dashboard/api");
  return { error: null, created: { name, key: result.key } };
}

export async function revokeKeyAction(keyId: number): Promise<void> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/dashboard/api");
  if (!(await hit(`api-key:user:${user.id}`, 10, 60)).allowed) return;
  await revokeAccountKey(user.id, keyId);
  revalidatePath("/dashboard/api");
}
