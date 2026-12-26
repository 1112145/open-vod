import type { PackagedAudio, PackagedRendition } from "./schemas.js";

const AUDIO_GROUP = "audio";

/** A quoted string of a playlist cannot contain quotes or line breaks, and has no escapes. */
const quoted = (text: string): string => `"${text.replace(/"/g, "'").replace(/[\r\n]+/g, " ")}"`;

/**
 * Writes the master playlist of a version. Variants are sorted from the lowest to the highest
 * bitrate; players start with the first one, so a slow connection starts quickly.
 */
export function renderMasterPlaylist(
  renditions: readonly PackagedRendition[],
  resolveUri: (media: { name: string }) => string,
  audioTracks: readonly PackagedAudio[] = [],
): string {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"];
  const hasChoice = audioTracks.length > 1;
  for (const track of hasChoice ? audioTracks : []) {
    const attributes = [
      "TYPE=AUDIO",
      `GROUP-ID="${AUDIO_GROUP}"`,
      `NAME=${quoted(track.label)}`,
      ...(track.language ? [`LANGUAGE=${quoted(track.language)}`] : []),
      `DEFAULT=${track.isInVideo ? "YES" : "NO"}`,
      "AUTOSELECT=YES",
      // Without an address, players take the sound that is in the video.
      ...(track.isInVideo ? [] : [`URI=${quoted(resolveUri(track))}`]),
    ];
    lines.push(`#EXT-X-MEDIA:${attributes.join(",")}`);
  }
  // The bitrate of a variant includes the sound that is loaded next to it.
  const extra = (key: "bandwidth" | "averageBandwidth"): number =>
    hasChoice ? Math.max(...audioTracks.map((track) => track[key])) : 0;
  for (const rendition of [...renditions].sort((a, b) => a.bandwidth - b.bandwidth)) {
    const attributes = [
      `BANDWIDTH=${rendition.bandwidth + extra("bandwidth")}`,
      `AVERAGE-BANDWIDTH=${rendition.averageBandwidth + extra("averageBandwidth")}`,
      `RESOLUTION=${rendition.width}x${rendition.height}`,
      ...(rendition.frameRate ? [`FRAME-RATE=${rendition.frameRate.toFixed(3)}`] : []),
      `CODECS="${rendition.codecs}"`,
      `NAME="${rendition.name}"`,
      ...(hasChoice ? [`AUDIO="${AUDIO_GROUP}"`] : []),
    ];
    lines.push(`#EXT-X-STREAM-INF:${attributes.join(",")}`, resolveUri(rendition));
  }
  return `${lines.join("\n")}\n`;
}
