import { describe, expect, it } from "vitest";
import { isIos } from "./engine.js";
import { pickLanguage } from "./i18n.js";
import { createResumeStore } from "./resume.js";
import { readEmbedRequest, refreshDelay } from "./session.js";
import { formatTime } from "./ui.js";
import { nextPosition } from "./watermark.js";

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
