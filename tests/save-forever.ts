// A second process that keeps saving, for the tests to kill or to back up beside.
import { writeSync } from "node:fs";
import { Session } from "../src/data/session.ts";
import { Store } from "../src/data/store.ts";

// With "backup", the first argument is a computer's data folder, and each save is backed up.
const [path, id, backup] = process.argv.slice(2);
const vault = { protect: () => "", reveal: () => Buffer.alloc(0) };
const session = backup ? new Session({ dataDir: path, computerName: "laptop", vault }) : null;
const store = session?.store ?? Store.open(path, "writer");
const words = () => String(store.get(id)?.fields.note ?? "").split(" ").filter(Boolean);
for (let typed = words().length + 1; ; typed++) {
  // One save per typed word, as the app saves a note.
  store.set(id, { note: Array.from({ length: typed }, (_, index) => `word${index + 1}`).join(" ") });
  session?.backupNow();
  writeSync(1, `${typed}\n`);
  if (typed % 5 === 0) store.add("interview", { title: `Interview ${typed}`, after: typed });
}
