import { describe, expect, it } from "vitest";
import { renderMasterPlaylist } from "./playlist.js";
import type { PackagedAudio, PackagedRendition } from "./schemas.js";

const rendition: PackagedRendition = {
  name: "360p",
  width: 640,
  height: 360,
  bandwidth: 800_000,
  averageBandwidth: 600_000,
  codecs: "avc1.64001E,mp4a.40.2",
  segments: 3,
};
const original: PackagedAudio = {
  name: "audio-0",
  language: "en",
  label: "English",
  isInVideo: true,
  bandwidth: 0,
  averageBandwidth: 0,
};
const dubbed: PackagedAudio = {
  name: "audio-1",
  language: "vi",
  label: 'Tiếng Việt ("dub")',
  isInVideo: false,
  bandwidth: 140_000,
  averageBandwidth: 130_000,
};
const uri = ({ name }: { name: string }) => `${name}/index.m3u8`;

describe("the master playlist", () => {
  it("does not mention sound when there is nothing to choose", () => {
    const plain = renderMasterPlaylist([rendition], uri);
    expect(plain).not.toContain("AUDIO");
    expect(plain).toContain("BANDWIDTH=800000,");
    expect(renderMasterPlaylist([rendition], uri, [original])).toBe(plain);
  });

  it("lists every sound track, with an address for those that are not in the video", () => {
    const lines = renderMasterPlaylist([rendition], uri, [original, dubbed]).split("\n");
    expect(lines.filter((line) => line.startsWith("#EXT-X-MEDIA"))).toEqual([
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES',
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Tiếng Việt ('dub')",LANGUAGE="vi",DEFAULT=NO,AUTOSELECT=YES,URI="audio-1/index.m3u8"`,
    ]);
    const variant = lines.find((line) => line.startsWith("#EXT-X-STREAM-INF"));
    expect(variant).toContain("BANDWIDTH=940000,AVERAGE-BANDWIDTH=730000,");
    expect(variant).toMatch(/,AUDIO="audio"$/);
  });
});
