<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { availableKeys, stream, type StreamData } from "../lib/sources";
  import type { Translator } from "../lib/sources/types";
  import { focusEl, navScope, onAction } from "../lib/nav/nav";
  import { createPlayer, hasAvPlay, type AspectMode, type Player, type PlayerState } from "../lib/platform/player";
  import { router, type PlayRequest } from "../lib/router.svelte";
  import { library } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import Chip from "../ui/Chip.svelte";
  import Icon from "../ui/Icon.svelte";
  import ProgressBar from "../ui/ProgressBar.svelte";
  import Spinner from "../ui/Spinner.svelte";

  let { req }: { req: PlayRequest } = $props();

  type Ep = { season: number; episode: number };
  type Panel = "settings" | "episodes" | null;

  const avplay = hasAvPlay();
  let video = $state<HTMLVideoElement | null>(null);
  let player: Player | null = null;

  // Початкові значення беруться з запиту один раз: далі озвучку й серію міняє сам плеєр.
  const initial = (() => ({ tid: req.translatorId, meta: req.meta }))();
  let translatorId = $state(initial.tid);
  let episode = $state<Ep>({ season: 1, episode: 1 });
  let data = $state<StreamData | null>(null);
  let quality = $state("");
  let pstate = $state<PlayerState>("idle");
  let error = $state("");
  let cur = $state(0);
  let dur = $state(0);
  let osd = $state(true);
  let pendingSeek = $state<number | null>(null);
  let aspect = $state<AspectMode>("fit");
  let speed = $state(1);
  let speeds = $state<readonly number[]>([1]);
  let panel = $state<Panel>(null);
  let panelSeason = $state(1);
  let keys = $state<Set<string>>(new Set());
  let toast = $state("");

  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setInterval> | undefined;
  /** Номер запуску: відповідь застарілого stream() не перезаписує новий вибір. */
  let startSeq = 0;

  const isSeries = $derived(req.isSeries);
  const shownTime = $derived(pendingSeek ?? cur);
  const playing = $derived(pstate === "playing" || pstate === "buffering");

  const num = (s: string | undefined) => {
    const n = parseInt(s ?? "", 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  };

  /** Озвучки з деталей; без них — лише поточна (назву взяти нізвідки). */
  const translators = $derived<Translator[]>(
    initial.meta?.translators.length
      ? initial.meta.translators
      : [{ id: initial.tid, name: "Поточна", isActive: true, isPremium: false }],
  );
  const translatorName = $derived(translators.find((t) => t.id === translatorId)?.name ?? "");

  /** Серії озвучки за кешем потоків; якщо про неї нічого не відомо — з деталей. */
  function episodesOf(tid: string): Ep[] {
    const out: Ep[] = [];
    for (const k of keys) {
      const [t, s, e] = k.split("|");
      if (t === tid) out.push({ season: num(s), episode: num(e) });
    }
    if (!out.length) for (const e of initial.meta?.episodes ?? []) out.push({ season: num(e.seasonId), episode: num(e.episodeId) });
    return out.sort((a, b) => a.season - b.season || a.episode - b.episode);
  }

  const epList = $derived(isSeries ? episodesOf(translatorId) : []);
  const seasons = $derived([...new Set(epList.map((e) => e.season))]);
  const panelEpisodes = $derived(epList.filter((e) => e.season === panelSeason));
  const epIndex = $derived(epList.findIndex((e) => e.season === episode.season && e.episode === episode.episode));
  const nextEp = $derived<Ep | null>(epIndex >= 0 ? (epList[epIndex + 1] ?? null) : null);
  const prevEp = $derived<Ep | null>(epIndex > 0 ? epList[epIndex - 1] : null);

  function epTitle(e: Ep): string {
    const t = initial.meta?.episodes.find((x) => num(x.seasonId) === e.season && num(x.episodeId) === e.episode)?.title;
    return t || `Серія ${e.episode}`;
  }

  function fmt(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  function speedLabel(r: number): string {
    return r === 1 ? "Звичайна" : `${String(r).replace(".", ",")}×`;
  }

  function pickUrl(d: StreamData, label: string): string | null {
    const q = d.qualities.find((x) => x.label === label) ?? d.qualities[d.qualities.length - 1];
    // HLS стартує швидше й не тягне монолітний MP4 у пам'ять.
    return q ? (q.hlsUrl ?? q.mp4Url ?? null) : null;
  }

  function showToast(text: string) {
    toast = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = ""), 4000);
  }

  function bumpOsd() {
    osd = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (pstate === "playing" && !panel) osd = false;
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
      translatorId,
      season: episode.season,
      episode: episode.episode,
      positionSec: cur,
      durationSec: dur,
    });
  }

  /** Інші озвучки, у яких є ця серія (порядок — як у деталях). */
  function fallbackTranslators(tid: string, season: number, ep: number): Translator[] {
    return translators.filter((t) => t.id !== tid && keys.has(`${t.id}|${season}|${ep}`));
  }

  async function start(season: number, ep: number, startSec: number, tid = translatorId) {
    const seq = ++startSeq;
    saveProgress();
    episode = { season, episode: ep };
    translatorId = tid;
    error = "";
    data = null;
    cur = 0;
    dur = 0;
    pstate = "loading";
    try {
      let d: StreamData;
      try {
        d = await stream(req.url, tid, season, ep);
      } catch (e) {
        // Цієї серії немає (чи не віддалась) в обраній озвучці — пробуємо інші, де вона є.
        let found: { d: StreamData; t: Translator } | null = null;
        for (const t of fallbackTranslators(tid, season, ep)) {
          try {
            found = { d: await stream(req.url, t.id, season, ep), t };
            break;
          } catch {
            /* наступна */
          }
          if (seq !== startSeq) return;
        }
        if (!found) throw e;
        d = found.d;
        translatorId = found.t.id;
        showToast(`Озвучку змінено на «${found.t.name}»`);
      }
      if (seq !== startSeq) return;
      keys = availableKeys(req.url);
      data = d;
      quality = quality && d.qualities.some((q) => q.label === quality) ? quality : d.defaultQuality;
      const url = pickUrl(d, quality);
      if (!url) throw new Error("Джерело не віддало посилання на відео");
      await player!.load(url, startSec);
    } catch (e) {
      if (seq !== startSeq) return;
      pstate = "error";
      error = e instanceof Error ? e.message : String(e);
    }
    bumpOsd();
  }

  function goEp(e: Ep | null) {
    if (e) void start(e.season, e.episode, 0);
  }

  function toggle() {
    if (playing) player?.pause();
    else player?.play();
    bumpOsd();
  }

  function seekBy(delta: number) {
    if (!data) return;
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

  /* ---------- Налаштування ---------- */

  function openPanel(p: Exclude<Panel, null>) {
    panelSeason = episode.season;
    panel = p;
    osd = true;
    clearTimeout(hideTimer);
  }

  function closePanel() {
    panel = null;
    bumpOsd();
  }

  function changeTranslator(tid: string) {
    if (tid === translatorId && !error) return closePanel();
    panel = null;
    if (!isSeries) return void start(1, 1, cur, tid);
    const list = episodesOf(tid);
    const same = list.find((e) => e.season === episode.season && e.episode === episode.episode);
    if (same) return void start(same.season, same.episode, cur, tid);
    // Найближча серія: спершу в тому ж сезоні, далі — найближчий сезон.
    const near = [...list].sort(
      (a, b) =>
        Math.abs(a.season - episode.season) - Math.abs(b.season - episode.season) ||
        Math.abs(a.episode - episode.episode) - Math.abs(b.episode - episode.episode),
    )[0];
    if (!near) return void start(episode.season, episode.episode, cur, tid);
    showToast(`У цій озвучці немає S${episode.season}E${episode.episode} — вмикаю S${near.season}E${near.episode}`);
    void start(near.season, near.episode, 0, tid);
  }

  function changeQuality(label: string) {
    if (!data || label === quality) return;
    quality = label;
    const url = pickUrl(data, label);
    if (url) void player?.load(url, cur);
  }

  function changeSpeed(r: number) {
    if (r === speed) return;
    if (player?.setSpeed(r)) speed = r;
    else showToast("Ця швидкість не підтримується для цього потоку");
  }

  function changeAspect(m: AspectMode) {
    aspect = m;
    player?.setAspect(m);
  }

  function pickEpisode(e: Ep) {
    panel = null;
    if (e.season === episode.season && e.episode === episode.episode && !error) return bumpOsd();
    void start(e.season, e.episode, 0);
  }

  const ASPECTS: Array<[AspectMode, string]> = [
    ["fit", "Вписати"],
    ["fill", "Заповнити"],
    ["stretch", "Розтягнути"],
  ];

  function close() {
    saveProgress();
    router.close();
  }

  const step = () => library.settings.seekStepSec;

  /** Фокус у ряду кнопок OSD: звідти «вниз» відкриває налаштування. */
  const inControls = () => Boolean(document.activeElement?.closest(".controls"));

  const offAction = onAction((a) => {
    switch (a) {
      case "back":
        if (panel) closePanel();
        else if (error) close();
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
        goEp(nextEp);
        return true;
      case "prev":
        goEp(prevEp);
        return true;
    }
    // Відкрита панель чи екран помилки — звичайна навігація по кнопках.
    if (panel || error) return false;
    if (!osd) {
      // Прихований OSD: стрілки — перемотка, OK — пауза, вгору/вниз — показати керування.
      if (a === "left") seekBy(-step());
      else if (a === "right") seekBy(step());
      else if (a === "ok") toggle();
      else bumpOsd();
      return true;
    }
    bumpOsd();
    if (a === "down" && inControls()) {
      openPanel("settings");
      return true;
    }
    return false; // навігація по кнопках OSD
  });

  /**
   * Фокус на обраному елементі панелі (автофокус чипа спрацював би для кожної секції).
   * setTimeout — після мікрозадачі navScope, яка ставить фокус на перший елемент.
   */
  function focusSelected(node: HTMLElement) {
    const pick = (sel: string) => node.querySelector<HTMLElement>(sel);
    // У списку серій — поточна серія, а не вкладка сезону.
    const t = setTimeout(() => focusEl(pick(".episodes [aria-pressed='true']") ?? pick("[aria-pressed='true']")));
    return { destroy: () => clearTimeout(t) };
  }

  onMount(() => {
    if (avplay) document.documentElement.classList.add("video-plane");
    keys = availableKeys(req.url);
    player = createPlayer(
      {
        state: (s) => {
          pstate = s;
          if (s === "ended") {
            saveProgress();
            if (library.settings.autoplayNext && nextEp) goEp(nextEp);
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
    speeds = player.speeds;
    void start(req.season, req.episode, req.startSec);
    saveTimer = setInterval(saveProgress, 15_000);
  });

  onDestroy(() => {
    offAction();
    clearTimeout(hideTimer);
    clearTimeout(seekTimer);
    clearTimeout(toastTimer);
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

  {#if error && !panel}
    <div class="error">
      <Icon name="circleAlert" size={72} stroke={1.5} />
      <h2>Не вдалося відтворити</h2>
      <p>{error}</p>
      <div class="row">
        <Button icon="rotateCw" autofocus onclick={() => start(episode.season, episode.episode, cur)}>Ще раз</Button>
        {#if translators.length > 1}
          <Button icon="languages" onclick={() => openPanel("settings")}>Інша озвучка</Button>
        {/if}
        <Button icon="x" onclick={close}>Закрити</Button>
      </div>
    </div>
  {:else if !error}
    <div class="osd" class:hidden={!osd || panel}>
      <div class="top">
        <h1>{req.title}</h1>
        <p class="sub">
          {#if isSeries}<span>Сезон {episode.season} · Серія {episode.episode}</span>{/if}
          {#if translatorName && translators.length > 1}<span class="voice">{translatorName}</span>{/if}
        </p>
      </div>
      <div class="bottom">
        <div class="timeline">
          <span class="time">{fmt(shownTime)}</span>
          <div class="bar"><ProgressBar value={dur ? shownTime / dur : 0} height={8} /></div>
          <span class="time">{dur ? fmt(dur) : "--:--"}</span>
        </div>
        <div class="controls" data-nav-group>
          {#if isSeries}<Button variant="ghost" icon="skipBack" label="Попередня серія" disabled={!prevEp} onclick={() => goEp(prevEp)} />{/if}
          <Button variant="ghost" icon="rotateCcw" label="Назад на {step()} с" onclick={() => seekBy(-step())} />
          <Button variant="primary" icon={playing ? "pause" : "play"} iconFill label="Пауза / відтворення" autofocus onclick={toggle} />
          <Button variant="ghost" icon="rotateCw" label="Вперед на {step()} с" onclick={() => seekBy(step())} />
          {#if isSeries}<Button variant="ghost" icon="skipForward" label="Наступна серія" disabled={!nextEp} onclick={() => goEp(nextEp)} />{/if}
          <span class="spacer"></span>
          {#if isSeries && epList.length > 1}
            <Button icon="listVideo" onclick={() => openPanel("episodes")}>Серії</Button>
          {/if}
          <Button icon="settings" onclick={() => openPanel("settings")}>Налаштування</Button>
        </div>
      </div>
    </div>
  {/if}

  {#if panel}
    <div class="panel-scrim"></div>
    <aside class="panel" use:navScope>
      {#if panel === "settings"}
        <h2 class="panel-title"><Icon name="settings" size={32} /> Налаштування</h2>
        <div class="panel-body" use:focusSelected>
          {#if translators.length > 1}
            <section>
              <h3><Icon name="languages" size={24} /> Озвучка</h3>
              <div class="chips" data-nav-group>
                {#each translators as t (t.id)}
                  <Chip selected={t.id === translatorId} onclick={() => changeTranslator(t.id)}>{t.name}</Chip>
                {/each}
              </div>
            </section>
          {/if}
          {#if data && data.qualities.length > 1}
            <section>
              <h3><Icon name="sparkles" size={24} /> Якість</h3>
              <div class="chips" data-nav-group>
                {#each data.qualities as q (q.label)}
                  <Chip selected={q.label === quality} onclick={() => changeQuality(q.label)}>{q.label}</Chip>
                {/each}
              </div>
            </section>
          {/if}
          {#if speeds.length > 1}
            <section>
              <h3><Icon name="history" size={24} /> Швидкість</h3>
              <div class="chips" data-nav-group>
                {#each speeds as r (r)}
                  <Chip selected={r === speed} onclick={() => changeSpeed(r)}>{speedLabel(r)}</Chip>
                {/each}
              </div>
              {#if avplay}<p class="note">Плеєр телевізора не підтримує дробових швидкостей.</p>{/if}
            </section>
          {/if}
          <section>
            <h3><Icon name="tv" size={24} /> Формат кадру</h3>
            <div class="chips" data-nav-group>
              {#each ASPECTS as [m, label] (m)}
                <Chip selected={m === aspect} onclick={() => changeAspect(m)}>{label}</Chip>
              {/each}
            </div>
          </section>
        </div>
      {:else}
        <h2 class="panel-title"><Icon name="listVideo" size={32} /> Серії</h2>
        <div class="panel-body" use:focusSelected>
          {#if seasons.length > 1}
            <div class="chips seasons" data-nav-group>
              {#each seasons as s (s)}
                <Chip selected={s === panelSeason} onclick={() => (panelSeason = s)}>Сезон {s}</Chip>
              {/each}
            </div>
          {/if}
          <div class="episodes" data-nav-group>
            {#each panelEpisodes as e (e.season + ":" + e.episode)}
              {@const current = e.season === episode.season && e.episode === episode.episode}
              <Chip selected={current} onclick={() => pickEpisode(e)}>{epTitle(e)}</Chip>
            {/each}
          </div>
        </div>
      {/if}
      <p class="panel-hint">«Назад» — закрити</p>
    </aside>
  {/if}

  {#if toast}
    <div class="toast"><Icon name="languages" size={26} />{toast}</div>
  {/if}
</div>

<style>
  .player {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: #000;
    overflow: hidden;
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

  /* ---------- OSD ---------- */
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
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.8) 0%, rgba(0, 0, 0, 0.45) 55%, rgba(0, 0, 0, 0) 100%);
  }
  .top h1 {
    font-size: var(--t-xl);
    line-height: var(--lh-tight);
    text-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
  }
  .sub {
    display: flex;
    align-items: center;
    gap: var(--s-4);
    margin-top: var(--s-2);
    color: var(--text-dim);
    font-size: var(--t-m);
  }
  .voice {
    padding: 2px var(--s-3);
    border-radius: var(--r-s);
    background: rgba(255, 255, 255, 0.12);
    color: var(--text);
    font-size: var(--t-s);
  }
  .bottom {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
    padding: var(--s-9) var(--safe-x) var(--safe-y);
    background: linear-gradient(0deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.55) 55%, rgba(0, 0, 0, 0) 100%);
  }
  .timeline {
    display: flex;
    align-items: center;
    gap: var(--s-5);
    font-size: var(--t-m);
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .time {
    min-width: 110px;
  }
  .time:last-child {
    text-align: right;
    color: var(--text-dim);
  }
  .bar {
    flex: 1;
  }
  .controls,
  .row {
    display: flex;
    align-items: center;
    gap: var(--s-4);
  }
  .spacer {
    flex: 1;
  }

  /* ---------- Помилка ---------- */
  .error {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-4);
    background: var(--scrim);
    color: var(--text-dim);
    text-align: center;
  }
  .error h2 {
    color: var(--text);
    font-size: var(--t-xl);
  }
  .error p {
    max-width: 1000px;
    margin-bottom: var(--s-4);
  }

  /* ---------- Панелі ---------- */
  .panel-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, rgba(0, 0, 0, 0.15) 0%, rgba(0, 0, 0, 0.65) 55%);
  }
  .panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 860px;
    display: flex;
    flex-direction: column;
    padding: var(--safe-y) var(--safe-x) var(--s-6) var(--s-7);
    background: rgba(11, 13, 18, 0.94);
    border-left: 1px solid var(--line);
    box-shadow: var(--shadow-pop);
  }
  .panel-title {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    font-size: var(--t-xl);
    margin-bottom: var(--s-5);
  }
  .panel-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    /* Масштаб фокуса (1.06) не обрізається краями прокрутки. */
    margin: 0 calc(-1 * var(--s-3));
    padding: 0 var(--s-3);
    scroll-padding: var(--s-6) 0;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-4) 0;
    border-bottom: 1px solid var(--line);
  }
  section:last-child {
    border-bottom: 0;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    font-size: var(--t-m);
    font-weight: var(--w-medium);
    color: var(--text-dim);
  }
  .chips,
  .episodes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    padding: var(--s-2) 0;
  }
  .seasons {
    margin-bottom: var(--s-4);
    padding-bottom: var(--s-5);
    border-bottom: 1px solid var(--line);
  }
  .note,
  .panel-hint {
    color: var(--text-faint);
    font-size: var(--t-xs);
  }
  .panel-hint {
    padding-top: var(--s-4);
  }

  .toast {
    position: absolute;
    top: var(--safe-y);
    right: var(--safe-x);
    display: flex;
    align-items: center;
    gap: var(--s-3);
    max-width: 900px;
    padding: var(--s-3) var(--s-5);
    border-radius: var(--r-pill);
    background: var(--surface-3);
    color: var(--text);
    font-size: var(--t-s);
    box-shadow: var(--shadow-pop);
  }
</style>
