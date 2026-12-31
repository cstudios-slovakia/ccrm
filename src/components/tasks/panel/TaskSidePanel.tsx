import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Translate } from "../../../utils/taskLabels";
import { entityAccentStyle } from "../../../utils/entityAccent";
import {
  activityCountLabel,
  isPopupOpen,
  panelWidthClass,
  resolveInitialTab,
  shouldCloseOnEscape,
  trapFocusTarget,
  type TaskPanelTab,
} from "./taskSidePanelState";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export interface TaskSidePanelProps {
  /** Optional ClickUp-style left rail (e.g. subtask tree switcher) rendered on the left edge of the slideout. */
  leading?: React.ReactNode;
  /** Label shown on the collapsible mobile/tablet toggle for `leading`. */
  leadingTitle?: React.ReactNode;
  /** `TaskPanelHeader`. Sits above the tabs and the edit pane. */
  header: React.ReactNode;
  /** The edit pane's body; it scrolls, the header and footer stay put. */
  main: React.ReactNode;
  /** `TaskPanelFooter`; stays at the bottom of the edit pane (and under the tabs' panes below `lg`). */
  footer?: React.ReactNode;
  /**
   * Activity and chat. With it: two panes side by side from `lg` (1024 px panel), one pane behind the
   * tabs "Detaily" / "Aktivita a chat" below. Without it: one `max-w-xl` column and no tabs.
   * It stays mounted while its tab is hidden, so a half-written comment survives a tab switch.
   */
  aside?: React.ReactNode;
  /** The tab shown first on a narrow screen. Ignored without an aside. */
  initialTab?: TaskPanelTab;
  /** The number on the "Aktivita a chat" tab (comment count or unread); hidden at 0. */
  activityCount?: number;
  /**
   * Escape and a click on the backdrop call this; the caller decides about unsaved changes and then
   * closes (`useTaskPanelClose().requestClose`).
   */
  onRequestClose: () => void;
  /** Plays the slide-out; set by `useTaskPanelClose`. */
  closing?: boolean;
  /** Names the dialog for screen readers (the task title). */
  ariaLabel: string;
  /** Keep Escape for a dialog of your own on top of the panel (series delete, file preview, fullscreen text). */
  escapeBlocked?: boolean;
  /** Which tab was chosen last, for a caller that wants to remember it. */
  onTabChange?: (tab: TaskPanelTab) => void;
  testId?: string;
  t: Translate;
}

/**
 * The frame of every task side panel: a portal to `document.body`, a backdrop, the slide animation, Escape /
 * backdrop to ask for a close, a focus trap that gives focus back to the opener, and the layout of C3 of
 * `docs/TASK-VIEWS-REDESIGN.md`. It draws no header, footer or content of its own: those are slots.
 */
export function TaskSidePanel({
  leading,
  leadingTitle,
  header,
  main,
  footer,
  aside,
  initialTab,
  activityCount,
  onRequestClose,
  closing = false,
  ariaLabel,
  escapeBlocked = false,
  onTabChange,
  testId = "task-side-panel",
  t,
}: TaskSidePanelProps) {
  const hasAside = Boolean(aside);
  const hasLeading = Boolean(leading);
  const [leadingOpenMobile, setLeadingOpenMobile] = useState(false);
  const [chosenTab, setChosenTab] = useState<TaskPanelTab>(() => resolveInitialTab(initialTab, hasAside));
  const tab: TaskPanelTab = hasAside ? chosenTab : "details";
  const dialogRef = useRef<HTMLDivElement>(null);
  const idBase = useId();

  // Callers pass inline handlers; refs keep the document listener from re-binding on every render.
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const escapeBlockedRef = useRef(escapeBlocked);
  escapeBlockedRef.current = escapeBlocked;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!shouldCloseOnEscape(e, { blocked: escapeBlockedRef.current, popupOpen: isPopupOpen(document) })) return;
      e.stopPropagation();
      onRequestCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Focus moves into the panel when it opens and returns to the element that opened it when it closes.
  // The opener is read while rendering, before any child can pull focus into the panel.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    // React key events bubble through portals: Tab inside a popover or dropdown the panel opened is theirs.
    if (!dialogRef.current.contains(document.activeElement)) return;
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null,
    );
    const target = trapFocusTarget(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey);
    if (target === null) return;
    e.preventDefault();
    items[target].focus();
  };

  const choose = (next: TaskPanelTab) => {
    setChosenTab(next);
    onTabChange?.(next);
  };

  if (typeof document === "undefined") return null;

  const count = activityCountLabel(activityCount);
  const tabClass = (active: boolean) =>
    `flex flex-1 items-center justify-center gap-1.5 rounded-md border-0 text-ui font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
      active ? "bg-white text-entity-text shadow-2xs ring-1 ring-entity-border" : "bg-transparent text-gray-600 hover:text-gray-900"
    }`;

  return createPortal(
    <div style={entityAccentStyle("tasks")} className="fixed inset-0 z-[100000] flex justify-end" data-testid={testId}>
      <div
        data-testid={`${testId}-backdrop`}
        onClick={() => onRequestCloseRef.current()}
        className={`absolute inset-0 bg-slate-900/40 backdrop-blur-sm ${closing ? "animate-fade-out" : "animate-fade-in"}`}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
        className={`relative flex h-full flex-col overflow-clip border-l border-gray-200 bg-white shadow-lg outline-none lg:flex-row ${panelWidthClass(hasAside, hasLeading)} ${
          closing ? "animate-slide-out-right" : "animate-slide-in-right"
        }`}
      >
        {hasLeading && (
          <>
            <nav
              aria-label={t("Subtask tree", "Strom podúloh", "Alfeladat fa")}
              className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col overflow-y-auto border-r border-gray-200 bg-slate-50/70"
            >
              {leading}
            </nav>
            <div className="shrink-0 border-b border-gray-200 bg-slate-50/80 lg:hidden">
              <button
                type="button"
                onClick={() => setLeadingOpenMobile((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between px-4 py-2 text-ui font-semibold text-gray-700"
              >
                <span>{leadingTitle ?? t("Subtasks", "Podúlohy", "Alfeladatok")}</span>
                <span className="text-caption text-gray-500">{leadingOpenMobile ? "▲" : "▼"}</span>
              </button>
              {leadingOpenMobile && (
                <div className="max-h-56 overflow-y-auto border-t border-gray-200">
                  {leading}
                </div>
              )}
            </div>
          </>
        )}
        {/* Below lg the edit pane's parts join the panel's own column so the tabs can sit between header and body. */}
        <div className={hasAside ? "contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col" : "flex min-h-0 min-w-0 flex-1 flex-col"}>
          <div className="order-1 shrink-0">{header}</div>

          {hasAside && (
            <div className="order-2 shrink-0 px-5 pb-3 lg:hidden">
              <div
                role="tablist"
                aria-label={t("Task parts", "Časti úlohy", "A feladat részei")}
                className="flex h-10.5 gap-1 rounded-lg border border-gray-200 bg-gray-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  id={`${idBase}-tab-details`}
                  aria-selected={tab === "details"}
                  aria-controls={`${idBase}-pane-details`}
                  data-testid={`${testId}-tab-details`}
                  onClick={() => choose("details")}
                  className={tabClass(tab === "details")}
                >
                  {t("Details", "Detaily", "Részletek")}
                </button>
                <button
                  type="button"
                  role="tab"
                  id={`${idBase}-tab-activity`}
                  aria-selected={tab === "activity"}
                  aria-controls={`${idBase}-pane-activity`}
                  data-testid={`${testId}-tab-activity`}
                  onClick={() => choose("activity")}
                  className={tabClass(tab === "activity")}
                >
                  {t("Activity & chat", "Aktivita a chat", "Aktivitás és csevegés")}
                  {count && (
                    <span className="inline-grid h-4.5 min-w-4.5 place-items-center rounded-full bg-entity-subtle px-1.5 text-micro font-semibold tabular-nums text-entity-text">
                      {count}
                    </span>
                  )}
                </button>
              </div>
            </div>
          )}

          <div
            id={`${idBase}-pane-details`}
            role={hasAside ? "tabpanel" : undefined}
            aria-labelledby={hasAside ? `${idBase}-tab-details` : undefined}
            // `relative`: the block editor's floating pieces (side menu, toolbars) are absolutely positioned, and
            // without a positioned scroll pane they hang off the dialog, make *it* scrollable and push the header away.
            className={`relative order-3 min-h-0 flex-1 overflow-y-auto ${tab === "activity" ? "hidden lg:block" : "block"}`}
          >
            {main}
          </div>

          {footer && <div className="order-4 shrink-0">{footer}</div>}
        </div>

        {hasAside && (
          <aside
            id={`${idBase}-pane-activity`}
            role="tabpanel"
            aria-labelledby={`${idBase}-tab-activity`}
            className={`order-3 min-h-0 flex-1 flex-col border-t border-gray-200 lg:order-none lg:w-116 lg:flex-none lg:border-l lg:border-t-0 ${
              tab === "details" ? "hidden lg:flex" : "flex"
            }`}
          >
            {aside}
          </aside>
        )}
      </div>
    </div>,
    document.body,
  );
}
