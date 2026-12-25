import { describe, expect, it } from "vitest";
import { buildPreviewsVtt, layoutPreviews, renderPreviewsVtt } from "./previews.js";

describe("seek previews", () => {
  it("fits tiles into 160x90 whatever the shape of the video", () => {
    const size = (width: number, height: number) => {
      const { tileWidth, tileHeight } = layoutPreviews({ width, height, durationSeconds: 60 });
      return [tileWidth, tileHeight];
    };
    expect(size(640, 360)).toEqual([160, 90]);
    expect(size(360, 640)).toEqual([50, 90]);
    expect(size(640, 480)).toEqual([120, 90]);
    expect(size(640, 268)).toEqual([160, 68]);
  });

  it("starts a new sheet after 100 tiles and ends with the video", () => {
    const layout = layoutPreviews({ width: 640, height: 360, durationSeconds: 1004.5 });
    expect(layout).toMatchObject({ tiles: 101, sheets: 2 });
    const lines = buildPreviewsVtt(layout, 1004.5).trimEnd().split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "WEBVTT",
      "",
      "00:00:00.000 --> 00:00:10.000",
      "sheet_000.jpg#xywh=0,0,160,90",
    ]);
    expect(lines.slice(-5)).toEqual([
      "00:16:30.000 --> 00:16:40.000",
      "sheet_000.jpg#xywh=1440,810,160,90",
      "",
      "00:16:40.000 --> 00:16:44.500",
      "sheet_001.jpg#xywh=0,0,160,90",
    ]);
  });

  it("gives very short videos one tile", () => {
    const layout = layoutPreviews({ width: 640, height: 360, durationSeconds: 0.4 });
    expect(buildPreviewsVtt(layout, 0.4)).toContain("00:00:00.000 --> 00:00:00.400");
  });

  it("puts the addresses of a session into the file", () => {
    const layout = layoutPreviews({ width: 640, height: 360, durationSeconds: 5 });
    const vtt = renderPreviewsVtt(
      buildPreviewsVtt(layout, 5),
      (name) => `https://media.example.com/${name}?signature=abc`,
    );
    expect(vtt).toContain("\nhttps://media.example.com/sheet_000.jpg?signature=abc#xywh=0,0,160,90\n");
  });
});
