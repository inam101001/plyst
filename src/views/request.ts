// What plyst asks an AI for to get a view's code. It carries a description of the view and what the
// fields mean; plyst adds none of the person's data, which the code meets only inside the closed engine.
// The description comes from the AI that answered the message and has read the applications, so only
// its instruction keeps them out of it.
import type { Job } from "../ai/types.ts";
import { API, type Field, FIELDS, ROWS } from "../shared/views.ts";

const MEANS: Record<Field, string> = {
  company: "the employer's name",
  title: "the job title",
  place: "the place as written in the ad, may be empty",
  country: "the country's name, read from the place; empty where it is not clear",
  status: 'one of "not sent", "sent" (no answer yet), "replied", "turned down" (the employer said no), "not for me"',
  added: "the day it was saved",
  sent: "the day the application went out, or empty",
  followedUp: "the day the person wrote again, or empty",
  replied: "the day the employer replied, or empty",
  closes: "the closing day of the ad, or empty",
  interviews: "a list of the days of interviews",
};

const INSTRUCTIONS = [
  "You write one small view for plyst, an app that helps one person with their job search. You get what they asked for, the fields a view can read and the person's language.",
  "Give `name`: at most 30 characters, in {language}. Give `reads`: the fields your code reads, and no others. Give `code`.",
  "`code` is plain JavaScript that defines `function view(input)`. `input.today` is today as YYYY-MM-DD. `input.rows` is one object for each application, holding only the fields you named in `reads`. Days are YYYY-MM-DD or empty. There may be no rows.",
  // The status says "not for me" for every application the person closed, whatever had happened to it.
  'An application was sent when `sent` is not empty. An employer has answered when `replied` is not empty or the status is "turned down". Do not tell either from the other statuses.',
  "`view` returns {blocks: [...]}, at most 40 blocks, each one of:",
  '{type:"heading", text}; {type:"text", text}; {type:"numbers", items:[{label, value}]} with at most 12; {type:"bars", items:[{label, value: a number of 0 or more}]}; {type:"table", columns:[text, at most 8], rows:[[cell]]}; {type:"list", items:[cell]}.',
  `Bars, table rows and a list hold at most ${ROWS} items each; where there is more, group it or show the newest.`,
  'A cell is text, a number or {day: "YYYY-MM-DD"}. Give days and numbers that way: plyst writes them in the person\'s format.',
  "The code runs with no network, files, window, timers, imports or Intl. plyst draws the blocks and chooses the colours; give no HTML.",
  "Write every word the person reads in {language}, plain and short.",
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "reads", "code"],
  properties: {
    name: { type: "string" },
    reads: { type: "array", items: { type: "string", enum: [...FIELDS] } },
    code: { type: "string" },
  },
};

export type Built = { name: string; reads: Field[]; code: string; api: number };

export function buildJob(asked: string, language: string): Job {
  return {
    kind: "write",
    system: INSTRUCTIONS.replaceAll("{language}", language),
    input: JSON.stringify({ request: asked, fields: MEANS, language }),
    schema: SCHEMA,
  };
}

/** The AI's answer, already checked against the schema; null where it is empty or too large. */
export function built(data: unknown): Built | null {
  const answer = data as { name: string; reads: Field[]; code: string };
  const name = answer.name.trim().slice(0, 40);
  if (!name || !answer.code.trim() || answer.code.length > 20_000) return null;
  return { name, reads: FIELDS.filter((field) => answer.reads.includes(field)), code: answer.code, api: API };
}
