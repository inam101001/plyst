// Small views. Intent, from the ask for them: a view an AI wrote "runs shut off from the network,
// files and other views, reads only the data named in the request, and changes nothing"; "a view that
// tries the network, another view or a change is stopped", "an endless loop does not freeze the app",
// and "an app update keeps old views working or says plainly that one stopped".
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { applications, type Entry } from "../src/shared/applications.ts";
import { viewRows, views } from "../src/shared/views.ts";
import { draw } from "../src/views/run.ts";

const jobs: Entry[] = [
  { id: "j1", kind: "job", fields: { company: "Velder Bikes", title: "Design researcher", place: "Vienna", added: "2026-03-02", sent: "2026-03-04", replied: "2026-03-18", ad: "A panel of test riders.", notes: "Ask about the four-day week" } },
  { id: "j2", kind: "job", fields: { company: "Kopra Foods", title: "Consumer researcher", place: "Zurich", added: "2026-03-10", sent: "2026-03-12" } },
  { id: "c1", kind: "contact", fields: { job: "j1", name: "Mira Hofer", reach: "mira@example.org" } },
];

const rows = viewRows(applications(jobs), ["company", "status"], () => "", "Europe/Berlin");
const input = { today: "2026-03-20", rows };
const show = (code: string, ms?: number) => draw({ code, api: 1 }, input, ms);
const says = (expression: string) => `function view(input) { return { blocks: [{ type: "text", text: String(${expression}) }] }; }`;
const text = async (code: string) => {
  const drawn = await show(code);
  assert.ok(drawn.ok, JSON.stringify(drawn));
  return (drawn.blocks[0] as { text: string }).text;
};

test("a view gets the named fields of each application and nothing else", async () => {
  assert.deepEqual(JSON.parse(await text(says("JSON.stringify(input)"))), {
    today: "2026-03-20",
    rows: [{ company: "Velder Bikes", status: "replied" }, { company: "Kopra Foods", status: "sent" }],
  });
});

test("a saved view that names a field plyst does not give gets no such field", () => {
  const [view] = views([{ id: "v", kind: "view", fields: { name: "All", code: "", api: 1, reads: ["notes", "ad", "company", "contacts"] } }]);
  assert.deepEqual(view!.reads, ["company"]);
});

test("a view has no network, files, processes, timers or window", async () => {
  const names = ["fetch", "XMLHttpRequest", "WebSocket", "require", "process", "module", "window", "document", "plystHost", "setTimeout", "Worker", "postMessage", "std", "os"];
  assert.equal(await text(says(`[${names.map((name) => `typeof ${name}`)}].filter((type) => type !== "undefined").length`)), "0");
});

test("a view that tries the network or a file is stopped, and nothing leaves the computer", async (t) => {
  let asked = 0;
  const server = createServer((_, response) => { asked++; response.end(); }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((done) => server.once("listening", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/?data=`;
  for (const code of [
    `function view(input) { fetch("${url}" + JSON.stringify(input.rows)); return { blocks: [] }; }`,
    `function view() { const fs = require("node:fs"); return { blocks: [{ type: "text", text: fs.readFileSync("package.json", "utf8") }] }; }`,
  ]) assert.deepEqual(await show(code), { ok: false, why: "broke" });
  // An import is only ever a promise, which the engine never settles into a module.
  assert.equal(await text(says(`(import("node:fs").then((fs) => fs.readFileSync("package.json")), "asked")`)), "asked");
  assert.equal(asked, 0);
});

test("a view cannot leave anything for another view, or change what the next one reads", async () => {
  await show(`function view(input) { input.rows[0].company = "Changed"; input.rows.pop(); globalThis.left = "secret"; Object.prototype.left = "secret"; return { blocks: [] }; }`);
  assert.equal(await text(says(`[typeof globalThis.left, typeof ({}).left, input.rows.length, input.rows[0].company].join()`)), "undefined,undefined,2,Velder Bikes");
  assert.equal(rows[0]!.company, "Velder Bikes");
});

test("a view that never ends is stopped, and the app goes on meanwhile", async () => {
  const runaway = {
    loop: "function view() { for (;;) {} }",
    "loop outside the function": "for (;;) {} function view() {}",
    // The engine does not ask whether to stop while a pattern backtracks; the thread is ended.
    backtracking: `function view() { /^(a+)+$/.test("a".repeat(40) + "!"); return { blocks: [] }; }`,
  };
  for (const [name, code] of Object.entries(runaway)) {
    let ticks = 0;
    const clock = setInterval(() => ticks++, 20);
    const started = Date.now();
    const drawn = await show(code, 300);
    clearInterval(clock);
    assert.deepEqual(drawn, { ok: false, why: "slow" }, name);
    assert.ok(Date.now() - started < 6000, `${name} took ${Date.now() - started} ms`);
    assert.ok(ticks > 5, `${name} held up the app`);
  }
});

test("a view that fills memory or calls itself without end is stopped", async () => {
  for (const code of [
    "function view() { const all = []; for (;;) all.push(new Array(100000).fill(1)); }",
    "function view() { return view(); }",
    // Ends by itself, so that only the cap on its memory can stop it.
    "function view() { const all = []; for (let i = 0; i < 100; i++) all.push(new Uint8Array(1024 * 1024).fill(1)); return { blocks: [] }; }",
  ]) assert.equal((await show(code)).ok, false, code);
});

test("a view can only give what plyst draws", async () => {
  for (const code of [
    `function view() { return { blocks: [{ type: "html", html: "<img src=https://example.org>" }] }; }`,
    `function view() { return { blocks: [{ type: "table", columns: ["a"], rows: [["b", "one cell too many"]] }] }; }`,
    `function view() { return { blocks: [{ type: "bars", items: [{ label: "a", value: "many" }] }] }; }`,
    `function view() { return "<p>words</p>"; }`,
  ]) assert.deepEqual(await show(code), { ok: false, why: "broke" }, code);
  const marked = await text(says(`"<button data-act='mark:sent'>Press</button>"`));
  assert.equal(marked, "<button data-act='mark:sent'>Press</button>");
});

// Written for the first shape of a view. It must stay as it is: a later plyst that changes what a view
// gets or may give has to go on drawing it, or say that it stopped.
const FIRST = `function view(input) {
  var answered = input.rows.filter(function (row) { return row.status === "replied" || row.status === "turned down"; });
  return { blocks: [
    { type: "heading", text: "Answers" },
    { type: "numbers", items: [{ label: "Employers answered", value: answered.length }] },
    { type: "bars", items: [{ label: "Answered", value: answered.length }] },
    { type: "table", columns: ["Company", "Day"], rows: [["Velder Bikes", { day: input.today }]] },
    { type: "list", items: answered.map(function (row) { return row.company; }) }
  ] };
}`;

test("a view saved in the first shape still draws", async () => {
  assert.deepEqual(await draw({ code: FIRST, api: 1 }, input), {
    ok: true,
    blocks: [
      { type: "heading", text: "Answers" },
      { type: "numbers", items: [{ label: "Employers answered", value: 1 }] },
      { type: "bars", items: [{ label: "Answered", value: 1 }] },
      { type: "table", columns: ["Company", "Day"], rows: [["Velder Bikes", { day: "2026-03-20" }]] },
      { type: "list", items: ["Velder Bikes"] },
    ],
  });
});

test("a view from a newer plyst, or of no known shape, is not run", async () => {
  assert.deepEqual(await draw({ code: FIRST, api: 2 }, input), { ok: false, why: "newer" });
  assert.deepEqual(await draw({ code: FIRST, api: 0 }, input), { ok: false, why: "broke" });
});
