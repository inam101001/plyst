// Every request to a job source goes through here, so that each one is asked slowly, boards that
// shut out automatic readers are never asked, and what was received can be counted.
import { request } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

export type Ask = {
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** A refusal ends it: the request is not sent a second time. */
  once?: boolean;
  /** The answer is not text: it is given as `data`, as received. */
  binary?: boolean;
};
/** `url`: the address that answered, after any redirects. */
export type Reply = { status: number; headers: Record<string, string>; body: string; bytes: number; data?: Uint8Array; url?: string };
export type Transport = (url: string, ask: Ask) => Promise<Reply>;

/**
 * LinkedIn, Indeed, StepStone and Xing are never read, under any of their country addresses. Nor are
 * the pages stellenonline.de's robots file shuts, although its search for programs links to them.
 */
export function isBlocked(url: string): boolean {
  const { hostname, pathname } = new URL(url);
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (/(^|\.)stellenonline\.de$/.test(host) && /^\/(job|api)\//.test(pathname)) return true;
  return /(^|\.)(linkedin|indeed|stepstone|xing)(\.[a-z]{2,3}){1,2}$/.test(host) || /(^|\.)lnkd\.in$/.test(host);
}

export class BlockedError extends Error {
  constructor(url: string) {
    super(`plyst never reads ${new URL(url).hostname}.`);
  }
}

// Milliseconds between the starts of two requests to one provider.
const SPACING: Record<string, number> = {
  "europa.eu": 10_000, // its robots file asks for this
  "lever.co": 1_000, // its robots file asks for this
  "workable.com": 1_000,
  "himalayas.app": 1_100, // 60 a minute
  "gov.tw": 2_000,
  "service.gov.uk": 500,
  "manatal.com": 500,
  "githubusercontent.com": 50,
  "myworkdayjobs.com": 1_000,
  "gc.ca": 5_000, // Job Bank's robots file asks for this
  // About 800 requests at five a second were refused; over a thousand at one a second were not.
  "personio.de": 1_000,
  // It states no limit. One call is made for each name searched, up to nine for a title, so twenty titles
  // take up to fifteen of a search's thirty minutes, beside the other sources.
  "stellenonline.de": 5_000,
  // Parts of the job file come from a store made to serve files, a few at a time.
  "stapply.ai": 0,
};
const DEFAULT_SPACING = 200;

export const provider = (url: string) => {
  const parts = new URL(url).hostname.split(".");
  // "service.gov.uk" and "taiwanjobs.gov.tw" are each their own provider, not all of a government.
  const short = parts.at(-2) === "gov" || parts.at(-2) === "co" || parts.at(-2) === "com";
  const name = parts.slice(short ? -3 : -2).join(".");
  return name.endsWith(".gov.tw") ? "gov.tw" : name;
};

// Most packed feeds unpack to a few megabytes; this bounds what one small answer can take up.
const MOST_UNPACKED = 200_000_000;
// The longest a request made outside a search, such as for a pasted link, waits out a refusal.
const LONGEST_WAIT_OUTSIDE = 60_000;

// Job Bank resets a connection that names no protocol, and node names none of its own accord.
const HTTP1 = { ALPNProtocols: ["http/1.1"] };

/** `send` is node's https.request, or in a test one that reaches a local server. */
export const transport = (send: typeof request = request, most = MOST_UNPACKED): Transport => (url, ask) =>
  new Promise((resolve, reject) => {
    const follow = (address: string, hops: number) => {
      if (isBlocked(address)) return reject(new BlockedError(address));
      const call = send(address, {
        method: ask.method ?? "GET",
        ...HTTP1,
        headers: { "user-agent": "plyst/0.1 (desktop job search)", "accept-encoding": "gzip, deflate, br", ...ask.headers },
        signal: AbortSignal.timeout(ask.timeoutMs ?? 30_000),
      }, (answer) => {
        const { statusCode = 0, headers } = answer;
        if (statusCode >= 300 && statusCode < 400 && headers.location && !ask.body) {
          answer.resume();
          // Thrown here, inside node's callback, an error would reach nobody who asked.
          try {
            const next = new URL(headers.location, address);
            if (hops >= 5 || next.protocol !== "https:") return reject(new Error("The source sent plyst in circles."));
            return follow(next.href, hops + 1);
          } catch (error) {
            return reject(error);
          }
        }
        const chunks: Buffer[] = [];
        let size = 0;
        answer.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 50_000_000) answer.destroy(new Error("The answer was too large."));
          else chunks.push(chunk);
        });
        answer.on("error", reject);
        answer.on("end", () => {
          try {
            let raw: Buffer = Buffer.concat(chunks);
            const encoding = headers["content-encoding"];
            const limit = { maxOutputLength: most };
            if (encoding === "gzip") raw = gunzipSync(raw, limit);
            else if (encoding === "br") raw = brotliDecompressSync(raw, limit);
            else if (encoding === "deflate") raw = inflateSync(raw, limit);
            const head = { status: statusCode, headers: headers as Record<string, string>, bytes: size, url: address };
            resolve(ask.binary ? { ...head, body: "", data: raw } : { ...head, body: raw.toString("utf8") });
          } catch (error) {
            reject(error);
          }
        });
      });
      call.on("error", reject);
      call.end(ask.body);
    };
    follow(url, 0);
  });

// Node's request is looked up at each call, so that a test of the built app can stand in for the network.
export const httpsTransport: Transport = (url, ask) => transport()(url, ask);

/** The person stopped the search that asked: nothing is wrong with the source. */
export class StoppedError extends Error {
  constructor() {
    super("plyst stopped asking.");
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class Net {
  bytes = 0;
  requests = 0;
  #transport: Transport;
  #next = new Map<string, number>();
  // Until when a provider that refused a request asked not to be asked again.
  #held = new Map<string, number>();
  // The spacing a robots file asked for, where it is wider than plyst's own.
  #slow = new Map<string, number>();
  /** When the current search ends; a longer wait than that is left for the next one. */
  until: number | null = null;
  /** Ends the current search's waits and keeps it from asking again. */
  stop: AbortSignal | null = null;
  #pause: (ms: number) => Promise<unknown>;

  constructor(transport: Transport = httpsTransport, pause: (ms: number) => Promise<unknown> = wait) {
    this.#transport = transport;
    this.#pause = pause;
  }

  /**
   * For what is asked beside a search, such as a pasted link: it shares each provider's spacing and
   * refusals, but waits no longer than outside a search and goes on when the search is stopped.
   */
  aside(): Net {
    const other = new Net(this.#transport, this.#pause);
    other.#next = this.#next;
    other.#held = this.#held;
    other.#slow = this.#slow;
    return other;
  }

  slow(url: string, ms: number): void {
    const who = provider(url);
    this.#slow.set(who, Math.max(ms, this.#slow.get(who) ?? 0));
  }

  async get(url: string, ask: Ask = {}): Promise<Reply> {
    if (isBlocked(url)) throw new BlockedError(url);
    const who = provider(url);
    const refused = { status: 429, headers: {}, body: "", bytes: 0 };
    for (let attempt = 0; ; attempt++) {
      if (this.stop?.aborted) throw new StoppedError();
      if (!(await this.#turn(who))) return refused;
      this.requests++;
      const reply = await this.#transport(url, ask);
      this.bytes += reply.bytes;
      if (reply.status !== 429) return reply;
      const after = Number(reply.headers["retry-after"]);
      this.#held.set(who, Date.now() + (after > 0 ? after * 1000 : 10_000));
      if (attempt > 0 || ask.once) return reply;
    }
  }

  /** Waits for this request's place in the provider's line; false when a refusal outlasts what it may wait. */
  async #turn(who: string): Promise<boolean> {
    const spacing = Math.max(SPACING[who] ?? DEFAULT_SPACING, this.#slow.get(who) ?? 0);
    let now = Date.now();
    let at = Math.max(now, this.#next.get(who) ?? 0, this.#held.get(who) ?? 0);
    const limit = this.until ?? now + LONGEST_WAIT_OUTSIDE;
    for (;;) {
      const refusal = this.#held.get(who) ?? 0;
      if (refusal > Date.now() && refusal > limit) return false;
      this.#next.set(who, at + spacing);
      if (at > now) await this.#rest(at - now);
      // A refusal that arrived while this request waited holds it back too.
      const held = this.#held.get(who) ?? 0;
      if (held <= at) return true;
      now = at;
      at = Math.max(held, this.#next.get(who) ?? 0);
    }
  }

  async #rest(ms: number): Promise<void> {
    const signal = this.stop;
    if (!signal) return void (await this.#pause(ms));
    if (signal.aborted) throw new StoppedError();
    let end = () => {};
    const stopped = new Promise<never>((_done, fail) => {
      end = () => fail(new StoppedError());
      signal.addEventListener("abort", end, { once: true });
    });
    try {
      await Promise.race([this.#pause(ms), stopped]);
    } finally {
      signal.removeEventListener("abort", end);
    }
  }
}
