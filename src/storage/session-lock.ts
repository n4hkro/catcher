/** Shared exports and exclusive deletion use the same cross-page browser lock. */
export async function withSessionLock<T>(id: string, mode: LockMode, work: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) return work();
  return navigator.locks.request("catcher-session-" + id, { mode, ifAvailable: true }, async (lock) => {
    if (!lock) throw Error("Bu sessiyanın ixracı və ya silinməsi davam edir. Əməliyyat bitdikdən sonra təkrar yoxlayın.");
    return work();
  });
}
