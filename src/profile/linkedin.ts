// LinkedIn's own data export: a ZIP of CSV files. Its columns are read by their names, so a column
// that is missing leaves that part of the fact empty.
import { type FactType, type Part, values, type Values } from "../shared/facts.ts";
import { unzip } from "./zip.ts";

export function csv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') cell += body[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1)!.push(cell);
      cell = "";
      if (c === "\n") rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell);
  const [head = [], ...rest] = rows;
  return rest.filter((row) => row.some(Boolean)).map((row) => Object.fromEntries(head.map((name, i) => [name.trim(), row[i] ?? ""])));
}

type Found = Values & { type: FactType; quote: string };
type Row = Record<string, string>;
type Read = (row: Row) => [FactType, Partial<Record<Part, string>>][];

const one = (type: FactType, column: string): Read => (row) => [[type, { text: row[column] }]];

const FILES: Record<string, Read> = {
  "Profile.csv": (row) => [
    ["name", { text: [row["First Name"], row["Last Name"]].filter(Boolean).join(" ") }],
    ["headline", { text: row.Headline }],
    ["summary", { text: row.Summary }],
    ["address", { text: row["Geo Location"] }],
  ],
  "Email Addresses.csv": one("email", "Email Address"),
  "PhoneNumbers.csv": one("phone", "Number"),
  "Positions.csv": (row) => [
    ["job", { title: row.Title, organisation: row["Company Name"], place: row.Location, from: row["Started On"], to: row["Finished On"] }],
    ...(row.Description ?? "").split(/\n|(?=\u2022)/).map((text): [FactType, Partial<Record<Part, string>>] =>
      ["duty", { text: text.replace(/^[\s\u2022*-]+/, ""), organisation: row["Company Name"] }]),
  ],
  "Education.csv": (row) => [["education", { title: row["Degree Name"], organisation: row["School Name"], from: row["Start Date"], to: row["End Date"] }]],
  "Skills.csv": one("skill", "Name"),
  "Languages.csv": (row) => [["language", { text: row.Name, level: row.Proficiency }]],
  "Certifications.csv": (row) => [["certificate", { title: row.Name, organisation: row.Authority, from: row["Started On"] }]],
};

/** Throws when the ZIP holds none of the files above. */
export function linkedinFacts(bytes: Buffer): Found[] {
  const files = unzip(bytes);
  const found: Found[] = [];
  let read = 0;
  for (const [wanted, rows] of Object.entries(FILES)) {
    const name = [...files.keys()].find((file) => file === wanted || file.endsWith(`/${wanted}`));
    if (!name) continue;
    read++;
    for (const row of csv(files.get(name)!().toString("utf8"))) {
      for (const [type, parts] of rows(row)) {
        const value = values(type, parts);
        if (value) found.push({ type, ...value, quote: "" });
      }
    }
  }
  if (!read) throw new Error("Not a LinkedIn export");
  return found;
}

export type Connection = { name: string; company: string; role: string; reach: string; link: string; connected: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "12 Jan 2024", as the file writes a day, or "" for anything else. */
function dayOf(value: string): string {
  const [, day, name, year] = /^(\d{1,2}) (\p{L}{3}) (\d{4})$/u.exec(value.trim()) ?? [];
  const month = MONTHS.indexOf(name?.toLowerCase() ?? "") + 1;
  return month ? `${year}-${String(month).padStart(2, "0")}-${day!.padStart(2, "0")}` : "";
}

/**
 * The connections of an export, from the ZIP or the CSV file alone. Since 20 December 2026 LinkedIn
 * leaves out the email, employer and title; an older file still holds them. Throws without the list.
 */
export function linkedinPeople(bytes: Buffer, alone = false): Connection[] {
  let body: string;
  if (alone) body = bytes.toString("utf8");
  else {
    const files = unzip(bytes);
    const name = [...files.keys()].find((file) => file === "Connections.csv" || file.endsWith("/Connections.csv"));
    if (!name) throw new Error("No connections in this export");
    body = files.get(name)!().toString("utf8");
  }
  // Notes to the reader stand above the column names.
  const head = body.search(/^\uFEFF?"?First Name"?,/m);
  if (head < 0) throw new Error("No connections in this file");
  return csv(body.slice(head)).map((row) => ({
    name: [row["First Name"], row["Last Name"]].map((part) => part?.trim()).filter(Boolean).join(" "),
    company: row.Company?.trim() ?? "",
    role: row.Position?.trim() ?? "",
    reach: row["Email Address"]?.trim() ?? "",
    link: row.URL?.trim() ?? "",
    connected: dayOf(row["Connected On"] ?? ""),
  })).filter((one) => one.name);
}
