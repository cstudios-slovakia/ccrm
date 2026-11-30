import { useUserPrefs } from "../utils/userPrefs";
import { withColumnWidth, withColumnWidths, withoutColumnWidth } from "../utils/columnWidths";
import type { ColumnWidthMap } from "../utils/columnWidths";

// The latest map, shared by every header: several writes in one tick (a drag start seeds, then sets;
// several new columns fit themselves on the same mount) must build on each other, not on the stale
// map each header rendered with.
let latest: ColumnWidthMap | undefined;
let seen: ColumnWidthMap | undefined;

/** Stored column widths (px) of one list; a column without an entry keeps its auto layout. */
export function useColumnWidths(listKey: string) {
  const { prefs, setPref } = useUserPrefs();
  const widths = prefs.columnWidths?.[listKey];
  if (prefs.columnWidths !== seen) {
    seen = prefs.columnWidths;
    latest = prefs.columnWidths;
  }
  const write = (next: ColumnWidthMap) => {
    latest = next;
    setPref("columnWidths", next);
  };
  return {
    widths,
    getWidth: (colKey: string) => widths?.[colKey],
    setWidth: (colKey: string, w: number) => write(withColumnWidth(latest, listKey, colKey, w)),
    /** Stores several at once (a drag start snapshots the siblings); existing entries are kept. */
    seedWidths: (w: Record<string, number>) => write(withColumnWidths(latest, listKey, w)),
    resetWidth: (colKey: string) => write(withoutColumnWidth(latest, listKey, colKey)),
    resetAll: () => write(withoutColumnWidth(latest, listKey)),
    hasWidths: !!widths && Object.keys(widths).length > 0,
  };
}
