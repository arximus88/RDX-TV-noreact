<script lang="ts">
  import { SOURCES } from "../lib/sources";
  import { library, type Accent } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import Chip from "../ui/Chip.svelte";
  import Screen from "../ui/Screen.svelte";
  import Toggle from "../ui/Toggle.svelte";

  const ACCENTS: Array<{ id: Accent; label: string }> = [
    { id: "ember", label: "Жар" },
    { id: "lagoon", label: "Лагуна" },
    { id: "violet", label: "Фіалка" },
    { id: "lime", label: "Лайм" },
  ];
  const STEPS = [10, 15, 30];

  function setAccent(a: Accent) {
    library.updateSettings({ accent: a });
    document.documentElement.setAttribute("data-accent", a);
  }

  let confirmClear = $state(false);
</script>

<Screen title="Налаштування">
  <div class="page">
    <section>
      <h2>Вигляд</h2>
      <div class="row" data-nav-group>
        {#each ACCENTS as a (a.id)}
          <Chip selected={library.settings.accent === a.id} onclick={() => setAccent(a.id)}>
            <span class="swatch" data-accent={a.id}></span>{a.label}
          </Chip>
        {/each}
      </div>
      <Toggle
        label="Звуки інтерфейсу"
        hint="Тихі клацання при переміщенні й відкритті"
        checked={library.settings.uiSounds}
        onchange={(v) => library.updateSettings({ uiSounds: v })}
      />
    </section>

    <section>
      <h2>Відтворення</h2>
      <Toggle
        label="Наступна серія автоматично"
        hint="Після завершення серії вмикати наступну"
        checked={library.settings.autoplayNext}
        onchange={(v) => library.updateSettings({ autoplayNext: v })}
      />
      <div class="row" data-nav-group>
        <span class="label">Крок перемотки</span>
        {#each STEPS as s (s)}
          <Chip selected={library.settings.seekStepSec === s} onclick={() => library.updateSettings({ seekStepSec: s })}>{s} с</Chip>
        {/each}
      </div>
    </section>

    <section>
      <h2>Дані</h2>
      <div class="row">
        {#if confirmClear}
          <Button variant="primary" icon="trash2" onclick={() => (library.clearProgress(), (confirmClear = false))}>Так, очистити</Button>
          <Button onclick={() => (confirmClear = false)}>Скасувати</Button>
        {:else}
          <Button icon="history" onclick={() => (confirmClear = true)}>Очистити історію переглядів ({library.progress.length})</Button>
        {/if}
      </div>
    </section>

    <section class="about">
      <h2>Про застосунок</h2>
      <p>RDX-TV {__APP_VERSION__} · GPL-3.0 · на основі thecapibara/RDX-TV і UDX (нині KFDX)</p>
      <p>Джерела: {SOURCES.map((s) => s.name).join(", ")}</p>
    </section>
  </div>
</Screen>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--s-7);
    max-width: 1200px;
    padding: var(--s-4) var(--safe-x) var(--s-9);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  h2 {
    font-size: var(--t-s);
    font-weight: var(--w-bold);
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
  .label {
    margin-right: var(--s-3);
    color: var(--text-dim);
  }
  .swatch {
    display: inline-block;
    width: 20px;
    height: 20px;
    margin-right: var(--s-2);
    border-radius: 50%;
    background: var(--accent);
    vertical-align: -3px;
  }
  .about p {
    color: var(--text-dim);
  }
</style>
