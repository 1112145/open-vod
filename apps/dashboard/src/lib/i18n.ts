import { type FunctionalComponent, ref, watchEffect } from "vue";
import { type Message, vi, viErrors } from "./messages.vi";

export type { Message };

/** The languages of the dashboard, by the name their speakers use. */
export const LANGUAGES = { en: "English", vi: "Tiếng Việt" };
export type Language = keyof typeof LANGUAGES;

const STORAGE_KEY = "open-vod:language";
const isLanguage = (tag: string): tag is Language => Object.hasOwn(LANGUAGES, tag);

/** What was chosen in this browser, else the first language of the browser that we have. */
function initialLanguage(): Language {
  const tags = [localStorage.getItem(STORAGE_KEY) ?? "", ...navigator.languages];
  return tags.map((tag) => tag.toLowerCase().split("-")[0]!).find(isLanguage) ?? "en";
}

export const language = ref<Language>(initialLanguage());
watchEffect(() => (document.documentElement.lang = language.value));

export function setLanguage(next: Language): void {
  language.value = next;
  localStorage.setItem(STORAGE_KEY, next);
}

/**
 * The language for dates and numbers. The browser's own variant of it wins, so that someone with
 * British English does not get American dates.
 */
export const formatLocale = (): string =>
  navigator.languages.find((tag) => tag.toLowerCase().split("-")[0] === language.value) ??
  language.value;

type Params = Record<string, string | number>;

const fill = (text: string, params: Params): string =>
  text.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(params[name] ?? placeholder));

/**
 * The text in the chosen language. The English text is the key, and the type check fails when a
 * translation is missing. Used in a template or a `computed`, it follows a change of the language.
 */
export function t(message: Message, params: Params = {}): string {
  return fill(language.value === "vi" ? vi[message] : message, params);
}

/** What the server says about an error. It only speaks English, but its codes are stable. */
export function serverText({ code, message }: { code: string; message: string }): string {
  const translated = language.value === "vi" ? viErrors[code] : undefined;
  return translated ? fill(translated, { message }) : message;
}

/** A sentence with elements in it: the slot `name` takes the place of `{name}`. */
export const Phrase: FunctionalComponent<{ text: Message }> = ({ text }, { slots }) =>
  t(text)
    .split(/(\{\w+\})/)
    .map((part) => slots[part.slice(1, -1)]?.() ?? part);
Phrase.props = ["text"];
