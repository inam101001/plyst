// A second process that keeps saving, for the tests to kill or to back up beside.
import { writeSync } from "node:fs";
import { Store } from "../src/data/store.ts";

const [path, id] = process.argv.slice(2);
const store = Store.open(path, "writer");
const words = () => String(store.get(id)?.fields.note ?? "").split(" ").filter(Boolean);
for (let typed = words().length + 1; ; typed++) {
  // One save per typed word, as the app saves a note.
  store.set(id, { note: Array.from({ length: typed }, (_, index) => `word${index + 1}`).join(" ") });
  writeSync(1, `${typed}\n`);
  if (typed % 5 === 0) store.add("interview", { title: `Interview ${typed}`, after: typed });
}
