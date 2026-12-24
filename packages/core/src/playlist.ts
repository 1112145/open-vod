import type { PackagedRendition } from "./schemas.js";

/**
 * Writes the master playlist of a version. Variants are sorted from the lowest to the highest
 * bitrate; players start with the first one, so a slow connection starts quickly.
 */
export function renderMasterPlaylist(
  renditions: readonly PackagedRendition[],
  resolveVariantUri: (rendition: PackagedRendition) => string,
): string {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const rendition of [...renditions].sort((a, b) => a.bandwidth - b.bandwidth)) {
    const attributes = [
      `BANDWIDTH=${rendition.bandwidth}`,
      `AVERAGE-BANDWIDTH=${rendition.averageBandwidth}`,
      `RESOLUTION=${rendition.width}x${rendition.height}`,
      ...(rendition.frameRate ? [`FRAME-RATE=${rendition.frameRate.toFixed(3)}`] : []),
      `CODECS="${rendition.codecs}"`,
      `NAME="${rendition.name}"`,
    ];
    lines.push(`#EXT-X-STREAM-INF:${attributes.join(",")}`, resolveVariantUri(rendition));
  }
  return `${lines.join("\n")}\n`;
}
