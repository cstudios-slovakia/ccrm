import type { FavoriteItem } from "../types";

/** The loaded records a favorite can be traced back to, for its creation date. */
export interface FavoriteSources {
  leads: ReadonlyArray<{ id: string; name?: string; createdAt?: string | null }>;
  projects: ReadonlyArray<{ id: string; createdAt?: string | null }>;
}

/**
 * When the record behind a favorite was created (not when it was pinned).
 *
 * - lead, project: the record with the favorite's id;
 * - client: its id is `client_<encoded name>` (see ClientsView). A client is a
 *   group of `leads` rows sharing a name, so it was created with the oldest one;
 * - entry: unified entry rows carry no creation date, so there is none.
 *
 * Returns undefined when the record is not loaded (deleted, or out of the
 * user's read scope) or has no date.
 */
export function favoriteCreatedAt(
  item: Pick<FavoriteItem, "id" | "type">,
  sources: FavoriteSources | null | undefined
): string | undefined {
  if (!sources) return undefined;
  if (item.type === "lead") return sources.leads.find((l) => l.id === item.id)?.createdAt || undefined;
  if (item.type === "project") return sources.projects.find((p) => p.id === item.id)?.createdAt || undefined;
  if (item.type === "client" && item.id.startsWith("client_")) {
    let name: string;
    try {
      name = decodeURIComponent(item.id.slice("client_".length));
    } catch {
      return undefined;
    }
    let oldest: string | undefined;
    let oldestMs = Infinity;
    for (const lead of sources.leads) {
      if (lead.name !== name || !lead.createdAt) continue;
      const ms = Date.parse(lead.createdAt);
      if (!Number.isNaN(ms) && ms < oldestMs) {
        oldestMs = ms;
        oldest = lead.createdAt;
      }
    }
    return oldest;
  }
  return undefined;
}
