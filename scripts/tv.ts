#!/usr/bin/env bun
/**
 * Збірка й доставка на телевізор Samsung через віддалену машину з Tizen SDK.
 *
 *   bun run tv:package  — vite build → копія на SDK-хост → `tizen package` (підпис профілем) → RDX-TV.wgt тут
 *   bun run tv:deploy   — те саме + `sdb connect` + `tizen install` + запуск на ТВ
 *
 * Налаштування — у .env.local (див. .env.example). Сертифікати не покидають SDK-хост.
 * SDK-хост — Windows з OpenSSH, оболонка cmd.
 */
import { $ } from "bun";
import { cpSync, existsSync, rmSync } from "node:fs";

const env = (k: string): string => {
  const v = process.env[k];
  if (!v) {
    console.error(`Не задано ${k} (див. .env.example → .env.local)`);
    process.exit(1);
  }
  return v;
};

const mode = process.argv[2];
if (mode !== "package" && mode !== "deploy") {
  console.error("Використання: bun scripts/tv.ts <package|deploy>");
  process.exit(1);
}

const host = env("RDX_SIGN_HOST");
const profile = env("RDX_SIGN_PROFILE");
const tizenDir = env("RDX_TIZEN_DIR");
const remoteDir = env("RDX_REMOTE_DIR");
const tizen = `${tizenDir}\\tools\\ide\\bin\\tizen.bat`;
const sdb = `${tizenDir}\\tools\\sdb.exe`;
const APP_ID = "rdxTV00001.RDXTV";
const WGT = "RDX-TV.wgt";

/** Команда на SDK-хості; попередження OpenSSH про post-quantum відфільтровуються. */
async function remote(cmd: string): Promise<string> {
  const res = await $`ssh -o ConnectTimeout=10 ${host} ${cmd}`.nothrow().quiet();
  const out = `${res.stdout}${res.stderr}`
    .split(/\r?\n/)
    .filter((l) => !l.startsWith("** "))
    .join("\n")
    .trim();
  if (res.exitCode !== 0) throw new Error(`[${host}] ${cmd}\n${out}`);
  return out;
}

const toScp = (winPath: string) => winPath.replace(/\\/g, "/");

// 1. Збірка
console.log("› vite build");
await $`bun run build`;
cpSync("tizen/config.xml", "dist/config.xml");
cpSync("tizen/service", "dist/service", { recursive: true });
if (!existsSync("dist/icon.png")) throw new Error("dist/icon.png відсутній");

// 2. Копія на SDK-хост
console.log(`› копіюю dist на ${host}`);
await remote(`if exist "${remoteDir}" rmdir /s /q "${remoteDir}"`);
await remote(`mkdir "${remoteDir}"`);
await $`scp -q -r dist ${host}:${toScp(remoteDir)}/app`.quiet();

// 3. Підпис і пакування
console.log(`› tizen package (профіль ${profile})`);
console.log(await remote(`"${tizen}" package -t wgt -s ${profile} -- "${remoteDir}\\app"`));
rmSync(WGT, { force: true });
await $`scp -q ${host}:${toScp(remoteDir)}/app/${WGT} ${WGT}`.quiet();
console.log(`✓ ${WGT} (${(Bun.file(WGT).size / 1024).toFixed(0)} КБ)`);

if (mode === "deploy") {
  const ip = env("RDX_TV_IP");
  const serial = `${ip}:26101`;
  // sdb-сервер на Windows живе лише в межах однієї ssh-сесії, тож connect/install/run — одним викликом.
  console.log(`› sdb connect ${ip} → tizen install → запуск`);
  let out: string;
  try {
    out = await remote(
      `"${sdb}" connect ${ip} && "${tizen}" install -n ${WGT} -s ${serial} -- "${remoteDir}\\app" && "${tizen}" run -p ${APP_ID} -s ${serial}`,
    );
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    if (/expired/i.test(msg)) {
      throw new Error(`Сертифікат профілю ${profile} прострочений — перевипустіть його в Certificate Manager на ${host}.\n${msg}`);
    }
    if (/no connected target|unable to connect|failed to connect/i.test(msg)) {
      throw new Error(`ТВ не підключився: Developer Mode, Host PC IP машини ${host}, перезавантаження ТВ.\n${msg}`);
    }
    throw e;
  }
  console.log(out);
  if (/install failed|Failed to install/i.test(out)) throw new Error("Встановлення не вдалося (див. лог вище).");
  console.log("✓ встановлено й запущено");
}
