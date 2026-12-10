import React, { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

// The small building blocks of the task sidebar's edit pane, in the classes of the detail page
// (`TaskDetailView.tsx`): the same field label, select trigger and link, laid out as the sidebar
// artboards draw them (flat sections with a rule above, fields two to a row).

export const FIELD_LABEL = "type-label text-gray-600";
export const OPEN_LINK = "type-meta font-semibold text-entity-text hover:underline inline-flex items-center gap-0.5";
export const SELECT_TRIGGER =
  "h-9 w-full justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 shadow-2xs hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";
export const INPUT =
  "h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui tabular-nums shadow-2xs outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50";
/** A field that shares the row with its neighbour (equal widths, wraps under 2 x 190 px). */
export const FIELD = "flex min-w-0 grow basis-47 flex-col gap-1.5";
/** A field of its own row. */
export const FIELD_FULL = "flex min-w-0 basis-full flex-col gap-1.5";
export const FIELD_GRID = "flex flex-wrap gap-x-3 gap-y-3.5";

/** One block of the edit pane: a rule above, a heading, then the content. */
export function PanelSection({
  title,
  icon,
  className = "",
  children,
  testId,
}: {
  title?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <section data-testid={testId} className={`flex flex-col gap-3 border-t border-gray-200 px-5 py-4 ${className}`}>
      {title && (
        <h2 className="type-card-title flex items-center gap-2 text-gray-900">
          {icon && <span className="grid place-items-center text-entity-text [&>svg]:size-4">{icon}</span>}
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

/**
 * A `PanelSection` whose heading folds the content away (the artboards' "Evidencia času" and
 * "Pripomenúť mi"). The content stays mounted while folded, so a half-edited field keeps its state.
 * It starts folded unless `defaultOpen`; that default may arrive late (time totals load after the
 * panel mounts), so the fold follows it until the user has toggled it once. Once the default has
 * opened it, it stays open: clearing the field being typed in must not fold it away.
 */
export function PanelFold({
  title,
  summary,
  defaultOpen = false,
  children,
  testId,
}: {
  title: React.ReactNode;
  /** Shown at the right of the heading, for a one-line status. */
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  testId?: string;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [autoOpened, setAutoOpened] = useState(defaultOpen);
  useEffect(() => {
    if (defaultOpen) setAutoOpened(true);
  }, [defaultOpen]);
  const open = chosen ?? (autoOpened || defaultOpen);
  return (
    <section data-testid={testId} className="flex flex-col gap-3 border-t border-gray-200 px-5 py-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="flex w-full items-center gap-2 rounded-md border-0 bg-transparent p-0 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
      >
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
        <span className="type-card-title flex-1 text-gray-900">{title}</span>
        {summary && <span className="type-meta tabular-nums text-gray-500">{summary}</span>}
      </button>
      <div className={open ? "flex flex-col gap-3" : "hidden"}>
        {children}
      </div>
    </section>
  );
}
