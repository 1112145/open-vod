/** Seek previews: one small picture every few seconds, packed into sheets of 10 x 10. */
export const PREVIEW_INTERVAL_SECONDS = 10;
export const PREVIEW_COLUMNS = 10;
export const PREVIEW_ROWS = 10;
const TILE_BOX = { width: 160, height: 90 };

export interface PreviewLayout {
  tileWidth: number;
  tileHeight: number;
  tiles: number;
  sheets: number;
}

/** Tiles keep the shape of the video inside 160x90. Sides are even, as JPEG subsampling wants. */
export function layoutPreviews(video: {
  width: number;
  height: number;
  durationSeconds: number;
}): PreviewLayout {
  const scale = Math.min(TILE_BOX.width / video.width, TILE_BOX.height / video.height);
  const even = (value: number): number => Math.max(2, Math.round((value * scale) / 2) * 2);
  const tiles = Math.max(1, Math.ceil(video.durationSeconds / PREVIEW_INTERVAL_SECONDS));
  return {
    tileWidth: even(video.width),
    tileHeight: even(video.height),
    tiles,
    sheets: Math.ceil(tiles / (PREVIEW_COLUMNS * PREVIEW_ROWS)),
  };
}

export const previewSheetName = (index: number): string =>
  `sheet_${String(index).padStart(3, "0")}.jpg`;

function vttTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, length = 2): string => String(value).padStart(length, "0");
  const [hours, minutes] = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60];
  return `${pad(hours)}:${pad(minutes)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
}

/** Maps every stretch of the video to its tile. Sheets are named relative to the file. */
export function buildPreviewsVtt(layout: PreviewLayout, durationSeconds: number): string {
  const perSheet = PREVIEW_COLUMNS * PREVIEW_ROWS;
  const cues = Array.from({ length: layout.tiles }, (_, index) => {
    const start = index * PREVIEW_INTERVAL_SECONDS;
    const end = Math.min(start + PREVIEW_INTERVAL_SECONDS, Math.max(durationSeconds, start + 0.001));
    const place = index % perSheet;
    const x = (place % PREVIEW_COLUMNS) * layout.tileWidth;
    const y = Math.floor(place / PREVIEW_COLUMNS) * layout.tileHeight;
    const sheet = previewSheetName(Math.floor(index / perSheet));
    return `${vttTime(start)} --> ${vttTime(end)}\n${sheet}#xywh=${x},${y},${layout.tileWidth},${layout.tileHeight}\n`;
  });
  return `WEBVTT\n\n${cues.join("\n")}`;
}

/** Turns the relative names of the sheets into the addresses that one session may load. */
export function renderPreviewsVtt(vtt: string, resolveSheet: (name: string) => string): string {
  return vtt.replace(/^(sheet_\d+\.jpg)#/gm, (_match, name: string) => `${resolveSheet(name)}#`);
}
