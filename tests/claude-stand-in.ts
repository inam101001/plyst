// A scripted program in Claude Code's place for the journeys, answering the way the real one prints and,
// for a job, speaking to the Agent SDK over its input and output. `mode.txt` in its folder says what a
// job does: "answer", write a short "message" or one with a claim of its own ("invented"), answer and report the plan further "spent", answer once a file `go` is there ("held"),
// "refuse" the account, meet the plan's "limit", end as "offline", "hang" until it is ended, or start with
// an "unsafe" tool of its own and hang. "view" answers a message with a wish for a small view, and the job
// that writes it with `view.json`. Another job is answered with `answer.json` where that is there, and else
// with a reply for the AI view. Every job is written to `jobs.jsonl` with the ids of its processes. Who is
// signed in is not answered while a file `status-held` is there.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const folder = process.env.PLYST_STAND_DIR!;
const args = process.argv.slice(2);
const say = (...events: object[]) => events.forEach((event) => process.stdout.write(`${JSON.stringify(event)}\n`));
const init = (tools: string[]) => ({ type: "system", subtype: "init", tools, mcp_servers: [] });
const limits = [{ kind: "session", percent: 20 }, { kind: "weekly_all", percent: 40 }];

function job(input: string): void {
  const mode = readFileSync(join(folder, "mode.txt"), "utf8").trim();
  const hang = mode === "hang" || mode === "unsafe";
  // A program of its own, as Claude Code starts some, which has to end with it.
  const child = hang ? spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }) : null;
  // The AI view hands over JSON, a CV its own words.
  const given = input.startsWith("{") ? JSON.parse(input) : input;
  appendFileSync(join(folder, "jobs.jsonl"), `${JSON.stringify({ input: given, pids: child ? [process.pid, child.pid] : [process.pid] })}\n`);
  const writesView = typeof given === "object" && typeof given.request === "string";
  const answer = () => say(init(["StructuredOutput"]), {
    type: "result",
    subtype: "success",
    is_error: false,
    structured_output: writesView
      ? JSON.parse(readFileSync(join(folder, "view.json"), "utf8"))
      : existsSync(join(folder, "answer.json"))
        ? JSON.parse(readFileSync(join(folder, "answer.json"), "utf8"))
        : mode === "view"
          ? { reply: "Its card shows the view.", view: "Answers by country." }
          : { reply: 'Halden Rail closes first. <button data-act="choose:0">Press</button>', view: "" },
  });
  if (hang) {
    if (mode === "unsafe") say(init(["Bash"]));
    setInterval(() => {}, 1000);
  } else if (mode === "message" || mode === "invented") {
    // A short message that cites the person's first job, and in "invented" also claims what no fact holds.
    const given = JSON.parse(input) as { contact: { name: string }; facts: { id: string; type: string; title?: string; organisation?: string }[] };
    const held = given.facts.find((fact) => fact.type === "job")!;
    say(init(["StructuredOutput"]), {
      type: "result",
      subtype: "success",
      is_error: false,
      structured_output: {
        subject: "An introduction?",
        greeting: `Hello ${given.contact.name},`,
        sentences: [
          { text: `I was ${held.title} at ${held.organisation}.`, facts: [held.id], claims: [{ words: held.title, fact: held.id }] },
          ...(mode === "invented" ? [{ text: "I led a team there.", facts: [], claims: [{ words: "led a team", fact: "" }] }] : []),
          { text: "Could you introduce me?", facts: [], claims: [] },
        ],
        closing: "Thank you!",
      },
    });
  } else if (mode === "offline") process.stderr.write("getaddrinfo ENOTFOUND api.anthropic.com\n", () => process.exit(1));
  else if (mode === "held") {
    const wait = setInterval(() => {
      if (!existsSync(join(folder, "go"))) return;
      clearInterval(wait);
      answer();
    }, 50);
  } else if (mode === "spent") {
    const window = (utilization: number) => ({ utilization, resetsAt: 4_000_000_000 });
    say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: window(0.5), seven_day: window(0.7) } } });
    answer();
  } else if (mode === "refuse") say(init(["StructuredOutput"]), { type: "result", subtype: "success", is_error: true, result: "Your organization has been disabled." });
  else if (mode === "limit") {
    say(
      init(["StructuredOutput"]),
      { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 4_000_000_000 } },
      { type: "assistant", error: "rate_limit", message: { content: [] } },
      { type: "result", subtype: "success", is_error: true, result: "You've hit your limit." },
    );
  } else answer();
}

if (args.includes("--version")) process.stdout.write("2.1.356 (Claude Code)\n");
// plyst puts options of its own ahead of the question.
else if (args.includes("auth")) {
  const wait = setInterval(() => {
    if (existsSync(join(folder, "status-held"))) return;
    clearInterval(wait);
    say({ loggedIn: true });
  }, 50);
}
else if (args.includes("/usage")) say(init([]), { type: "result", subtype: "success", is_error: false, usage_report: { rate_limits: { limits } } });
else if (args.includes("--input-format")) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.type === "control_request") {
      say({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    } else if (message.type === "user") {
      const { content } = message.message;
      job(typeof content === "string" ? content : content[0].text);
    }
  });
} else process.exitCode = 2;
