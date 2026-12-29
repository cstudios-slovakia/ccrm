import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Lock,
  PanelLeft,
  Puzzle,
  Trash,
  User,
} from "lucide-react";
import { cn } from "../../utils/cn";
import { getNavIcon } from "../../utils/navIcons";
import {
  getShellDragPayload,
  getShellWidgetMeta,
  isShellWidgetId,
  setShellDragPayload,
  type TopBarEntry,
} from "../../utils/shellWidgets";
import { useShellWidgets } from "../shell/ShellWidgetsContext";
import { endDragGhost, startDragGhost } from "./dragGhost";
import { menuEditStrings } from "./menuEditStrings";
import { MenuDivider, MenuItem, MenuPopover, MenuRadioItem } from "./MenuPopover";
import { Dots, Grip, IconButton } from "./primitives";

/**
 * Editable surface rendered inside the floating Top-Right Bar while Edit
 * Navigation mode is active. Supports horizontal drag reordering, moving items
 * from Sidebar -> Top Bar, dropping items from Widget Gallery / Start Menu,
 * toggling `icon` vs `icon-label` per item, moving items to Sidebar, and
 * keeping Profile permanently locked on the far right.
 */
export const TopBarEditSurface: React.FC = () => {
  const shell = useShellWidgets();
  const s = menuEditStrings(shell.systemLanguage);
  const items = shell.rawTopBarEntries.filter((e) => shell.isShellItemVisible(e.id));

  const [menu, setMenu] = useState<{ entry: TopBarEntry; anchor: HTMLElement } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const resetDrag = () => {
    setDragging(false);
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

  const resolveDisplay = (id: string) => {
    if (isShellWidgetId(id)) {
      const meta = getShellWidgetMeta(id);
      return {
        label: meta ? meta.label(shell.systemLanguage) : id,
        Icon: getNavIcon(meta?.iconName || "Puzzle", Puzzle),
        color: meta?.color || "#4f46e5",
      };
    }
    const nav = shell.navItemsById.get(id);
    return {
      label: nav?.label || id,
      Icon: nav?.icon || Puzzle,
      color: nav?.color || nav?.customColor || "#64748b",
    };
  };

  const handleDrop = (e: React.DragEvent, fallbackIndex?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = getShellDragPayload();
    const targetRawIdx = dropIndex ?? fallbackIndex ?? items.length;
    resetDrag();
    setShellDragPayload(null);

    if (!payload?.id) return;
    if (!shell.isShellItemVisible(payload.id)) return;

    // Map visible index back into raw top-bar array index
    const rawList = shell.rawTopBarEntries;
    let rawInsertAt = rawList.length;
    if (targetRawIdx < items.length) {
      const targetId = items[targetRawIdx]?.id;
      const found = rawList.findIndex((r) => r.id === targetId);
      if (found !== -1) rawInsertAt = found;
    }

    if (payload.source === "topbar") {
      const fromRawIdx = rawList.findIndex((r) => r.id === payload.id);
      if (fromRawIdx === -1) return;
      const adjustedTo = fromRawIdx < rawInsertAt ? rawInsertAt - 1 : rawInsertAt;
      shell.reorderTopBar(fromRawIdx, Math.max(0, Math.min(rawList.length - 1, adjustedTo)));
    } else if (payload.source === "sidebar") {
      shell.moveSidebarToTopBar(payload.id, rawInsertAt);
    } else {
      shell.pinToTopBar(payload.id, rawInsertAt);
    }
  };

  const act = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };

  const activeEntry = menu?.entry ?? null;
  const activeRawIndex = activeEntry ? shell.rawTopBarEntries.findIndex((r) => r.id === activeEntry.id) : -1;
  const activeVisIndex = activeEntry ? items.findIndex((r) => r.id === activeEntry.id) : -1;

  return (
    <div
      className={cn(
        "flex items-center gap-1.5 min-w-0 max-w-full rounded-xl transition-colors",
        dragging && "ring-2 ring-dashed ring-indigo-400 bg-indigo-50/40 px-1"
      )}
      onDragEnter={() => {
        if (getShellDragPayload()) setDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!dragging && getShellDragPayload()) setDragging(true);
      }}
      onDrop={(e) => handleDrop(e)}
    >
      {/* Horizontally scrollable editable chip track */}
      <div className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-0.5 px-0.5">
        {items.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropIndex(0);
            }}
            className="h-9 px-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/40 flex items-center text-caption font-medium text-indigo-700 whitespace-nowrap"
          >
            {s.dropWidgetsOrModules}
          </div>
        ) : (
          items.map((entry, idx) => {
            const { label, Icon, color } = resolveDisplay(entry.id);
            const menuOpen = menu?.entry.id === entry.id;
            const showSlotBefore = dragging && dropIndex === idx;
            return (
              <React.Fragment key={entry.id}>
                {showSlotBefore && (
                  <span aria-hidden="true" className="w-1 h-7 rounded-full bg-indigo-600 shrink-0" />
                )}
                <div
                  draggable
                  data-topbar-edit-item={entry.id}
                  onDragStart={(e) => {
                    setDragging(true);
                    setShellDragPayload({ id: entry.id, source: "topbar", fromIndex: idx });
                    try {
                      e.dataTransfer.setData("text/plain", entry.id);
                    } catch {
                      /* noop */
                    }
                    e.dataTransfer.effectAllowed = "copyMove";
                    startDragGhost(e, { label, icon: Icon, color, pinned: false });
                  }}
                  onDragEnd={() => {
                    setShellDragPayload(null);
                    endDragGhost();
                    resetDrag();
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    setDropIndex(idx + (e.clientX > r.left + r.width / 2 ? 1 : 0));
                  }}
                  onDrop={(e) => handleDrop(e, idx)}
                  className={cn(
                    "h-9 pl-1.5 pr-0.5 rounded-xl border border-gray-200 bg-white flex items-center gap-1.5 shrink-0 cursor-grab active:cursor-grabbing select-none shadow-2xs transition-colors",
                    menuOpen ? "border-indigo-400 bg-indigo-50/50" : "hover:border-indigo-300"
                  )}
                  title={`${label} · ${entry.display === "icon" ? s.iconOnly : s.iconAndLabel}`}
                >
                  <Grip />
                  <Icon className="h-4 w-4 shrink-0" style={{ color }} />
                  {entry.display !== "icon" && (
                    <span className="max-w-28 truncate text-caption font-semibold text-gray-800">{label}</span>
                  )}
                  <IconButton
                    open={menuOpen}
                    aria-label={s.itemActions(label)}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      const el = e.currentTarget;
                      setMenu((cur) => (cur && cur.entry.id === entry.id ? null : { entry, anchor: el }));
                    }}
                  >
                    <Dots />
                  </IconButton>
                </div>
              </React.Fragment>
            );
          })
        )}
        {dragging && dropIndex !== null && dropIndex >= items.length && items.length > 0 && (
          <span aria-hidden="true" className="w-1 h-7 rounded-full bg-indigo-600 shrink-0" />
        )}
      </div>

      {/* Divider + Fixed Locked Profile Indicator */}
      <span aria-hidden="true" className="h-5 w-px bg-gray-200 shrink-0" />
      <div
        data-topbar-profile-locked="true"
        title={s.profileFixed}
        className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-gray-50 text-gray-500"
      >
        <User className="h-4.5 w-4.5" />
        <span className="absolute -top-1 -right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-700 text-white shadow-xs">
          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
        </span>
      </div>

      {activeEntry && menu && (
        <MenuPopover
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          ariaLabel={s.itemActions(resolveDisplay(activeEntry.id).label)}
        >
          <div className="px-2.5 py-1 type-overline text-gray-400">{s.displayMode}</div>
          <MenuRadioItem
            checked={activeEntry.display === "icon"}
            label={s.iconOnly}
            onClick={act(() => shell.setTopBarDisplay(activeEntry.id, "icon"))}
          />
          <MenuRadioItem
            checked={activeEntry.display !== "icon"}
            label={s.iconAndLabel}
            onClick={act(() => shell.setTopBarDisplay(activeEntry.id, "icon-label"))}
          />
          <MenuDivider />
          <MenuItem
            icon={ArrowLeft}
            label={s.moveLeft}
            disabled={activeVisIndex <= 0}
            onClick={act(() => {
              const prevId = items[activeVisIndex - 1]?.id;
              const prevRaw = shell.rawTopBarEntries.findIndex((r) => r.id === prevId);
              if (activeRawIndex !== -1 && prevRaw !== -1) shell.reorderTopBar(activeRawIndex, prevRaw);
            })}
          />
          <MenuItem
            icon={ArrowRight}
            label={s.moveRight}
            disabled={activeVisIndex < 0 || activeVisIndex >= items.length - 1}
            onClick={act(() => {
              const nextId = items[activeVisIndex + 1]?.id;
              const nextRaw = shell.rawTopBarEntries.findIndex((r) => r.id === nextId);
              if (activeRawIndex !== -1 && nextRaw !== -1) shell.reorderTopBar(activeRawIndex, nextRaw);
            })}
          />
          <MenuDivider />
          <MenuItem
            icon={PanelLeft}
            label={s.moveToSidebar}
            onClick={act(() => shell.moveTopBarToSidebar(activeEntry.id))}
          />
          <MenuItem
            icon={Trash}
            danger
            label={s.removeFromTopBar}
            onClick={act(() => shell.removeFromTopBar(activeEntry.id))}
          />
        </MenuPopover>
      )}
    </div>
  );
};
