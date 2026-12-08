/** Serialized into the frame's isolated world. A cache miss never falls back
 * to the network. Controlled documents are skipped because a service worker
 * can turn even a cache-only request into a network request of its own.
 */
export async function readCachedResource(url: string, frameUrl: string, limit: number) {
  if (location.href !== frameUrl || location.origin !== new URL(url).origin ||
    !/^https?:/.test(url) || navigator.serviceWorker?.controller)
    throw Error("Cache-only recovery requires an unchanged same-origin frame without a service worker");
  const response = await fetch(url, {
    cache: "only-if-cached", mode: "same-origin", credentials: "include",
    redirect: "error", signal: AbortSignal.timeout(3000),
  });
  if (!response.ok || !response.body) throw Error("HTTP cache miss: " + response.status);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) throw Error("Cached resource exceeds size limit");
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > limit) throw Error("Cached resource exceeds size limit");
      chunks.push(item.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  let binary = "";
  for (const chunk of chunks)
    for (let offset = 0; offset < chunk.length; offset += 8192)
      binary += String.fromCharCode(...chunk.subarray(offset, offset + 8192));
  return { content: btoa(binary), base64Encoded: true as const, url: response.url,
    mime: response.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream" };
}
