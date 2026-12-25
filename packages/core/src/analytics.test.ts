import { describe, expect, it } from "vitest";
import { countableProgress } from "./analytics.js";

const rendition = { frameRate: 25, codecs: "avc1", segments: 10 };
const renditions = [
  { ...rendition, name: "720p", width: 1280, height: 720, bandwidth: 4_000_000, averageBandwidth: 2_400_000 },
  { ...rendition, name: "360p", width: 640, height: 360, bandwidth: 1_600_000, averageBandwidth: 800_000 },
];
const fresh = { watched_seconds: 0, loaded_bytes: 0 };
const limits = { elapsedSeconds: 100, renditions };

describe("countableProgress", () => {
  it("adds only what is new", () => {
    const known = { watched_seconds: 30, loaded_bytes: 1000 };
    expect(
      countableProgress(known, { watchedSeconds: 50, loadedBytes: 1500, height: 720 }, limits),
    ).toEqual({ watchedSeconds: 20, loadedBytes: 500 });
    expect(
      countableProgress(known, { watchedSeconds: 10, loadedBytes: 100, height: 720 }, limits),
    ).toEqual({ watchedSeconds: 0, loadedBytes: 0 });
  });

  it("limits both to what is possible", () => {
    expect(
      countableProgress(fresh, { watchedSeconds: 1e9, loadedBytes: 1e15, height: null }, limits),
    ).toEqual({ watchedSeconds: 105, loadedBytes: (1000 * 4_000_000) / 8 });
  });

  it("estimates the data from the picture on screen", () => {
    const report = { watchedSeconds: 40, loadedBytes: null };
    expect(countableProgress(fresh, { ...report, height: 720 }, limits).loadedBytes).toBe(12_000_000);
    expect(countableProgress(fresh, { ...report, height: null }, limits).loadedBytes).toBe(4_000_000);
  });
});
