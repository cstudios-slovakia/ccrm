// The pure parts of the task side panel (tab state, width, Escape and focus rules, the "created" line),
// kept free of React and of runtime imports so `node --test` can run them.

/** The two panes of a panel that has an aside; below `lg` only one shows at a time. */
export type TaskPanelTab = "details" | "activity";

/** Matches the `slide-out-right` animation (0.35 s in `index.css`); the panel unmounts once it is off screen. */
export const TASK_PANEL_CLOSE_ANIMATION_MS = 350;

/** The tab a panel opens on: "activity" only when there is an aside to show; otherwise always "details". */
export function resolveInitialTab(initialTab: TaskPanelTab | undefined, hasAside: boolean): TaskPanelTab {
  return hasAside && initialTab === "activity" ? "activity" : "details";
}

/**
 * Width classes of the panel (viewport variants: the panel is portalled outside the workspace container).
 * With an aside: the full viewport up to `lg`, 1024 px from `lg` on (capped at the viewport), and 1260 px
 * on `xl+` when a ClickUp-style leading subtask tree rail is shown. Without an aside: `max-w-xl` (or `max-w-3xl` with leading).
 */
export function panelWidthClass(hasAside: boolean, hasLeading = false): string {
  if (hasAside && hasLeading) return "w-full max-w-full lg:w-[1024px] xl:w-[1260px]";
  if (hasAside) return "w-full max-w-full lg:w-[1024px]";
  return hasLeading ? "w-full max-w-3xl" : "w-full max-w-xl";
}

/** The number on the "Activity & chat" tab: nothing for 0 or an invalid count, "99+" past 99. */
export function activityCountLabel(count: number | null | undefined): string {
  const n = Math.floor(Number(count) || 0);
  if (n <= 0) return "";
  return n > 99 ? "99+" : String(n);
}

/**
 * Popups that handle Escape themselves while they are open: the "…" menu, a dropdown list, and an
 * `AnchoredPopover` (deadline picker, followers), which is a `role="dialog"` and so needs its own marker.
 */
export const OWN_ESCAPE_SELECTOR = '[role="menu"], [role="listbox"], [data-dropdown-panel], [data-anchored-popover]';

/**
 * Whether an Escape key press should close the panel. Not when something already handled the key
 * (`defaultPrevented`), when a popup of the panel is open and takes the key itself, or when the caller
 * has a dialog of its own on top (`blocked`, e.g. the series-delete dialog or a file preview).
 */
export function shouldCloseOnEscape(
  event: { key: string; defaultPrevented: boolean },
  opts: { blocked?: boolean; popupOpen?: boolean } = {},
): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  return !opts.blocked && !opts.popupOpen;
}

/** True while a menu, dropdown list or anchored popover is open anywhere in the document (it will consume Escape). */
export function isPopupOpen(doc: Pick<Document, "querySelector"> | undefined): boolean {
  return Boolean(doc?.querySelector(OWN_ESCAPE_SELECTOR));
}

/**
 * Where Tab goes inside the panel's focus trap: the index to focus, or null to let the browser move
 * focus on its own (the move stays inside the panel).
 */
export function trapFocusTarget(current: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (current < 0) return shift ? count - 1 : 0;
  if (shift && current === 0) return count - 1;
  if (!shift && current === count - 1) return 0;
  return null;
}

/** `2026-10-27 14:20[:00]` or `2026-10-27T14:20…` split into its date and (optional) HH:MM; null when it is no date. */
export function parseCreatedStamp(stamp: string | null | undefined): { date: string; time: string } | null {
  const m = String(stamp ?? "").match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/);
  return m ? { date: m[1], time: m[2] ?? "" } : null;
}

/** The label of the linked-entity chip in the header line, by entity kind. */
export type TaskPanelEntityKind = "lead" | "client" | "project";
