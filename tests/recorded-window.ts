// Stands in for the job sources in the built window: each answers what it really answered once.
import type { ElectronApplication } from "playwright-core";
import { fixture } from "./recorded.ts";

// What the sources really answered once. The repository lists one employer, for on-site jobs in the
// United States, by its line in data/countries/US.txt; remote searches ask only the followed ones and
// the public services.
const ANSWERS: [string, string][] = [
  ["raw.githubusercontent.com/inam101001/plyst/main/data/index.txt", "countries/US\n"],
  ["raw.githubusercontent.com/inam101001/plyst/main/data/countries/US.txt", "lever\tpalantir\tUS\tPalantir Technologies\n"],
  ["api.lever.co/v0/postings/palantir", fixture("lever.json")],
  // Before the board's list, which its address also lies under: one job's own words.
  ["boards-api.greenhouse.io/v1/boards/gitlab/jobs/8985068002", JSON.stringify({ content: "&lt;p&gt;Sell to the public sector in the Netherlands.&lt;/p&gt;" })],
  ["boards-api.greenhouse.io/v1/boards/gitlab/", fixture("greenhouse.json")],
  // A German employer's feed with two of its ads: one that needs German and one that does not.
  ["1komma5grad.jobs.personio.de/xml", fixture("personio-de.xml")],
  ["jobs.personio.de/xml", fixture("personio.xml")],
  ["himalayas.app", fixture("himalayas.json")],
  ["chery.zhiye.com/api/Jobad/GetJobAdPageList", fixture("beisen.json")],
  ["stellenonline.de/mcp", fixture("stellenonline.txt")],
];

/** How sources answer: `down` with 503, `busy` asking to be left for ten minutes, `slow` after two seconds. */
export type Sources = { down?: string[]; busy?: string[]; slow?: string[] };

export async function answerFromRecordings(app: ElectronApplication, sources: Sources = {}): Promise<void> {
  await app.evaluate((_electron, { answers, down, busy, slow }) => {
    const load = process.getBuiltinModule;
    const { EventEmitter } = load("node:events");
    const { Readable } = load("node:stream");
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    Object.assign(load("node:https"), {
      request: (address: string, _options: unknown, answer: (reply: unknown) => void) => {
        asked.push(address);
        const body = answers.find(([part]) => address.includes(part))?.[1];
        const is = (parts: string[]) => parts.some((part) => address.includes(part));
        const status = is(down) ? 503 : is(busy) ? 429 : body === undefined ? 404 : 200;
        const headers = status === 429 ? { "retry-after": "600" } : {};
        const reply = () => answer(Object.assign(Readable.from([Buffer.from((status === 200 && body) || "")]), { statusCode: status, headers }));
        return Object.assign(new EventEmitter(), { end: () => setTimeout(reply, is(slow) ? 2_000 : 0) });
      },
    });
    load("node:module").syncBuiltinESMExports();
  }, { answers: ANSWERS, down: [], busy: [], slow: [], ...sources });
}

/** Every address the window's process has asked for since the recordings took over. */
export const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
