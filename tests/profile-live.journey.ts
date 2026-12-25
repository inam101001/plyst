// Reads the four invented CVs with a real Claude, through the Claude Code signed in on this computer.
// It spends a little of that plan, four requests a run, so no script runs it: start it by hand with
// `node --test tests/profile-live.journey.ts` after `npm run build`.
// Intent, from the ask for the profile: "CVs in English, German, Arabic and Japanese give correct
// facts, and a missing one stays empty". PLYST_SHOTS names a folder to keep pictures and the facts in.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import electron from "electron";
import { _electron } from "playwright-core";
import { en } from "../src/shared/i18n/en.ts";
import { type Proposal } from "../src/shared/facts.ts";
import { folders, keep, shot, started } from "./journey-app.ts";

type Expected = {
  /** Each row is a fact the CV states: its type, and words that must stand in it. */
  has: [type: string, ...words: string[]][];
  /** Types the CV states nothing of. */
  none: string[];
  /** Languages the CV names without saying how well. */
  unrated: string[];
  /** Misspellings the file's own text holds, which no fact and no quote may repeat. */
  misread?: string[];
};

const CVS: Record<string, Expected> = {
  "cv-en.docx": {
    has: [["name", "Maya Okafor"], ["email", "maya.okafor@example.org"], ["phone", "+44 20 7946 0958"],
      ["job", "Senior Backend Developer", "Northgate Analytics", "April 2022"], ["job", "Software Developer", "Fernhill Retail", "September 2018", "March 2022"],
      ["education", "Computer Science", "University of Sheffield", "2015", "2018"], ["skill", "PostgreSQL"], ["language", "English"], ["language", "French"]],
    none: ["birth", "nationality", "certificate", "permit"],
    unrated: ["French"],
  },
  "cv-de.pdf": {
    has: [["name", "Jonas Brandt"], ["email", "jonas.brandt@example.org"], ["job", "Pflegefachmann", "Klinikum Waldblick", "03/2021"],
      ["job", "Gesundheits- und Krankenpfleger", "Seniorenzentrum Am Lindenhof", "08/2017", "02/2021"],
      ["education", "Pflegeschule Göttingen", "2014", "2017"], ["skill", "Wundmanagement"], ["language", "Englisch", "B1"], ["certificate", "Praxisanleiter", "2022"]],
    none: ["phone", "birth", "nationality", "permit"],
    unrated: [],
  },
  "cv-ar.pdf": {
    has: [["name", "ليلى حداد"], ["email", "layla.haddad@example.org"], ["job", "محاسبة أولى", "شركة النخيل للتجارة", "2021"],
      ["job", "محاسبة", "مؤسسة الواحة", "2017", "2020"], ["education", "جامعة اليرموك", "2013", "2017"], ["skill", "إكسل"], ["skill", "خدمة العملاء"],
      ["language", "العربية", "اللغة الأم"], ["language", "الإنجليزية"],
      ["headline", "محاسبة"], ["address", "عمّان، الأردن"], ["education", "بكالوريوس محاسبة"], ["skill", "ضريبة المبيعات"],
      ["duty", "إعداد القوائم المالية الشهرية"], ["duty", "متابعة حسابات الموردين"]],
    none: ["phone", "birth", "nationality", "certificate", "permit"],
    unrated: ["الإنجليزية"],
    misread: ["العمالء"],
  },
  "cv-ja.pdf": {
    has: [["name", "佐藤 美咲"], ["email", "misaki.sato@example.org"], ["job", "ウェブデザイナー", "株式会社みなとデザイン", "2020年4月"],
      ["education", "神奈川工芸大学", "2016年4月", "2020年3月"], ["skill", "Figma"], ["language", "日本語", "母語"], ["language", "英語"], ["certificate", "色彩検定2級", "2019年"]],
    none: ["phone", "birth", "nationality", "permit"],
    unrated: ["英語"],
  },
};

// Compared letter for letter: plain() would accept a word whose letters are exchanged.
const written = (text: string) => text.normalize("NFC");
const whole = (fact: Proposal) => written([fact.text, fact.title, fact.organisation, fact.place, fact.from, fact.to, fact.level].join(" "));

for (const [file, expected] of Object.entries(CVS)) {
  test(`Claude reads ${file} without adding to it`, { timeout: 330_000 }, async () => {
    const profile = mkdtempSync(join(tmpdir(), "plyst-live-"));
    folders.push(profile);
    keep(profile, { language: "en" });
    mkdirSync(join(profile, "ai"));
    writeFileSync(join(profile, "ai", "ai.json"), JSON.stringify({ main: "claude", agreed: ["claude"], claudeVersion: null }));
    writeFileSync(join(profile, "profile.json"), JSON.stringify({ step: "cv", proposals: [] }));
    const app = await _electron.launch({ executablePath: electron as unknown as string, args: [".", `--user-data-dir=${profile}`] });
    try {
      const page = await started(app, () => app.firstWindow());
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      }, join(import.meta.dirname, "fixtures", "cv", file));
      await page.emulateMedia({ colorScheme: "dark" });
      await page.getByRole("button", { name: en["profile.chooseCv"], exact: true }).click();
      await page.getByRole("heading", { name: en["profile.factsTitle"], exact: true }).waitFor({ timeout: 300_000 });
      await shot(page, `live-${file}`);
      const facts = (JSON.parse(readFileSync(join(profile, "profile.json"), "utf8")) as { proposals: Proposal[] }).proposals;
      const seen = facts.map((fact) => JSON.stringify(Object.fromEntries(Object.entries(fact).filter(([name, value]) => value && name !== "id")))).join("\n");
      if (process.env.PLYST_SHOTS) writeFileSync(join(process.env.PLYST_SHOTS, `live-${file}.log`), `${seen}\n`);
      for (const [type, ...words] of expected.has) {
        assert.ok(facts.some((fact) => fact.type === type && words.every((word) => whole(fact).includes(written(word)))), `no ${type} with ${words.join(", ")} in:\n${seen}`);
      }
      for (const word of expected.misread ?? []) assert.ok(!facts.some((fact) => written(`${whole(fact)} ${fact.quote}`).includes(written(word))), `${word} is offered as the file holds it:\n${seen}`);
      for (const type of expected.none) assert.ok(!facts.some((fact) => fact.type === type), `a ${type} was made up:\n${seen}`);
      for (const language of expected.unrated) {
        assert.ok(facts.filter((fact) => fact.type === "language" && written(fact.text) === written(language)).every((fact) => !fact.level), `a level was made up for ${language}:\n${seen}`);
      }
    } finally {
      await app.close();
    }
  });
}
