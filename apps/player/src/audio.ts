import type { AudioTrack } from "./engine.js";
import { createLanguageChoice, matchLanguage } from "./languages.js";

/** The language a viewer chose to hear last, in any video. */
export const audioChoice = createLanguageChoice("open-vod:audio");

/**
 * The track to start with: what the viewer chose before, else the language the page asks for. Null
 * leaves the usual track. The browser's language does not count, because people who learn a
 * language would not expect a dubbed voice.
 */
export function pickAudioTrack(
  tracks: readonly AudioTrack[],
  wanted: { chosen: string | null; requested: string | null },
): AudioTrack | null {
  const languages = tracks.flatMap(({ language }) => language ?? []);
  const language = matchLanguage([wanted.chosen, wanted.requested], languages);
  return tracks.find((track) => language !== null && track.language === language) ?? null;
}
