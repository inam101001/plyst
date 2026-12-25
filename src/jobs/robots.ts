// A job page is read only where its host's robots file lets a program in (RFC 9309).
import { FeedError } from "./feed.ts";
import type { Ask, Net, Reply } from "./net.ts";

export const DISALLOWED = "does not let programs read this page";

type Rules = { allows: (path: string) => boolean; delayMs: number };

export function robots(file: string): Rules {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[]; delay: number };
  const groups: Group[] = [];
  let naming = false;
  for (const line of file.split(/\r?\n/)) {
    const found = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line);
    if (!found) continue;
    const key = found[1]!.toLowerCase();
    const value = found[2]!.trim();
    if (key === "user-agent") {
      // Several names one after another share the rules that follow them.
      if (!naming) groups.push({ agents: [], rules: [], delay: 0 });
      groups.at(-1)!.agents.push(value.toLowerCase());
      naming = true;
      continue;
    }
    const group = groups.at(-1);
    if (!group) continue;
    if (key === "allow" || key === "disallow") {
      naming = false;
      // An empty "Disallow" forbids nothing.
      if (value) group.rules.push({ allow: key === "allow", path: value });
    } else if (key === "crawl-delay") {
      naming = false;
      group.delay = Number(value) || 0;
    }
  }
  const own = groups.filter((group) => group.agents.includes("plyst"));
  const used = own.length ? own : groups.filter((group) => group.agents.includes("*"));
  const rules = used.flatMap((group) => group.rules).map((rule) => {
    const end = rule.path.endsWith("$");
    const parts = (end ? rule.path.slice(0, -1) : rule.path).split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
    return { ...rule, matches: new RegExp(`^${parts.join(".*")}${end ? "$" : ""}`) };
  });
  return {
    // The longest rule that matches decides, and "Allow" wins a tie.
    allows: (path) => rules.filter((rule) => rule.matches.test(path))
      .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0]?.allow ?? true,
    delayMs: Math.min(Math.max(0, ...used.map((group) => group.delay)), 60) * 1000,
  };
}

const DAY = 24 * 60 * 60_000;
const known = new WeakMap<Net, Map<string, { at: number; rules: Promise<Rules> }>>();

async function rulesOf(net: Net, origin: string): Promise<Rules> {
  const reply = await net.get(`${origin}/robots.txt`);
  // No robots file forbids nothing; one that cannot be had now forbids everything until it can.
  if (reply.status >= 400 && reply.status < 500 && reply.status !== 429) return robots("");
  if (reply.status !== 200) throw new FeedError(reply.status);
  return robots(reply.body);
}

/** Asks for a page once its host's robots file has been read and allows it. */
export async function allowed(net: Net, url: string, ask?: Ask): Promise<Reply> {
  const { origin, pathname, search } = new URL(url);
  let hosts = known.get(net);
  if (!hosts) known.set(net, (hosts = new Map()));
  let held = hosts.get(origin);
  if (!held || Date.now() - held.at > DAY) {
    held = { at: Date.now(), rules: rulesOf(net, origin) };
    hosts.set(origin, held);
    // A failure is not remembered, so the next request to this host asks again.
    held.rules.catch(() => hosts.delete(origin));
  }
  const rules = await held.rules;
  if (!rules.allows(pathname + search)) throw new FeedError(403, DISALLOWED);
  if (rules.delayMs) net.slow(url, rules.delayMs);
  return net.get(url, ask);
}
