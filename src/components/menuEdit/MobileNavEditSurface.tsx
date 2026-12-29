import React, { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Ban, Lock, Puzzle, RotateCcw, Smartphone, Trash } from "lucide-react";
import { cn } from "../../utils/cn";
import {
  getShellDragPayload,
  isShellWidgetId,
  setShellDragPayload,
} from "../../utils/shellWidgets";
import { useShellWidgets } from "../shell/ShellWidgetsContext";
import { endDragGhost, startDragGhost } from "./dragGhost";
import { menuEditStrings } from "./menuEditStrings";
import { MenuDivider, MenuItem, MenuPopover } from "./MenuPopover";

/**
 * Live bottom Mobile Navigation bar shown during desktop Edit Navigation mode
 * (`>= 1024px`). Displays icon-only navigation modules (strictly no widgets),
 * accepts independent copy/pin drops from Start Menu / Sidebar / Top Bar,
 * supports horizontal drag reordering, and keeps the Start menu launcher fixed.
 */
export const MobileNavEditSurface: React.FC = () => {
  const shell = useShellWidgets();
  const s = menuEditStrings(shell.systemLanguage);
  const items = shell.rawMobileNavItems.filter(
    (id) => !isShellWidgetId(id) && shell.isShellItemVisible(id)
  );

  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [rejectingWidget, setRejectingWidget] = useState(false);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const resetDrag = () => {
    setDragging(false);
    setRejectingWidget(false);
    setDropIndex(null);
  };

  useEffect(() => {
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("drop", resetDrag);
    return () => {
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("drop", resetDrag);
    };
  }, []);

  const handleDragOverTrack = (e: React.DragEvent) => {
    e.preventDefault();
    const payload = getShellDragPayload();
    if (!payload?.id) return;
    if (isShellWidgetId(payload.id)) {
      e.dataTransfer.dropEffect = "none";
      setRejectingWidget(true);
      setDragging(false);
      return;
    }
    e.dataTransfer.dropEffect = "move";
    setRejectingWidget(false);
    if (!dragging) setDragging(true);
  };

  const handleDrop = (e: React.DragEvent, fallbackIndex?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = getShellDragPayload();
    const dragId = payload?.id || e.dataTransfer.getData("text/plain") || (window as any).__draggedModuleId || "";
    const targetVisIdx = dropIndex ?? fallbackIndex ?? items.length;
    resetDrag();
    setShellDragPayload(null);

    if (!dragId || isShellWidgetId(dragId)) return;
    if (!shell.isShellItemVisible(dragId)) return;

    const rawList = shell.rawMobileNavItems;
    let rawInsertAt = rawList.length;
    if (targetVisIdx < items.length) {
      const targetId = items[targetVisIdx];
      const found = rawList.indexOf(targetId);
      if (found !== -1) rawInsertAt = found;
    }

    if (payload?.source === "mobilebar") {
      const fromRaw = rawList.indexOf(dragId);
      if (fromRaw === -1) return;
      const adjusted = fromRaw < rawInsertAt ? rawInsertAt - 1 : rawInsertAt;
      shell.reorderMobileNav(fromRaw, Math.max(0, Math.min(rawList.length - 1, adjusted)));
    } else {
      // Independent copy/pin: never removes from desktop Sidebar or Top Bar.
      shell.pinToMobileNav(dragId, rawInsertAt);
    }
  };

  const act = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };

  const activeVisIdx = menu ? items.indexOf(menu.id) : -1;
  const activeRawIdx = menu ? shell.rawMobileNavItems.indexOf(menu.id) : -1;
  const activeNav = menu ? shell.navItemsById.get(menu.id) : undefined;

  return (
    <div className="hidden lg:flex fixed bottom-3 left-74 right-6 z-[100001] pointer-events-none justify-center">
      <div
        data-mobilebar="true"
        onDragEnter={handleDragOverTrack}
        onDragOver={handleDragOverTrack}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resetDrag();
        }}
        onDrop={(e) => handleDrop(e)}
        className={cn(
          "pointer-events-auto floating-shell-card h-12 rounded-2xl backdrop-blur-xl border px-2 flex items-center gap-1.5 w-fit max-w-full transition-all select-none shadow-[0_14px_40px_rgb(15_23_42/0.16)]",
          rejectingWidget
            ? "bg-rose-50/95 border-rose-400 ring-2 ring-rose-500/30"
            : dragging
              ? "bg-indigo-50/90 border-indigo-400 ring-2 ring-dashed ring-indigo-500/40"
              : "bg-white/85 dark:bg-slate-900/85 border-indigo-300 ring-2 ring-indigo-500/25"
        )}
      >
        {/* Label pill */}
        <span
          className={cn(
            "inline-flex items-center gap-1.5 px-2 h-8 rounded-xl text-caption font-semibold shrink-0",
            rejectingWidget ? "bg-rose-100 text-rose-700" : "bg-indigo-50 text-indigo-700"
          )}
        >
          {rejectingWidget ? (
            <>
              <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{s.noWidgetsOnMobile}</span>
            </>
          ) : (
            <>
              <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{s.mobileBar}</span>
            </>
          )}
        </span>

        {/* Editable icon-only track */}
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-0.5 px-0.5">
          {items.length === 0 ? (
            <div
              onDragOver={(e) => {
                handleDragOverTrack(e);
                if (!rejectingWidget) setDropIndex(0);
              }}
              className="h-9 px-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/40 flex items-center text-caption font-medium text-indigo-700 whitespace-nowrap"
            >
              {s.dropModulesOnly}
            </div>
          ) : (
            items.map((id, idx) => {
              const nav = shell.navItemsById.get(id);
              const Icon = nav?.icon || Puzzle;
              const label = nav?.label || id;
              const color = nav?.customColor || nav?.color || "#64748b";
              const isOpen = menu?.id === id;
              const showSlotBefore = dragging && !rejectingWidget && dropIndex === idx;

              return (
                <React.Fragment key={id}>
                  {showSlotBefore && (
                    <span aria-hidden="true" className="w-1 h-7 rounded-full bg-indigo-600 shrink-0" />
                  )}
                  <button
                    type="button"
                    draggable
                    data-mobilebar-edit-item={id}
                    aria-label={s.itemActions(label)}
                    title={label}
                    onClick={(e) => {
                      e.stopPropagation();
                      const el = e.currentTarget;
                      setMenu((cur) => (cur && cur.id === id ? null : { id, anchor: el }));
                    }}
                    onDragStart={(e) => {
                      setDragging(true);
                      setRejectingWidget(false);
                      setShellDragPayload({ id, source: "mobilebar", fromIndex: idx });
                      try {
                        e.dataTransfer.setData("text/plain", id);
                      } catch {
                        /* noop */
                      }
                      e.dataTransfer.effectAllowed = "move";
                      startDragGhost(e, { label, icon: Icon, color, pinned: true });
                    }}
                    onDragEnd={() => {
                      setShellDragPayload(null);
                      endDragGhost();
                      resetDrag();
                    }}
                    onDragOver={(e) => {
                      e.stopPropagation();
                      handleDragOverTrack(e);
                      if (isShellWidgetId(getShellDragPayload()?.id || "")) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      setDropIndex(idx + (e.clientX > r.left + r.width / 2 ? 1 : 0));
                    }}
                    onDrop={(e) => handleDrop(e, idx)}
                    className={cn(
                      "h-9 w-9 rounded-xl border bg-white flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing select-none shadow-2xs transition-colors",
                      isOpen ? "border-indigo-500 ring-2 ring-indigo-500/25 bg-indigo-50" : "border-gray-200 hover:border-indigo-300"
                    )}
                  >
                    <Icon className="h-4.5 w-4.5 shrink-0" style={{ color }} />
                  </button>
                </React.Fragment>
              );
            })
          )}
          {dragging && !rejectingWidget && dropIndex !== null && dropIndex >= items.length && items.length > 0 && (
            <span aria-hidden="true" className="w-1 h-7 rounded-full bg-indigo-600 shrink-0" />
          )}
        </div>

        {/* Fixed locked Start preview + Reset */}
        <span aria-hidden="true" className="h-5 w-px bg-gray-200 shrink-0" />
        <div
          data-mobilebar-start-locked="true"
          title={s.startFixed}
          className="relative inline-flex h-9 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-gray-200 bg-gray-50"
        >
          <span className="flex items-center gap-0.5">
            <span className="h-1.5 w-1.5 rounded-full bg-orange-400" />
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
          </span>
          <span className="absolute -top-1 -right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-700 text-white shadow-xs">
            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
          </span>
        </div>
        <button
          type="button"
          onClick={shell.resetMobileNav}
          aria-label={s.resetMobileBar}
          title={s.resetMobileBar}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        {menu && (
          <MenuPopover
            anchor={menu.anchor}
            onClose={() => setMenu(null)}
            ariaLabel={s.itemActions(activeNav?.label || menu.id)}
          >
            <MenuItem
              icon={ArrowLeft}
              label={s.moveLeft}
              disabled={activeVisIdx <= 0}
              onClick={act(() => {
                const prevId = items[activeVisIdx - 1];
                const prevRaw = shell.rawMobileNavItems.indexOf(prevId);
                if (activeRawIdx !== -1 && prevRaw !== -1) shell.reorderMobileNav(activeRawIdx, prevRaw);
              })}
            />
            <MenuItem
              icon={ArrowRight}
              label={s.moveRight}
              disabled={activeVisIdx < 0 || activeVisIdx >= items.length - 1}
              onClick={act(() => {
                const nextId = items[activeVisIdx + 1];
                const nextRaw = shell.rawMobileNavItems.indexOf(nextId);
                if (activeRawIdx !== -1 && nextRaw !== -1) shell.reorderMobileNav(activeRawIdx, nextRaw);
              })}
            />
            <MenuDivider />
            <MenuItem
              icon={Trash}
              danger
              label={s.removeFromMobileBar}
              onClick={act(() => shell.removeFromMobileNav(menu.id))}
            />
          </MenuPopover>
        )}
      </div>
    </div>
  );
};
