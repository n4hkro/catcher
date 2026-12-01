import { command, LIMITS } from "../../core/protocol";
import { staticExtension } from "../../core/urls";
chrome.devtools.network.onRequestFinished.addListener((entry) => {
  const tab = chrome.devtools.inspectedWindow.tabId,
    url = entry.request.url,
    mime = entry.response.content.mimeType;
  if (
    entry.request.method !== "GET" ||
    entry.response.status !== 200 ||
    !staticExtension(url, mime) ||
    entry.response.headers.some(
      (h) =>
        h.name.toLowerCase() === "content-disposition" &&
        /attachment/i.test(h.value),
    )
  )
    return;
  void (async () => {
    const session = await command<string | null>({
      type: "asset-policy",
      tab,
      origin: new URL(url).origin,
    });
    if (!session) return;
    if (entry.response.content.size > LIMITS.asset) {
      await command({ type: "asset-loss", session, tab, code: "asset-size" });
      return;
    }
    const result = await new Promise<{
      content: string;
      encoding: string;
    } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 10000);
      entry.getContent((content, encoding) => {
        clearTimeout(timer);
        resolve({ content, encoding });
      });
    });
    if (
      !result ||
      typeof result.content !== "string" ||
      (!result.content && entry.response.content.size > 0)
    ) {
      await command({
        type: "asset-loss",
        session,
        tab,
        code: result ? "content-unavailable" : "content-timeout",
      });
      return;
    }
    if (result.content.length > Math.ceil((LIMITS.asset * 4) / 3)) {
      await command({ type: "asset-loss", session, tab, code: "asset-size" });
      return;
    }
    await command({
      type: "asset",
      tab,
      session,
      url,
      mime: mime.split(";")[0] ?? mime,
      encoding: result.encoding === "base64" ? "base64" : "text",
      data: result.content,
    });
  })().catch(console.error);
});
