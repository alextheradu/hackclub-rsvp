import { useSyncExternalStore } from "react";

let zonesCache: string[] | null = null;
function getZones(): string[] {
  // Firefox already lists UTC; Chrome and Safari don't. A Set keeps it once.
  zonesCache ??= [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])];
  return zonesCache;
}
const NO_ZONES: string[] = [];
const subscribeNothing = () => () => {};

export function useTimeZones(): string[] {
  return useSyncExternalStore(subscribeNothing, getZones, () => NO_ZONES);
}
