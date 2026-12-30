// What a CV usually carries in the country of a job. Only countries whose custom is clear are listed;
// where guides disagree, the cautious default stands, and the person can change each point.
export type Custom = { photo: boolean; birth: boolean; pages: 1 | 2 };

const DEFAULT: Custom = { photo: false, birth: false, pages: 2 };
// Read in December 2026: German-speaking countries, Japan, China, Korea, Indonesia, Egypt, Jordan
// and the Gulf states expect a photo and the date of birth; in the United States and Canada a CV is
// one page. France, Spain, Italy, India and the Netherlands are mixed, so nothing is added there.
const WITH_PHOTO_AND_BIRTH = new Set(["DE", "AT", "CH", "JP", "CN", "KR", "ID", "EG", "JO", "AE", "SA", "QA", "KW", "BH", "OM"]);
const ONE_PAGE = new Set(["US", "CA"]);
/** The countries that print on letter paper; everywhere else it is A4. */
export const LETTER_PAPER = new Set(["US", "CA", "MX", "PH", "BZ", "CL", "CO", "CR", "GT", "NI", "PA", "PR", "SV", "VE"]);

export const custom = (country: string): Custom => ({
  ...DEFAULT,
  ...(WITH_PHOTO_AND_BIRTH.has(country) ? { photo: true, birth: true } : {}),
  ...(ONE_PAGE.has(country) ? { pages: 1 as const } : {}),
});
