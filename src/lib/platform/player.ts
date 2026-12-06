/**
 * Відтворення відео.
 *
 * - `AvPlayer` — апаратний плеєр Samsung (`webapis.avplay`). Малює на окремій відеоплощині
 *   під сторінкою; у DOM має бути `<object type="application/avplayer">`, а фон сторінки
 *   над ним — прозорий.
 * - `Html5Player` — `<video>`. На ТВ Samsung грає HLS нативно; у dev-браузері HLS
 *   підтягується через hls.js (лише в dev-збірці, у .wgt не потрапляє).
 */

export type PlayerState = "idle" | "loading" | "buffering" | "playing" | "paused" | "ended" | "error";

export interface PlayerEvents {
  state(s: PlayerState): void;
  time(currentSec: number, durationSec: number): void;
  error(message: string): void;
}

export type AspectMode = "fit" | "fill" | "stretch";

export interface Player {
  readonly kind: "avplay" | "html5";
  /** Швидкості, які цей плеєр справді вміє (1 — завжди є). */
  readonly speeds: readonly number[];
  load(url: string, startSec?: number): Promise<void>;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  setAspect(mode: AspectMode): void;
  /** false — плеєр відмовився (швидкість лишилась попередньою). */
  setSpeed(rate: number): boolean;
  destroy(): void;
}

/** Швидкості для `<video>`: `playbackRate` приймає будь-яке дробове значення. */
export const HTML5_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
/**
 * AVPlay `setSpeed(long)` приймає лише цілі ±2/4/8/16 — це trick play (для HTTP — «повторні seek»),
 * дробових 0.75/1.25/1.5 немає зовсім. Із прямих швидкостей пропонуємо лише 2×.
 */
export const AVPLAY_SPEEDS = [1, 2] as const;

export function hasAvPlay(): boolean {
  return Boolean(window.webapis?.avplay);
}

export function createPlayer(ev: PlayerEvents, video: HTMLVideoElement | null): Player {
  if (hasAvPlay()) return new AvPlayer(ev);
  if (!video) throw new Error("Немає ні AVPlay, ні <video>");
  return new Html5Player(ev, video);
}

/* ---------------- Samsung AVPlay ---------------- */

const DISPLAY: Record<AspectMode, string> = {
  fit: "PLAYER_DISPLAY_MODE_LETTER_BOX",
  fill: "PLAYER_DISPLAY_MODE_CROPPED_FULL",
  stretch: "PLAYER_DISPLAY_MODE_FULL_SCREEN",
};

class AvPlayer implements Player {
  readonly kind = "avplay" as const;
  readonly speeds = AVPLAY_SPEEDS;
  private seq = 0;
  private duration = 0;
  private aspect: AspectMode = "fit";
  private speed = 1;
  private readonly onVisibility = () => {
    const av = window.webapis?.avplay;
    if (!av) return;
    try {
      if (document.hidden) av.suspend();
      else av.restore();
    } catch {
      /* стан плеєра міг уже змінитись */
    }
  };

  constructor(private readonly ev: PlayerEvents) {
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  private get av() {
    return window.webapis!.avplay!;
  }

  async load(url: string, startSec = 0): Promise<void> {
    const seq = ++this.seq;
    const av = this.av;
    const alive = () => seq === this.seq;
    try {
      av.stop();
      av.close();
    } catch {
      /* нічого не було відкрито */
    }
    this.ev.state("loading");
    try {
      av.open(url);
      av.setDisplayRect(0, 0, 1920, 1080);
      av.setDisplayMethod(DISPLAY[this.aspect]);
      av.setListener({
        onbufferingstart: () => alive() && this.ev.state("buffering"),
        onbufferingcomplete: () => alive() && this.ev.state(av.getState() === "PAUSED" ? "paused" : "playing"),
        oncurrentplaytime: (ms) => alive() && this.ev.time(ms / 1000, this.duration),
        onstreamcompleted: () => alive() && this.ev.state("ended"),
        onerror: (type) => alive() && this.fail(`AVPlay: ${type}`),
      });
      await new Promise<void>((resolve, reject) => av.prepareAsync(resolve, reject));
      if (!alive()) return;
      this.duration = av.getDuration() / 1000;
      av.play();
      // seekTo до play() на частині прошивок дає INVALID_STATE.
      if (startSec > 3) av.seekTo(Math.floor(startSec * 1000));
      if (this.speed !== 1 && !this.applySpeed(this.speed)) this.speed = 1;
      this.ev.state("playing");
    } catch (err) {
      if (alive()) this.fail(`AVPlay: ${String((err as { name?: string })?.name ?? err)}`);
    }
  }

  private fail(msg: string) {
    this.ev.state("error");
    this.ev.error(msg);
  }

  play() {
    try {
      this.av.play();
      this.ev.state("playing");
    } catch {
      /* ще не готовий */
    }
  }
  pause() {
    try {
      this.av.pause();
      this.ev.state("paused");
    } catch {
      /* ще не готовий */
    }
  }
  seek(sec: number) {
    try {
      this.av.seekTo(Math.max(0, Math.floor(sec * 1000)));
    } catch {
      /* ще не готовий */
    }
  }
  setAspect(mode: AspectMode) {
    this.aspect = mode;
    try {
      this.av.setDisplayMethod(DISPLAY[mode]);
    } catch {
      /* ще не відкрито */
    }
  }
  private applySpeed(rate: number): boolean {
    if (!Number.isInteger(rate)) return false; // long: 1.5 тихо стало б 1
    try {
      this.av.setSpeed(rate);
      return true;
    } catch {
      return false; // NotSupportedError / InvalidValuesError для цього потоку
    }
  }
  setSpeed(rate: number): boolean {
    if (!this.applySpeed(rate)) return false;
    this.speed = rate;
    return true;
  }
  destroy() {
    this.seq++;
    document.removeEventListener("visibilitychange", this.onVisibility);
    try {
      this.av.stop();
      this.av.close();
    } catch {
      /* вже закрито */
    }
  }
}

/* ---------------- HTML5 <video> ---------------- */

interface HlsLike {
  loadSource(url: string): void;
  attachMedia(v: HTMLVideoElement): void;
  destroy(): void;
}

class Html5Player implements Player {
  readonly kind = "html5" as const;
  readonly speeds = HTML5_SPEEDS;
  private hls: HlsLike | null = null;
  private readonly off: Array<() => void> = [];

  constructor(
    private readonly ev: PlayerEvents,
    private readonly v: HTMLVideoElement,
  ) {
    const on = (name: string, fn: () => void) => {
      v.addEventListener(name, fn);
      this.off.push(() => v.removeEventListener(name, fn));
    };
    on("waiting", () => ev.state("buffering"));
    on("playing", () => ev.state("playing"));
    on("pause", () => !v.ended && ev.state("paused"));
    on("ended", () => ev.state("ended"));
    on("timeupdate", () => ev.time(v.currentTime, Number.isFinite(v.duration) ? v.duration : 0));
    on("error", () => {
      ev.state("error");
      ev.error(`Відео: код ${v.error?.code ?? "?"}`);
    });
  }

  async load(url: string, startSec = 0): Promise<void> {
    this.ev.state("loading");
    this.hls?.destroy();
    this.hls = null;
    const isHls = /\.m3u8(\?|$)/i.test(url);
    // Десктопний Chromium відповідає canPlayType("maybe"), але HLS не грає — у dev завжди hls.js.
    if (import.meta.env.DEV && isHls) {
      const { default: Hls } = await import("hls.js");
      const hls = new Hls({
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        // Частина CDN (tortuga) дає 403 на будь-який запит з Origin. AVPlay на ТВ Origin не шле,
        // а в dev-браузері пускаємо плейлисти й сегменти через dev-проксі.
        xhrSetup: (xhr, u) => xhr.open("GET", `/__proxy?url=${encodeURIComponent(u)}`, true),
      });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        this.ev.state("error");
        this.ev.error(`hls.js: ${d.details}${d.response?.code ? ` (HTTP ${d.response.code})` : ""} ${d.url ?? ""}`);
      });
      hls.loadSource(url);
      hls.attachMedia(this.v);
      this.hls = hls;
    } else {
      this.v.src = url;
    }
    if (startSec > 3) {
      this.v.addEventListener("loadedmetadata", () => (this.v.currentTime = startSec), { once: true });
    }
    try {
      await this.v.play();
    } catch {
      this.ev.state("paused");
    }
  }

  play() {
    void this.v.play().catch(() => undefined);
  }
  pause() {
    this.v.pause();
  }
  seek(sec: number) {
    this.v.currentTime = Math.max(0, sec);
  }
  setAspect(mode: AspectMode) {
    this.v.style.objectFit = mode === "fit" ? "contain" : mode === "fill" ? "cover" : "fill";
  }
  setSpeed(rate: number): boolean {
    // defaultPlaybackRate переживає зміну src (load() скидає playbackRate до нього).
    this.v.defaultPlaybackRate = rate;
    this.v.playbackRate = rate;
    return true;
  }
  destroy() {
    this.off.forEach((f) => f());
    this.hls?.destroy();
    this.v.removeAttribute("src");
    this.v.load();
  }
}
