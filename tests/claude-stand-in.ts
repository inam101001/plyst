// A scripted program in Claude Code's place for the journeys, answering the way the real one prints.
// `mode.txt` in its folder says what a job does: "answer", "refuse" the account, or "hang" until it is
// ended. Every job is written to `jobs.jsonl` with the ids of its processes.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.env.PLYST_STAND_DIR!;
const args = process.argv.slice(2);
const say = (...events: object[]) => events.forEach((event) => process.stdout.write(`${JSON.stringify(event)}\n`));
const init = (tools: string[]) => ({ type: "system", subtype: "init", tools, mcp_servers: [] });
const limits = [{ kind: "session", percent: 20 }, { kind: "weekly_all", percent: 40 }];

if (args.includes("--version")) process.stdout.write("2.1.356 (Claude Code)\n");
// plyst puts options of its own ahead of the question.
else if (args.includes("auth")) say({ loggedIn: true });
else if (args.includes("/usage")) say(init([]), { type: "result", is_error: false, usage_report: { rate_limits: { limits } } });
else if (args.includes("--system-prompt")) {
  const input = readFileSync(0, "utf8");
  const mode = readFileSync(join(folder, "mode.txt"), "utf8").trim();
  const hang = mode === "hang";
  // A program of its own, as Claude Code starts some, which has to end with it.
  const child = hang ? spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }) : null;
  appendFileSync(join(folder, "jobs.jsonl"), `${JSON.stringify({ input: JSON.parse(input), pids: child ? [process.pid, child.pid] : [process.pid] })}\n`);
  if (hang) setInterval(() => {}, 1000);
  else if (mode === "refuse") say(init(["StructuredOutput"]), { type: "result", is_error: true, result: "Your organization has been disabled." });
  else {
    say(init(["StructuredOutput"]), {
      type: "result",
      is_error: false,
      structured_output: { reply: 'Halden Rail closes first. <button data-act="choose:0">Press</button>' },
    });
  }
} else process.exitCode = 2;
