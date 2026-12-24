// One backup is one file:
//   magic, header length (4 bytes), header (JSON), SHA-256 of the header, the packed data file.
// The header is never encrypted. It holds random ids, the computer's name and the time, and stays
// readable when the rest of a half-copied file is missing.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { en } from "../shared/i18n/en.ts";

export const EXTENSION = ".plystbackup";
export const FORMAT = 1;
const MAGIC = Buffer.from("plyst-backup\n");
const TAG_BYTES = 16;

export type Lock = { salt: string; key: Buffer };
export type Header = {
  format: number;
  schema: number;
  id: string;
  // Every backup this one grew from or replaces.
  ancestors: string[];
  computer: { id: string; name: string };
  created: string;
  // Ids of deleted records.
  deleted: string[];
  // Versions a person did not continue with. They stay until the person deletes them. Each comes with
  // the records already deleted when it was passed over, which opening it does not delete.
  kept: Record<string, string[]>;
  lock: { salt: string; iv: string } | null;
  length: number;
  sha256: string;
};
export type Problem = "incomplete" | "damaged" | "newer";

export class WrongPasswordError extends Error {}

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();

// scrypt is slow on purpose, so that guessing a password costs much.
export function deriveLock(password: string, salt = randomBytes(16).toString("base64")): Lock {
  const key = scryptSync(password.normalize("NFC"), Buffer.from(salt, "base64"), 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  return { salt, key };
}

const authenticated = (header: Header) => Buffer.from(JSON.stringify({ ...header, sha256: "" }));

export type Contents = Pick<Header, "schema" | "ancestors" | "computer" | "created" | "deleted" | "kept"> & { id?: string };

// Appears under its final name only when whole, so a sync program never takes half a file for a backup.
export function writeBackup(path: string, data: Uint8Array, contents: Contents, lock: Lock | null): Header {
  let payload: Buffer = gzipSync(data);
  const iv = randomBytes(12);
  const header: Header = {
    format: FORMAT,
    id: randomUUID(),
    ...contents,
    lock: lock && { salt: lock.salt, iv: iv.toString("base64") },
    length: payload.length + (lock ? TAG_BYTES : 0),
    sha256: "",
  };
  if (lock) {
    const cipher = createCipheriv("aes-256-gcm", lock.key, iv);
    cipher.setAAD(authenticated(header));
    payload = Buffer.concat([cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  }
  header.sha256 = hash(payload).toString("hex");
  const text = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(text.length);
  const partial = `${path}.partial`;
  const file = openSync(partial, "w");
  try {
    for (const part of [MAGIC, length, text, hash(text), payload]) {
      for (let written = 0; written < part.length; ) written += writeSync(file, part, written);
    }
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  try {
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return header;
}

export type Looked = { header: Header | null; problem: Problem | null; size: number };

// Reads the header and the size only. Damage inside the data shows in `readBackup`.
export function lookAtBackup(path: string): Looked {
  const file = openSync(path, "r");
  try {
    const size = fstatSync(file).size;
    const read = (length: number, position: number) => {
      const bytes = Buffer.alloc(length);
      return bytes.subarray(0, readSync(file, bytes, 0, length, position));
    };
    const start = read(MAGIC.length + 4, 0);
    if (start.length < MAGIC.length + 4) return { header: null, problem: "incomplete", size };
    if (!start.subarray(0, MAGIC.length).equals(MAGIC)) return { header: null, problem: "damaged", size };
    const length = start.readUInt32BE(MAGIC.length);
    if (start.length + length + 32 > size) return { header: null, problem: "incomplete", size };
    const text = read(length, start.length);
    if (!hash(text).equals(read(32, start.length + length))) return { header: null, problem: "damaged", size };
    const header = JSON.parse(text.toString()) as Header;
    if (header.format > FORMAT) return { header, problem: "newer", size };
    const whole = start.length + length + 32 + header.length;
    return { header, problem: size < whole ? "incomplete" : size > whole ? "damaged" : null, size };
  } finally {
    closeSync(file);
  }
}

function payloadOf(path: string): { header: Header; payload: Buffer } {
  const { header, problem } = lookAtBackup(path);
  if (!header || problem) throw new Error(en[problem === "incomplete" ? "error.incomplete" : problem === "newer" ? "error.newerBackup" : "error.damagedBackup"]);
  const all = readFileSync(path);
  const payload = all.subarray(all.length - header.length);
  if (hash(payload).toString("hex") !== header.sha256) throw new Error(en["error.damagedBackup"]);
  return { header, payload };
}

// True when every byte of the backup is there and unchanged. Needs no password. Throws when the file
// cannot be read, which is no verdict on it.
export function isWhole(path: string): boolean {
  try {
    payloadOf(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code) throw error;
    return false;
  }
}

export function readBackup(path: string, lock: Lock | null): { header: Header; data: Buffer } {
  const { header, payload } = payloadOf(path);
  if (!header.lock) return { header, data: gunzipSync(payload) };
  if (!lock || lock.salt !== header.lock.salt) throw new WrongPasswordError(en["error.locked"]);
  const decipher = createDecipheriv("aes-256-gcm", lock.key, Buffer.from(header.lock.iv, "base64"), { authTagLength: TAG_BYTES });
  decipher.setAAD(authenticated(header));
  decipher.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
  try {
    return { header, data: gunzipSync(Buffer.concat([decipher.update(payload.subarray(0, -TAG_BYTES)), decipher.final()])) };
  } catch {
    // The hash already showed that the bytes are as written, so it is the key that does not fit.
    throw new WrongPasswordError(en["error.wrong"]);
  }
}
