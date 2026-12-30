import { likelySubtags } from "./languages.ts";

export type Day = { year: number; month: number; day: number };

export function addDays(from: Day, days: number): Day {
  const date = new Date(Date.UTC(from.year, from.month - 1, from.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export const daysFrom = (from: Day, to: Day) =>
  (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000;

/**
 * Dates and money for the person's country, which the computer's regional locale names; the app's
 * language only supplies the words. A date written in words takes the language's order, because an
 * English order of Japanese words reads as an error.
 */
export function formats(language: string, computer: string) {
  // macOS can end a locale with "@currency=GBP" and the like, which Intl refuses.
  const named = computer.split("@")[0]!;
  const mine = likelySubtags(named);
  const country = mine ? named : language;
  const words = mine?.language === likelySubtags(language)?.language
    ? country
    : [language, mine?.region].filter(Boolean).join("-");
  const date = (locale: string, options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", calendar: "gregory", ...options });
    return (day: Day) => format.format(Date.UTC(day.year, day.month - 1, day.day));
  };
  return {
    today: date(words, { weekday: "long", day: "numeric", month: "long" }),
    weekday: date(words, { weekday: "narrow" }),
    dayNumber: date(words, { day: "numeric" }),
    dayAndMonth: date(words, { day: "numeric", month: "short" }),
    dayMonthAndYear: date(words, { day: "numeric", month: "short", year: "numeric" }),
    money: (amount: number, currency: string) =>
      new Intl.NumberFormat(country, { style: "currency", currency, maximumFractionDigits: 0 }).format(amount),
    shortDays: (days: number) => new Intl.NumberFormat(words, { style: "unit", unit: "day", unitDisplay: "narrow" }).format(days),
    number: (value: number) => new Intl.NumberFormat(country).format(value),
    // A moment on this computer's own clock, such as when a backup was written.
    // The month in words: in figures, the order of day and month would be the language's, not the
    // country's.
    moment: (at: number, seconds = true) =>
      new Intl.DateTimeFormat(words, {
        day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: seconds ? "2-digit" : undefined,
        calendar: "gregory",
      }).format(at),
    list: (parts: string[]) => new Intl.ListFormat(words, { type: "unit", style: "short" }).format(parts),
  };
}

export type Formats = ReturnType<typeof formats>;

/**
 * A name, path or date put into a sentence keeps its own reading order: without this, two Latin
 * names with only punctuation between them swap places in an Arabic sentence.
 */
export const apart = (text: string) => `\u2068${text}\u2069`;
