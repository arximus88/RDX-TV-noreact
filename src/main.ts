import { mount } from "svelte";
import "./ui/tokens.css";
import "./ui/base.css";
import App from "./App.svelte";
import { registerTvKeys } from "./lib/platform/keys";
import { installNav } from "./lib/nav/nav";
import { initSounds, play } from "./lib/platform/sound";

registerTvKeys();
installNav();
void initSounds().then(() => play("startup", 0.6));

mount(App, { target: document.getElementById("app")! });
document.getElementById("boot")?.remove();
