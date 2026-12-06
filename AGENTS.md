# RDX-TV — правила для агентів

- **Платформа:** лише Samsung Tizen (ціль — Tizen 8, ≈ Chromium 108). Android TV і webOS прибрані назавжди.
- **Інструменти:** лише bun (`bun install`, `bun run`, `bun test`, `bunx`). Жодних npm/pnpm/yarn і їхніх локфайлів.
- **UI:** Svelte 5 (runes). Жодного Tailwind чи CSS-фреймворків: токени в `src/ui/tokens.css`, стилі — у компонентах.
  Нові іконки — лише інлайн SVG у `src/ui/icons/icons.ts`, тільки ті, що використовуються.
- **CSS під Chromium 108:** без `color-mix()`, `oklch()`, CSS nesting, `@container style()`. Без `backdrop-filter` і важких тіней.
- **Мережа:** лише через `src/lib/net/http.ts`. На ТВ — локальний сервіс-проксі `tizen/service` (127.0.0.1:8790),
  який додає Referer/X-Requested-With; без нього — прямий fetch. Ніяких зовнішніх серверів.
  `tizen/service/index.js` — ES5 і вбудовані модулі Node, без залежностей (версія Node на ТВ різна).
- **Джерела:** порт парсерів UDX (`thecapibara/UDX`, `src-tauri/src/parser/`). Розбір відокремлено від завантаження;
  кожне джерело має тести на фікстурах у `tests/fixtures/<source>/`.
- **Перевірка перед комітом:** `bun run check`, `bun test`, `bun run build`.
- **Пакування:** `bun run tv:package` / `tv:deploy` (див. README). Сертифікати не комітити.
