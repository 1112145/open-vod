/** Remembers a language for the next video. Browsers can refuse storage inside iframes. */
export function createLanguageChoice(storageKey: string): {
  load: () => string | null;
  save: (language: string | null) => void;
} {
  return {
    load: () => {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
    save: (language) => {
      try {
        if (language) window.localStorage.setItem(storageKey, language);
        else window.localStorage.removeItem(storageKey);
      } catch {
        // The choice then lasts as long as the page.
      }
    },
  };
}

/** The same language, or else another variant of it: "pt-BR" also serves a viewer of "pt". */
export function matchLanguage(
  wanted: readonly (string | null | undefined)[],
  available: readonly string[],
): string | null {
  const base = (tag: string): string => tag.toLowerCase().split("-")[0]!;
  for (const tag of wanted) {
    if (!tag) continue;
    const found =
      available.find((language) => language.toLowerCase() === tag.toLowerCase()) ??
      available.find((language) => base(language) === base(tag));
    if (found) return found;
  }
  return null;
}

/**
 * The title for a viewer. Only their first language counts: nobody says which language the usual
 * title is in, so it may well be the first one when a translation exists for the second.
 */
export function pickTitle(
  video: { title: string; titles: Record<string, string> },
  language: string | null | undefined,
): string {
  const match = matchLanguage([language], Object.keys(video.titles));
  return match ? video.titles[match]! : video.title;
}
