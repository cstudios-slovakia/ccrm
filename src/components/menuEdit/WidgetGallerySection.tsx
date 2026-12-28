import React from "react";
import { PanelLeft, PanelTop, Puzzle, RotateCcw } from "lucide-react";
import { cn } from "../../utils/cn";
import { getNavIcon } from "../../utils/navIcons";
import { SHELL_WIDGET_CATALOG, setShellDragPayload } from "../../utils/shellWidgets";
import { useShellWidgets } from "../shell/ShellWidgetsContext";
import { endDragGhost, startDragGhost } from "./dragGhost";
import { menuEditStrings } from "./menuEditStrings";
import { Grip } from "./primitives";

interface WidgetGallerySectionProps {
  query: string;
}

/**
 * Widget Gallery inside `StartMenuEditDialog`: shows every built-in Shell
 * Widget with drag handles (`source: "gallery"`) and quick buttons to pin to
 * Top Bar or Sidebar (intentionally allowing duplicates across both bars).
 */
export const WidgetGallerySection: React.FC<WidgetGallerySectionProps> = ({ query }) => {
  const shell = useShellWidgets();
  const s = menuEditStrings(shell.systemLanguage);
  const q = query.trim().toLowerCase();

  const widgets = SHELL_WIDGET_CATALOG.filter((w) => {
    if (!shell.isWidgetVisible(w.id)) return false;
    if (!q) return true;
    return (
      w.label(shell.systemLanguage).toLowerCase().includes(q) ||
      w.description(shell.systemLanguage).toLowerCase().includes(q)
    );
  });

  if (widgets.length === 0 && q) return null;

  return (
    <section
      aria-label={s.widgetGallery}
      data-testid="widget-gallery-section"
      className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h3 className="m-0 text-ui font-bold text-slate-900 flex items-center gap-1.5">
            <Puzzle className="size-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <span>{s.widgetGallery}</span>
          </h3>
          <p className="m-0 mt-0.5 text-caption text-slate-500">{s.widgetGalleryHint}</p>
        </div>
        <button
          type="button"
          onClick={shell.resetTopBar}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-caption font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer shrink-0"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span>{s.resetTopBar}</span>
        </button>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2.5">
        {widgets.map((w) => {
          const Icon = getNavIcon(w.iconName, Puzzle);
          const label = w.label(shell.systemLanguage);
          const desc = w.description(shell.systemLanguage);
          const inTop = shell.topBarIdSet.has(w.id);
          const inSide = shell.sidebarIdSet.has(w.id);

          return (
            <div
              key={w.id}
              draggable
              data-gallery-widget={w.id}
              onDragStart={(e) => {
                setShellDragPayload({ id: w.id, source: "gallery" });
                try {
                  e.dataTransfer.setData("text/plain", w.id);
                } catch {
                  /* noop */
                }
                e.dataTransfer.effectAllowed = "copyMove";
                startDragGhost(e, { label, icon: Icon, color: w.color, pinned: inSide });
              }}
              onDragEnd={() => {
                setShellDragPayload(null);
                endDragGhost();
              }}
              className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5 cursor-grab active:cursor-grabbing hover:border-indigo-300 transition-colors select-none shadow-2xs"
            >
              <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
                <Grip />
                <span className="inline-flex size-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50">
                  <Icon className="size-4" style={{ color: w.color }} />
                </span>
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-ui font-semibold text-slate-900 truncate">{label}</span>
                  {inTop && (
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-micro font-semibold leading-none">
                      {s.inTopBar}
                    </span>
                  )}
                  {inSide && (
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-micro font-semibold leading-none">
                      {s.inSidebar}
                    </span>
                  )}
                </div>
                <p className="m-0 mt-0.5 text-micro text-slate-500 line-clamp-2 leading-snug">{desc}</p>
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid={`gallery-add-topbar-${w.id}`}
                    onClick={() => shell.pinToTopBar(w.id)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-micro font-semibold cursor-pointer transition-colors",
                      inTop
                        ? "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    )}
                  >
                    <PanelTop className="size-3" aria-hidden="true" />
                    <span>{s.inTopBar}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`gallery-add-sidebar-${w.id}`}
                    onClick={() => shell.pinGalleryToSidebar(w.id)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-micro font-semibold cursor-pointer transition-colors",
                      inSide
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    )}
                  >
                    <PanelLeft className="size-3" aria-hidden="true" />
                    <span>{s.inSidebar}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
