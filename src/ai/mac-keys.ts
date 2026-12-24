// The Mac's way of keeping plyst's sign-ins and keys. Electron's own storage asks for the Mac's
// password after every update of a program without Apple's signature. Apple's `security` program does
// not, at the price that other programs of the same person can read the key without asking.
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { Cipher } from "./secrets.ts";

export type Security = (args: string[], input?: string) => string;

const PROGRAM = "/usr/bin/security";
const ITEM = ["-s", "plyst", "-a", "sign-ins"];
// The exit code of `security` for an item that is not there.
const NOT_FOUND = 44;

const security: Security = (args, input) => execFileSync(PROGRAM, args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

/** The Keychain holds one key, and plyst's own file holds what that key locks. */
export function macCipher(run: Security = security, available: () => boolean = () => existsSync(PROGRAM)): Cipher {
  let kept: Buffer | null = null;
  const find = () => Buffer.from(run(["find-generic-password", ...ITEM, "-w"]).trim(), "base64");
  const key = (make: boolean): Buffer => {
    if (kept) return kept;
    try {
      return (kept = find());
    } catch (error) {
      // Any other failure, such as a locked Keychain, must not end in a new key over the old one.
      if (!make || (error as { status?: number }).status !== NOT_FOUND) throw error;
    }
    // Through standard input, so that no other program can read the key from the command line.
    run(["-i"], `add-generic-password ${ITEM.join(" ")} -w ${randomBytes(32).toString("base64")}\n`);
    // `security -i` can fail and still exit well, so what it kept is read back.
    return (kept = find());
  };
  return {
    available,
    encrypt: (text) => {
      const iv = randomBytes(12);
      const made = createCipheriv("aes-256-gcm", key(true), iv);
      const locked = Buffer.concat([made.update(text, "utf8"), made.final()]);
      return Buffer.concat([iv, made.getAuthTag(), locked]);
    },
    decrypt: (data) => {
      const made = createDecipheriv("aes-256-gcm", key(false), data.subarray(0, 12));
      made.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([made.update(data.subarray(28)), made.final()]).toString("utf8");
    },
  };
}
