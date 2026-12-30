// The words a CV and a letter hold that say nothing about the person, in the languages plyst speaks.
// They follow the language of the ad, not the language of the window, and the person can change each.
export const SECTIONS = ["summary", "experience", "education", "skills", "languages", "certificates", "other", "born"] as const;
export type Section = (typeof SECTIONS)[number];
export type DocumentWords = Record<Section, string> & { greeting: string; closing: string };

const of = (summary: string, experience: string, education: string, skills: string, languages: string, certificates: string, other: string, born: string, greeting: string, closing: string): DocumentWords =>
  ({ summary, experience, education, skills, languages, certificates, other, born, greeting, closing });

const WORDS: Record<string, DocumentWords> = {
  en: of("Profile", "Experience", "Education", "Skills", "Languages", "Certificates", "Further information", "Date of birth", "Dear hiring team,", "Kind regards"),
  de: of("Profil", "Berufserfahrung", "Ausbildung", "Kenntnisse", "Sprachen", "Zertifikate", "Weitere Angaben", "Geburtsdatum", "Sehr geehrte Damen und Herren,", "Mit freundlichen Grüßen"),
  es: of("Perfil", "Experiencia", "Formación", "Competencias", "Idiomas", "Certificados", "Información adicional", "Fecha de nacimiento", "Estimado equipo de selección:", "Un cordial saludo"),
  fr: of("Profil", "Expérience", "Formation", "Compétences", "Langues", "Certifications", "Informations complémentaires", "Date de naissance", "Madame, Monsieur,", "Cordialement"),
  pt: of("Perfil", "Experiência", "Formação", "Competências", "Idiomas", "Certificados", "Informações adicionais", "Data de nascimento", "Prezada equipe de recrutamento,", "Atenciosamente"),
  ar: of("نبذة", "الخبرة العملية", "التعليم", "المهارات", "اللغات", "الشهادات", "معلومات إضافية", "تاريخ الميلاد", "السادة فريق التوظيف المحترمين،", "مع خالص التحية"),
  hi: of("परिचय", "कार्य अनुभव", "शिक्षा", "कौशल", "भाषाएँ", "प्रमाणपत्र", "अन्य जानकारी", "जन्म तिथि", "आदरणीय भर्ती टीम,", "सादर"),
  id: of("Profil", "Pengalaman", "Pendidikan", "Keahlian", "Bahasa", "Sertifikat", "Informasi tambahan", "Tanggal lahir", "Yth. Tim Rekrutmen,", "Hormat saya"),
  ja: of("職務要約", "職歴", "学歴", "スキル", "語学", "資格", "その他", "生年月日", "採用ご担当者様", "敬具"),
};

export const documentWords = (language: string): DocumentWords => WORDS[language.split("-")[0]!] ?? WORDS.en!;

// Frequent short words of the languages written in Latin letters, enough to tell an ad's language.
const COMMON: Record<string, string> = {
  en: "the and you with for our are will",
  de: "und die der wir mit für sie ist",
  es: "y el los para con una por nuestro",
  fr: "et le les des pour avec nous vous",
  pt: "e os uma para com você não nosso",
  id: "dan yang untuk dengan di kami anda akan",
};

/** A first guess at an ad's language. The person can change it, and their AI names it itself. */
export function guessLanguage(text: string, otherwise = "en"): string {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  const words = text.toLowerCase().split(/[^\p{L}]+/u);
  let best = otherwise;
  let most = 1;
  for (const [language, list] of Object.entries(COMMON)) {
    const common = new Set(list.split(" "));
    const found = words.filter((word) => common.has(word)).length;
    if (found > most) [best, most] = [language, found];
  }
  return best;
}
