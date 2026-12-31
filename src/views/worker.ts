import { parentPort, workerData } from "node:worker_threads";
import { run } from "./engine.ts";

const { code, input, ms } = workerData as { code: string; input: unknown; ms: number };
parentPort!.postMessage(await run(code, input, ms, () => parentPort!.postMessage("ready")));
