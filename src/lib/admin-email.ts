export function isAdminEmail(
  email: string | null,
  list: string | undefined = process.env.ADMIN_EMAILS,
): boolean {
  const wanted = (email ?? "").trim().toLowerCase();
  if (!wanted || !list) return false;
  return list
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .includes(wanted);
}

// Anyone can claim an address; only a verified one makes them an admin.
export function isAdmin(user: {
  email: string | null;
  emailVerified: boolean;
}): boolean {
  return user.emailVerified && isAdminEmail(user.email);
}
