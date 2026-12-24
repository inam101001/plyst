// The made-up job search that the approved drawings of both views show, on Tuesday 5 January.
import { addDays } from "../src/shared/format.ts";
import type { Model } from "../src/ui/model.ts";

export const SAMPLE_NOW = "2027-01-05T09:30:00";

/** A date this many days from that Tuesday. */
export const on = (days: number) => addDays({ year: 2027, month: 1, day: 5 }, days);

const found = [{ day: on(-1), label: "Found" }];
const later = (name: string, detail: string) => ({ state: "later" as const, name, detail });

export const sample: Model = {
  ai: { name: "Claude", limit: "12%" },
  canSearch: true,
  night: { read: 214, kept: 3 },
  jobs: [
    { id: "halden", name: "Halden Rail", initials: "HR", title: "Senior UX researcher", place: "Hamburg or remote", colour: 0, group: "needs",
      step: { label: "Decide", icon: "ask", minutes: 2 }, past: found, next: { day: on(3), icon: "flag", label: "Closes Fri" },
      why: "Halden Rail first: it closes on Friday.", met: [7, 8],
      steps: [{ state: "done", name: "Found", detail: "Last night" }, { state: "now", name: "Your decision", detail: "7 of 8 needs met" }, later("CV and letter", "Written after your yes"), later("Send", "By Friday 8 January")] },
    { id: "osterhaus", name: "Osterhaus Health", initials: "OH", title: "UX researcher", place: "Berlin", colour: 1, group: "needs",
      step: { label: "Thank Tomasz", icon: "mail", minutes: 1 }, past: [{ day: on(-15), label: "Replied" }, { day: on(-1), label: "First talk" }],
      next: { day: on(2), icon: "talk", label: "Thu 14:00, second round" }, why: "Osterhaus Health next: you spoke with Tomasz Berg yesterday.",
      steps: [{ state: "done", name: "First talk", detail: "Yesterday" }, { state: "now", name: "Thank you", detail: "1 minute" }, later("Second round", "Thursday 14:00")] },
    { id: "velder", name: "Velder Bikes", initials: "VB", title: "Design researcher", place: "Berlin", colour: 2, group: "needs",
      step: { label: "Decide", icon: "ask", minutes: 3 }, past: found, next: { day: on(12), icon: "flag", label: "Closes 17 Jan" }, met: [6, 7],
      steps: [{ state: "done", name: "Found", detail: "Last night" }, { state: "now", name: "Your decision", detail: "6 of 7 needs met" }] },
    { id: "tessel", name: "Tessel", initials: "TE", title: "Product researcher", place: "Remote, any country", colour: 3, group: "needs",
      step: { label: "Decide", icon: "ask", minutes: 2 }, past: found, next: { day: on(99), icon: "none", label: "No closing date" }, met: [5, 7],
      steps: [{ state: "done", name: "Found", detail: "Last night" }, { state: "now", name: "Your decision", detail: "5 of 7 needs met" }] },
    { id: "lindqvist", name: "Lindqvist Audio", initials: "LA", title: "UX researcher", place: "Remote", colour: 6, group: "waiting",
      sent: on(-12), next: { day: on(2), icon: "mail", label: "Write again" }, steps: [{ state: "done", name: "Sent", detail: "12 days ago" }, { state: "now", name: "Waiting", detail: "Write again" }] },
    { id: "kopra", name: "Kopra Foods", initials: "KF", title: "Consumer researcher", place: "Hamburg", colour: 5, group: "waiting",
      sent: on(-9), next: { day: on(6), icon: "mail", label: "Write again" }, steps: [{ state: "done", name: "Sent", detail: "9 days ago" }, { state: "now", name: "Waiting", detail: "Write again" }] },
    { id: "fernbach", name: "Fernbach Energy", initials: "FE", title: "UX researcher", place: "Leipzig", colour: 4, group: "waiting",
      sent: on(-6), next: { day: on(8), icon: "mail", label: "Write again" }, steps: [{ state: "done", name: "Sent", detail: "6 days ago" }, { state: "now", name: "Waiting", detail: "Write again" }] },
  ],
  cards: [
    { job: "halden", by: "search", title: "Write for Halden Rail? It closes on Friday.", pay: { from: 68000, to: 76000, currency: "EUR" },
      fits: [[true, "Rail or public transport", "You tested ticket machines"], [true, "Interview studies", "46 interviews at Tidewell"], [true, "German from B1", "You have B1"]],
      question: "Have you run a diary study?", answers: ["Yes, add it", "No"], actions: ["Write for it", "Not for me"] },
    { job: "osterhaus", by: "writer", title: "Thank Tomasz Berg for yesterday’s talk?", fits: [], actions: ["Thank Tomasz", "Not now"] },
    { job: "velder", by: "search", title: "Write for Velder Bikes? Their team works in English.", pay: { from: 58000, to: 64000, currency: "EUR" },
      fits: [[true, "Interview studies", "46 interviews at Tidewell"], [true, "Finding people to test", "A panel of 320 people at Tidewell"], [false, "Bike trade", "Not in your profile"]],
      actions: ["Write for it", "Not for me"] },
    { job: "tessel", by: "search", title: "Write for Tessel? You can work from any country.", pay: { from: 66000, to: 66000, currency: "EUR" },
      fits: [[true, "Research across countries", "Three countries at Tidewell"], [false, "Pricing studies", "Not in your profile"]],
      actions: ["Write for it", "Not for me"] },
  ],
  activity: [
    { age: "6h", text: "214 new ads read" }, { age: "6h", text: "Tessel found" }, { age: "6h", text: "Velder Bikes found" },
    { age: "6h", text: "Halden Rail found" }, { age: "6h", text: "3 kept for you" },
  ],
  helpers: [{ id: "search", live: true }, { id: "writer", live: false }, { id: "checker", live: false }, { id: "builder", live: false }],
  turn: { you: "Transport jobs, please. Three office days at most.", reply: "I read 214 new ads and kept 3. Halden Rail closes on Friday, so it comes first." },
};
