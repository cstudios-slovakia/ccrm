import { cx, focusRing } from "../../lib/tremorUtils";

/**
 * The header's right-hand buttons, in the 1.14 Tremor look the search field and
 * the Favorites button already use: white, gray-300 hairline, rounded-md,
 * shadow-2xs, gray icons; gray-900 while its panel is open. One definition so a
 * new header button cannot drift back to the old rounded-xl / slate / navy style.
 */
export const headerIconButton = (active = false, className?: string): string =>
  cx(
    "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border shadow-2xs transition-colors duration-100 cursor-pointer",
    "[&_svg]:h-4.5 [&_svg]:w-4.5",
    ...focusRing,
    active
      ? "bg-gray-900 border-gray-900 text-white"
      : "bg-white border-gray-300 text-gray-600 hover:bg-gray-50 hover:text-gray-900",
    className,
  );

/** A popover hanging from a header button. */
export const headerMenuPanel =
  "absolute right-0 mt-2 z-50 rounded-lg border border-gray-200 bg-white p-1.5 shadow-lg select-none animate-in fade-in slide-in-from-top-1 duration-150";

/** Small caps heading inside a header popover. */
export const headerMenuLabel = "px-2.5 pt-1.5 pb-1 type-overline text-gray-400";

/** A row inside a header popover. */
export const headerMenuItem =
  "w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-ui font-medium text-gray-700 hover:bg-gray-100 hover:text-gray-900 transition-colors cursor-pointer focus:outline-none focus-visible:bg-gray-100";

/** Count badge on a header button (unread notifications, favourites). */
export const headerBadge =
  "absolute -top-1.5 -right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-rose-500 px-1 text-micro font-bold text-white ring-2 ring-white tabular-nums";
