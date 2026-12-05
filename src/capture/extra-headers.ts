import { LIMITS } from "../core/protocol";
import { endpoint } from "../core/urls";

type Headers = Array<{ name: string; value: string }>;
type Hop = { id: string; url: string; expects?: boolean; request: boolean; response: boolean };
type Extra = { headers?: Headers; status: number | null; bytes: number };
type Chain = { hops: Hop[]; request: Extra[]; response: Extra[]; finished: boolean; invalid?: boolean };
type HeaderEvent = Extract<import("../core/protocol").Evidence, { kind: "http-headers" }>;

/** CDP's two channels can race. Only hops with hasExtraInfo consume a pair.
 * Excluded hops still occupy their place, so their headers cannot shift onto
 * the next allowed redirect. Late headers are independent, linked observations.
 */
export class ExtraHeaders {
  private chains = new Map<string, Chain>();
  private bytes = 0;
  constructor(
    private emit: (event: HeaderEvent) => void,
    private allows: (url: string) => boolean,
    private limit: () => void,
  ) {}

  private chain(key: string) {
    let chain = this.chains.get(key);
    if (!chain) {
      if (this.chains.size >= LIMITS.requests) { this.limit(); return; }
      chain = { hops: [], request: [], response: [], finished: false };
      this.chains.set(key, chain);
    }
    return chain;
  }
  request(key: string, id: string, url: string) {
    const chain = this.chain(key);
    if (!chain || chain.invalid) return;
    if (chain.hops.length >= 32) { this.invalidate(chain); return; }
    chain.hops.push({ id, url, request: false, response: false });
  }
  response(key: string, expects: boolean) {
    const chain = this.chains.get(key);
    const hop = chain?.hops.at(-1);
    if (hop && !chain?.invalid) { hop.expects = expects; this.sync(key, chain!); }
  }
  extra(key: string, phase: "request" | "response", headers: Headers, status: number | null) {
    const chain = this.chain(key);
    if (!chain || chain.invalid) return;
    if (chain[phase].length >= 32) { this.invalidate(chain); return; }
    const bytes = headers.reduce((n, h) => n + (h.name.length + h.value.length) * 2 + 64, 0);
    if (this.bytes + bytes > LIMITS.extraHeaderBytes) {
      this.limit();
      // A dropped payload still consumes its redirect position.
      chain[phase].push({ status: null, bytes: 0 });
    } else {
      this.bytes += bytes;
      chain[phase].push({ headers, status, bytes });
    }
    this.sync(key, chain);
  }
  finish(key: string, failed = false) {
    const chain = this.chains.get(key);
    if (!chain) return;
    chain.finished = true;
    // CORS/network failures may have ExtraInfo without responseReceived.
    const hop = chain.hops.at(-1);
    if (failed && hop && hop.expects === undefined) hop.expects = true;
    this.sync(key, chain);
  }
  private sync(key: string, chain: Chain) {
    if (chain.invalid) return;
    for (const phase of ["request", "response"] as const) {
      for (const hop of chain.hops) {
        if (hop.expects === undefined) break;
        if (!hop.expects || hop[phase]) continue;
        const extra = chain[phase].shift();
        if (!extra) break;
        this.bytes -= extra.bytes;
        hop[phase] = true;
        const url = endpoint(hop.url);
        if (extra.headers && hop.id && url && this.allows(hop.url)) this.emit({
          kind: "http-headers", requestId: hop.id, rawUrl: hop.url, url,
          phase, headers: extra.headers, status: extra.status,
        });
      }
    }
    if (chain.finished && chain.hops.every((h) => h.expects === false || h.request && h.response))
      this.remove(key, chain);
  }
  private remove(key: string, chain: Chain) {
    // Attaching during a request can leave headers with no observed hop.
    // Discarding a finished chain must also release those buffered bytes.
    for (const extra of [...chain.request, ...chain.response]) this.bytes -= extra.bytes;
    this.chains.delete(key);
  }
  private invalidate(chain: Chain) {
    this.limit();
    for (const extra of [...chain.request, ...chain.response]) this.bytes -= extra.bytes;
    chain.request.length = chain.response.length = 0;
    chain.invalid = true;
  }
  clear(target?: string) {
    let missing = 0;
    for (const [key, chain] of this.chains)
      if (target === undefined || key.startsWith(target + "\0")) {
        missing += chain.hops.filter((h) => h.expects && (!h.request || !h.response)).length;
        this.remove(key, chain);
      }
    return missing;
  }
}
