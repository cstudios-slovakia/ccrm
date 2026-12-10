import type { FavoriteItem } from "../types";

export type FavoritesSort = "newest" | "oldest";

/**
 * Orders favorites by the moment they were pinned (`addedAt`, an ISO string).
 * An item without a readable date (older stored rows) counts as the oldest, so
 * it never jumps above something pinned today. Ties keep their stored order.
 */
export function sortFavorites<T extends Pick<FavoriteItem, "addedAt">>(
  items: readonly T[],
  sort: FavoritesSort
): T[] {
  const time = (item: T) => {
    const ms = item.addedAt ? Date.parse(item.addedAt) : NaN;
    return Number.isNaN(ms) ? -Infinity : ms;
  };
  const dir = sort === "oldest" ? 1 : -1;
  return items
    .map((item, index) => ({ item, index, t: time(item) }))
    .sort((a, b) => (a.t === b.t ? a.index - b.index : a.t < b.t ? -dir : dir))
    .map((row) => row.item);
}
