// Starts a company's own program as the person would, and stops it with everything it started.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";

export type Command = { file: string; args?: string[] };

export type Run = {
  code: number | null;
  stdout: string;
  stderr: string;
  /** The program is not there to start. */
  missing: boolean;
  timedOut: boolean;
  stopped: boolean;
};

export type RunOptions = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Return true to stop the program at once, for example when it starts with tools it must not have. */
  onLine?: (line: string) => boolean | void;
};

// Settings that another program left in the environment, and keys that would bill the person without
// their choosing it. The home folder and the folder that holds a program's sign-in stay.
const FOREIGN = /^(?!(CLAUDE_CONFIG_DIR|GROK_HOME)$)(ANTHROPIC|CLAUDE|AI_AGENT|OPENAI|XAI|GROK|GEMINI|GOOGLE_API|AGY|OTEL)/i;

export function programEnv(base: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(base).filter(([name]) => !FOREIGN.test(name))), ...extra };
}

export function kill(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") {
    // By its full path: the search path need not hold it, and a program of that name in the working folder
    // would be started first. Without it nothing is stopped and nothing says so.
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    spawnSync(taskkill, ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function start(command: Command, args: string[], options: Pick<RunOptions, "cwd" | "env">): ChildProcess {
  mkdirSync(options.cwd, { recursive: true });
  return spawn(command.file, [...(command.args ?? []), ...args], {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    // Its own group on macOS, so that stopping it reaches what it started.
    detached: process.platform !== "win32",
  });
}

export function run(command: Command, args: string[], options: RunOptions): Promise<Run> {
  return new Promise((done) => {
    let stdout = "";
    let stderr = "";
    let rest = "";
    let timedOut = false;
    let stopped = false;
    const child = start(command, args, options);
    const stop = () => {
      stopped = true;
      kill(child);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill(child);
    }, options.timeoutMs);
    options.signal?.addEventListener("abort", stop);
    const finish = (code: number | null, missing: boolean) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      done({ code, stdout, stderr, missing, timedOut, stopped });
    };
    child.stdout!.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
      if (!options.onLine) return;
      const lines = (rest + text).split("\n");
      rest = lines.pop()!;
      for (const line of lines) if (options.onLine(line) === true) stop();
    });
    child.stderr!.setEncoding("utf8").on("data", (text: string) => (stderr += text));
    child.on("error", (error: NodeJS.ErrnoException) => finish(null, error.code === "ENOENT"));
    child.on("close", (code) => finish(code, false));
    child.stdin!.on("error", () => {});
    child.stdin!.end(options.input ?? "");
    if (options.signal?.aborted) stop();
  });
}

export function jsonLines(text: string): Record<string, any>[] {
  const found: Record<string, any>[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*[[{]/.test(line)) continue;
    try {
      const value = JSON.parse(line);
      found.push(...(Array.isArray(value) ? value : [value]));
    } catch {
      // The half line of a stopped program says nothing.
    }
  }
  return found;
}

const NAMES = { claude: "claude", google: "agy", grok: "grok" } as const;

/** Looks on the search path and where each company's installer puts its program. */
export function locate(
  ai: keyof typeof NAMES,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): Command | null {
  const name = NAMES[ai];
  const file = platform === "win32" ? `${name}.exe` : name;
  const home = (platform === "win32" ? env.USERPROFILE : env.HOME) ?? "";
  const known = [
    join(home, ".local", "bin"),
    ...(ai === "google" && platform === "win32" ? [join(env.LOCALAPPDATA ?? "", "agy", "bin")] : []),
    ...(ai === "grok" ? [join(home, ".grok", "bin")] : []),
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : []),
  ];
  const path = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  for (const folder of [...path, ...known]) {
    if (exists(join(folder, file))) return { file: join(folder, file) };
    // npm on Windows puts a script here that cannot be started without a shell; the program lies behind it.
    if (platform === "win32" && ai === "claude" && exists(join(folder, "claude.cmd"))) {
      const behind = join(folder, "node_modules", "@anthropic-ai", "claude-code", "bin", file);
      if (exists(behind)) return { file: behind };
    }
  }
  return null;
}

/** Where a person gets each program. plyst opens the page and installs nothing itself. */
export const INSTALL_PAGE = {
  claude: "https://code.claude.com/docs/en/setup",
  google: "https://antigravity.google/download",
  grok: "https://docs.grok.com/build/overview",
} as const;
