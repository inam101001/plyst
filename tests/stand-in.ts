// Stands in for a company's program. It prints what a test scripted and notes how it was started.
// Run as: node stand-in.ts <folder> <the program's own arguments>
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [folder, ...args] = process.argv.slice(2);
type Reply = { when: string; stdout?: string; stderr?: string; code?: number; hang?: boolean };
const script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8")) as Reply[];
const reply = script.find((entry) => args.join(" ").includes(entry.when));
const record = (stdin: string) => appendFileSync(join(folder, "calls.jsonl"), `${JSON.stringify({ args, stdin, env: process.env })}\n`);

// The program prints its address before reading the code pasted into its stdin.
if (reply && args.join(" ").includes("auth login")) {
  process.stdout.write(reply.stdout ?? "");
  process.stderr.write(reply.stderr ?? "");
  let stdin = "";
  process.stdin.setEncoding("utf8").on("data", (chunk: string) => {
    stdin += chunk;
    if (!stdin.includes("\n")) return;
    record(stdin);
    process.stdin.destroy();
    process.exitCode = reply.code ?? 0;
  });
} else {
  let stdin = "";
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) stdin += chunk;
  record(stdin);
  if (!reply) process.exit(64);
  process.stdout.write(reply.stdout ?? "");
  process.stderr.write(reply.stderr ?? "");
  if (reply.hang) setInterval(() => {}, 1000);
  else process.exitCode = reply.code ?? 0;
}
