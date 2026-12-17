import { rootDomain } from "@/lib/domain";
import { validateSlug } from "@/lib/slug";

function rewriteFirstSegment(pathname: string): string | null {
  const [, first, ...rest] = pathname.split("/");
  if (!first || !validateSlug(first).ok) return null;
  return ["/e", first, ...rest].join("/");
}

// Hosts allowed to serve the whole app in development.
const DEV_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const DEV_SUFFIX = ".devtunnels.ms";

// Only letters, digits, dots and hyphens may be placed in a path segment.
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
export const UNKNOWN_HOST = "unknown";
export const HEALTH_PATH = "/api/health";

// "Example.org:3000" -> "example.org". Keeps a bracketed IPv6 address whole.
export function hostnameOf(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "");
}

// True for hosts that serve the app itself (landing page, login, dashboard):
// the root domain, anything under it, and local development hosts. Every
// other host is treated as an organizer's custom domain.
export function isAppHost(host: string, ROOT: string = rootDomain()): boolean {
  const hostname = hostnameOf(host);
  return (
    hostname === ROOT ||
    hostname.endsWith(`.${ROOT}`) ||
    DEV_HOSTS.has(hostname) ||
    hostname.endsWith(DEV_SUFFIX)
  );
}

// Matches /cd and /cd/..., including a percent-encoded or upper-case "cd".
function isInternalPath(pathname: string): boolean {
  const first = pathname.split("/")[1] ?? "";
  try {
    return decodeURIComponent(first).toLowerCase() === "cd";
  } catch {
    return false;
  }
}

export function rewriteTarget(
  host: string,
  pathname: string,
  ROOT: string = rootDomain(),
): string | null {
  const hostname = hostnameOf(host);

  // A container health check arrives with an internal Host (an IP, "app"),
  // which would otherwise be treated as someone's custom domain and 404.
  if (pathname === HEALTH_PATH) return null;

  // /cd is internal: only this function may send a request there. Asked for
  // directly on an app host, it goes to a host that never matches, so it 404s.
  if (isAppHost(hostname, ROOT) && isInternalPath(pathname)) {
    return `/cd/${UNKNOWN_HOST}`;
  }

  if (hostname === ROOT || hostname === `events.${ROOT}`) {
    return rewriteFirstSegment(pathname);
  }

  if (hostname.endsWith(`.${ROOT}`)) {
    const subdomain = hostname.slice(0, -(ROOT.length + 1));
    if (!validateSlug(subdomain).ok) return null;
    return `/e/${subdomain}${pathname === "/" ? "" : pathname}`;
  }

  if (isAppHost(hostname, ROOT)) return null;

  // An organizer's custom domain. The /cd route looks the host up in the
  // database and 404s if it isn't an active domain. A malformed Host can
  // never be one, so it goes to a host that is guaranteed not to match.
  const safeHost = HOSTNAME.test(hostname) ? hostname : UNKNOWN_HOST;
  return `/cd/${safeHost}${pathname === "/" ? "" : pathname}`;
}
