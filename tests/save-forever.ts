// A second process that keeps saving, for the tests to kill or to back up beside.
import { writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { Store } from "../src/data/store.ts";

const [path, id, burst] = process.argv.slice(2);
const store = Store.open(path, "writer");
const words = () => String(store.get(id)?.fields.note ?? "").split(" ").filter(Boolean);
let typed = words().length;
// One save per typed word, as the app saves a note.
const save = () => {
  typed++;
  store.set(id, { note: Array.from({ length: typed }, (_, index) => `word${index + 1}`).join(" ") });
  writeSync(1, `${typed}\n`);
  if (typed % 5 === 0) store.add("interview", { title: `Interview ${typed}`, after: typed });
};
// A test that writes to the data file itself asks for bursts: a writer that never pauses can keep
// it waiting for the write lock until it gives up.
if (burst) {
  writeSync(1, "ready\n");
  for await (const _ of createInterface({ input: process.stdin })) for (let n = 0; n < Number(burst); n++) save();
} else {
  for (;;) save();
}
