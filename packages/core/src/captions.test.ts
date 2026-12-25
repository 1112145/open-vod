import { describe, expect, it } from "vitest";
import { languageName, normalizeLanguage, toWebVtt } from "./captions.js";

describe("captions", () => {
  it("keeps WebVTT, without the byte order mark and Windows line ends", () => {
    expect(toWebVtt("\uFEFFWEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\nHello, 1,500 people\r\n")).toBe(
      "WEBVTT\n\n00:01.000 --> 00:02.000\nHello, 1,500 people\n",
    );
  });

  it("converts SubRip and only changes the commas of its times", () => {
    expect(toWebVtt("1\r\n00:00:01,000 --> 00:00:02,500\r\nIt costs 1,500\r\n\r\n")).toBe(
      "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nIt costs 1,500\n",
    );
  });

  it("refuses text without cues", () => {
    expect(toWebVtt("WEBVTT\n\nHello")).toBeNull();
    expect(toWebVtt("")).toBeNull();
  });

  it("spells language tags the usual way and names them in their own language", () => {
    expect(normalizeLanguage("PT-br")).toBe("pt-BR");
    expect(normalizeLanguage("english!")).toBeNull();
    expect(["en", "vi", "fr"].map(languageName)).toEqual(["English", "Tiếng Việt", "Français"]);
  });
});
