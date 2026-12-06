# RDX-TV — правила для агентів

- **Платформа:** лише Samsung Tizen (ціль — Tizen 8, ≈ Chromium 108). Android TV і webOS прибрані назавжди.
- **Інструменти:** лише bun (`bun install`, `bun run`, `bun test`, `bunx`). Жодних npm/pnpm/yarn і їхніх локфайлів.
- **UI:** Svelte 5 (runes). Жодного Tailwind чи CSS-фреймворків: токени в `src/ui/tokens.css`, стилі — у компонентах.
  Нові іконки — лише інлайн SVG у `src/ui/icons/icons.ts`, тільки ті, що використовуються.
- **CSS під Chromium 108:** без `color-mix()`, `oklch()`, CSS nesting, `@container style()`. Без `backdrop-filter` і важких тіней.
- **Мережа:** усе з ТВ напряму через `src/lib/net/http.ts`. Браузер ТВ не дає виставити Referer/User-Agent/Cookie/Origin —
  джерела не мають на це покладатися. Ніяких проміжних серверів.
- **Джерела:** порт парсерів UDX (`thecapibara/UDX`, `src-tauri/src/parser/`). Розбір відокремлено від завантаження;
  кожне джерело має тести на фікстурах у `tests/fixtures/<source>/`.
- **Перевірка перед комітом:** `bun run check`, `bun test`, `bun run build`.
- **Пакування:** `bun run tv:package` / `tv:deploy` (див. README). Сертифікати не комітити.
