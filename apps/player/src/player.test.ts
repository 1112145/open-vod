import { describe, expect, it, vi } from "vitest";
import { pickAudioTrack } from "./audio.js";
import { chapterAt } from "./chapters.js";
import { createEngine, isIos } from "./engine.js";
import { pickLanguage } from "./i18n.js";
import { matchLanguage, pickTitle } from "./languages.js";
import { createWatchClock } from "./progress.js";
import { createResumeStore } from "./resume.js";
import { readEmbedRequest, refreshDelay } from "./session.js";
import { parsePreviews } from "./previews.js";
import { luminance } from "./theme.js";
import { formatTime } from "./time.js";
import { nextPosition } from "./watermark.js";

const hlsListeners = new Map<string, (event: string, data: object) => void>();

vi.mock("hls.js", () => ({
  default: class {
    static Events = { ERROR: "error" };
    static ErrorDetails = { BUFFER_STALLED_ERROR: "stalled" };
    static isSupported = () => true;
    on = (event: string, listener: () => void) => hlsListeners.set(event, listener);
    loadSource = () => undefined;
    attachMedia = () => undefined;
  },
}));

describe("a video that stands still", () => {
  const video = { canPlayType: () => "", HAVE_FUTURE_DATA: 3, readyState: 3, currentTime: 5 };
  const onError = vi.fn();
  const session = { manifestUrl: "/master.m3u8", segmentQuery: null, expiresAt: "" };
  createEngine(video as never, session, {
    onQualities: () => undefined,
    onAudioTracks: () => undefined,
    onError,
  });
  const reportStall = () => hlsListeners.get("error")!("error", { details: "stalled", fatal: false });

  it("is moved on when it has what it needs to play", () => {
    reportStall();
    expect(video.currentTime).toBeCloseTo(5.1);
  });
  it("is left alone while it waits for data", () => {
    Object.assign(video, { readyState: 2, currentTime: 5 });
    reportStall();
    expect(video.currentTime).toBe(5);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("embed address", () => {
  it("is read from the path and the query", () => {
    expect(
      readEmbedRequest({ pathname: "/embed/default/v1", search: "?token=a.b.c&start=60&lang=vi&wm=x" }),
    ).toEqual({ library: "default", video: "v1", token: "a.b.c", start: 60, lang: "vi" });
    expect(readEmbedRequest({ pathname: "/embed/default/v1", search: "?start=-3" }).start).toBeNull();
  });
});

describe("token refresh", () => {
  it("asks a minute early, or halfway through short tokens", () => {
    expect(refreshDelay(3_600_000, 0)).toBe(3_540_000);
    expect(refreshDelay(30_000, 0)).toBe(15_000);
    expect(refreshDelay(0, 5_000)).toBe(0);
  });
});

describe("resume", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  it("keeps one position per viewer and forgets finished videos", () => {
    const store = createResumeStore("v1", "u1", () => storage);
    store.save(250, 600);
    expect(store.load()).toBe(250);
    expect(createResumeStore("v1", "u2", () => storage).load()).toBeNull();
    store.save(595, 600);
    expect(store.load()).toBeNull();
  });
  it("works without storage", () => {
    const store = createResumeStore("v1", "u1", () => {
      throw new Error("denied");
    });
    store.save(5, 600);
    expect(store.load()).toBeNull();
  });
});

describe("helpers", () => {
  it("formats times", () => {
    expect([0, 65, 3725, Number.NaN].map(formatTime)).toEqual(["0:00", "1:05", "1:02:05", "0:00"]);
  });
  it("picks a language", () => {
    expect(pickLanguage("vi", ["en-US"]).lang).toBe("vi");
    expect(pickLanguage(null, ["fr", "vi-VN"]).lang).toBe("vi");
    expect(pickLanguage("xx", ["fr"]).lang).toBe("en");
  });
  it("tells iPads from Macs", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
    expect(isIos({ userAgent: mac, maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ userAgent: mac, maxTouchPoints: 0 })).toBe(false);
  });
});

describe("watermark", () => {
  it("never returns to one of its last two places", () => {
    for (const random of [0, 0.3, 0.6, 0.999]) {
      expect([2, 5]).not.toContain(nextPosition([2, 5], () => random));
    }
    expect(nextPosition([0, 1], () => 0)).toBe(2);
    expect(nextPosition([], () => 0.999)).toBe(7);
  });
});

describe("seek previews", () => {
  it("reads the tiles from the WebVTT file", () => {
    const vtt = "WEBVTT\n\n01:00:10.000 --> 01:00:14.500\nhttps://m.example.com/s.jpg?a=b#xywh=160,90,160,90\n";
    expect(parsePreviews(vtt)).toEqual([
      { start: 3610, end: 3614.5, url: "https://m.example.com/s.jpg?a=b", x: 160, y: 90, width: 160, height: 90 },
    ]);
  });
});

describe("languages", () => {
  const tracks = [
    { index: 0, language: "en", label: "English" },
    { index: 1, language: "vi", label: "Tiếng Việt" },
  ];
  it("starts with the sound the viewer chose before, then the one the page asks for", () => {
    const pick = (chosen: string | null, requested: string | null) =>
      pickAudioTrack(tracks, { chosen, requested })?.index;
    expect(pick("vi", "en")).toBe(1);
    expect(pick(null, "vi-VN")).toBe(1);
    expect(pick("ja", null)).toBeUndefined();
    expect(pick(null, null)).toBeUndefined();
  });
  it("shows the title in the language of the viewer", () => {
    const video = { title: "Introduction", titles: { vi: "Giới thiệu" } };
    expect(pickTitle(video, "vi-VN")).toBe("Giới thiệu");
    expect(pickTitle(video, "en")).toBe("Introduction");
    expect(pickTitle(video, undefined)).toBe("Introduction");
  });
});

describe("captions and chapters", () => {
  it("prefers the exact language and falls back to another variant of it", () => {
    expect(matchLanguage([null, "pt"], ["en", "pt-BR", "pt"])).toBe("pt");
    expect(matchLanguage(["ja", "pt"], ["en", "pt-BR"])).toBe("pt-BR");
    expect(matchLanguage(["ja"], ["en"])).toBeNull();
  });
  it("finds the chapter of a moment", () => {
    const chapters = [{ start: 5, title: "A" }, { start: 10, title: "B" }];
    expect([0, 5, 9.9, 10].map((seconds) => chapterAt(chapters, seconds)?.title)).toEqual([
      undefined,
      "A",
      "A",
      "B",
    ]);
  });
});

describe("the colour of a library", () => {
  it("is bright or dark as people see it", () => {
    expect(luminance("#ffffff")).toBeCloseTo(1);
    expect(luminance("#000000")).toBe(0);
    expect(luminance("#ffdd00")).toBeGreaterThan(0.179);
    expect(luminance("#1d3a8a")).toBeLessThan(0.179);
  });
});

describe("watch time", () => {
  it("counts the time that a video plays, at any speed, without pauses, waiting and sleep", () => {
    const clock = createWatchClock();
    clock.tick(0, 0, true);
    clock.tick(1000, 1, true);
    clock.tick(2000, 3, true);
    expect(clock.seconds()).toBe(2);
    clock.tick(3000, 3, true); // waits for data
    clock.tick(3500, 3.5, false);
    clock.tick(60_000, 3.5, true); // after a pause
    clock.tick(61_000, 4.5, true);
    clock.tick(900_000, 5, true); // after the computer slept
    expect(clock.seconds()).toBe(3);
  });
});
