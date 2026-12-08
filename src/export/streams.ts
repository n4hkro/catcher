import { assetBlob, database } from "../storage/database";
import { LIMITS } from "../core/protocol";

export function textStream(
  iterator: AsyncGenerator<string>,
  batch = true,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      try {
        let text = "", done = false;
        while (text.length < 64 * 1024) {
          const next = await iterator.next();
          if (next.done) { done = true; break; }
          text += next.value;
          if (!batch) break;
        }
        if (text) controller.enqueue(encoder.encode(text));
        if (done) controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}
export async function artifactBody(
  session: string,
  hash: string | null,
  mimeHint?: string,
  encoding?: string | null,
) {
  if (!hash) return null;
  const asset = await (await database()).get("assets", [session, hash]);
  if (!asset) return null;
  // HAR JSON strings require a materialized value. Larger originals remain in assets/.
  if (asset.bytes > LIMITS.asset) return null;
  const bytes = new Uint8Array(await (await assetBlob(asset)).arrayBuffer());
  if (
    /^(text\/|application\/(?:[\w.+-]*\+)?(?:json|xml)|application\/(?:javascript|graphql)|image\/svg\+xml)/i.test(
      mimeHint ?? asset.mime,
    )
  ) {
    const charset =
      encoding === "utf8"
        ? "utf-8"
        : (/charset\s*=\s*["']?([^;\s"']+)/i.exec(
            mimeHint ?? asset.mime,
          )?.[1] ?? "utf-8");
    try {
      return {
        text: new TextDecoder(charset, { fatal: true, ignoreBOM: true }).decode(bytes),
        size: bytes.length,
      };
    } catch {
      /* Unknown or invalid text encoding: preserve the bytes as base64. */
    }
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return {
    text: btoa(binary),
    encoding: "base64" as const,
    size: bytes.length,
  };
}
