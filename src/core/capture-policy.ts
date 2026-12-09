import type { Session } from "./protocol";

/** Thresholds request a graceful stop. Accepted work may drain past a threshold. */
export function policyStopReason(s: Session, now = Date.now()): Session["stopReason"] {
  if (s.status !== "active") return;
  if (s.policy?.maxDurationMs != null && now - s.created >= s.policy.maxDurationMs) return "duration";
  if (s.policy?.maxBytes != null && s.assetBytes + (s.pendingBytes ?? 0) >= s.policy.maxBytes) return "content-budget";
}
