import type { Protocol } from "devtools-protocol";

export type BrowserFrame = Pick<Protocol.Page.Frame, "id" | "url"> &
  Partial<Pick<Protocol.Page.Frame, "securityOrigin">>;

/** Authorize local documents only with the origin reported by Chromium. */
export function frameAccessUrl(frame: BrowserFrame, allows: (url: string) => boolean): string | null {
  if (allows(frame.url)) {
    // Missing or explicitly opaque origins must never fall back to the
    // document URL (a sandboxed HTTP frame still has an HTTP URL).
    if (!frame.securityOrigin || !allows(frame.securityOrigin)) return null;
    return new URL(frame.url).origin === new URL(frame.securityOrigin).origin ? frame.url : null;
  }
  if (!frame.securityOrigin || !allows(frame.securityOrigin)) return null;
  try {
    const url = new URL(frame.url);
    const origin = new URL(frame.securityOrigin).origin;
    if (url.protocol === "about:" && ["blank", "srcdoc"].includes(url.pathname)) return origin + "/";
    if (url.protocol === "blob:" && url.origin === origin) return origin + "/";
  } catch { /* Invalid and opaque documents remain excluded. */ }
  return null;
}

/** Reject stale frame metadata when navigation races a DOM snapshot. */
export function sameFrameDocument(frame: BrowserFrame, documentUrl: string): boolean {
  try {
    const expected = new URL(frame.url), actual = new URL(documentUrl);
    expected.hash = actual.hash = "";
    return expected.href === actual.href;
  } catch { return false; }
}
