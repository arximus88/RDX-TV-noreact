import { mount } from "svelte";
import "./ui/tokens.css";
import "./ui/base.css";
import App from "./App.svelte";
import { registerTvKeys } from "./lib/platform/keys";
import { installNav } from "./lib/nav/nav";
import { initSounds, play } from "./lib/platform/sound";
import { initTvProxy } from "./lib/net/http";

registerTvKeys();
installNav();
void initSounds().then(() => play("startup", 0.6));

// Проксі піднімаємо до першого запиту каталогу; заставка #boot тим часом на екрані.
// (IIFE-збірка для file:// не дозволяє top-level await.)
void initTvProxy().finally(() => {
  mount(App, { target: document.getElementById("app")! });
  document.getElementById("boot")?.remove();
});
