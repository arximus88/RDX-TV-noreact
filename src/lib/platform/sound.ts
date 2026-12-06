/**
 * Короткі звуки інтерфейсу через Web Audio: буфери декодуються один раз,
 * тож відтворення не гальмує навіть на слабкому ТВ.
 */
import { library } from "../store/library.svelte";

export type Sound = "move" | "open" | "click" | "startup";

const FILES: Record<Sound, string> = {
  move: "./sounds/move.mp3",
  open: "./sounds/open.mp3",
  click: "./sounds/click.mp3",
  startup: "./sounds/startup.mp3",
};

let ctx: AudioContext | null = null;
const buffers = new Map<Sound, AudioBuffer>();
let lastMove = 0;

async function loadAll(): Promise<void> {
  if (!ctx) return;
  await Promise.all(
    (Object.keys(FILES) as Sound[]).map(async (k) => {
      try {
        const data = await (await fetch(FILES[k])).arrayBuffer();
        buffers.set(k, await ctx!.decodeAudioData(data));
      } catch {
        /* без звуку — не біда */
      }
    }),
  );
}

export function initSounds(): Promise<void> {
  if (ctx || typeof AudioContext === "undefined") return Promise.resolve();
  ctx = new AudioContext();
  return loadAll();
}

export function play(s: Sound, volume = 0.5): void {
  if (!ctx || !library.settings.uiSounds) return;
  if (s === "move") {
    const now = performance.now();
    if (now - lastMove < 60) return; // затиснута стрілка не має тріщати
    lastMove = now;
  }
  const buf = buffers.get(s);
  if (!buf) return;
  if (ctx.state === "suspended") void ctx.resume();
  const src = ctx.createBufferSource();
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.buffer = buf;
  src.connect(gain).connect(ctx.destination);
  src.start();
}
