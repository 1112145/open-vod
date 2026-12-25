export interface CaptionSource {
  language: string;
  label: string;
  url: string;
}

const STORAGE_KEY = "open-vod:captions";

/** The language a viewer chose last, in any video. Browsers can refuse storage inside iframes. */
export const captionChoice = {
  load(): string | null {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },
  save(language: string | null): void {
    try {
      if (language) window.localStorage.setItem(STORAGE_KEY, language);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // The choice then lasts as long as the page.
    }
  },
};

/** The same language, or else another variant of it: "pt-BR" also serves a viewer of "pt". */
export function matchLanguage(
  wanted: readonly (string | null)[],
  available: readonly string[],
): string | null {
  const base = (tag: string): string => tag.toLowerCase().split("-")[0]!;
  for (const tag of wanted) {
    if (!tag) continue;
    const found =
      available.find((language) => language === tag) ??
      available.find((language) => base(language) === base(tag));
    if (found) return found;
  }
  return null;
}

/**
 * Shows captions over the video. The browser reads the WebVTT and says which lines are due; we
 * draw them, so they make room for the controls and look the same everywhere.
 */
export function attachCaptions(params: {
  root: HTMLElement;
  video: HTMLVideoElement;
  sources: readonly CaptionSource[];
}): { show: (language: string | null) => void } {
  const { root, video, sources } = params;
  const box = document.createElement("div");
  box.className = "captions";
  box.hidden = true;
  root.append(box);

  let shown: string | null = null;
  let element: HTMLTrackElement | null = null;
  let isBare = false;

  const render = (): void => {
    const cues = [...(element?.track.activeCues ?? [])] as VTTCue[];
    box.replaceChildren(
      ...cues.map((cue) => {
        const line = document.createElement("p");
        // Built by the browser from the few tags WebVTT knows, so no markup of a file gets in.
        line.append(cue.getCueAsHTML());
        return line;
      }),
    );
    box.hidden = cues.length === 0;
  };
  const updateMode = (): void => {
    if (element) element.track.mode = isBare ? "showing" : "hidden";
  };
  // A phone's own full screen shows the video without our page, so its player draws them.
  video.addEventListener("webkitbeginfullscreen", () => {
    isBare = true;
    updateMode();
  });
  video.addEventListener("webkitendfullscreen", () => {
    isBare = false;
    updateMode();
  });

  const remove = (): void => {
    if (!element) return;
    element.track.mode = "disabled";
    element.remove();
    URL.revokeObjectURL(element.src);
    element = null;
  };
  const load = async (source: CaptionSource): Promise<void> => {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(String(response.status));
    const file = new Blob([await response.text()], { type: "text/vtt" });
    // The viewer may have chosen something else in the meantime.
    if (shown !== source.language) return;
    // A file of this page, because a video that loads tracks from elsewhere needs CORS itself.
    element = document.createElement("track");
    element.kind = "captions";
    element.label = source.label;
    element.srclang = source.language;
    element.src = URL.createObjectURL(file);
    element.addEventListener("load", render);
    element.track.addEventListener("cuechange", render);
    video.append(element);
    updateMode();
  };

  return {
    show: (language) => {
      if (language === shown) return;
      shown = language;
      remove();
      render();
      const source = sources.find((candidate) => candidate.language === language);
      if (!source) return;
      load(source).catch(() => {
        // Playback goes on without them, and choosing the language again tries again.
        if (shown === language) shown = null;
      });
    },
  };
}
