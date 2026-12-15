export type FavoritesSort = "newest" | "oldest";

/**
 * Orders favorites by a date `dateOf` reads from each one (the favorites panel
 * uses the creation date of the record behind it). An item without a readable
 * date sits last in both directions, so newest-first and oldest-first both
 * open on dated items. Ties keep their stored order.
 */
export function sortFavorites<T>(
  items: readonly T[],
  sort: FavoritesSort,
  dateOf: (item: T) => string | null | undefined
): T[] {
  const time = (item: T) => {
    const raw = dateOf(item);
    const ms = raw ? Date.parse(raw) : NaN;
    return Number.isNaN(ms) ? null : ms;
  };
  const dir = sort === "oldest" ? 1 : -1;
  return items
    .map((item, index) => ({ item, index, t: time(item) }))
    .sort((a, b) => {
      if (a.t === b.t) return a.index - b.index;
      if (a.t === null) return 1;
      if (b.t === null) return -1;
      return (a.t - b.t) * dir;
    })
    .map((row) => row.item);
}
