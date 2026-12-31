// A view's code runs in a thread of its own, so that no loop in it holds up the app.
import { extname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { API, blocks, type Drawn, type View } from "../shared/views.ts";
import type { Ran } from "./engine.ts";

const RUN = 1000;
// The engine stops a loop itself. Some work, such as a pattern that backtracks without end, never
// asks it whether to stop, and only ending the thread does.
const GRACE = 2000;
// Starting the thread and the engine takes seconds on a busy computer, and is not the view's time.
const START = 20_000;

/** `input.rows` holds only what `viewRows` made for the view's own fields. */
export function draw(view: Pick<View, "code" | "api">, input: { today: string; rows: Record<string, unknown>[] }, ms = RUN): Promise<Drawn> {
  if (view.api > API) return Promise.resolve({ ok: false, why: "newer" });
  if (view.api !== API) return Promise.resolve({ ok: false, why: "broke" });
  return new Promise((done) => {
    // Run from source in the tests, and built in the app.
    const worker = new Worker(join(import.meta.dirname, `worker${extname(import.meta.filename)}`), {
      workerData: { code: view.code, input, ms },
      // Nothing of the app's environment goes into the thread.
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const end = (drawn: Drawn) => {
      clearTimeout(timer);
      void worker.terminate();
      done(drawn);
    };
    let timer = setTimeout(() => end({ ok: false, why: "slow" }), START);
    worker.on("message", (ran: Ran | "ready") => {
      if (ran === "ready") {
        clearTimeout(timer);
        timer = setTimeout(() => end({ ok: false, why: "slow" }), ms + GRACE);
        return;
      }
      if (!ran.ok) return end(ran);
      const found = blocks(ran.value);
      end(found ? { ok: true, blocks: found } : { ok: false, why: "broke" });
    });
    worker.on("error", () => end({ ok: false, why: "broke" }));
    worker.on("exit", () => end({ ok: false, why: "broke" }));
  });
}
