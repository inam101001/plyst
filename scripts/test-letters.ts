// Has an AI write the CV and letter of each made-up person in tests/fixtures/writing/letters.ts, through
// plyst's own request, and puts every sentence beside the facts it names. Someone then reads each file
// and counts what the facts do not say; a release waits until that count is zero for Claude. A word for
// how well, such as skilled or proficient, a skill placed at a job, and a course, training or school level
// said to be completed count when no fact gives them. Saying that the person holds a degree, diploma or
// certificate a fact names does not count, unless the fact shows the studies still go on.
// It spends the plan of whoever runs it: one write per person and AI.
//   npx electron scripts/test-letters.ts --out <folder> --ai claude,google [--only 1,2]
// ChatGPT and Grok are the sign-ins and keys plyst keeps in --user-data-dir. Claude is the one in plyst's own
// Claude Code folder, or a key kept there too. Google and Grok Build are the company's program on this computer.
import { app, net, safeStorage, shell } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AiHost } from "../src/ai/host.ts";
import { AIS } from "../src/ai/types.ts";
import { readCities, whereIs } from "../src/jobs/places.ts";
import { guessLanguage } from "../src/shared/document-words.ts";
import { values } from "../src/shared/facts.ts";
import { fresh, problem, sentencesOf } from "../src/shared/writing.ts";
import { writeJob, written } from "../src/writing/request.ts";
import { letters } from "../tests/fixtures/writing/letters.ts";
import type { Fact, FactType, Values } from "../src/shared/facts.ts";

const { values: given } = parseArgs({ options: { out: { type: "string" }, ai: { type: "string" }, only: { type: "string" } }, strict: false });
const out = resolve(String(given.out ?? "test-letters"));
const asked = String(given.ai ?? "").split(",");
const only = given.only ? String(given.only).split(",").map(Number) : null;

function factsOf(person: (typeof letters)[number]): Fact[] {
  const facts: Fact[] = [];
  const add = (type: FactType, parts: Partial<Values>) =>
    facts.push({ id: `${facts.length}`, type, ...values(type, parts)!, source: "hand", file: "", quote: "", at: "" });
  add("name", { text: person.name });
  for (const [title, organisation, from, to, duties] of person.jobs) {
    add("job", { title, organisation, from, to });
    for (const text of duties) add("duty", { text, organisation });
  }
  add("education", { title: person.education[0], organisation: person.education[1] });
  for (const text of person.skills) add("skill", { text });
  for (const [text, level] of person.languages) add("language", { text, level });
  return facts;
}

// Electron is ready only after this file has been read, so nothing here may wait for it at the top.
void app.whenReady().then(async () => {
  const host = new AiHost({
    folder: join(app.getPath("userData"), "ai"),
    env: process.env,
    cipher: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text: string) => safeStorage.encryptString(text),
      decrypt: (data: Buffer) => safeStorage.decryptString(data),
    },
    open: (url: string) => void shell.openExternal(url),
    online: () => net.isOnline(),
    records: null,
  });
  const cities = readCities(readFileSync(join(import.meta.dirname, "..", "data", "places.txt"), "utf8"));
  mkdirSync(out, { recursive: true });

  for (const ai of AIS.filter((one) => asked.includes(one))) {
    // plyst asks a person before a company gets their CV. These people are made up.
    host.agree(ai);
    for (const [at, person] of letters.entries()) {
      if (only && !only.includes(at + 1)) continue;
      const facts = factsOf(person);
      const job = { ...person.ad, ad: person.ad.text };
      const { countries } = whereIs(job.place, cities);
      const draft = fresh(facts, job, guessLanguage(job.ad), countries.length === 1 ? countries[0]! : "");
      const answered = await host.run(writeJob({ facts, job, draft, ui: "en", rules: [] }), ai);
      const file = join(out, `${ai}-${String(at + 1).padStart(2, "0")}.json`);
      if (!answered.ok) {
        writeFileSync(file, JSON.stringify({ trouble: answered.trouble }, null, 2));
        console.log(ai, at + 1, "failed:", answered.trouble);
        // A spent or signed-out plan fails every later write too.
        if (answered.trouble === "limit" || answered.trouble === "signed-out") break;
        continue;
      }
      const made = written(answered.data, { facts, job, draft, ai });
      const read = [...sentencesOf(made, "cv"), ...sentencesOf(made, "letter")]
        .filter((one) => one.by === "ai")
        .map((one) => ({
          sentence: one.text,
          facts: one.facts.map((id) => Object.values(facts.find((fact) => fact.id === id) ?? {}).slice(1, 9).filter(Boolean).join(" | ")),
          unfinished: problem(made, one, facts),
        }));
      writeFileSync(file, JSON.stringify({
        person: person.name, ad: person.ad, allFacts: facts.map((fact) => [fact.type, fact.title, fact.organisation, fact.text, fact.level, fact.from, fact.to].filter(Boolean).join(" | ")),
        sentences: read, subject: made.letter.subject, greeting: made.letter.greeting, closing: made.letter.closing,
        headings: made.headings, wording: made.wording, askedOfPerson: made.missing.map((one) => one.term), questions: made.questions,
      }, null, 2));
      console.log(ai, at + 1, "written,", read.length, "sentences,", read.filter((one) => one.unfinished).length, "unfinished");
    }
  }
  app.quit();
});
