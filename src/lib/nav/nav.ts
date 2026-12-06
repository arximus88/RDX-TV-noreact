/**
 * Просторова навігація пультом.
 *
 * - Фокусовані елементи позначені `data-nav` (action `focusable`).
 * - Шари (`navScope`) — модалки й оверлеї: навігація не виходить за верхній шар.
 * - Групи (`data-nav-group`) пам'ятають останній фокус: повертаючись у ряд карток,
 *   потрапляєш на ту саму картку, а не на найближчу геометрично.
 * - Обробники дій (`onAction`) — стек; верхній бачить подію першим і може її поглинути.
 */
import { actionOf, isTextField, type Action } from "../platform/keys";

type Handler = (a: Action, e: KeyboardEvent) => boolean | void;

const handlers: Handler[] = [];
const scopes: HTMLElement[] = [];
const groupMemory = new WeakMap<Element, HTMLElement>();

/** Реєструє обробник дій; повертає функцію зняття. Пізніший має пріоритет. */
export function onAction(h: Handler): () => void {
  handlers.push(h);
  return () => {
    const i = handlers.lastIndexOf(h);
    if (i >= 0) handlers.splice(i, 1);
  };
}

function activeScope(): ParentNode {
  for (let i = scopes.length - 1; i >= 0; i--) {
    if (scopes[i].isConnected) return scopes[i];
  }
  return document;
}

function visible(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled") || el.closest("[inert]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function candidates(scope: ParentNode): HTMLElement[] {
  const out: HTMLElement[] = [];
  scope.querySelectorAll<HTMLElement>("[data-nav]").forEach((el) => {
    if (visible(el)) out.push(el);
  });
  return out;
}

export function focusEl(el: HTMLElement | null | undefined): boolean {
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const group = el.closest("[data-nav-group]");
  if (group) groupMemory.set(group, el);
  return true;
}

/** Фокус на `data-nav-autofocus` у шарі або на перший доступний елемент. */
export function focusFirst(scope: ParentNode = activeScope()): boolean {
  const auto = scope.querySelector<HTMLElement>("[data-nav-autofocus]");
  if (auto && visible(auto)) return focusEl(auto);
  return focusEl(candidates(scope)[0]);
}

type Dir = "up" | "down" | "left" | "right";

function score(dir: Dir, from: DOMRect, to: DOMRect): number {
  const fcx = from.left + from.width / 2;
  const fcy = from.top + from.height / 2;
  const tcx = to.left + to.width / 2;
  const tcy = to.top + to.height / 2;
  let primary: number;
  let overlap: number;
  let offset: number;
  if (dir === "left" || dir === "right") {
    primary = dir === "right" ? to.left - from.right : from.left - to.right;
    if ((dir === "right" ? tcx <= fcx : tcx >= fcx) || primary < -from.width / 2) return Infinity;
    overlap = Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top);
    offset = Math.abs(tcy - fcy);
  } else {
    primary = dir === "down" ? to.top - from.bottom : from.top - to.bottom;
    if ((dir === "down" ? tcy <= fcy : tcy >= fcy) || primary < -from.height / 2) return Infinity;
    overlap = Math.min(from.right, to.right) - Math.max(from.left, to.left);
    offset = Math.abs(tcx - fcx);
  }
  const p = Math.max(0, primary);
  // Елементи на тій самій «лінії» завжди виграють у діагональних.
  return overlap > 0 ? p + offset * 0.1 : 10_000 + p + offset * 2;
}

export function move(dir: Dir): boolean {
  const scope = activeScope();
  const cur = document.activeElement as HTMLElement | null;
  const list = candidates(scope);
  if (!cur || !cur.hasAttribute("data-nav") || !list.includes(cur)) return focusFirst(scope);

  const from = cur.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const s = score(dir, from, el.getBoundingClientRect());
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  if (!best) return false;

  // Входимо в іншу групу — повертаємось на запам'ятований елемент.
  const curGroup = cur.closest("[data-nav-group]");
  const nextGroup = best.closest("[data-nav-group]");
  if (nextGroup && nextGroup !== curGroup) {
    const remembered = groupMemory.get(nextGroup);
    if (remembered && remembered.isConnected && visible(remembered)) best = remembered;
  }
  return focusEl(best);
}

function onKeyDown(e: KeyboardEvent): void {
  const a = actionOf(e);
  if (!a) return;

  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i](a, e) === true) {
      e.preventDefault();
      return;
    }
  }

  const active = document.activeElement as HTMLElement | null;
  if (isTextField(active) && (a === "left" || a === "right")) return; // курсор у полі вводу
  if (a === "up" || a === "down" || a === "left" || a === "right") {
    e.preventDefault();
    move(a);
  } else if (a === "ok" && active && active.hasAttribute("data-nav") && !isTextField(active)) {
    e.preventDefault();
    active.click();
  }
}

let installed = false;
export function installNav(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("keydown", onKeyDown);
}

/* ---------- Svelte actions ---------- */

/** Робить елемент фокусованим для пульта. `autofocus` — фокус при появі. */
export function focusable(node: HTMLElement, opts: { autofocus?: boolean } = {}) {
  node.setAttribute("data-nav", "");
  if (node.tabIndex < 0 && !("disabled" in node)) node.tabIndex = -1;
  if (opts.autofocus) {
    node.setAttribute("data-nav-autofocus", "");
    queueMicrotask(() => focusEl(node));
  }
  return {
    destroy() {
      if (document.activeElement === node) queueMicrotask(() => focusFirst());
    },
  };
}

/** Шар навігації (модалка/оверлей). Після закриття фокус повертається туди, де був. */
export function navScope(node: HTMLElement) {
  const prev = document.activeElement as HTMLElement | null;
  scopes.push(node);
  queueMicrotask(() => focusFirst(node));
  return {
    destroy() {
      const i = scopes.lastIndexOf(node);
      if (i >= 0) scopes.splice(i, 1);
      queueMicrotask(() => {
        if (prev && prev.isConnected && visible(prev)) focusEl(prev);
        else focusFirst();
      });
    },
  };
}
