import { formatLocale } from "./i18n";

/** Suggestions for the language of captions and titles. Any other tag works too. */
export const SUGGESTED_LANGUAGES = [
  "ar", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pl", "pt", "pt-BR", "ru", "th",
  "tr", "uk", "vi", "zh-Hans", "zh-Hant",
];

/** The name of a language in the language of the dashboard, or the tag when it has none. */
export function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(formatLocale(), { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
