// One fact about the person. Every CV and letter is written only from these, so each keeps where it
// came from. The window and the main process both read this.

export const FACT_TYPES = [
  "name", "headline", "email", "phone", "address", "link", "birth", "nationality", "summary",
  "job", "duty", "education", "skill", "language", "certificate", "permit", "other",
] as const;
export type FactType = (typeof FACT_TYPES)[number];

/** Dates and levels stay words as the source wrote them: nothing is worked out from them. */
export const PARTS = ["text", "title", "organisation", "place", "from", "to", "level"] as const;
export type Part = (typeof PARTS)[number];
export type Values = Record<Part, string>;

export type Source = "cv" | "linkedin" | "hand";

/** A fact found in a file, waiting for the person's yes. */
export type Proposal = Values & { id: string; type: FactType; source: Source; file: string; quote: string };

/** A fact the person confirmed or typed. */
export type Fact = Proposal & { at: string };

/** The fields a form shows for a type. `values` says which of them must be filled. */
export const FIELDS: Record<FactType, Part[]> = {
  name: ["text"], headline: ["text"], email: ["text"], phone: ["text"], address: ["text"], link: ["text"],
  birth: ["text"], nationality: ["text"], summary: ["text"],
  job: ["title", "organisation", "place", "from", "to"],
  duty: ["text", "organisation"],
  education: ["title", "organisation", "place", "from", "to"],
  skill: ["text"],
  language: ["text", "level"],
  certificate: ["title", "organisation", "from"],
  permit: ["text"], other: ["text"],
};

export const isFactType = (value: unknown): value is FactType => FACT_TYPES.includes(value as FactType);

/** Only the parts its type has, trimmed. Null when nothing that names the fact is left. */
export function values(type: FactType, given: Partial<Record<Part, unknown>>): Values | null {
  const out = Object.fromEntries(PARTS.map((part) => [part, ""])) as Values;
  for (const part of FIELDS[type]) {
    const value = given[part];
    if (typeof value === "string") out[part] = value.trim().slice(0, 4000);
  }
  const named = type === "job" || type === "education" || type === "certificate" ? out.title || out.organisation : out[FIELDS[type][0]!];
  return named ? out : null;
}

/**
 * A text as it is compared: without case, spacing, punctuation and accents. PDF files hand over the
 * two letters of an Arabic lam-alef in either order, so a run of those two letters is compared as a set.
 */
export const plain = (text: string): string =>
  text.normalize("NFKC").normalize("NFD")
    .replace(/[\u0300-\u036F\u064B-\u065F\u0670\u0640]/g, "")
    .normalize("NFC").toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]/gu, "")
    .replace(/[\u0627\u0671\u0644]{2,}/g, (run) => [...run].sort().join(""));

/** Two facts that say the same thing. */
export const same = (a: Values & { type: FactType }): string => `${a.type}|${PARTS.map((part) => plain(a[part])).join("|")}`;
