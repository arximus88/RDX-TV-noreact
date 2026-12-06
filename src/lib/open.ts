import { play } from "./platform/sound";
import { router } from "./router.svelte";
import type { MediaCard } from "./sources/types";

type CardLike = Pick<MediaCard, "url" | "title" | "poster" | "source" | "entityType"> & { altUrls?: string[] };

export function openCard(card: CardLike): void {
  play("open");
  router.open({ kind: "details", card: { ...card, altUrls: card.altUrls ?? [] } });
}

export function cardSubtitle(c: Pick<MediaCard, "miscInfo" | "seriesInfo">): string {
  return [c.seriesInfo, c.miscInfo].filter(Boolean).join(" · ");
}
