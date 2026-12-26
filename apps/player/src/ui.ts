import { audioChoice } from "./audio.js";
import { attachCaptions, captionChoice, type CaptionSource } from "./captions.js";
import { attachChapterMarks, type Chapter, chapterAt } from "./chapters.js";
import type { AudioTrack, Quality } from "./engine.js";
import type { Messages } from "./i18n.js";
import { matchLanguage } from "./languages.js";
import { attachPreviews } from "./previews.js";
import { formatTime } from "./time.js";

const ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  volume:
    "M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z",
  muted:
    "M3 9v6h4l5 5V4L7 9zm18 .4L19.6 8 17 10.6 14.4 8 13 9.4l2.6 2.6L13 14.6l1.4 1.4 2.6-2.6 2.6 2.6 1.4-1.4-2.6-2.6z",
  fullscreen: "M5 5h6v2H7v4H5zm8 0h6v6h-2V7h-4zM5 13h2v4h4v2H5zm12 0h2v6h-6v-2h4z",
  exitFullscreen: "M9 5h2v6H5V9h4zm4 0h2v4h4v2h-6zM5 13h6v6H9v-4H5zm8 0h6v2h-4v4h-2z",
  pip: "M3 5h18v14H3zm2 2v10h14V7zm6 4h7v5h-7z",
};
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const HIDE_AFTER_MS = 3_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function setIcon(button: HTMLElement, icon: keyof typeof ICONS): void {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICONS[icon]);
  svg.append(path);
  button.replaceChildren(svg);
}

function createButton(label: string, className = ""): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  setLabel(button, label);
  return button;
}

function setLabel(element: HTMLElement, label: string): void {
  element.setAttribute("aria-label", label);
  element.title = label;
}

interface MenuItem<T> {
  value: T;
  label: string;
}

/** A button that opens a list in which one entry is selected. */
class ChoiceMenu<T> {
  readonly root = document.createElement("div");
  private readonly button: HTMLButtonElement;
  private readonly list = document.createElement("div");
  private items: MenuItem<T>[] = [];

  constructor(
    label: string,
    public selected: T,
    private readonly describe: (item: MenuItem<T>) => string,
    private readonly onChoose: (value: T) => void,
  ) {
    this.root.className = "menu-anchor";
    this.button = createButton(label);
    this.button.setAttribute("aria-haspopup", "menu");
    this.list.className = "menu";
    this.list.setAttribute("role", "menu");
    this.list.setAttribute("aria-label", label);
    this.root.append(this.button, this.list);
    this.close();
    this.button.addEventListener("click", () => {
      if (this.list.hidden) this.open();
      else this.close();
    });
    this.root.addEventListener("keydown", (event) => this.onKey(event));
    document.addEventListener("click", (event) => {
      if (!this.root.contains(event.target as Node)) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  setItems(items: MenuItem<T>[]): void {
    this.items = items;
    this.render();
  }

  select(value: T): void {
    this.selected = value;
    this.render();
  }

  private render(): void {
    const current = this.items.find((item) => item.value === this.selected);
    this.button.textContent = current ? this.describe(current) : "";
    this.list.replaceChildren(
      ...this.items.map((item) => {
        const entry = document.createElement("button");
        entry.type = "button";
        entry.setAttribute("role", "menuitemradio");
        entry.setAttribute("aria-checked", String(item.value === this.selected));
        entry.textContent = item.label;
        entry.addEventListener("click", (event) => {
          event.stopPropagation();
          this.select(item.value);
          this.onChoose(item.value);
          this.close();
          this.button.focus({ preventScroll: true });
        });
        return entry;
      }),
    );
  }

  private open(): void {
    this.list.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this.list.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  private close(): void {
    this.list.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
  }

  private onKey(event: KeyboardEvent): void {
    if (!this.isOpen) return;
    const entries = [...this.list.querySelectorAll<HTMLElement>("button")];
    const index = entries.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      this.close();
      this.button.focus({ preventScroll: true });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      entries[(index + step + entries.length) % entries.length]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
}

export interface PlayerUiOptions {
  root: HTMLElement;
  video: HTMLVideoElement;
  messages: Messages;
  /** Known before any media is loaded. */
  duration: number;
  startAt: number;
  /** WebVTT with small pictures for the seek bar. */
  previewsUrl: string | null;
  captions: CaptionSource[];
  chapters: Chapter[];
  /** Picture in picture and the phone's own full screen show the bare video, without watermark. */
  allowBareVideo: boolean;
  onPlay: () => void;
  onSeek: (seconds: number) => void;
  onQuality: (index: number | null) => void;
  onAudioTrack: (index: number) => void;
}

/** The controls over the video. Keeps no state of its own: the video element is the truth. */
export class PlayerUi {
  private readonly quality: ChoiceMenu<number | null>;
  private readonly audio: ChoiceMenu<number>;
  private audioTracks: AudioTrack[] = [];
  private readonly spinner = document.createElement("div");
  private readonly bigPlay: HTMLButtonElement;
  private readonly controls = document.createElement("div");
  private readonly previews: { renew: () => void };
  private hideTimer: number | undefined;

  constructor(private readonly options: PlayerUiOptions) {
    const { root, video, messages, onSeek } = options;

    this.spinner.className = "spinner";
    this.spinner.hidden = true;
    this.bigPlay = createButton(messages.play, "big-play");
    setIcon(this.bigPlay, "play");
    this.bigPlay.addEventListener("click", () => this.toggle());

    const seek = document.createElement("input");
    seek.type = "range";
    seek.className = "seek";
    seek.min = "0";
    seek.step = "any";
    // Without a title, whose tooltip would cover the preview.
    seek.setAttribute("aria-label", messages.seek);
    let dragging = false;
    seek.addEventListener("input", () => {
      dragging = true;
      time.textContent = this.timeText(Number(seek.value));
    });
    seek.addEventListener("change", () => {
      dragging = false;
      onSeek(Number(seek.value));
    });

    const playButton = createButton(messages.play);
    playButton.addEventListener("click", () => this.toggle());
    const time = document.createElement("span");
    time.className = "time";

    const mute = createButton(messages.mute);
    mute.addEventListener("click", () => (video.muted = !video.muted));
    const volume = document.createElement("input");
    volume.type = "range";
    volume.className = "volume";
    volume.min = "0";
    volume.max = "1";
    volume.step = "0.05";
    setLabel(volume, messages.volume);
    volume.addEventListener("input", () => {
      video.volume = Number(volume.value);
      video.muted = video.volume === 0;
    });

    const speed = new ChoiceMenu<number>(
      messages.speed,
      1,
      (item) => `${item.value}x`,
      (rate) => (video.playbackRate = rate),
    );
    speed.setItems(
      SPEEDS.map((value) => ({ value, label: value === 1 ? messages.normalSpeed : `${value}x` })),
    );
    this.quality = new ChoiceMenu<number | null>(
      messages.quality,
      null,
      (item) => item.label,
      options.onQuality,
    );
    this.quality.root.hidden = true;
    this.audio = new ChoiceMenu<number>(
      messages.audio,
      0,
      ({ value, label }) => this.audioTracks[value]?.language?.split("-")[0]!.toUpperCase() ?? label,
      (index) => {
        audioChoice.save(this.audioTracks[index]?.language ?? null);
        options.onAudioTrack(index);
      },
    );
    this.audio.root.hidden = true;

    const languages = options.captions.map(({ language }) => language);
    const captions = attachCaptions({ root, video, sources: options.captions });
    const captionsMenu = new ChoiceMenu<string | null>(
      messages.captions,
      matchLanguage([captionChoice.load()], languages),
      () => "CC",
      (language) => showCaptions(language),
    );
    captionsMenu.root.classList.add("captions-menu");
    captionsMenu.root.hidden = languages.length === 0;
    captionsMenu.setItems([
      { value: null, label: messages.captionsOff },
      ...options.captions.map(({ language, label }) => ({ value: language, label })),
    ]);
    const applyCaptions = (language: string | null): void => {
      captionsMenu.root.classList.toggle("on", language !== null);
      captions.show(language);
    };
    const showCaptions = (language: string | null): void => {
      captionChoice.save(language);
      captionsMenu.select(language);
      applyCaptions(language);
    };
    applyCaptions(captionsMenu.selected);
    let lastLanguage = captionsMenu.selected;
    const toggleCaptions = (): void => {
      if (languages.length === 0) return;
      const { selected } = captionsMenu;
      lastLanguage = selected ?? lastLanguage;
      const preferred = [lastLanguage, document.documentElement.lang, ...navigator.languages];
      showCaptions(selected ? null : (matchLanguage(preferred, languages) ?? languages[0]!));
    };

    const row = document.createElement("div");
    row.className = "row";
    const spacer = document.createElement("div");
    spacer.className = "spacer";
    row.append(playButton, mute, volume, time, spacer, this.audio.root, captionsMenu.root, speed.root, this.quality.root);

    if (options.allowBareVideo && document.pictureInPictureEnabled) {
      const pip = createButton(messages.pictureInPicture);
      setIcon(pip, "pip");
      pip.addEventListener("click", () => {
        const change = document.pictureInPictureElement
          ? document.exitPictureInPicture()
          : video.requestPictureInPicture();
        void change.catch(() => undefined);
      });
      row.append(pip);
    } else {
      video.disablePictureInPicture = true;
    }

    const phoneVideo = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    const fullscreen = createButton(messages.fullscreen);
    setIcon(fullscreen, "fullscreen");
    const toggleFullscreen = (): void => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else if (document.fullscreenEnabled) void root.requestFullscreen().catch(() => undefined);
      else if (options.allowBareVideo) phoneVideo.webkitEnterFullscreen?.();
    };
    fullscreen.addEventListener("click", toggleFullscreen);
    if (
      document.fullscreenEnabled ||
      (options.allowBareVideo && phoneVideo.webkitEnterFullscreen !== undefined)
    ) {
      row.append(fullscreen);
    }
    document.addEventListener("fullscreenchange", () => {
      const isFull = document.fullscreenElement !== null;
      setIcon(fullscreen, isFull ? "exitFullscreen" : "fullscreen");
      setLabel(fullscreen, isFull ? messages.exitFullscreen : messages.fullscreen);
    });

    this.controls.className = "controls";
    const bar = document.createElement("div");
    bar.className = "seek-bar";
    bar.append(seek);
    const chapterMarks = attachChapterMarks(bar, options.chapters);
    this.controls.append(bar, row);
    root.append(this.spinner, this.bigPlay, this.controls);
    this.previews = attachPreviews({
      controls: this.controls,
      seek,
      getDuration: () => this.duration,
      previewsUrl: options.previewsUrl,
      chapters: options.chapters,
    });

    const update = (): void => {
      const position = this.position;
      seek.max = String(this.duration);
      if (!dragging) {
        seek.value = String(position);
        time.textContent = this.timeText(position);
      }
      chapterMarks.update(this.duration);
      const chapter = chapterAt(options.chapters, position)?.title;
      const text = formatTime(position);
      seek.setAttribute("aria-valuetext", chapter ? `${text}, ${chapter}` : text);
      const label = video.paused ? messages.play : messages.pause;
      if (playButton.title !== label) {
        setLabel(playButton, label);
        setIcon(playButton, video.paused ? "play" : "pause");
      }
      // Once playing, the middle of the picture belongs to the video.
      this.bigPlay.hidden = !video.paused;
    };
    const updateVolume = (): void => {
      volume.value = String(video.muted ? 0 : video.volume);
      setIcon(mute, video.muted ? "muted" : "volume");
      setLabel(mute, video.muted ? messages.unmute : messages.mute);
    };
    setIcon(playButton, "play");
    for (const event of ["play", "pause", "timeupdate", "durationchange", "seeking", "ended"]) {
      video.addEventListener(event, update);
    }
    video.addEventListener("volumechange", updateVolume);
    video.addEventListener("ratechange", () => speed.select(video.playbackRate));
    video.addEventListener("waiting", () => (this.spinner.hidden = false));
    for (const event of ["playing", "pause", "seeked"]) {
      video.addEventListener(event, () => (this.spinner.hidden = true));
    }
    video.addEventListener("click", () => this.toggle());
    video.addEventListener("dblclick", toggleFullscreen);
    video.addEventListener("contextmenu", (event) => event.preventDefault());
    update();
    updateVolume();

    const wake = (): void => this.wake();
    for (const event of ["pointermove", "pointerdown", "keydown"]) {
      root.addEventListener(event, wake);
    }
    video.addEventListener("play", wake);
    video.addEventListener("pause", wake);
    document.addEventListener("keydown", (event) => this.onKey(event, toggleFullscreen, toggleCaptions));
  }

  /** The session was extended. */
  renew(): void {
    this.previews.renew();
  }

  setQualities(qualities: Quality[]): void {
    this.quality.setItems([
      { value: null, label: this.options.messages.auto },
      ...qualities.map(({ index, name }) => ({ value: index, label: name })),
    ]);
    this.quality.root.hidden = qualities.length < 2;
  }

  setAudioTracks(tracks: AudioTrack[], current: number): void {
    this.audioTracks = tracks;
    this.audio.selected = current;
    this.audio.setItems(
      tracks.map(({ index, language, label }) => ({
        value: index,
        label: language ? label : this.options.messages.originalAudio,
      })),
    );
    this.audio.root.hidden = tracks.length < 2;
  }

  private get duration(): number {
    const { video, duration } = this.options;
    return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
  }

  /** Before anything is loaded this is where playback will start. */
  private get position(): number {
    const { video, startAt } = this.options;
    return video.readyState === 0 && video.currentTime === 0 ? startAt : video.currentTime;
  }

  private timeText(seconds: number): string {
    return `${formatTime(seconds)} / ${formatTime(this.duration)}`;
  }

  private toggle(): void {
    if (this.options.video.paused) this.options.onPlay();
    else this.options.video.pause();
  }

  private wake(): void {
    const { root, video } = this.options;
    root.classList.remove("idle");
    window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      const menuOpen = this.controls.querySelector('[aria-expanded="true"]') !== null;
      if (!video.paused && !menuOpen) root.classList.add("idle");
    }, HIDE_AFTER_MS);
  }

  private onKey(
    event: KeyboardEvent,
    toggleFullscreen: () => void,
    toggleCaptions: () => void,
  ): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const { video, onSeek } = this.options;
    const target = event.target as HTMLElement;
    // Space presses a focused button, and arrows move a focused slider.
    if (target.tagName === "BUTTON" && [" ", "Enter"].includes(event.key)) return;
    if (target.tagName === "INPUT" && event.key.startsWith("Arrow")) return;

    const changeVolume = (step: number): void => {
      video.volume = Math.min(1, Math.max(0, video.volume + step));
      video.muted = false;
    };
    const actions: Record<string, () => void> = {
      " ": () => this.toggle(),
      k: () => this.toggle(),
      ArrowLeft: () => onSeek(this.position - 5),
      ArrowRight: () => onSeek(this.position + 5),
      ArrowUp: () => changeVolume(0.1),
      ArrowDown: () => changeVolume(-0.1),
      m: () => (video.muted = !video.muted),
      f: toggleFullscreen,
      c: toggleCaptions,
    };
    const action = Object.hasOwn(actions, event.key) ? actions[event.key] : undefined;
    if (!action) return;
    event.preventDefault();
    action();
  }
}

/** Covers the player with an explanation, and a button when trying again can help. */
export function showMessage(
  root: HTMLElement,
  text: string,
  action?: { label: string; run: () => void },
): void {
  hideMessage(root);
  const box = document.createElement("div");
  box.className = "message";
  box.setAttribute("role", "alert");
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  box.append(paragraph);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", () => {
      box.remove();
      action.run();
    });
    box.append(button);
  }
  root.append(box);
}

export function hideMessage(root: HTMLElement): void {
  root.querySelector(".message")?.remove();
}
