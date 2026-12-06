/**
 * Svelte-action: виклик, коли елемент наближається до видимої області свого скрол-контейнера.
 * Для лінивих полиць головної й автопідвантаження сітки — щоб ТВ не тягнув усе одразу.
 *
 * Корінь — найближчий `<main>` (екран, що прокручується), бо інакше `rootMargin` діє лише
 * на вікно, а елементи нижче обрізає контейнер і запас попереднього завантаження не працює.
 */
export interface InViewOptions {
  /** Запас знизу, px: наскільки раніше «бачити» елемент. */
  margin?: number;
  onenter: () => void;
}

export function inView(node: HTMLElement, opts: InViewOptions) {
  let current = opts;
  const root = node.closest("main");
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) current.onenter();
    },
    { root, rootMargin: `0px 0px ${opts.margin ?? 600}px 0px` },
  );
  io.observe(node);
  return {
    update(next: InViewOptions) {
      current = next;
    },
    destroy() {
      io.disconnect();
    },
  };
}
