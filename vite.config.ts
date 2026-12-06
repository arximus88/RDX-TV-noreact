import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import pkg from "./package.json" with { type: "json" };

/**
 * Dev-only CORS-проксі: `/__proxy?url=<target>`.
 * Заголовки для цілі приходять JSON-ом у `x-rdx-headers` (Referer, X-Requested-With, Content-Type…).
 * Тримає простий cookie jar на хост, щоб сесійні куки сайтів жили між запитами.
 * У production-збірку не потрапляє (`apply: "serve"`).
 */
function devProxy(): Plugin {
  const UA =
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 108.0.5359.1/8.0 TV Safari/537.36";
  const jar = new Map<string, Map<string, string>>();

  return {
    name: "rdx-dev-proxy",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__proxy", (req, res) => {
        const target = new URL(req.url ?? "/", "http://x").searchParams.get("url");
        if (!target) {
          res.statusCode = 400;
          res.end("missing url");
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", async () => {
          try {
            const host = new URL(target).hostname;
            const extra = JSON.parse(String(req.headers["x-rdx-headers"] ?? "{}")) as Record<string, string>;
            const cookies = jar.get(host);
            const headers: Record<string, string> = { "User-Agent": UA, ...extra };
            if (cookies?.size && !headers.Cookie) {
              headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
            }
            const body = chunks.length ? Buffer.concat(chunks) : undefined;
            const upstream = await fetch(target, { method: req.method, headers, body, redirect: "follow" });
            for (const line of upstream.headers.getSetCookie?.() ?? []) {
              const pair = line.split(";")[0];
              const eq = pair.indexOf("=");
              if (eq <= 0) continue;
              const map = jar.get(host) ?? new Map<string, string>();
              map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
              jar.set(host, map);
            }
            const type = upstream.headers.get("content-type") ?? "text/plain";
            res.statusCode = upstream.status;
            res.setHeader("content-type", type);
            res.setHeader("x-rdx-final-url", upstream.url);
            if (/mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(upstream.url)) {
              // hls.js рахує відносні шляхи від адреси проксі — робимо їх абсолютними.
              const abs = (u: string) => new URL(u, upstream.url).toString();
              const text = (await upstream.text())
                .split("\n")
                .map((line) => {
                  const t = line.trim();
                  if (!t) return line;
                  if (t.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (_m, u: string) => `URI="${abs(u)}"`);
                  return abs(t);
                })
                .join("\n");
              res.end(text);
              return;
            }
            res.end(Buffer.from(await upstream.arrayBuffer()));
          } catch (err) {
            res.statusCode = 502;
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}

/**
 * Tizen відкриває index.html через file://, де Chromium блокує `<script type="module">`.
 * Тому production-збірка — один IIFE-скрипт із `defer`, без `crossorigin`,
 * плюс підключення Samsung WebAPIs (`webapis.avplay`), без якого AVPlay недоступний.
 */
function tizenHtml(): Plugin {
  return {
    name: "rdx-tizen-html",
    apply: "build",
    enforce: "post",
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin /g, "<script defer ")
        .replace(/<script type="module" /g, "<script defer ")
        .replace(/ crossorigin(?=[ >])/g, "")
        .replace("<!--WEBAPIS-->", '<script src="$WEBAPIS/webapis/webapis.js"></script>');
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [svelte(), devProxy(), tizenHtml()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    // Samsung 2024 (Tizen 8.0) ≈ Chromium 108.
    target: "chrome108",
    cssTarget: "chrome108",
    modulePreload: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: "iife",
        entryFileNames: "assets/app.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  // `bun run dev --host` — доступ з LAN і Tailscale (MagicDNS-імена *.ts.net).
  server: { port: 1420, strictPort: true, allowedHosts: [".ts.net"] },
  clearScreen: false,
});
