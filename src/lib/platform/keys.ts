/**
 * Клавіші пульта Samsung і клавіатури ПК, зведені до логічних дій.
 *
 * Стрілки, Enter і Back телевізор доставляє завжди. Медіакнопки, кольорові
 * та канали — лише після `tizen.tvinputdevice.registerKey`, тому реєструємо їх на старті.
 */

export type Action =
  | "up"
  | "down"
  | "left"
  | "right"
  | "ok"
  | "back"
  | "playPause"
  | "play"
  | "pause"
  | "stop"
  | "forward"
  | "rewind"
  | "next"
  | "prev"
  | "red"
  | "green"
  | "yellow"
  | "blue"
  | "info";

const BY_CODE: Record<number, Action> = {
  37: "left",
  38: "up",
  39: "right",
  40: "down",
  13: "ok",
  10009: "back", // Tizen Return
  8: "back", // Backspace (поза полями вводу)
  27: "back", // Escape
  10252: "playPause",
  415: "play",
  19: "pause",
  413: "stop",
  417: "forward",
  412: "rewind",
  10233: "next",
  10232: "prev",
  427: "next", // ChannelUp
  428: "prev", // ChannelDown
  403: "red",
  404: "green",
  405: "yellow",
  406: "blue",
  457: "info",
};

const BY_KEY: Record<string, Action> = {
  ArrowLeft: "left",
  ArrowUp: "up",
  ArrowRight: "right",
  ArrowDown: "down",
  Enter: "ok",
  Escape: "back",
  XF86Back: "back",
  GoBack: "back",
  " ": "playPause",
  MediaPlayPause: "playPause",
  MediaPlay: "play",
  MediaPause: "pause",
  MediaStop: "stop",
  MediaFastForward: "forward",
  MediaRewind: "rewind",
  MediaTrackNext: "next",
  MediaTrackPrevious: "prev",
};

const REGISTERED_KEYS = [
  "MediaPlayPause",
  "MediaPlay",
  "MediaPause",
  "MediaStop",
  "MediaFastForward",
  "MediaRewind",
  "MediaTrackNext",
  "MediaTrackPrevious",
  "ChannelUp",
  "ChannelDown",
  "ColorF0Red",
  "ColorF1Green",
  "ColorF2Yellow",
  "ColorF3Blue",
  "Info",
];

export function registerTvKeys(): void {
  const dev = window.tizen?.tvinputdevice;
  if (!dev) return;
  if (dev.registerKeyBatch) {
    try {
      dev.registerKeyBatch(REGISTERED_KEYS);
      return;
    } catch {
      /* падаємо на поштучну реєстрацію */
    }
  }
  for (const k of REGISTERED_KEYS) {
    try {
      dev.registerKey(k);
    } catch {
      /* клавіші може не бути на цій моделі */
    }
  }
}

export function isTextField(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement).isContentEditable;
}

/** Логічна дія для події або null. Backspace у полі вводу не є «назад». */
export function actionOf(e: KeyboardEvent): Action | null {
  if ((e.keyCode === 8 || e.key === "Backspace") && isTextField(document.activeElement)) return null;
  if (e.key === " " && isTextField(document.activeElement)) return null;
  return BY_KEY[e.key] ?? BY_CODE[e.keyCode] ?? null;
}

export function exitApp(): void {
  try {
    window.tizen?.application?.getCurrentApplication().exit();
  } catch {
    /* у браузері виходу немає */
  }
}
