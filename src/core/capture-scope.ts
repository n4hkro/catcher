import type { Session } from "./protocol";
import { allowedOrigin, permissionPattern, webOrigin } from "./urls";

export const allWebPatterns = ["http://*/*", "https://*/*"];
export function capturePatterns(s: Pick<Session, "scope" | "origins">) {
  return s.scope === "all-tabs" ? [...allWebPatterns] : [...new Set(s.origins.map(permissionPattern))];
}
export function captureIncludesTab(s: Session, tab: number | undefined): tab is number {
  return tab !== undefined && tab >= 0 && (s.scope === "all-tabs" || s.tab === tab);
}
export function captureAllows(s: Pick<Session, "scope" | "origins">, raw: string) {
  if (s.scope !== "all-tabs") return allowedOrigin(s.origins, raw);
  try {
    const url = new URL(raw);
    if (url.protocol === "ws:") url.protocol = "http:";
    if (url.protocol === "wss:") url.protocol = "https:";
    return Boolean(webOrigin(url.href));
  } catch { return false; }
}
export const forTab = (s: Session, tab: number): Session => ({ ...s, tab });
