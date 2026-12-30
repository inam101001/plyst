// How an employer's name is compared, by the person's rules and by the job search alike: one list, so
// that two ads taken for one job are also ruled out together.
const FORMS = /(?<![\p{L}\p{N}])(gmbh|mbh|ag|kg|kgaa|cokg|se|co|ev|eg|ltd|limited|llc|inc|corp|plc|bv|nv|sa|sas|sarl|srl|spa|ab|as|oy|aps|sl|sro|s ?r ?o|sp ?z ?o ?o|ltda|lda|pty|pvt|private)(?![\p{L}\p{N}])/gu;

/** Lower-case words without accents and legal forms. A name that is nothing but a form keeps it. */
export function bareName(name: string): string {
  const plain = name.normalize("NFKD").replace(/\p{Mn}/gu, "").toLocaleLowerCase()
    .replaceAll(".", "")
    // "A/S" is one word.
    .replace(/(?<![\p{L}\p{N}])(\p{L})\/(?=\p{L}(?![\p{L}\p{N}]))/gu, "$1");
  const words = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return words(words(plain).replace(FORMS, " ")) || words(plain);
}
