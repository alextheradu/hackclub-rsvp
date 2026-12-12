import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { isAdminEmail } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";

// Every admin page and action calls this. Non-admins get a plain 404, so the
// panel's existence isn't advertised.
export const requireAdmin = cache(async () => {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/admin");
  if (!isAdminEmail(user.email)) notFound();
  return user;
});
