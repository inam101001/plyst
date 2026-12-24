import { likelySubtags } from "./languages.ts";

export type Day = { year: number; month: number; day: number };

export function addDays(from: Day, days: number): Day {
  const date = new Date(Date.UTC(from.year, from.month - 1, from.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/**
 * Dates and money for the person's country, which the computer's regional locale names; the app's
 * language only supplies the words. A date written in words takes the language's order, because an
 * English order of Japanese words reads as an error.
 */
export function formats(language: string, computer: string) {
  const mine = likelySubtags(computer);
  const words = mine?.language === likelySubtags(language)?.language
    ? computer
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
    numericDate: date(computer, { day: "2-digit", month: "2-digit", year: "numeric" }),
    money: (amount: number, currency: string) =>
      new Intl.NumberFormat(computer, { style: "currency", currency, maximumFractionDigits: 0 }).format(amount),
    shortDays: (days: number) => new Intl.NumberFormat(words, { style: "unit", unit: "day", unitDisplay: "narrow" }).format(days),
    number: (value: number) => new Intl.NumberFormat(computer).format(value),
  };
}

export type Formats = ReturnType<typeof formats>;
