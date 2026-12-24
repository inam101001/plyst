// Every request to a job source goes through here, so that each one is asked slowly, boards that
// shut out automatic readers are never asked, and what was received can be counted.
import { request } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

export type Ask = { method?: "GET" | "POST"; body?: string; headers?: Record<string, string>; timeoutMs?: number };
export type Reply = { status: number; headers: Record<string, string>; body: string; bytes: number };
export type Transport = (url: string, ask: Ask) => Promise<Reply>;

/** LinkedIn, Indeed, StepStone and Xing are never read, under any of their country addresses. */
export function isBlocked(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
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
};
const DEFAULT_SPACING = 200;

export const provider = (url: string) => {
  const parts = new URL(url).hostname.split(".");
  // "service.gov.uk" and "taiwanjobs.gov.tw" are each their own provider, not all of a government.
  const short = parts.at(-2) === "gov" || parts.at(-2) === "co" || parts.at(-2) === "com";
  const name = parts.slice(short ? -3 : -2).join(".");
  return name.endsWith(".gov.tw") ? "gov.tw" : name;
};

export const httpsTransport: Transport = (url, ask) =>
  new Promise((resolve, reject) => {
    const follow = (address: string, hops: number) => {
      if (isBlocked(address)) return reject(new BlockedError(address));
      const call = request(address, {
        method: ask.method ?? "GET",
        headers: { "user-agent": "plyst/0.1 (desktop job search)", "accept-encoding": "gzip, deflate, br", ...ask.headers },
        signal: AbortSignal.timeout(ask.timeoutMs ?? 30_000),
      }, (answer) => {
        const { statusCode = 0, headers } = answer;
        if (statusCode >= 300 && statusCode < 400 && headers.location && !ask.body) {
          answer.resume();
          const next = new URL(headers.location, address);
          if (hops >= 5 || next.protocol !== "https:") return reject(new Error("The source sent plyst in circles."));
          return follow(next.href, hops + 1);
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
            if (encoding === "gzip") raw = gunzipSync(raw);
            else if (encoding === "br") raw = brotliDecompressSync(raw);
            else if (encoding === "deflate") raw = inflateSync(raw);
            resolve({ status: statusCode, headers: headers as Record<string, string>, body: raw.toString("utf8"), bytes: size });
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

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class Net {
  bytes = 0;
  requests = 0;
  #transport: Transport;
  #next = new Map<string, number>();
  #pause: (ms: number) => Promise<unknown>;

  constructor(transport: Transport = httpsTransport, pause: (ms: number) => Promise<unknown> = wait) {
    this.#transport = transport;
    this.#pause = pause;
  }

  async get(url: string, ask: Ask = {}): Promise<Reply> {
    if (isBlocked(url)) throw new BlockedError(url);
    for (let attempt = 0; ; attempt++) {
      await this.#turn(provider(url));
      this.requests++;
      const reply = await this.#transport(url, ask);
      this.bytes += reply.bytes;
      if (reply.status !== 429 || attempt > 0) return reply;
      const after = Number(reply.headers["retry-after"]);
      await this.#pause(Math.min(after > 0 ? after * 1000 : 10_000, 60_000));
    }
  }

  async #turn(who: string): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.#next.get(who) ?? 0);
    this.#next.set(who, at + (SPACING[who] ?? DEFAULT_SPACING));
    if (at > now) await this.#pause(at - now);
  }
}
