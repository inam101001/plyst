// The ChatGPT and Grok sign-ins and the person's paid keys, encrypted by the system. They stay out of the data
// file, so that no backup holds them.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Cipher = {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
};

export class Secrets {
  #path: string;
  #cipher: Cipher;

  constructor(path: string, cipher: Cipher) {
    this.#path = path;
    this.#cipher = cipher;
  }

  #all(): Record<string, string> {
    try {
      return JSON.parse(readFileSync(this.#path, "utf8")) as Record<string, string>;
    } catch (error) {
      // Only a file that is not there yet is empty. Writing over one that could not be read would lose it.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
  }

  get(name: string): string | null {
    const stored = this.#all()[name];
    if (!stored) return null;
    try {
      return this.#cipher.decrypt(Buffer.from(stored, "base64"));
    } catch {
      // Encrypted on another computer or for another person: they sign in again.
      return null;
    }
  }

  set(name: string, value: string | null): void {
    const all = this.#all();
    if (value === null) delete all[name];
    else {
      if (!this.#cipher.available()) throw new Error("This computer cannot encrypt, so plyst does not save the sign-in.");
      all[name] = this.#cipher.encrypt(value).toString("base64");
    }
    mkdirSync(dirname(this.#path), { recursive: true });
    // Written beside and renamed, so a crash leaves the old file or the new one.
    writeFileSync(`${this.#path}.new`, JSON.stringify(all), { mode: 0o600 });
    renameSync(`${this.#path}.new`, this.#path);
  }
}
