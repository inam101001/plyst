// Intent (the ask for job sources): files for all countries sit in the public repository, none for
// China, so that any choice works; career-ops, one of the lists they start from, is credited.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isSampleBoard, readEmployers } from "../src/jobs/files.ts";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const made = ["countries", "remote"].flatMap((folder) => readdirSync(join(root, "data", folder)).map((file) => `${folder}/${file.replace(/\.txt$/, "")}`));

test("every country file holds only employers of the systems plyst reads", () => {
  for (const file of made) assert.ok(readEmployers(read(`data/${file}.txt`)).length > 0, file);
});

test("no file names an embedded page or a trial board as an employer", () => {
  const boards = made.flatMap((file) => readEmployers(read(`data/${file}.txt`)));
  assert.deepEqual(boards.filter((one) => one.slug === "embed" || isSampleBoard(one.system, one.slug)).map((one) => one.slug), []);
});

// Intent, from the ask to correct the listed address of Philips and of others that led to one region's
// site: on 31 December 2026 Philips had 22 jobs in Germany and Mars 34, none of them on those sites.
test("an employer with a site for each region is listed with the one that holds all its jobs", () => {
  const boards = made.flatMap((file) => readEmployers(read(`data/${file}.txt`)));
  for (const host of ["careers.mars.com", "jobs.bmo.com", "www.careers.philips.com", "www.jobs-ups.com", "www.vcacareers.com"]) {
    assert.deepEqual([...new Set(boards.filter((one) => one.slug.startsWith(host)).map((one) => one.slug))], [`${host}%2Fglobal%2Fen`]);
  }
  const germany = readEmployers(read("data/countries/DE.txt")).map((one) => one.name);
  assert.deepEqual(["Mars", "Philips", "UPS"].filter((name) => !germany.includes(name)), []);
});

test("the index names exactly the files there are, and none is for China", () => {
  assert.deepEqual(read("data/index.txt").split("\n").filter(Boolean).sort(), [...made].sort());
  assert.deepEqual(made.filter((file) => file.endsWith("/CN")), []);
  for (const country of ["DE", "IN", "BR", "KE", "US"]) assert.ok(made.includes(`countries/${country}`), country);
});

test("the notice names the lists the files are made from", () => {
  const notice = read("NOTICE");
  assert.match(notice, /ats-scrapers/);
  assert.match(notice, /Santiago Fernández de Valderrama/);
});
