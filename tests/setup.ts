// DOM (DOMParser, document) для парсерів джерел під `bun test`.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// happy-dom підміняє глобальний fetch своїм (з CORS-обмеженнями браузера);
// живим тестам потрібен справжній мережевий fetch bun (і сумісні з ним AbortController/AbortSignal).
const nativeFetch = globalThis.fetch;
const NativeAbortController = globalThis.AbortController;
const NativeAbortSignal = globalThis.AbortSignal;

GlobalRegistrator.register({
  settings: {
    // Збережені сторінки посилаються на CSS/JS сайтів — не вантажимо й не шумимо в лог.
    disableCSSFileLoading: true,
    disableJavaScriptFileLoading: true,
    handleDisabledFileLoadingAsSuccess: true,
  },
});

globalThis.fetch = nativeFetch;
globalThis.AbortController = NativeAbortController;
globalThis.AbortSignal = NativeAbortSignal;
