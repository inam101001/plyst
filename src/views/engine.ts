// Runs a view's code in QuickJS, a second JavaScript engine compiled to WebAssembly. Inside it there
// is no network, file, process, timer or window: only the language itself and the input handed in.
// Every run starts a new one, so no view can leave anything for another.
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import { newQuickJSWASMModuleFromVariant, newVariant, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";

export type Ran = { ok: true; value: unknown } | { ok: false; why: "broke" | "slow" };

// In pages of 64 KiB: what the engine starts with, and all it can ever have. QuickJS's own memory limit
// does not count what it allocates when built this way, so the engine's memory itself is capped.
const PAGES = { initial: 256, maximum: 1024 };
const STACK = 512 * 1024;
const MOST_OUT = 200_000;

/** `ready` is called once the engine stands, and the view's own time starts. */
export async function run(code: string, input: unknown, ms: number, ready: () => void): Promise<Ran> {
  const quickjs = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory: new WebAssembly.Memory(PAGES) }));
  const runtime = quickjs.newRuntime();
  runtime.setMaxStackSize(STACK);
  ready();
  const late = shouldInterruptAfterDeadline(Date.now() + ms);
  let slow = false;
  runtime.setInterruptHandler((inside) => (slow ||= Boolean(late(inside))));
  const context = runtime.newContext();
  // Nothing is disposed: the thread this runs in ends right after, and after running out of memory
  // disposing can abort the engine.
  const result = context.evalCode(`"use strict";\n${code}\n;JSON.stringify(view(JSON.parse(${JSON.stringify(JSON.stringify(input))})))`);
  if (result.error) return { ok: false, why: slow ? "slow" : "broke" };
  if (context.typeof(result.value) !== "string") return { ok: false, why: "broke" };
  const out = context.getString(result.value);
  return out.length > MOST_OUT ? { ok: false, why: "broke" } : { ok: true, value: JSON.parse(out) };
}
