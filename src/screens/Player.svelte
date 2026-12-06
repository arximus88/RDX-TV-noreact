<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { availableKeys, stream, type StreamData } from "../lib/sources";
  import { navScope, onAction } from "../lib/nav/nav";
  import { createPlayer, hasAvPlay, type AspectMode, type Player, type PlayerState } from "../lib/platform/player";
  import { router, type PlayRequest } from "../lib/router.svelte";
  import { library } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import Chip from "../ui/Chip.svelte";
  import ProgressBar from "../ui/ProgressBar.svelte";
  import Spinner from "../ui/Spinner.svelte";

  let { req }: { req: PlayRequest } = $props();

  const avplay = hasAvPlay();
  let video = $state<HTMLVideoElement | null>(null);
  let player: Player | null = null;

  let episode = $state({ season: 1, episode: 1 });
  let data = $state<StreamData | null>(null);
  let quality = $state("");
  let pstate = $state<PlayerState>("idle");
  let error = $state("");
  let cur = $state(0);
  let dur = $state(0);
  let osd = $state(true);
  let pendingSeek = $state<number | null>(null);
  let aspect = $state<AspectMode>("fit");
  let showQualities = $state(false);

  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setInterval> | undefined;

  const isSeries = $derived(req.isSeries);
  const shownTime = $derived(pendingSeek ?? cur);

  function fmt(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  function pickUrl(d: StreamData, label: string): string | null {
    const q = d.qualities.find((x) => x.label === label) ?? d.qualities[d.qualities.length - 1];
    // HLS стартує швидше й не тягне монолітний MP4 у пам'ять.
    return q ? (q.hlsUrl ?? q.mp4Url ?? null) : null;
  }

  function bumpOsd() {
    osd = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (pstate === "playing" && !showQualities) osd = false;
    }, 4000);
  }

  function saveProgress() {
    if (cur < 5 || !dur) return;
    library.saveProgress({
      url: req.url,
      title: req.title,
      poster: req.poster,
      source: req.source,
      entityType: req.entityType,
      translatorId: req.translatorId,
      season: episode.season,
      episode: episode.episode,
      positionSec: cur,
      durationSec: dur,
    });
  }

  async function start(season: number, ep: number, startSec: number) {
    saveProgress();
    episode = { season, episode: ep };
    error = "";
    data = null;
    cur = 0;
    dur = 0;
    pstate = "loading";
    try {
      const d = await stream(req.url, req.translatorId, season, ep);
      data = d;
      quality = quality && d.qualities.some((q) => q.label === quality) ? quality : d.defaultQuality;
      const url = pickUrl(d, quality);
      if (!url) throw new Error("Джерело не віддало посилання на відео");
      await player!.load(url, startSec);
    } catch (e) {
      pstate = "error";
      error = e instanceof Error ? e.message : String(e);
    }
    bumpOsd();
  }

  function nextKey(): { season: number; episode: number } | null {
    const keys = availableKeys(req.url);
    const { season, episode: ep } = episode;
    if (keys.has(`${req.translatorId}|${season}|${ep + 1}`)) return { season, episode: ep + 1 };
    if (keys.has(`${req.translatorId}|${season + 1}|1`)) return { season: season + 1, episode: 1 };
    return null;
  }

  function prevKey(): { season: number; episode: number } | null {
    const { season, episode: ep } = episode;
    if (ep > 1) return { season, episode: ep - 1 };
    return null;
  }

  function goNext() {
    const n = nextKey();
    if (n) void start(n.season, n.episode, 0);
  }
  function goPrev() {
    const p = prevKey();
    if (p) void start(p.season, p.episode, 0);
  }

  function toggle() {
    if (pstate === "playing" || pstate === "buffering") player?.pause();
    else player?.play();
    bumpOsd();
  }

  function seekBy(delta: number) {
    const base = pendingSeek ?? cur;
    pendingSeek = Math.max(0, Math.min(dur || Infinity, base + delta));
    bumpOsd();
    clearTimeout(seekTimer);
    // Зводимо серію натискань в один seek: AVPlay не любить частих seekTo.
    seekTimer = setTimeout(() => {
      if (pendingSeek !== null) player?.seek(pendingSeek);
      cur = pendingSeek ?? cur;
      pendingSeek = null;
    }, 700);
  }

  function changeQuality(label: string) {
    showQualities = false;
    if (!data || label === quality) return;
    quality = label;
    const url = pickUrl(data, label);
    if (url) void player?.load(url, cur);
  }

  function cycleAspect() {
    aspect = aspect === "fit" ? "fill" : aspect === "fill" ? "stretch" : "fit";
    player?.setAspect(aspect);
    bumpOsd();
  }

  function close() {
    saveProgress();
    router.close();
  }

  const step = () => library.settings.seekStepSec;

  const offAction = onAction((a) => {
    switch (a) {
      case "back":
        if (showQualities) showQualities = false;
        else if (osd && pstate === "playing") osd = false;
        else close();
        return true;
      case "playPause":
        toggle();
        return true;
      case "play":
        player?.play();
        bumpOsd();
        return true;
      case "pause":
        player?.pause();
        bumpOsd();
        return true;
      case "stop":
        close();
        return true;
      case "forward":
        seekBy(step() * 3);
        return true;
      case "rewind":
        seekBy(-step() * 3);
        return true;
      case "next":
        goNext();
        return true;
      case "prev":
        goPrev();
        return true;
    }
    if (!osd) {
      // Прихований OSD: стрілки — перемотка, OK — пауза, вгору/вниз — показати керування.
      if (a === "left") seekBy(-step());
      else if (a === "right") seekBy(step());
      else if (a === "ok") toggle();
      else bumpOsd();
      return true;
    }
    bumpOsd();
    return false; // навігація по кнопках OSD
  });

  onMount(() => {
    if (avplay) document.documentElement.classList.add("video-plane");
    player = createPlayer(
      {
        state: (s) => {
          pstate = s;
          if (s === "ended") {
            saveProgress();
            if (library.settings.autoplayNext && nextKey()) goNext();
            else osd = true;
          }
          if (s === "paused") osd = true;
        },
        time: (c, d) => {
          cur = c;
          if (d) dur = d;
        },
        error: (m) => (error = m),
      },
      video,
    );
    void start(req.season, req.episode, req.startSec);
    saveTimer = setInterval(saveProgress, 15_000);
  });

  onDestroy(() => {
    offAction();
    clearTimeout(hideTimer);
    clearTimeout(seekTimer);
    clearInterval(saveTimer);
    player?.destroy();
    document.documentElement.classList.remove("video-plane");
  });
</script>

<div class="player" class:plane={avplay} use:navScope>
  {#if avplay}
    <object type="application/avplayer" class="surface" title="video"></object>
  {:else}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} class="surface" playsinline></video>
  {/if}

  {#if pstate === "loading" || pstate === "buffering"}
    <div class="center"><Spinner size={96} /></div>
  {/if}

  {#if error}
    <div class="error">
      <h2>Не вдалося відтворити</h2>
      <p>{error}</p>
      <div class="row">
        <Button icon="rotateCw" autofocus onclick={() => start(episode.season, episode.episode, cur)}>Ще раз</Button>
        <Button icon="x" onclick={close}>Закрити</Button>
      </div>
    </div>
  {:else}
    <div class="osd" class:hidden={!osd}>
      <div class="top">
        <h1>{req.title}</h1>
        {#if isSeries}<p>Сезон {episode.season} · Серія {episode.episode}</p>{/if}
      </div>
      <div class="bottom">
        <div class="timeline">
          <span>{fmt(shownTime)}</span>
          <div class="bar"><ProgressBar value={dur ? shownTime / dur : 0} height={8} /></div>
          <span>{dur ? fmt(dur) : "--:--"}</span>
        </div>
        <div class="controls" data-nav-group>
          {#if isSeries}<Button variant="ghost" icon="skipBack" label="Попередня серія" disabled={!prevKey()} onclick={goPrev} />{/if}
          <Button variant="ghost" icon="rotateCcw" label="Назад на {step()} с" onclick={() => seekBy(-step())} />
          <Button
            variant="primary"
            icon={pstate === "playing" || pstate === "buffering" ? "pause" : "play"}
            iconFill
            label="Пауза / відтворення"
            autofocus
            onclick={toggle}
          />
          <Button variant="ghost" icon="rotateCw" label="Вперед на {step()} с" onclick={() => seekBy(step())} />
          {#if isSeries}<Button variant="ghost" icon="skipForward" label="Наступна серія" disabled={!nextKey()} onclick={goNext} />{/if}
          <span class="spacer"></span>
          {#if data && data.qualities.length > 1}
            <Button icon="settings" onclick={() => (showQualities = !showQualities)}>{quality}</Button>
          {/if}
          <Button onclick={cycleAspect}>{aspect === "fit" ? "Вписати" : aspect === "fill" ? "Заповнити" : "Розтягнути"}</Button>
        </div>
        {#if showQualities && data}
          <div class="qualities" data-nav-group>
            {#each data.qualities as q (q.label)}
              <Chip selected={q.label === quality} autofocus={q.label === quality} onclick={() => changeQuality(q.label)}>{q.label}</Chip>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .player {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: #000;
  }
  .player.plane {
    background: transparent;
  }
  .surface {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: transparent;
  }
  .center {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .osd {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    transition: opacity var(--dur-slow) var(--ease);
  }
  .osd.hidden {
    opacity: 0;
  }
  .top {
    padding: var(--safe-y) var(--safe-x) var(--s-9);
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.75), rgba(0, 0, 0, 0));
  }
  .top h1 {
    font-size: var(--t-xl);
  }
  .top p {
    color: var(--text-dim);
  }
  .bottom {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
    padding: var(--s-9) var(--safe-x) var(--safe-y);
    background: linear-gradient(0deg, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0));
  }
  .timeline {
    display: flex;
    align-items: center;
    gap: var(--s-5);
    font-size: var(--t-s);
    font-variant-numeric: tabular-nums;
    color: var(--text-dim);
  }
  .bar {
    flex: 1;
  }
  .controls,
  .qualities,
  .row {
    display: flex;
    align-items: center;
    gap: var(--s-4);
  }
  .spacer {
    flex: 1;
  }
  .error {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-4);
    background: var(--scrim);
    text-align: center;
  }
  .error p {
    max-width: 1000px;
    color: var(--text-dim);
  }
</style>
