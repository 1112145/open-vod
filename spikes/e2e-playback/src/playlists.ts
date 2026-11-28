import type { Rendition } from "./db.js";

/** Written by FFmpeg into every variant template; replaced per session by the key URL. */
export const KEY_URI_PLACEHOLDER = "__OVOD_KEY_URI__";
export const M3U8 = "application/vnd.apple.mpegurl";

export function masterPlaylist(renditions: Rendition[], variantUrl: (name: string) => string): string {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const r of [...renditions].sort((a, b) => a.bandwidth - b.bandwidth)) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.averageBandwidth},` +
        `CODECS="${r.codecs}",RESOLUTION=${r.width}x${r.height},FRAME-RATE=${r.frameRate.toFixed(3)}`,
    );
    lines.push(variantUrl(r.name));
  }
  return `${lines.join("\n")}\n`;
}

/** Turns a stored template into one session's playlist: the key URL carries the session, segments get absolute URLs. */
export function variantPlaylist(template: string, keyUri: string, segmentBase: string): string {
  return template
    .split("\n")
    .map((line) => {
      if (line.startsWith("#EXT-X-KEY")) return line.replace(KEY_URI_PLACEHOLDER, keyUri);
      if (line.trim() && !line.startsWith("#")) return `${segmentBase}/${line.trim()}`;
      return line;
    })
    .join("\n");
}
