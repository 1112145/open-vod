const en = {
  play: "Play",
  pause: "Pause",
  mute: "Mute",
  unmute: "Unmute",
  volume: "Volume",
  seek: "Seek",
  speed: "Speed",
  normalSpeed: "Normal",
  quality: "Quality",
  auto: "Auto",
  audio: "Audio language",
  originalAudio: "Original",
  captions: "Captions",
  captionsOff: "Off",
  fullscreen: "Full screen",
  exitFullscreen: "Exit full screen",
  pictureInPicture: "Picture in picture",
  retry: "Try again",
  processing: "This video is being processed. It will start here as soon as it is ready.",
  failed: "This video could not be processed.",
  notFound: "This video does not exist or was deleted.",
  notAllowed: "This link does not give access to the video. Reload the page and try again.",
  expired: "Your access has expired. Reload the page to continue.",
  revoked: "Your access to this video has ended.",
  tooManySessions: "You are already watching in other places. Close one of them and try again.",
  unavailable: "The video cannot be loaded right now. Check your connection and try again.",
  unsupported: "This browser cannot play this video. Please use a newer browser.",
  unsupportedProtected:
    "This device cannot play protected video. An iPhone or iPad needs iOS 17.1 or newer; you can also watch on a computer.",
};
export type Messages = typeof en;

const vi: Messages = {
  play: "Phát",
  pause: "Tạm dừng",
  mute: "Tắt tiếng",
  unmute: "Bật tiếng",
  volume: "Âm lượng",
  seek: "Tua",
  speed: "Tốc độ",
  normalSpeed: "Bình thường",
  quality: "Chất lượng",
  auto: "Tự động",
  audio: "Ngôn ngữ âm thanh",
  originalAudio: "Tiếng gốc",
  captions: "Phụ đề",
  captionsOff: "Tắt",
  fullscreen: "Toàn màn hình",
  exitFullscreen: "Thoát toàn màn hình",
  pictureInPicture: "Hình trong hình",
  retry: "Thử lại",
  processing: "Video đang được xử lý. Video sẽ hiện ở đây ngay khi sẵn sàng.",
  failed: "Không xử lý được video này.",
  notFound: "Video này không tồn tại hoặc đã bị xoá.",
  notAllowed: "Liên kết này không có quyền xem video. Hãy tải lại trang và thử lại.",
  expired: "Quyền xem đã hết hạn. Hãy tải lại trang để xem tiếp.",
  revoked: "Quyền xem video này của bạn đã kết thúc.",
  tooManySessions: "Bạn đang xem ở nơi khác. Hãy đóng bớt một nơi rồi thử lại.",
  unavailable: "Hiện không tải được video. Hãy kiểm tra kết nối mạng rồi thử lại.",
  unsupported: "Trình duyệt này không phát được video. Hãy dùng trình duyệt mới hơn.",
  unsupportedProtected:
    "Thiết bị này không phát được video được bảo vệ. iPhone và iPad cần iOS 17.1 trở lên; bạn cũng có thể xem trên máy tính.",
};

const LANGUAGES: Record<string, Messages> = { en, vi };

/** Picks the language the host page asked for, else the first one the browser prefers. */
export function pickLanguage(
  requested: string | null,
  preferred: readonly string[],
): { lang: string; messages: Messages } {
  for (const tag of [requested ?? "", ...preferred]) {
    const lang = tag.toLowerCase().split("-")[0]!;
    if (Object.hasOwn(LANGUAGES, lang)) return { lang, messages: LANGUAGES[lang]! };
  }
  return { lang: "en", messages: en };
}
