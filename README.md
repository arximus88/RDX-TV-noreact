# RDX-TV

Легкий клієнт українських онлайн-кінотек для телевізорів **Samsung Tizen** (ціль — моделі 2024 року, Tizen 8–9, рушій ≈ Chromium 108+).
Керування лише пультом, відео — апаратним плеєром Samsung AVPlay.

Незалежний клієнт на основі [thecapibara/RDX-TV](https://github.com/thecapibara/RDX-TV) і [thecapibara/UDX](https://github.com/thecapibara/UDX),
переписаний на **Svelte 5** з власною дизайн-системою, лише під Tizen і лише з bun.
Обидва оригінали заархівовано: їхній розвиток тепер у монорепо [thecapibara/KFDX](https://github.com/thecapibara/KFDX)
(там і UDX-TV — ТВ-клієнт тих самих джерел на Preact/Tailwind). Звідти точково переносимо корисне (GPL-3.0).

Джерела: UASerials, UAFix, Eneyida, AniTube (перенесено з UDX) і UAKino (власне).

## Розробка

Потрібен лише [bun](https://bun.sh).

```bash
bun install
bun run dev        # http://localhost:1420 — у браузері, з dev-проксі для обходу CORS
bun test           # парсери джерел на збережених сторінках
RDX_LIVE=1 bun test  # плюс живі запити до сайтів
bun run check      # svelte-check
bun run build      # dist/ для телевізора
```

У браузері: стрілки — навігація, Enter — OK, Esc — «Назад», пробіл — пауза.

## Встановлення на телевізор

Підпис і встановлення виконує машина з Tizen Studio (у нас — Windows по ssh), на якій уже є Samsung-сертифікат під телевізор.

1. На ТВ: «Застосунки» → на пульті `1 2 3 4 5` → Developer Mode **On**, Host PC IP — адреса машини з SDK → перезавантажити ТВ.
2. `cp .env.example .env.local` і заповнити адреси, ssh-хост, профіль сертифіката.
3. `bun run tv:package` — збирає й підписує `RDX-TV.wgt`.
   `bun run tv:deploy` — те саме плюс `sdb connect`, встановлення й запуск.

## Мережа на телевізорі

Застосунок ходить на сайти напряму, власного сервера немає. Браузер телевізора не дає виставити
`Referer` і `User-Agent`, а плеєр UAFix і плейлисти AniTube без них не віддають потоки.
Тому в пакет входить крихітний локальний проксі `tizen/service/index.js`: він запускається разом
із застосунком, слухає лише `127.0.0.1:8790` і додає потрібні заголовки (той самий API, що й dev-проксі у `vite.config.ts`).
Якщо сервіс не стартував, застосунок працює напряму — UASerials і Eneyida від нього не залежать.

UAKino стоїть за Cloudflare, який відбиває HTTP/1.1-клієнтів (Node.js-проксі, `Bun.fetch`) і пропускає
HTTP/2 браузера, тому його запити йдуть повз проксі (`direct: true` у `http.ts`). Через це в dev-режимі
(dev-проксі на Node.js) UAKino порожній, а живі тести ходять до нього через `node:http2`.

## Структура

```
src/
  App.svelte            оболонка: бічне меню, вкладки, оверлеї, «Назад»
  screens/              Home, Category, Search, Library («Моє»), Settings, Details, Player
  ui/                   дизайн-система: tokens.css, base.css, компоненти, інлайн-іконки
  lib/
    sources/            джерела (порт із UDX), dedup, агрегатор index.ts
    platform/           Tizen: клавіші пульта, AVPlay/<video>, звуки
    nav/                просторова навігація пультом
    store/              історія, «Дивитися пізніше», налаштування (localStorage)
    net/http.ts         fetch на ТВ / dev-проксі в браузері
tizen/config.xml        маніфест .wgt
tizen/service/          локальний HTTP-проксі на ТВ (Tizen Web Service, Node.js)
scripts/tv.ts           пакування, підпис і встановлення через SDK-хост
tests/                  bun test + фікстури сторінок
```

## Ліцензія

GPL-3.0-only, див. [LICENSE](LICENSE). Іконки — [Lucide](https://lucide.dev) (ISC).
