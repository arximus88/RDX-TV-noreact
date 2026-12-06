import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { isAnubisChallenge, parseAnubisChallenge, passChallengeUrl, solvePow } from "../../src/lib/net/anubis";
import { getText, HttpError, postForm, setHttpTransport, type HttpOptions } from "../../src/lib/net/http";
import { sha256, sha256Async, toHex, utf8Encode } from "../../src/lib/sources/crypto";
import { restoreDirect } from "../sources/mock-net";

const nodeSha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Сторінка-виклик Anubis (скорочено з реальної: заголовок, JSON у script, підключений клієнт). */
function challengePage(json: unknown): string {
  return `<!doctype html><html lang="en"><head><title>Making sure you&#39;re not a bot!</title>
<script id="anubis_version" type="application/json">"v1.21.3"</script>
<script id="anubis_challenge" type="application/json">${JSON.stringify(json)}</script>
<script id="anubis_base_prefix" type="application/json">""</script>
<script async type="module" src="/.within.website/x/cmd/anubis/static/js/main.mjs?cacheBuster=v1.21.3"></script>
</head><body><h1 id="title">Making sure you&#39;re not a bot!</h1><img id="image" src="/.within.website/x/cmd/anubis/static/img/pensive.webp"></body></html>`;
}

const SAMPLE = {
  rules: { algorithm: "fast", difficulty: 2, report_as: 2 },
  challenge: { id: "0197a7b8-test", method: "fast", randomData: "c0ffee1234", difficulty: 2, policyRuleHash: "x" },
};

describe("SHA-256 (чиста реалізація)", () => {
  test("збігається з node:crypto на межах блоків і UTF-8", () => {
    for (const len of [0, 1, 3, 54, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000]) {
      const s = `${"a".repeat(len)}ї`;
      expect(toHex(sha256(utf8Encode(s)))).toBe(nodeSha(s));
    }
    expect(toHex(sha256(utf8Encode("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("sha256Async: subtle і pure дають те саме", async () => {
    const data = utf8Encode("Відьмак");
    expect(toHex(await sha256Async(data, "pure"))).toBe(toHex(await sha256Async(data, "subtle")));
  });
});

describe("розпізнавання виклику", () => {
  test("сторінка-виклик", () => {
    const html = challengePage(SAMPLE);
    expect(isAnubisChallenge(html)).toBe(true);
    expect(parseAnubisChallenge(html)).toEqual({ id: "0197a7b8-test", randomData: "c0ffee1234", difficulty: 2 });
  });

  test("старий формат: challenge — рядок, складність у rules", () => {
    const ch = parseAnubisChallenge(challengePage({ rules: { algorithm: "slow", difficulty: 3 }, challenge: "abcdef" }));
    expect(ch).toEqual({ id: undefined, randomData: "abcdef", difficulty: 3 });
  });

  test("звичайна сторінка, що лише згадує Anubis, — не виклик", () => {
    const html = `<html><body><p>Сайт захищено Anubis: /.within.website/x/cmd/anubis/ і «anubis_challenge».</p></body></html>`;
    expect(isAnubisChallenge(html)).toBe(false);
  });

  test("невідомий алгоритм — не розв'язуємо", () => {
    expect(parseAnubisChallenge(challengePage({ rules: { algorithm: "metarefresh" }, challenge: { randomData: "x" } }))).toBeNull();
  });
});

describe("proof-of-work", () => {
  test("знаходить nonce із потрібною кількістю нулів", async () => {
    for (const d of [1, 2, 3]) {
      const sol = await solvePow("synthetic-challenge", d);
      expect(sol).not.toBeNull();
      expect(sol!.hash).toBe(nodeSha(`synthetic-challenge${sol!.nonce}`));
      expect(sol!.hash.startsWith("0".repeat(d))).toBe(true);
      // Перший такий nonce: усі менші не підходять.
      for (let n = 0; n < sol!.nonce; n++) expect(nodeSha(`synthetic-challenge${n}`).startsWith("0".repeat(d))).toBe(false);
    }
  });

  test("здається, коли вичерпано бюджет часу", async () => {
    expect(await solvePow("x", 8, 0)).toBeNull();
  });

  test("URL pass-challenge", () => {
    const url = passChallengeUrl(
      "https://site.example/films/1-a.html?x=1",
      { id: "id 1", randomData: "r", difficulty: 1 },
      { nonce: 7, hash: "0abc", elapsedMs: 5 },
    );
    expect(url).toBe(
      "https://site.example/.within.website/x/cmd/anubis/api/pass-challenge?id=id%201&response=0abc&nonce=7&redir=%2Ffilms%2F1-a.html%3Fx%3D1&elapsedTime=120",
    );
  });
});

describe("http.ts проходить виклик", () => {
  afterEach(restoreDirect);

  /** Сайт: доки немає куки — віддає виклик; pass-challenge з правильним хешем ставить куку. */
  function anubisSite(opts: { acceptPass?: boolean } = {}) {
    let passed = false;
    const calls: Array<[string, HttpOptions]> = [];
    setHttpTransport(async (url, o) => {
      calls.push([url, o]);
      const u = new URL(url);
      if (u.pathname.endsWith("/api/pass-challenge")) {
        const nonce = u.searchParams.get("nonce")!;
        const ok = nodeSha(`c0ffee1234${nonce}`) === u.searchParams.get("response") && u.searchParams.get("id") === "0197a7b8-test";
        passed = ok && opts.acceptPass !== false;
        return { status: passed ? 200 : 403, ok: passed, url, text: "" };
      }
      if (!passed) return { status: 200, ok: true, url, text: challengePage(SAMPLE) };
      return { status: 200, ok: true, url, text: `page ${o.method} ${o.body ?? ""}` };
    });
    return calls;
  }

  test("GET: розв'язує, проходить і повторює запит", async () => {
    const calls = anubisSite();
    expect(await getText("https://site.example/page", { direct: true })).toBe("page GET ");
    expect(calls.map(([u]) => new URL(u).pathname)).toEqual([
      "/page",
      "/.within.website/x/cmd/anubis/api/pass-challenge",
      "/page",
    ]);
    // pass-challenge іде тим самим шляхом (direct), що й сам запит.
    expect(calls[1]![1].direct).toBe(true);
  });

  test("POST: повторює з тим самим тілом", async () => {
    anubisSite();
    expect(await postForm("https://site.example/search", { q: "відьмак" })).toBe(
      `page POST q=${encodeURIComponent("відьмак")}`,
    );
  });

  test("сайт не приймає розв'язок — HttpError, без нескінченного циклу", async () => {
    const calls = anubisSite({ acceptPass: false });
    await expect(getText("https://site.example/page")).rejects.toBeInstanceOf(HttpError);
    expect(calls.length).toBe(2);
  });

  test("виклик не знімається — не більше двох розв'язань", async () => {
    let n = 0;
    setHttpTransport(async (url) => {
      n++;
      if (url.includes("pass-challenge")) return { status: 302, ok: false, url, text: "" };
      return { status: 200, ok: true, url, text: challengePage(SAMPLE) };
    });
    await expect(getText("https://site.example/page")).rejects.toThrow(/Anubis/);
    expect(n).toBe(5); // 3 запити сторінки + 2 pass-challenge
  });
});
