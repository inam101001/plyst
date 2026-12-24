// Stands in for a company's program. It prints what a test scripted and notes how it was started.
// Run as: node stand-in.ts <folder> <the program's own arguments>
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [folder, ...args] = process.argv.slice(2);
type Reply = { when: string; stdout?: string; stderr?: string; code?: number; hang?: boolean };
const script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8")) as Reply[];

let stdin = "";
if (!process.stdin.isTTY) for await (const chunk of process.stdin) stdin += chunk;
appendFileSync(join(folder, "calls.jsonl"), `${JSON.stringify({ args, stdin, env: process.env })}\n`);

const reply = script.find((entry) => args.join(" ").includes(entry.when));
if (!reply) process.exit(64);
process.stdout.write(reply.stdout ?? "");
process.stderr.write(reply.stderr ?? "");
if (reply.hang) setInterval(() => {}, 1000);
else process.exitCode = reply.code ?? 0;
