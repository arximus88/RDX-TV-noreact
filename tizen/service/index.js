/*
 * RDX-TV — локальний HTTP-проксі на телевізорі (Tizen Web Service, Node.js).
 *
 * Навіщо: браузер ТВ не дає виставити Referer/User-Agent/Cookie, а частина джерел
 * (плеєр zetvideo для UAFix, плейлисти AniTube) без них відповідає 404/403.
 * Сервіс приймає той самий запит, що й dev-проксі у vite.config.ts:
 *   GET|POST http://127.0.0.1:8790/__proxy?url=<target>
 *   заголовок x-rdx-headers: JSON із заголовками для цілі (Referer, X-Requested-With, …)
 * і тримає cookie jar на хост, як браузер.
 *
 * Написано на ES5 + вбудованих модулях Node без залежностей: версія Node
 * у Tizen Web Service різниться між прошивками.
 */
"use strict";

var http = require("http");
var https = require("https");
var zlib = require("zlib");
var urlLib = require("url");

var PORT = 8790;
var UA =
  "Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 108.0.5359.1/8.0 TV Safari/537.36";
var MAX_REDIRECTS = 5;
var TIMEOUT_MS = 15000;

var jar = {}; // host -> { name: value }
var server = null;

function storeCookies(host, setCookie) {
  if (!setCookie) return;
  var list = Array.isArray(setCookie) ? setCookie : [setCookie];
  var map = jar[host] || (jar[host] = {});
  for (var i = 0; i < list.length; i++) {
    var pair = String(list[i]).split(";")[0];
    var eq = pair.indexOf("=");
    if (eq > 0) map[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
}

function cookieHeader(host) {
  var map = jar[host];
  if (!map) return "";
  var out = [];
  for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) out.push(k + "=" + map[k]);
  return out.join("; ");
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "x-rdx-headers, content-type");
  res.setHeader("Access-Control-Expose-Headers", "x-rdx-final-url");
}

function fail(res, code, msg) {
  if (res.headersSent) return res.end();
  cors(res);
  res.statusCode = code;
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end(msg);
}

function forward(target, method, extra, body, redirectsLeft, res) {
  var u;
  try {
    u = urlLib.parse(target);
  } catch (e) {
    return fail(res, 400, "bad url");
  }
  var isHttps = u.protocol === "https:";
  var headers = { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" };
  for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) headers[k] = extra[k];
  var c = cookieHeader(u.hostname);
  if (c && !headers.Cookie) headers.Cookie = c;
  if (body && body.length) headers["Content-Length"] = String(body.length);

  var req = (isHttps ? https : http).request(
    {
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.path,
      method: method,
      headers: headers,
    },
    function (up) {
      storeCookies(u.hostname, up.headers["set-cookie"]);
      var status = up.statusCode || 502;
      if (status >= 300 && status < 400 && up.headers.location && redirectsLeft > 0) {
        up.resume();
        var next = urlLib.resolve(target, up.headers.location);
        // 301/302/303 після POST — браузерна поведінка: далі GET без тіла.
        var keep = status === 307 || status === 308;
        return forward(next, keep ? method : "GET", keep ? extra : {}, keep ? body : null, redirectsLeft - 1, res);
      }
      var enc = String(up.headers["content-encoding"] || "").toLowerCase();
      var stream = up;
      if (enc === "gzip") stream = up.pipe(zlib.createGunzip());
      else if (enc === "deflate") stream = up.pipe(zlib.createInflate());
      cors(res);
      res.statusCode = status;
      res.setHeader("content-type", up.headers["content-type"] || "application/octet-stream");
      res.setHeader("x-rdx-final-url", target);
      stream.on("error", function (e) {
        fail(res, 502, String(e && e.message));
      });
      stream.pipe(res);
    }
  );
  req.setTimeout(TIMEOUT_MS, function () {
    req.abort();
  });
  req.on("error", function (e) {
    fail(res, 502, String(e && e.message));
  });
  if (body && body.length) req.write(body);
  req.end();
}

function handle(req, res) {
  if (req.method === "OPTIONS") {
    cors(res);
    res.statusCode = 204;
    return res.end();
  }
  var parsed = urlLib.parse(req.url, true);
  if (parsed.pathname === "/health") {
    cors(res);
    return res.end("ok");
  }
  if (parsed.pathname !== "/__proxy" || !parsed.query.url) return fail(res, 400, "missing url");

  var extra = {};
  try {
    extra = JSON.parse(String(req.headers["x-rdx-headers"] || "{}"));
  } catch (e) {
    extra = {};
  }
  var chunks = [];
  req.on("data", function (c) {
    chunks.push(c);
  });
  req.on("end", function () {
    var body = chunks.length ? Buffer.concat(chunks) : null;
    forward(String(parsed.query.url), req.method || "GET", extra, body, MAX_REDIRECTS, res);
  });
}

function start() {
  if (server) return;
  server = http.createServer(handle);
  server.on("error", function (e) {
    // Порт уже зайнятий попереднім екземпляром — він і обслуговує.
    console.log("[rdx-proxy] " + (e && e.message));
    server = null;
  });
  server.listen(PORT, "127.0.0.1");
  console.log("[rdx-proxy] listening on 127.0.0.1:" + PORT);
}

module.exports.onStart = start;
module.exports.onRequest = function () {
  start();
};
module.exports.onExit = function () {
  if (server) server.close();
  server = null;
};

// Локальний запуск для перевірки: `node tizen/service/index.js` або `bun tizen/service/index.js`.
if (require.main === module) start();
