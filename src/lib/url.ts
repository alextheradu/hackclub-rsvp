const MAX_LENGTH = 2048;

export type UrlResult = { ok: true; url: string | null } | { ok: false };

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

// Lets people type "example.com" without the scheme.
export function withHttps(value: string): string {
  return SCHEME.test(value) ? value : `https://${value}`;
}

export function parseOptionalHttpUrl(value: string): UrlResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, url: null };
  if (trimmed.length > MAX_LENGTH) return { ok: false };
  try {
    const url = new URL(withHttps(trimmed));
    if (url.protocol !== "https:" && url.protocol !== "http:")
      return { ok: false };
    // A bare word like "zoom" or "mailto:a@b.co" is not a link.
    if (!url.hostname.includes(".") || url.username) return { ok: false };
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false };
  }
}
