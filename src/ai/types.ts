export const AIS = ["claude", "chatgpt", "google", "grok"] as const;
export type AiId = (typeof AIS)[number];

export const COMPANY: Record<AiId, string> = { claude: "Anthropic", chatgpt: "OpenAI", google: "Google", grok: "xAI" };

/** Why a job or a sign-in did not work. Each has its own words on screen. */
export type Trouble =
  | "not-installed"
  | "signed-out"
  | "limit"
  | "offline"
  | "refused"
  | "no-answer"
  | "busy"
  | "bad-answer"
  | "needs-update"
  | "needs-agreement"
  | "no-limits"
  | "stopped"
  | "unknown";

export type Window = { name: "five-hours" | "week"; usedPercent: number; resetsAt?: string };
/** `null` means that nobody can read it. It never means that nothing is used. */
export type Left = Window[] | null;

export type Job = {
  kind: "judge" | "write";
  /** plyst's instructions. Nothing about the person belongs here: a program takes it on the command line. */
  system: string;
  /** The person's facts and the ad. It goes in through standard input or the request body only. */
  input: string;
  schema: Record<string, unknown>;
};

export type Failure = { ok: false; trouble: Trouble; detail?: string; resetsAt?: string };
export type Reply = ({ ok: true; data: unknown } | Failure) & { left: Left };

export type State = {
  installed: boolean;
  /** `null` when the program could not say. */
  signedIn: boolean | null;
  version?: string;
  /** The signed-in account's address, where it says one. */
  account?: string;
  /** The program's own sign-in bills each request, so there is no plan limit to read. */
  perUse?: boolean;
  /** The program has access that plyst does not use: from a setting or an environment variable. */
  unusable?: boolean;
  /** Grok only: the person uses the company's own program, not the sign-in plyst holds. */
  program?: boolean;
};

/** What a sign-in needs from the person's side. */
export type SignInSteps = {
  /** Opens the company's page in the person's own browser. */
  open(url: string): void;
  /** Shows the code that the company's page must show too. */
  show(code: string): void;
  /** Waits for the code that the company's page gave the person. */
  paste(): Promise<string>;
  /** Pi's browser or device-code choice, or the company's own program. Omitted, it is the provider's usual way. */
  method?: "browser" | "device_code" | "program";
  signal: AbortSignal;
};

export interface Connector {
  readonly id: AiId;
  /** How long after a job the company's own counter needs before it is worth reading again. */
  readonly settlesAfterMs?: number;
  state(): Promise<State>;
  signIn(steps: SignInSteps): Promise<{ ok: true } | Failure>;
  run(job: Job, signal: AbortSignal): Promise<Reply>;
  left(): Promise<Left>;
  /**
   * Disconnect only this connector's account store. A program's external profile stays untouched;
   * Claude's dedicated account profile is the exception.
   */
  signOut?(): Promise<void>;
}
