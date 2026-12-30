type Popup = {
  location: { pathname: string; search: string; replace(url: string): void };
  opener: { postMessage(message: object, origin: string): void } | null;
  close(): void;
};

// The site this window was opened from, or null when it isn't such a window.
export function askingSite(popup: Popup = window): string | null {
  const from = new URLSearchParams(popup.location.search).get("from") ?? "";
  if (!popup.opener || !/^https?:\/\//i.test(from)) return null;
  try {
    return new URL(from).origin;
  } catch {
    return null;
  }
}

// Straight to sign-in, since a signed-out visitor can't do anything else here.
// Sign-in returns to this same address, so ?from is still on it.
export function signInFromPopup(popup: Popup = window): void {
  const { pathname, search } = popup.location;
  // Hosts that show an event at any other path have no /login.
  if (!askingSite(popup) || !pathname.startsWith("/e/")) return;
  const returnTo = encodeURIComponent(pathname + search);
  popup.location.replace(`/login?returnTo=${returnTo}`);
}

// Only call this after the person pressed something here. Otherwise any site
// could open this window to find out who is going.
export function tellSite(
  event: string,
  status: "confirmed" | "waitlisted" | "cancelled",
  popup: Popup = window,
): void {
  const site = askingSite(popup);
  if (!site) return;
  // The browser drops it if the page that opened us isn't on that site.
  popup.opener?.postMessage({ type: "hackclub-rsvp", event, status }, site);
  popup.close();
}
