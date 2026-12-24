// The words for what a backup holds, shared by the main process and the window.
import { en } from "./i18n/en.ts";
import type { Key, Words } from "./i18n/index.ts";

export type Change = { what: "here" | "changed" | "there"; kind: string; name: string | null } | { what: "settings" };

export const kindName = (t: Words, kind: string) =>
  Object.hasOwn(en, `kind.${kind}`) ? t(`kind.${kind}` as Key) : kind;

export function changeLine(t: Words, change: Change): string {
  if (change.what === "settings") return t("diff.settings");
  const item = t("diff.item", { kind: kindName(t, change.kind), name: change.name ?? t("diff.noName") });
  return t(`diff.${change.what}`, { item });
}

/** The main process reports a problem by its English sentence; this says it in the window's language. */
export function said(t: Words, message: string): string {
  const key = (Object.keys(en) as Key[]).find((key) => key.startsWith("error.") && en[key] === message);
  return key ? t(key) : message;
}
