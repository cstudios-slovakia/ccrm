import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { motion } from "framer-motion";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { getStoredLanguage } from "../../utils/translations";
import { viewSizeScale } from "../../utils/viewSize";
import { NO_AUTOCORRECT } from "../../utils/noAutocorrect";
import { foldSearch } from "../../utils/searchText";

export interface DropdownOption {
  value: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /**
   * The colour this option carries in a settings list (a status, stage or type). It draws a dot
   * before the label, and sets the whole list in capitals, in the panel and in the closed control
   * alike, so every dropdown of coloured values reads the same.
   */
  color?: string;
  disabled?: boolean;
  /** Nesting level — a sub-status or sub-stage sits indented under its parent. */
  indent?: number;
  /** Text the search box matches against — needed when `label` is not a plain string. */
  searchText?: string;
  /** Section this option belongs to — an id from the `groups` prop. Left out, it sits above every section. */
  group?: string;
  /** Hidden while the same value is on screen in this other section, so a record paged into one is not repeated in the next. */
  hideIfShownIn?: string;
}

/** A labelled section of the list, optionally showing only a page at a time. */
export interface DropdownGroup {
  id: string;
  label: string;
  /** Rows shown at first, and added by each press of the "show more" button. Left out, the whole section shows. */
  pageSize?: number;
}

type RawOption = DropdownOption | string;

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: RawOption[];
  placeholder?: string;
  className?: string;
  panelClassName?: string;
  size?: "sm" | "md";
  disabled?: boolean;
  icon?: React.ReactNode;
  align?: "left" | "right";
  /** Skip the default trigger styling (box/border/padding) and rely on `className` alone — for compact inline pill-style triggers. */
  unstyled?: boolean;
  /** Search box at the top of the panel. Defaults to on once the list is long enough to be worth filtering. */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Sections the options are split into, in display order. */
  groups?: DropdownGroup[];
  /** Label of a section's "show more" button; gets the number of rows it will add. */
  moreLabel?: (count: number) => string;
  /** Action button beside the search box — "add a new one" for the thing being picked. Only shown with the search box. */
  onAddNew?: () => void;
  /** Tooltip/aria label of the add-new button. */
  addNewLabel?: string;
  /** Icon of the add-new button. Defaults to a plain plus. */
  addNewIcon?: React.ReactNode;
  /**
   * Free-text values: the add-new button (and Enter, when nothing matches) takes what is typed in
   * the search box as a new value. Left disabled while the box is empty or already matches an option.
   * Use it in place of `onAddNew` for lists that grow as people type, like positions.
   */
  onCreate?: (text: string) => void;
  /** Inline style applied to the trigger button — for dynamic per-instance colors (e.g. status pipeline colors) that can't be expressed as Tailwind classes. */
  style?: React.CSSProperties;
  /** Size the trigger to its label. The closed control shows the whole label. */
  fitLabel?: boolean;
  /** Type role of the option rows (default `text-body font-medium`); a chip-like select passes the chip's role. */
  optionTypeClass?: string;
}

/** The dot that carries an option's colour. */
const ColorDot: React.FC<{ color: string }> = ({ color }) => (
  <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
);

function normalizeOptions(options: RawOption[]): DropdownOption[] {
  return options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

/** Lowercased and stripped of diacritics, so "mestanek" finds "Mešťánek". */
function foldText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function optionSearchText(o: DropdownOption): string {
  if (o.searchText !== undefined) return o.searchText;
  if (typeof o.label === "string") return o.label;
  if (typeof o.label === "number") return String(o.label);
  return o.value;
}

interface Coords {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  width: number;
  maxWidth: number;
  openUp: boolean;
  /** Room left on the side the panel opens to, so a tall list scrolls instead of running off screen. */
  maxHeight: number;
}

const PANEL_MAX_HEIGHT_BASE = 260;
const panelMaxHeight = () => PANEL_MAX_HEIGHT_BASE * viewSizeScale();
/** Below this many options, scanning the list beats typing. */
const SEARCH_THRESHOLD = 8;
/** Above drawers (`z-[100000]`) and modals (`z-[9999]`) so portaled options paint on top. */
const PANEL_Z = 100001;

/** The select is a leaf reused across trees that do not pass the language down. */
const SEARCH_COPY = {
  en: { search: "Search...", noMatches: "No matches", noOptions: "No options", addNew: "Add new", more: "Show {n} more", use: "Use “{q}”" },
  sk: { search: "Hľadať...", noMatches: "Žiadne výsledky", noOptions: "Žiadne možnosti", addNew: "Pridať nový", more: "Zobraziť ďalších {n}", use: "Použiť „{q}“" },
  hu: { search: "Keresés...", noMatches: "Nincs találat", noOptions: "Nincs lehetőség", addNew: "Új hozzáadása", more: "Még {n} megjelenítése", use: "„{q}” használata" },
} as const;

/**
 * The search box that sits at the top of a dropdown panel, with its optional
 * "add a new one" button beside it.
 *
 * Exported because a handful of panels (multi-select checklists, grouped
 * pickers) cannot be a `CustomSelect` but must still look like one — the shape
 * of this row is what makes every dropdown in the app read as the same control.
 */
export const DropdownSearchRow: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  autoFocus?: boolean;
  /** Action button beside the box. Left out, the box fills the row. */
  onAddNew?: () => void;
  addNewLabel?: string;
  addNewIcon?: React.ReactNode;
  addNewDisabled?: boolean;
}> = ({ value, onChange, placeholder, onKeyDown, inputRef, autoFocus, onAddNew, addNewLabel, addNewIcon, addNewDisabled }) => {
  const copy = SEARCH_COPY[getStoredLanguage()];
  const label = addNewLabel ?? copy.addNew;
  return (
    <div className="shrink-0 border-b border-slate-100 p-1.5">
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            autoFocus={autoFocus}
            value={value}
            {...NO_AUTOCORRECT}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onClick={(e) => e.stopPropagation()}
            placeholder={placeholder ?? copy.search}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-body font-medium text-slate-700 outline-none transition-colors placeholder:font-medium placeholder:text-slate-400 focus:border-accent focus:bg-white"
          />
        </div>
        {onAddNew && (
          <button
            type="button"
            title={label}
            aria-label={label}
            disabled={addNewDisabled}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddNew();
            }}
            className="shrink-0 flex h-7.5 w-7.5 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-accent transition-all hover:bg-accent/20 active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 disabled:hover:bg-accent/10"
          >
            {addNewIcon ?? <Plus className="h-4 w-4" />}
          </button>
        )}
      </div>
    </div>
  );
};

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = "Select...",
  className = "",
  panelClassName = "",
  size = "md",
  disabled = false,
  icon,
  align = "left",
  unstyled = false,
  searchable,
  searchPlaceholder,
  groups,
  moreLabel,
  onAddNew,
  addNewLabel,
  addNewIcon,
  onCreate,
  style,
  fitLabel = false,
  optionTypeClass = "text-body font-medium",
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [query, setQuery] = useState("");
  // Extra pages revealed per section; reset when the panel opens or the search changes.
  const [extraPages, setExtraPages] = useState<Record<string, number>>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Fast path while closed: scan for the selected option without allocating normalized lists,
  // filtering, grouping, or creatable computations.
  const rawSelected = options.find((o) => (typeof o === "string" ? o === value : o.value === value));
  const selected =
    rawSelected === undefined
      ? undefined
      : typeof rawSelected === "string"
      ? { value: rawSelected, label: rawSelected }
      : rawSelected;
  // A list of coloured values is set in capitals throughout, its "All" and "None" entries included.
  const capitals =
    isOpen || Boolean(selected)
      ? options.some((o) => typeof o !== "string" && Boolean(o.color))
      : false;
  const allOpts = isOpen ? normalizeOptions(options) : [];
  const showSearch = isOpen ? (searchable ?? allOpts.length >= SEARCH_THRESHOLD) : false;
  const copy = SEARCH_COPY[getStoredLanguage()];
  const needle = isOpen && showSearch ? foldSearch(query) : "";
  const matching = isOpen
    ? needle
      ? allOpts.filter((o) => foldSearch(optionSearchText(o)).includes(needle))
      : allOpts
    : [];

  // With sections, the visible rows are the ungrouped ones, then each section's
  // current page. `opts` stays the flat list of what is on screen, because the
  // keyboard walks it by index.
  const ungrouped = isOpen && groups ? matching.filter((o) => !groups.some((g) => g.id === o.group)) : [];
  const sections =
    isOpen && groups
      ? (() => {
          const shownIn = new Map<string, Set<string>>();
          return groups.map((g) => {
            const items = matching.filter(
              (o) => o.group === g.id && !(o.hideIfShownIn && shownIn.get(o.hideIfShownIn)?.has(o.value)),
            );
            const limit = g.pageSize ? g.pageSize * (1 + (extraPages[g.id] ?? 0)) : items.length;
            const visible = items.slice(0, limit);
            shownIn.set(g.id, new Set(visible.map((o) => o.value)));
            return { group: g, visible, hidden: items.length - visible.length };
          });
        })()
      : null;
  const opts = isOpen ? (sections ? [...ungrouped, ...sections.flatMap((s) => s.visible)] : matching) : [];
  // What the add-new button would create: the typed text, unless an option already is that text.
  const typed = isOpen ? query.trim() : "";
  const creatable =
    isOpen && onCreate && typed && !allOpts.some((o) => foldText(optionSearchText(o).trim()) === foldText(typed))
      ? typed
      : "";

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < panelMaxHeight() && rect.top > spaceBelow;
    const margin = 8;
    const width = rect.width;
    let left = align === "right" ? undefined : rect.left;
    let right = align === "right" ? window.innerWidth - rect.right : undefined;
    if (left !== undefined) {
      left = Math.max(margin, Math.min(left, window.innerWidth - Math.max(width, 160) - margin));
    }
    if (right !== undefined) {
      right = Math.max(margin, right);
    }
    // A long option label would otherwise stretch the panel sideways, because
    // `minWidth` only sets the floor and the rows size to their content — which
    // is how a full-width field ended up with a panel running off the screen.
    // The panel follows its trigger, and only a narrow trigger (a compact pill)
    // is allowed the room a label needs; either way it stops at the viewport.
    const roomToEdge =
      right !== undefined ? window.innerWidth - right - margin : window.innerWidth - (left ?? margin) - margin;
    const maxWidth = fitLabel
      ? Math.max(roomToEdge, 160)
      : Math.min(Math.max(width, 320), Math.max(roomToEdge, 160));
    setCoords({
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
      left,
      right,
      width,
      maxWidth,
      openUp,
      maxHeight: Math.max(120, Math.min(panelMaxHeight(), (openUp ? rect.top : spaceBelow) - 12)),
    });
  };

  useLayoutEffect(() => {
    if (isOpen) updatePosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handle = () => updatePosition();
    window.addEventListener("scroll", handle, true);
    window.addEventListener("resize", handle);
    return () => {
      window.removeEventListener("scroll", handle, true);
      window.removeEventListener("resize", handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        panelRef.current &&
        !panelRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    // Defer so the opening click (and its capture-phase mousedown) cannot
    // immediately close the panel. Capture phase: some parents (e.g. draggable
    // canvas cards) stopPropagation() on mousedown during the bubble phase.
    const id = window.setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside, true);
    }, 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", handleClickOutside, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setExtraPages({});
      const idx = allOpts.findIndex((o) => o.value === value);
      setHighlighted(idx >= 0 ? idx : 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && showSearch) searchRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, showSearch]);

  const close = () => {
    setIsOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };

  const open = () => {
    updatePosition();
    setIsOpen(true);
  };

  const pick = (opt: DropdownOption | undefined) => {
    if (!opt || opt.disabled) return;
    // Close synchronously before the parent re-renders (the task dashboard
    // calendar is expensive). Otherwise the listbox stays in the DOM for
    // hundreds of ms and looks like the choice did not take.
    flushSync(() => {
      setIsOpen(false);
      setQuery("");
    });
    triggerRef.current?.focus();
    onChange(opt.value);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!isOpen && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      open();
      return;
    }
    if (!isOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => Math.min(h + 1, opts.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(opts[highlighted]);
    }
  };

  // The search box takes focus when the panel opens, so it carries the same
  // keyboard navigation the trigger does while the list is filtered.
  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => Math.min(h + 1, opts.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (creatable && opts.length === 0) create();
      else pick(opts[highlighted]);
    }
  };

  /** Takes the typed text as the new value. */
  const create = () => {
    if (!creatable || !onCreate) return;
    flushSync(() => {
      setIsOpen(false);
      setQuery("");
    });
    triggerRef.current?.focus();
    onCreate(creatable);
  };

  const sizeClasses = size === "sm" ? "px-2.5 py-1.5 text-ui gap-1" : "px-3.5 py-2.5 text-body gap-1.5";

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        disabled={disabled}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (disabled) return;
          if (isOpen) setIsOpen(false);
          else open();
        }}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        style={style}
        className={
          unstyled
            ? `flex items-center transition-all duration-150 cursor-pointer ${disabled ? "opacity-50 cursor-not-allowed" : "active:scale-[0.98]"} ${className}`
            : `${fitLabel ? "w-max max-w-none whitespace-nowrap" : "w-full"} flex items-center justify-between rounded-md border font-medium text-left shadow-2xs transition-all duration-150 cursor-pointer ${sizeClasses} ${
                disabled
                  ? "opacity-50 cursor-not-allowed bg-gray-100 border-gray-300 text-gray-400"
                  : isOpen
                  ? "bg-white border-entity-solid ring-2 ring-entity-ring text-gray-900"
                  : "bg-white border-gray-300 text-gray-800 hover:bg-gray-50 active:scale-[0.99]"
              } ${className}`
        }
      >
        <span className={`flex items-center gap-1.5 ${fitLabel ? "whitespace-nowrap" : "min-w-0 truncate"}`}>
          {icon ?? selected?.icon ?? (selected?.color ? <ColorDot color={selected.color} /> : null)}
          <span
            title={typeof selected?.label === "string" ? selected.label : undefined}
            className={`${fitLabel ? "whitespace-nowrap" : "truncate"} ${!selected ? "text-gray-400 font-normal" : ""} ${
              capitals && selected ? "uppercase tracking-wide" : ""
            }`}
          >
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
            isOpen ? "rotate-180 text-entity-text" : "text-gray-400"
          }`}
        />
      </button>

      {typeof document !== "undefined" &&
        createPortal(
          isOpen ? (
              <motion.div
                ref={panelRef}
                data-dropdown-panel=""
                initial={{ opacity: 0, scale: 0.97, y: coords?.openUp ? 6 : -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                style={{
                  position: "fixed",
                  top: coords?.top,
                  bottom: coords?.bottom,
                  left: coords?.left,
                  right: coords?.right,
                  minWidth: coords?.width ?? 160,
                  maxWidth: coords?.maxWidth,
                  maxHeight: coords?.maxHeight ?? panelMaxHeight(),
                  zIndex: PANEL_Z,
                  transformOrigin: coords?.openUp ? "bottom" : "top",
                  visibility: coords ? "visible" : "hidden",
                }}
                className={`flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl ${panelClassName}`}
              >
                {showSearch && (
                  <DropdownSearchRow
                    inputRef={searchRef}
                    value={query}
                    onChange={(next) => {
                      setQuery(next);
                      setExtraPages({});
                      setHighlighted(0);
                    }}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={searchPlaceholder ?? copy.search}
                    addNewLabel={addNewLabel}
                    addNewIcon={addNewIcon}
                    addNewDisabled={onCreate ? !creatable : undefined}
                    onAddNew={
                      onCreate
                        ? create
                        : onAddNew
                        ? () => {
                            // The panel has to go first: what opens next is a modal.
                            setIsOpen(false);
                            setQuery("");
                            onAddNew();
                          }
                        : undefined
                    }
                  />
                )}
                {/* The listbox is the option list itself, not the whole panel:
                    the search box and its add-new button are controls beside
                    the list, and a listbox may only contain options. */}
                <div role="listbox" className="flex-1 overflow-y-auto py-1.5">
                  {opts.length === 0 && !creatable && (
                    <div className="px-3.5 py-2.5 text-body text-slate-400 italic">
                      {needle ? copy.noMatches : copy.noOptions}
                    </div>
                  )}
                  {creatable && (
                    <button
                      type="button"
                      data-testid="select-create"
                      onClick={(e) => {
                        e.stopPropagation();
                        create();
                      }}
                      className="w-full flex items-center gap-2 px-3.5 py-2.5 text-left text-body font-semibold text-entity-text transition-colors hover:bg-entity-subtle cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="flex-1 truncate">{copy.use.replace("{q}", creatable)}</span>
                    </button>
                  )}
                  {(() => {
                    const renderOption = (opt: DropdownOption, i: number, keyPrefix = "") => (
                      <button
                        key={keyPrefix + opt.value}
                        type="button"
                        role="option"
                        aria-selected={opt.value === value}
                        disabled={opt.disabled}
                        style={opt.indent ? { paddingLeft: `${0.875 + opt.indent * 1.25}rem` } : undefined}
                        onMouseEnter={() => setHighlighted(i)}
                        onClick={(e) => {
                          e.stopPropagation();
                          pick(opt);
                        }}
                        className={`w-full flex items-center gap-2 px-3.5 py-2 text-left ${optionTypeClass} transition-colors cursor-pointer ${
                          opt.disabled
                            ? "opacity-40 cursor-not-allowed"
                            : opt.value === value
                            ? "bg-entity-subtle text-entity-text font-semibold"
                            : i === highlighted
                            ? "bg-gray-50 text-gray-900"
                            : "text-gray-700"
                        }`}
                      >
                        {opt.icon ?? (opt.color ? <ColorDot color={opt.color} /> : null)}
                        <span
                          className={`flex-1 ${fitLabel ? "whitespace-nowrap" : "truncate"} ${
                            capitals ? "uppercase tracking-wide" : ""
                          }`}
                        >
                          {opt.label}
                        </span>
                        {opt.value === value && <Check className="h-3.5 w-3.5 shrink-0 text-entity-text" />}
                      </button>
                    );
                    if (!sections) return opts.map((opt, i) => renderOption(opt, i));
                    let index = 0;
                    return (
                      <>
                        {ungrouped.map((opt) => renderOption(opt, index++))}
                        {sections.map(({ group, visible, hidden }) =>
                          visible.length === 0 ? null : (
                            <div key={group.id} role="presentation">
                              <div className="px-3.5 pb-1 pt-2.5 type-overline text-slate-400">{group.label}</div>
                              {visible.map((opt) => renderOption(opt, index++, `${group.id}:`))}
                              {hidden > 0 && group.pageSize && (
                                <button
                                  type="button"
                                  data-testid={`select-more-${group.id}`}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExtraPages((prev) => ({ ...prev, [group.id]: (prev[group.id] ?? 0) + 1 }));
                                  }}
                                  className="w-full px-3.5 py-2 text-left text-ui font-semibold text-accent transition-colors hover:bg-accent/10 cursor-pointer"
                                >
                                  {(moreLabel ?? ((n: number) => copy.more.replace("{n}", String(n))))(
                                    Math.min(group.pageSize, hidden),
                                  )}
                                </button>
                              )}
                            </div>
                          ),
                        )}
                      </>
                    );
                  })()}
                </div>
              </motion.div>
          ) : null,
          document.body
        )}
    </>
  );
};

export default CustomSelect;
