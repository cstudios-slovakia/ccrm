import type { Language } from "./translations.ts";

/**
 * Canonical registry of movable Shell Widgets that can live on the desktop
 * floating Top-Right Bar and/or inside any group of the Floating Sidebar.
 *
 * The `widget:` prefix guarantees IDs never collide with navigation route IDs
 * (`dashboard`, `tasks`, `leads`, `dash_*`, `ue_*`, etc.).
 */
export type ShellWidgetId =
  | "widget:favorites"
  | "widget:rooms"
  | "widget:team_timers"
  | "widget:timer"
  | "widget:quick_add"
  | "widget:meetings"
  | "widget:workflows"
  | "widget:security_health"
  | "widget:notifications";

export type TopBarItemDisplay = "icon" | "icon-label";

export interface TopBarEntry {
  id: string;
  display?: TopBarItemDisplay;
}

export interface ShellWidgetMeta {
  id: ShellWidgetId;
  iconName: string;
  color: string;
  defaultDisplay: TopBarItemDisplay;
  label: (lang: Language) => string;
  description: (lang: Language) => string;
}

const pick = (lang: Language, en: string, sk: string, hu: string) =>
  lang === "sk" ? sk : lang === "hu" ? hu : en;

export const SHELL_WIDGET_CATALOG: readonly ShellWidgetMeta[] = [
  {
    id: "widget:favorites",
    iconName: "Heart",
    color: "#e11d48",
    defaultDisplay: "icon",
    label: (lang) => pick(lang, "Favorites", "Obľúbené", "Kedvencek"),
    description: (lang) =>
      pick(
        lang,
        "Quick access to starred leads, clients and projects.",
        "Rýchly prístup k obľúbeným leadom, klientom a projektom.",
        "Gyors elérés a kedvenc leadekhez, ügyfelekhez és projektekhez."
      ),
  },
  {
    id: "widget:rooms",
    iconName: "DoorOpen",
    color: "#d9480f",
    defaultDisplay: "icon-label",
    label: (lang) => pick(lang, "Meeting rooms", "Zasadačky", "Tárgyalók"),
    description: (lang) =>
      pick(
        lang,
        "Live meeting room occupancy and quick booking.",
        "Aktuálna obsadenosť zasadačiek a rýchla rezervácia.",
        "Tárgyalók aktuális foglaltsága és gyors foglalás."
      ),
  },
  {
    id: "widget:team_timers",
    iconName: "Users",
    color: "#059669",
    defaultDisplay: "icon",
    label: (lang) => pick(lang, "Team timers", "Časovače tímu", "Csapat időmérők"),
    description: (lang) =>
      pick(
        lang,
        "See who on your team is tracking time right now.",
        "Zobrazí, kto v tíme práve sleduje čas.",
        "Megmutatja, ki mér éppen időt a csapatból."
      ),
  },
  {
    id: "widget:timer",
    iconName: "Timer",
    color: "#0d9488",
    defaultDisplay: "icon-label",
    label: (lang) => pick(lang, "Time tracker", "Časovač", "Időmérő"),
    description: (lang) =>
      pick(
        lang,
        "Start, stop and edit your running timer from any screen.",
        "Spúšťajte, zastavujte a upravujte bežiaci časovač odkiaľkoľvek.",
        "Indítsa, állítsa le és szerkessze a futó időmérőt bárhonnan."
      ),
  },
  {
    id: "widget:quick_add",
    iconName: "Plus",
    color: "#4f46e5",
    defaultDisplay: "icon-label",
    label: (lang) => pick(lang, "Add new", "Pridať nové", "Új hozzáadása"),
    description: (lang) =>
      pick(
        lang,
        "Create tasks, leads, clients, projects and more.",
        "Vytvárajte úlohy, leady, klientov, projekty a ďalšie.",
        "Feladatok, leadek, ügyfelek, projektek és egyebek létrehozása."
      ),
  },
  {
    id: "widget:meetings",
    iconName: "PencilLine",
    color: "#4f46e5",
    defaultDisplay: "icon",
    label: (lang) => pick(lang, "Meetings & notes", "Stretnutia a poznámky", "Megbeszélések"),
    description: (lang) =>
      pick(
        lang,
        "Record audio, schedule meetings or open the list.",
        "Nahrajte hlasový záznam, pridajte stretnutie alebo otvorte zoznam.",
        "Hangfelvétel indítása, új megbeszélés vagy lista megnyitása."
      ),
  },
  {
    id: "widget:workflows",
    iconName: "Workflow",
    color: "#6b21a8",
    defaultDisplay: "icon",
    label: (lang) => pick(lang, "Automation toolbox", "Automatizačný panel", "Automatizálási eszköztár"),
    description: (lang) =>
      pick(
        lang,
        "Run manual automation triggers with one click.",
        "Spúšťajte manuálne automatizácie jedným kliknutím.",
        "Kézi automatizálások indítása egy kattintással."
      ),
  },
  {
    id: "widget:security_health",
    iconName: "ShieldAlert",
    color: "#d97706",
    defaultDisplay: "icon-label",
    label: (lang) => pick(lang, "Security & backups", "Bezpečnosť a zálohy", "Biztonság és mentések"),
    description: (lang) =>
      pick(
        lang,
        "Admin warnings for backup health, integrity or security alerts.",
        "Admin upozornenia pre stav záloh, integritu a bezpečnostné hlásenia.",
        "Adminisztrátori figyelmeztetések mentésekről és biztonságról."
      ),
  },
  {
    id: "widget:notifications",
    iconName: "Bell",
    color: "#e11d48",
    defaultDisplay: "icon",
    label: (lang) => pick(lang, "Notifications", "Upozornenia", "Értesítések"),
    description: (lang) =>
      pick(
        lang,
        "Toggle the notification panel and show unread count.",
        "Otvára panel upozornení a zobrazuje počet neprečítaných.",
        "Megnyitja az értesítési panelt az olvasatlanok számával."
      ),
  },
] as const;

const WIDGET_MAP = new Map<string, ShellWidgetMeta>(
  SHELL_WIDGET_CATALOG.map((w) => [w.id, w])
);

export const ALL_SHELL_WIDGET_IDS: readonly ShellWidgetId[] = SHELL_WIDGET_CATALOG.map(
  (w) => w.id
);

export function isShellWidgetId(id: string): id is ShellWidgetId {
  return WIDGET_MAP.has(id);
}

export function getShellWidgetMeta(id: string): ShellWidgetMeta | undefined {
  return WIDGET_MAP.get(id);
}

export const DEFAULT_TOP_BAR_ITEMS: readonly TopBarEntry[] = [
  { id: "widget:favorites", display: "icon" },
  { id: "widget:rooms", display: "icon-label" },
  { id: "widget:team_timers", display: "icon" },
  { id: "widget:timer", display: "icon-label" },
  { id: "widget:quick_add", display: "icon-label" },
  { id: "widget:meetings", display: "icon" },
  { id: "widget:workflows", display: "icon" },
  { id: "widget:security_health", display: "icon-label" },
  { id: "widget:notifications", display: "icon" },
];

export function defaultDisplayForItem(id: string): TopBarItemDisplay {
  const widget = WIDGET_MAP.get(id);
  return widget ? widget.defaultDisplay : "icon-label";
}

function normalizeDisplay(raw: unknown, id: string): TopBarItemDisplay {
  if (raw === "icon" || raw === "icon-label") return raw;
  return defaultDisplayForItem(id);
}

/**
 * Normalizes raw stored top-bar preference entries without mutating input.
 * - `null` / `undefined` -> stock `DEFAULT_TOP_BAR_ITEMS`
 * - explicit `[]` -> empty array (Profile-only bar)
 * - deduplicates by `id` while preserving order
 */
export function normalizeTopBarEntries(
  stored: ReadonlyArray<string | TopBarEntry> | null | undefined
): TopBarEntry[] {
  const source: ReadonlyArray<string | TopBarEntry> =
    stored === null || stored === undefined ? DEFAULT_TOP_BAR_ITEMS : stored;
  const seen = new Set<string>();
  const out: TopBarEntry[] = [];
  for (const raw of source) {
    const id = typeof raw === "string" ? raw : raw && typeof raw.id === "string" ? raw.id : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const display = typeof raw === "string" ? defaultDisplayForItem(id) : normalizeDisplay(raw.display, id);
    out.push({ id, display });
  }
  return out;
}

/**
 * Normalizes AND filters top-bar entries against current visibility/permissions.
 */
export function normalizeTopBarItems(
  stored: ReadonlyArray<string | TopBarEntry> | null | undefined,
  isVisible: (id: string) => boolean
): TopBarEntry[] {
  return normalizeTopBarEntries(stored).filter((entry) => isVisible(entry.id));
}

/**
 * Inserts or moves `id` within the top bar list at `index` (or at the end),
 * preserving existing display choice when present unless `display` is supplied.
 */
export function upsertTopBarItem(
  items: ReadonlyArray<TopBarEntry>,
  id: string,
  index?: number,
  display?: TopBarItemDisplay
): TopBarEntry[] {
  const existing = items.find((e) => e.id === id);
  const nextDisplay = display ?? existing?.display ?? defaultDisplayForItem(id);
  const without = items.filter((e) => e.id !== id);
  const entry: TopBarEntry = { id, display: nextDisplay };
  if (index === undefined || index < 0 || index >= without.length) {
    return [...without, entry];
  }
  const copy = [...without];
  copy.splice(index, 0, entry);
  return copy;
}

export function removeTopBarItem(
  items: ReadonlyArray<TopBarEntry>,
  id: string
): TopBarEntry[] {
  return items.filter((e) => e.id !== id);
}

export function reorderTopBarItems(
  items: ReadonlyArray<TopBarEntry>,
  fromIndex: number,
  toIndex: number
): TopBarEntry[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

export function setTopBarItemDisplay(
  items: ReadonlyArray<TopBarEntry>,
  id: string,
  display: TopBarItemDisplay
): TopBarEntry[] {
  return items.map((e) => (e.id === id ? { ...e, display } : e));
}

export type ShellDragSource = "topbar" | "sidebar" | "gallery" | "mobilebar";

/**
 * Curated 5-icon starter set for the floating Mobile Bottom Bar (`< 680px`).
 * Strictly module route IDs (never `widget:*`).
 */
export const DEFAULT_MOBILE_NAV_ITEMS: readonly string[] = [
  "dashboard",
  "tasks",
  "leads",
  "clients",
  "projects",
];

/**
 * Normalizes raw stored mobile bottom bar IDs without mutating input.
 * - `null` / `undefined` -> `DEFAULT_MOBILE_NAV_ITEMS`
 * - explicit `[]` -> `[]` (Start-only pill)
 * - strips any `widget:*` ID and deduplicates while preserving order
 */
export function normalizeMobileNavEntries(
  stored: ReadonlyArray<string> | null | undefined
): string[] {
  const source: ReadonlyArray<string> =
    stored === null || stored === undefined ? DEFAULT_MOBILE_NAV_ITEMS : stored;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of source) {
    if (typeof raw !== "string" || !raw || isShellWidgetId(raw) || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

/**
 * Resolves visible mobile bottom bar module IDs.
 * When `stored` is `null`/`undefined` and none of the curated defaults are
 * visible (e.g. a restricted Employee role), falls back to the first 5 visible
 * non-widget modules from `fallbackVisible`.
 */
export function normalizeMobileNavItems(
  stored: ReadonlyArray<string> | null | undefined,
  isVisible: (id: string) => boolean,
  fallbackVisible?: ReadonlyArray<string>
): string[] {
  const entries = normalizeMobileNavEntries(stored).filter((id) => isVisible(id));
  if (entries.length === 0 && (stored === null || stored === undefined) && fallbackVisible) {
    const seen = new Set<string>();
    const fb: string[] = [];
    for (const id of fallbackVisible) {
      if (!id || isShellWidgetId(id) || seen.has(id) || !isVisible(id)) continue;
      seen.add(id);
      fb.push(id);
      if (fb.length >= 5) break;
    }
    return fb;
  }
  return entries;
}

/** Inserts or moves a module ID in the mobile bottom bar (ignores `widget:*`). */
export function upsertMobileNavItem(
  items: ReadonlyArray<string>,
  id: string,
  index?: number
): string[] {
  if (!id || isShellWidgetId(id)) return [...items];
  const without = items.filter((x) => x !== id);
  if (index === undefined || index < 0 || index >= without.length) {
    return [...without, id];
  }
  const copy = [...without];
  copy.splice(index, 0, id);
  return copy;
}

export function removeMobileNavItem(
  items: ReadonlyArray<string>,
  id: string
): string[] {
  return items.filter((x) => x !== id);
}

export function reorderMobileNavItems(
  items: ReadonlyArray<string>,
  fromIndex: number,
  toIndex: number
): string[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

export interface ShellDragPayload {
  id: string;
  source: ShellDragSource;
  fromGroupId?: string;
  fromIndex?: number;
}

export function setShellDragPayload(payload: ShellDragPayload | null): void {
  if (typeof window === "undefined") return;
  (window as any).__shellDragPayload = payload;
  (window as any).__draggedModuleId = payload ? payload.id : null;
}

export function getShellDragPayload(): ShellDragPayload | null {
  if (typeof window === "undefined") return null;
  const raw = (window as any).__shellDragPayload;
  if (raw && typeof raw.id === "string" && typeof raw.source === "string") {
    return raw as ShellDragPayload;
  }
  const fallbackId = (window as any).__draggedModuleId;
  if (typeof fallbackId === "string" && fallbackId) {
    return { id: fallbackId, source: "gallery" };
  }
  return null;
}
