import { createContext, useContext } from "react";
import type { StartMenuLayout } from "./startMenuLayout";
import type { ProjectListColumn, FavoriteItem } from "../types";
import type { StoredLeadColumn, LeadSort } from "./leadColumns";

/**
 * Per-user interface preferences.
 *
 * These used to live in `localStorage` / `sessionStorage`, which had three
 * problems: they did not follow the user to a second device or browser, they
 * were silently lost whenever the browser cleared site data, and — on iOS Safari
 * with "Block All Cookies" — merely *reading* them threw a SecurityError that
 * crashed the whole app on boot.
 *
 * They now live in the user's row, inside `users.metadata_json.preferences`, and
 * travel over the existing users entity in sync.php. No backend change is needed:
 * metadata_json is an opaque JSON blob and both ccrm_mask_user_metadata() and
 * ccrm_merge_user_metadata() pass unknown keys through untouched.
 *
 * The one preference deliberately NOT here is the interface language: it already
 * had its own DB-backed home at `metadata_json.language` before this, and the
 * ErrorBoundary — which renders outside the React tree and outside auth — needs
 * to read it without a user object (see getStoredLanguage in translations.ts).
 */
export interface UserPrefs {
  /** Light palette id — see HERB_THEMES in utils/theme.ts. */
  theme: string;
  /**
   * Appearance: "system" | "light" | "dark" | "auto" (sunrise/sunset). Typed as
   * a plain string so this module stays free of a theme import; utils/theme.ts
   * validates it with isThemeMode() before anything is applied.
   *
   * It is also mirrored into localStorage, because index.html has to know the
   * answer before the session — and this row — has loaded.
   */
  themeMode: string;
  /** Debug affordance: show the error-log quick access in the main sidebar. */
  errorSidebarEnabled: boolean;
  /** Leads screen: table or kanban board. */
  leadsViewMode: "list" | "kanban";
  /** Leads screen: dense rows. */
  leadsCompactMode: boolean;
  /**
   * Projects screen: the structure (the hand-set order, drag to rearrange,
   * never sorted by a column), roomy cards or a dense table. Doubles as the
   * "default view" setting — it is both what the toggle in the list writes and
   * what the screen opens on, so there is one answer to "which view do I get?"
   * rather than a stored default quietly disagreeing with the toggle.
   */
  projectsViewMode: "structure" | "grid" | "list" | "breakdown";
  /**
   * Projects breakdown mode: column visibility and order, plus sort state.
   */
  projectsBreakdownColumns: { key: string; visible: boolean }[] | null;
  projectsBreakdownSort: { key: string; direction: "asc" | "desc" } | null;
  /**
   * Projects screen: which column the list is ordered by, or null for the
   * stored order. Loosely typed like themeMode; ProjectsView validates it with
   * normalizeProjectSort() from utils/projectSort.ts. `order` is the project
   * structure — the hand-set order dragged into place (project ids) — kept here
   * so switching to it is the same write as saving it; see storedManualOrder().
   * Picking a column, or Reset, never touches it.
   */
  projectsSort: { key: string; direction: string; order?: string[] } | null;
  /**
   * Projects screen: the table's columns while it lists more than one project
   * type — built-ins only, since an attribute belongs to one type. A list of a
   * single type follows that type's own `listColumns` instead. `null` means the
   * default layout. Reconciled by resolveProjectColumns() in utils/projectColumns.ts.
   */
  projectsListColumns: ProjectListColumn[] | null;
  /**
   * Employees directory: the structure (the hand-set order, drag to rearrange),
   * a plain table or cards. Same idea as projectsViewMode, so the choice follows
   * the user to their next device.
   */
  employeesViewMode: "structure" | "table" | "cards";
  /**
   * Employees directory: the structure — employee ids in the order they were
   * dragged into. Ids it has never seen (a newly added employee) sit on top; see
   * applyManualOrder() in utils/projectSort.ts.
   */
  employeesOrder: string[];
  /** Favorites drawer: compact cards or a one-line-per-item list. */
  favoritesViewMode: "grid" | "list";
  /** Favorites drawer: by the time each item was pinned (`addedAt`). */
  favoritesSort: "newest" | "oldest";
  /** Leads screen: grouping / sorting. */
  leadsOrderingMode: "state" | "pm" | "created_newest" | "created_oldest" | "size" | "rating";
  /**
   * Leads screen: which pipeline states are shown. `null` means "never chosen",
   * which is not the same as "none selected" — it falls back to every open state.
   */
  leadsVisibleStates: string[] | null;
  /** Leads screen: column sorting key and direction. */
  leadsSortSettings: LeadSort | null;
  /** Leads screen: configured list columns. */
  leadsListColumns: StoredLeadColumn[] | null;
  /** Leads screen: extra filters (type, division, rating, archive, city, source, offer date) are open. */
  leadsShowFilters: boolean;
  /** Leads screen: the user's favorite leads sit in a group of their own above the rest. */
  leadsFavoritesFirst: boolean;
  /**
   * Projects screen: which project statuses are shown. `null` means "never chosen",
   * which falls back to every active (non-closed) status.
   */
  projectsVisibleStatuses: string[] | null;
  /**
   * Projects screen, "Active Projects Budget Breakdown" panel: the figure with
   * its status pills ("detail") or the figure alone ("summary"). Loosely typed
   * on read — the panel treats anything but "summary" as detail. Replaces the
   * `ccrm_projects_equation_stats_expanded` localStorage flag, which was dropped
   * rather than migrated: it only ever said "open" or "closed", and open is the
   * default.
   */
  projectsEquationView: "detail" | "summary";
  /** Same panel: which figure each status pill and total show. */
  projectsEquationMetric: "stillToBePaid" | "invoicable";
  /** Same panel: show how many projects each status and the total hold. */
  projectsEquationCounts: boolean;
  /**
   * Same panel: status keys the user switched off, so they stay out of the
   * total on the next visit. Keys of statuses that no longer exist are ignored.
   * Replaces `ccrm_projects_equation_stats_disabled` (dropped, not migrated: it
   * was per browser, and a total should not silently shrink on the first load
   * after an upgrade).
   */
  projectsEquationExcluded: string[];
  /**
   * Performance Dashboard, "Combined Pipeline & Projects Invoicable Breakdown" panel:
   * the figure with its status pills ("detail") or the figure alone ("summary").
   * Replaces `ccrm_overview_equation_stats_expanded` localStorage flag (dropped, not migrated).
   */
  dashboardEquationView: "detail" | "summary";
  /** Same panel: show how many records each status and group holds. */
  dashboardEquationCounts: boolean;
  /**
   * Same panel: status keys the user switched off (${groupId}:${itemKey}), so they stay
   * out of the total on the next visit. Replaces `ccrm_overview_equation_stats_disabled`
   * (dropped, not migrated).
   */
  dashboardEquationExcluded: string[];
  /**
   * Finance trend chart: weekly net cash flow, or the running bank balance.
   *
   * Only the *choice of curve* is per user. The manual weekly anchors the
   * cumulative curve is built from are shared workspace data — see
   * utils/financialTrend.ts.
   */
  financialTrendMode: "relative" | "cumulative";
  /**
   * Finance trend chart: how far forward the forecast runs. `0` is "off" — the
   * chart then shows history and the current period only, so the forecast is
   * something a user opts into rather than what the screen is about.
   */
  financialProjectionMonths: 0 | 3 | 6 | 12;
  /**
   * Finance trend chart: how far back the history runs, in months. The weekly
   * view shows the same span in whole weeks (3 months = 13 weeks).
   */
  financialHistoryMonths: 1 | 3 | 6 | 12;
  /**
   * Finance movements ledger: edit a payment's status straight from its row.
   * Off (the default) leaves the status as a plain badge and sends every change
   * through the edit drawer. Per user, like the other view preferences.
   */
  financialInlineEdit: boolean;
  /**
   * Finance trend chart: aggregation resolution — "week" or "month".
   * Per user preference like curve choice and projection horizon.
   */
  financialTrendResolution: "week" | "month";
  /**
   * Start Menu launcher: the user's own groups, what sits in each and what
   * they hid. `null` means "never customised", which is not the same as an
   * empty layout — it is what makes the built-in groups follow the interface
   * language. Validated by normalizeStartMenuLayout() in utils/startMenuLayout.ts.
   */
  startMenuLayout: StartMenuLayout | null;
  /** Id of the newest release note the user has already opened. */
  seenUpdateId: string | null;
  /** Id of the newest release note the user got an in-app notification about (utils/releaseNotifier.ts). */
  notifiedUpdateId: string | null;
  /**
   * Licence notice the user chose never to see again, stored as the SITUATION's
   * signature rather than a plain boolean (see licenseNoticeSignature in
   * utils/license.ts). Silencing "expires in three weeks" therefore does not
   * also silence "expired", and a renewed key brings the notice back.
   */
  licenseNoticeSuppressed: string | null;
  /**
   * "Don't show again" on the banner that warns an AI section is unusable
   * because no OpenAI key is configured. Per user, not per browser: someone who
   * cannot administer the key should not be nagged on every device.
   */
  aiKeyBannerDismissed: boolean;
  /**
   * Meeting Room: the one-time notice that speakers are told apart only with a Soniox key.
   * Dismissed once, per user, so it does not come back on another device.
   */
  sonioxNoticeDismissed: boolean;
  /** Customised built-in RAG agent, or null while it is still the stock one. */
  ragDefaultAgent: any | null;
  /** Sidebar persistent pinned state on the left. If true, stays expanded and renders a right inner shadow. */
  sidebarPinned: boolean;
  /** While pinned, the arrow button narrows the column to icons only. Never changes the pin mode itself. */
  sidebarPinnedCollapsed: boolean;
  /** Sidebar compactness density: "compact" | "comfortable" | "spacious". */
  sidebarCompactness: "compact" | "comfortable" | "spacious";
  /** Unpinned behavior: "overlay" (slide-out on hover) | "dock" (macOS cursor-distance magnification). */
  sidebarUnpinnedStyle: "overlay" | "dock";
  /** Custom sidebar groups structure. */
  sidebarGroups: Array<{ id: string; title: string; items: string[] }> | null;
  /** Ordered items (Shell Widgets & nav shortcuts) placed on the desktop top-right bar. `null` = stock defaults. */
  topBarItems: Array<{ id: string; display?: "icon" | "icon-label" }> | null;
  /** Ordered nav module IDs (icon-only, never `widget:*`) shown in the mobile floating bottom bar (`< 680px`). `null` = curated defaults. */
  mobileNavItems: string[] | null;
  /** Default startup screen / landing page route id. */
  defaultPage: string | null;
  /**
   * Project detail view: the right-hand tab it opens on ("timeline" | "tasks" |
   * "gantt" | "finances" | "files"). `null` means "never chosen" — the view then
   * picks the first tab the project's type has. A stored tab the project's type
   * does not offer (a Gantt tab on a type without one) is ignored, not an error.
   */
  projectDefaultTab: string | null;
  /** Lead detail view: the tab it opens on ("timeline" | "tasks"). `null` = timeline. */
  leadDefaultTab: string | null;
  /** Notes tab (leads, projects …): note blocks as a grid or a list, and oldest or newest first. */
  notesView: "grid" | "list";
  notesSort: "oldest" | "newest";
  /** Pinned/favorited entities across projects, clients, leads, and custom entries. */
  favorites: FavoriteItem[];
  /**
   * Lead / client ids the user picked last in any client dropdown, most recent
   * first. Feeds the "Recently used" section — see utils/clientPickerGroups.ts.
   */
  recentClientIds: string[];
  /**
   * Set once, by the first-login preferences migration in App.tsx, for an admin
   * who has never used the app: it is what makes the module setup wizard open
   * on that first visit. It has to be a stored flag because the migration
   * writes the `preferences` blob a moment after sign-in, so "has no blob" is
   * already false by the time anything could ask — see utils/moduleWizard.ts.
   */
  moduleWizardPending: boolean;
  /**
   * When this user finished with the module setup wizard — Confirm and "Decide
   * later" both count, so it never reopens by itself. Per user: which modules
   * are visible is workspace data (`integrationsConfig.disabledModules`), but
   * whether *this person* has been shown the wizard is theirs.
   */
  moduleWizardCompletedAt: string | null;
  /**
   * The filters of every list screen (status, type, manager, archive ...), so a
   * list comes back the way it was left after opening a record and returning, or
   * after a reload on another device. Keyed "<screen>.<filter>", e.g.
   * "leads.type"; a filter at its default is absent. One map rather than one key
   * per filter so a new filter needs no change here; read and written through
   * useListFilter() in hooks/useListFilter.ts.
   */
  /**
   * Settings: the home screen is a grid of category tiles ("tiles", the default)
   * or a left navigation beside the open category ("sidebar"). Only the wide
   * layout honours it — below `ws-lg` the settings always render tiles, and the
   * stored choice is kept for the next wide screen.
   */
  settingsLayout: "tiles" | "sidebar";
  /**
   * Settings: the sections the user opened last, newest first, as `category/section`
   * ids (see settings/settingsRegistry.ts). Ids the registry no longer knows are
   * dropped when read, so a renamed section never leaves a dead chip.
   */
  settingsRecents: string[];
  listFilters: Record<string, unknown>;
  /** Dragged column widths in px, keyed list -> column (see hooks/useColumnWidths.ts). A column without an entry keeps its auto width. */
  columnWidths: Record<string, Record<string, number>>;
  /** Statuses (and other filter options) pinned as one-click chips above a list, keyed "<screen>.<filter>" like `listFilters`. */
  pinnedFilterOptions: Record<string, string[]>;
  /** Pinned calendar lenses shown next to Tasks in the #tasks calendar switcher. */
  taskCalendarFavorites: string[];
  /** Last selected calendar lens in #tasks ("tasks", "work", "payments", ..., or "custom:<id>"). */
  taskCalendarActiveLens: string;
  /** Whether the #tasks calendar panel is expanded to full width. */
  taskCalendarExpanded: boolean;
  /** Whether the persistent right-hand Notification Sidebar is open. */
  notificationSidebarOpen: boolean;
  /** Dashboard overview: last selected quick-period switch ("week" | "month" | "quarter" | "year"). */
  dashboardPeriodPreset: "week" | "month" | "quarter" | "year";
}

export const DEFAULT_USER_PREFS: UserPrefs = {
  theme: "basic",
  themeMode: "system",
  errorSidebarEnabled: false,
  leadsViewMode: "list",
  projectsViewMode: "list",
  projectsBreakdownColumns: null,
  projectsBreakdownSort: null,
  projectsSort: null,
  projectsListColumns: null,
  employeesViewMode: "table",
  employeesOrder: [],
  favoritesViewMode: "grid",
  favoritesSort: "newest",
  leadsCompactMode: false,
  leadsOrderingMode: "state",
  leadsVisibleStates: null,
  leadsSortSettings: null,
  leadsListColumns: null,
  leadsShowFilters: false,
  leadsFavoritesFirst: false,
  projectsVisibleStatuses: null,
  projectsEquationView: "detail",
  projectsEquationMetric: "stillToBePaid",
  projectsEquationCounts: true,
  projectsEquationExcluded: [],
  dashboardEquationView: "detail",
  dashboardEquationCounts: true,
  dashboardEquationExcluded: [],
  financialTrendMode: "relative",
  financialProjectionMonths: 0,
  financialHistoryMonths: 3,
  financialInlineEdit: false,
  financialTrendResolution: "week",
  startMenuLayout: null,
  seenUpdateId: null,
  notifiedUpdateId: null,
  licenseNoticeSuppressed: null,
  aiKeyBannerDismissed: false,
  sonioxNoticeDismissed: false,
  ragDefaultAgent: null,
  sidebarPinned: false,
  sidebarPinnedCollapsed: false,
  sidebarCompactness: "comfortable",
  sidebarUnpinnedStyle: "overlay",
  sidebarGroups: null,
  topBarItems: null,
  mobileNavItems: null,
  defaultPage: null,
  projectDefaultTab: null,
  leadDefaultTab: null,
  notesView: "grid",
  notesSort: "oldest",
  favorites: [],
  recentClientIds: [],
  moduleWizardPending: false,
  moduleWizardCompletedAt: null,
  settingsLayout: "tiles",
  settingsRecents: [],
  listFilters: {},
  columnWidths: {},
  pinnedFilterOptions: {},
  taskCalendarFavorites: ["work", "payments"],
  taskCalendarActiveLens: "tasks",
  taskCalendarExpanded: false,
  notificationSidebarOpen: false,
  dashboardPeriodPreset: "month",
};

/** Anything with a metadata_json blob — UserProfile, or a raw sync.php row. */
type UserLike = { metadata_json?: unknown } | null | undefined;

/** metadata_json arrives as a JSON string from the server but as a plain object
 *  after a local edit, so every reader has to cope with both. */
export const parseUserMetadata = (user: UserLike): Record<string, any> => {
  const raw = user?.metadata_json;
  if (!raw) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw || "{}") : raw;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, any>) : {};
  } catch (e) {
    return {};
  }
};

export const readUserPrefs = (user: UserLike): UserPrefs => {
  const stored = parseUserMetadata(user).preferences;
  if (!stored || typeof stored !== "object") return DEFAULT_USER_PREFS;
  return { ...DEFAULT_USER_PREFS, ...(stored as Partial<UserPrefs>) };
};

/** True once this user's preferences have been written at least once, which is
 *  what tells the one-shot localStorage migration it has nothing left to do. */
export const hasStoredPrefs = (user: UserLike): boolean => {
  const stored = parseUserMetadata(user).preferences;
  return !!stored && typeof stored === "object";
};

export interface UserPrefsApi {
  prefs: UserPrefs;
  setPref: <K extends keyof UserPrefs>(key: K, value: UserPrefs[K]) => void;
  /** Sets one entry of `listFilters`; `undefined` removes it. Merges against the
   *  latest stored map, so several calls in one tick do not overwrite each other. */
  setListFilter: (key: string, value: unknown) => void;
}

export const UserPrefsContext = createContext<UserPrefsApi>({
  prefs: DEFAULT_USER_PREFS,
  setPref: () => {},
  setListFilter: () => {},
});

export const useUserPrefs = (): UserPrefsApi => useContext(UserPrefsContext);

/** Drop-in replacement for useState against a single DB-backed preference. */
export function useUserPref<K extends keyof UserPrefs>(
  key: K
): [UserPrefs[K], (value: UserPrefs[K]) => void] {
  const { prefs, setPref } = useUserPrefs();
  return [prefs[key], (value: UserPrefs[K]) => setPref(key, value)];
}

/**
 * Preferences that existing installs still have sitting in localStorage, so the
 * first login after this change adopts them instead of resetting everyone's
 * theme. Read once, migrated into metadata_json, then wiped — see
 * migrateLegacyPrefs usage in App.tsx.
 */
const LEGACY_PREF_KEYS = [
  // The Start Menu layout is deliberately not here, on two counts: its key is
  // namespaced by user id, which this list cannot express, and the migration
  // below only ever runs for a row that has no preferences blob at all — so an
  // account migrated by an earlier release would have had its launcher layout
  // dropped on the floor. It gets its own adoption pass in App.tsx instead; see
  // utils/startMenuLayout.ts.
  //
  // `crm_user_theme` is deliberately NOT wiped: since the theme switcher landed
  // it is no longer only a legacy copy, it is the mirror the pre-paint script in
  // index.html reads to pick the right palette before the bundle loads. Clearing
  // it would put a flash of the default theme on every reload.
  "ccrm_error_sidebar_enabled",
  "crm_leads_visible_states",
  "crm_projects_visible_statuses",
  "ccrm_seen_update_id",
  "ccrm_custom_default_agent",
  "crm_financial_trend_mode",
];

export const readLegacyPrefs = (): Partial<UserPrefs> => {
  const legacy: Partial<UserPrefs> = {};
  const read = (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  };

  const theme = read("crm_user_theme");
  if (theme) legacy.theme = theme;

  const errorSidebar = read("ccrm_error_sidebar_enabled");
  if (errorSidebar !== null) legacy.errorSidebarEnabled = errorSidebar === "true";

  const visibleStates = read("crm_leads_visible_states");
  if (visibleStates) {
    try {
      const parsed = JSON.parse(visibleStates);
      if (Array.isArray(parsed)) legacy.leadsVisibleStates = parsed;
    } catch (e) {}
  }

  const visibleProjStatuses = read("crm_projects_visible_statuses");
  if (visibleProjStatuses) {
    try {
      const parsed = JSON.parse(visibleProjStatuses);
      if (Array.isArray(parsed)) legacy.projectsVisibleStatuses = parsed;
    } catch (e) {}
  }

  const trendMode = read("crm_financial_trend_mode");
  if (trendMode === "relative" || trendMode === "cumulative") legacy.financialTrendMode = trendMode;

  const trendRes = read("crm_financial_trend_resolution");
  if (trendRes === "week" || trendRes === "month") legacy.financialTrendResolution = trendRes;

  const seenUpdateId = read("ccrm_seen_update_id");
  if (seenUpdateId) legacy.seenUpdateId = seenUpdateId;

  const ragAgent = read("ccrm_custom_default_agent");
  if (ragAgent) {
    try {
      const parsed = JSON.parse(ragAgent);
      if (parsed && typeof parsed === "object") legacy.ragDefaultAgent = parsed;
    } catch (e) {}
  }

  return legacy;
};

export const clearLegacyPrefs = (): void => {
  LEGACY_PREF_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  });
};
