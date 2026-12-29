import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import type { QuickAddEntity } from "../../utils/quickAdd";
import type { TimeDeps } from "../timeTracking/shared";
import type { FavoriteSources } from "../../utils/favoriteCreatedAt";
import { useFavorites } from "../../utils/favorites";
import { useReleaseNotifier } from "../../hooks/useReleaseNotifier";
import { useBackupHealthBadge } from "../../hooks/useBackupHealthBadge";
import { useRoomsShortcut, useRoomsToday } from "../rooms/RoomsOccupancy";
import { openRoomBooking } from "../rooms/RoomsDialogHost";
import { useUserPref } from "../../utils/userPrefs";
import { useTimeTracking } from "../../hooks/useTimeTracking";
import { runUndoable } from "../../utils/undoable";
import {
  DEFAULT_MOBILE_NAV_ITEMS,
  DEFAULT_TOP_BAR_ITEMS,
  isShellWidgetId,
  normalizeMobileNavEntries,
  normalizeMobileNavItems,
  normalizeTopBarEntries,
  removeMobileNavItem,
  removeTopBarItem,
  reorderMobileNavItems,
  reorderTopBarItems,
  setTopBarItemDisplay,
  upsertMobileNavItem,
  upsertTopBarItem,
  type ShellWidgetId,
  type TopBarEntry,
  type TopBarItemDisplay,
} from "../../utils/shellWidgets";
import { FavoritesDrawer } from "../FavoritesDrawer";
import { GlobalSearchPalette } from "./GlobalSearchPalette";
import { menuEditStrings } from "../menuEdit/menuEditStrings";

export type NotificationTone = "rose" | "amber" | "indigo" | "emerald";

export interface ShellNavMeta {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  color?: string;
  customColor?: string;
  isCustomDash?: boolean;
  isCustomUE?: boolean;
}

export interface ShellWidgetsProviderProps {
  children: React.ReactNode;
  systemLanguage: Language;
  currentUser?: UserProfile | null;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  canOpenRoute: (routeId: string) => boolean;
  canEditNav: boolean;
  canCreateTask: boolean;
  canCreateMeeting: boolean;
  canRunWorkflows: boolean;
  releaseNotifications?: boolean;
  quickAddItems?: QuickAddEntity[];
  timeDeps?: TimeDeps | null;
  unreadNotifications?: number;
  isNotificationSidebarOpen?: boolean;
  onToggleNotificationSidebar?: () => void;
  onNavigateMeetings?: (action: "list" | "new" | "record") => void;
  onAddTask?: (e?: React.MouseEvent<HTMLElement>, anchor?: HTMLElement | null) => void;
  roomsEnabled?: boolean;
  favoriteSources?: FavoriteSources | null;
  badges?: Record<string, number>;
}

interface SidebarBridge {
  allNavItems: ShellNavMeta[];
  sidebarItemIds: string[];
  pinToSidebar: (id: string, groupId?: string, index?: number) => void;
  removeFromSidebar: (id: string) => void;
  openEditFromShell: () => void;
}

interface ShellWidgetsContextValue {
  // Environment
  systemLanguage: Language;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  canOpenRoute: (routeId: string) => boolean;
  canEditNav: boolean;
  canCreateMeeting: boolean;
  canRunWorkflows: boolean;
  isAdminUser: boolean;
  quickAdd: QuickAddEntity[];
  timeDeps: TimeDeps | null;
  roomsEnabled: boolean;
  roomsToday: ReturnType<typeof useRoomsToday>;
  openRoomBooking: () => void;
  onNavigateMeetings?: (action: "list" | "new" | "record") => void;
  onAddTask?: (e?: React.MouseEvent<HTMLElement>, anchor?: HTMLElement | null) => void;
  unreadNotifications: number;
  isNotificationSidebarOpen: boolean;
  onToggleNotificationSidebar?: () => void;
  badges: Record<string, number>;

  // Single-instance drawers / modals
  isSearchOpen: boolean;
  openSearch: () => void;
  closeSearch: () => void;
  isFavoritesOpen: boolean;
  setIsFavoritesOpen: (open: boolean) => void;
  favoritesCount: number;
  isProfileOpen: boolean;
  setIsProfileOpen: (open: boolean) => void;

  // Workflows
  manualWorkflows: any[];
  runningWfId: string | null;
  loadManualWorkflows: () => void;
  runWorkflow: (wf: any) => Promise<void>;

  // Security & Backup Health
  backupHealth: ReturnType<typeof useBackupHealthBadge>;

  // Unified edit mode
  isShellEditOpen: boolean;
  setIsShellEditOpen: (open: boolean) => void;
  openShellEdit: () => void;

  // Top bar state & mutations
  rawTopBarEntries: TopBarEntry[];
  resolvedTopBarItems: TopBarEntry[];
  topBarIdSet: Set<string>;
  sidebarIdSet: Set<string>;
  navItemsById: Map<string, ShellNavMeta>;
  isWidgetVisible: (id: ShellWidgetId) => boolean;
  isShellItemVisible: (id: string) => boolean;
  getNotificationState: (id: string) => { active: boolean; tone: NotificationTone } | null;

  pinToTopBar: (id: string, index?: number, display?: TopBarItemDisplay) => void;
  moveSidebarToTopBar: (id: string, index?: number, display?: TopBarItemDisplay) => void;
  moveTopBarToSidebar: (id: string, groupId?: string, index?: number) => void;
  pinGalleryToSidebar: (id: string, groupId?: string, index?: number) => void;
  removeFromTopBar: (id: string) => void;
  reorderTopBar: (fromIndex: number, toIndex: number) => void;
  setTopBarDisplay: (id: string, display: TopBarItemDisplay) => void;
  resetTopBar: () => void;

  // Mobile bottom bar state & mutations (icon-only nav modules, never `widget:*`)
  rawMobileNavItems: string[];
  resolvedMobileNavItems: string[];
  mobileNavIdSet: Set<string>;
  pinToMobileNav: (id: string, index?: number) => void;
  removeFromMobileNav: (id: string) => void;
  reorderMobileNav: (fromIndex: number, toIndex: number) => void;
  resetMobileNav: () => void;

  // Bridge registered by Sidebar so Top Bar & Dialog share live nav metadata
  registerSidebarBridge: (bridge: SidebarBridge) => void;
  sidebarItemIds: string[];
}

const ShellWidgetsContext = createContext<ShellWidgetsContextValue | null>(null);

export const ShellWidgetsProvider: React.FC<ShellWidgetsProviderProps> = ({
  children,
  systemLanguage,
  currentUser,
  activeTab,
  setActiveTab,
  canOpenRoute,
  canEditNav,
  canCreateTask,
  canCreateMeeting,
  canRunWorkflows,
  releaseNotifications,
  quickAddItems,
  timeDeps = null,
  unreadNotifications = 0,
  isNotificationSidebarOpen = false,
  onToggleNotificationSidebar,
  onNavigateMeetings,
  onAddTask,
  roomsEnabled = false,
  favoriteSources,
  badges = {},
}) => {
  const t = useCallback(
    (en: string, sk: string, hu: string) =>
      systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en,
    [systemLanguage]
  );

  // Release notifier & health badge (single instances for the entire shell)
  useReleaseNotifier(systemLanguage, releaseNotifications ?? canOpenRoute("updates"));
  const isAdminUser = String(currentUser?.role || "").toLowerCase() === "admin";
  const backupHealth = useBackupHealthBadge(isAdminUser);
  const { favoritesCount } = useFavorites();
  const time = useTimeTracking();
  const bookRoom = useCallback(() => openRoomBooking(), []);
  useRoomsShortcut(roomsEnabled, bookRoom);
  const roomsToday = useRoomsToday(roomsEnabled);

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isShellEditOpen, setIsShellEditOpen] = useState(false);

  const [storedTopBarItems, setStoredTopBarItems] = useUserPref("topBarItems");
  const [storedMobileNavItems, setStoredMobileNavItems] = useUserPref("mobileNavItems");

  // Manual workflows state (shared by Top Bar & Sidebar copies of widget:workflows)
  const [manualWorkflows, setManualWorkflows] = useState<any[]>([]);
  const [runningWfId, setRunningWfId] = useState<string | null>(null);

  const loadManualWorkflows = useCallback(() => {
    if (!canRunWorkflows) return;
    fetch("/api/workflows.php?action=list")
      .then((res) => res.json())
      .then((data) => {
        if (data?.success) {
          const manualOnly = (data.workflows || []).filter(
            (w: any) => w.trigger_type === "manual" && w.is_active === 1
          );
          setManualWorkflows(manualOnly);
        }
      })
      .catch((err) => console.error("Error loading manual triggers", err));
  }, [canRunWorkflows]);

  useEffect(() => {
    loadManualWorkflows();
  }, [loadManualWorkflows]);

  const runWorkflow = useCallback(
    async (wf: any) => {
      setRunningWfId(wf.id);
      try {
        const res = await fetch("/api/workflows.php?action=trigger_manual", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: wf.id }),
        });
        const data = await res.json();
        if (data?.success) {
          if (typeof (window as any).showToast === "function") {
            (window as any).showToast(
              t(
                "Automation executed successfully!",
                "Automatizácia prebehla úspešne!",
                "Az automatizálás sikeresen lefutott!"
              )
            );
          }
        } else if (typeof (window as any).showToast === "function") {
          (window as any).showToast(data?.message || "Execution failed", "error");
        }
      } catch (err) {
        console.error(err);
      } finally {
        setRunningWfId(null);
      }
    },
    [t]
  );

  // Global Cmd+K / Ctrl+K shortcut opens the centered Command Search Palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Bridge registered by Sidebar for live nav items & sidebar group mutations
  const bridgeRef = useRef<SidebarBridge | null>(null);
  const [navItemsById, setNavItemsById] = useState<Map<string, ShellNavMeta>>(() => new Map());
  const [sidebarItemIds, setSidebarItemIds] = useState<string[]>([]);

  const registerSidebarBridge = useCallback((bridge: SidebarBridge) => {
    bridgeRef.current = bridge;
    setNavItemsById((prev) => {
      if (
        prev.size === bridge.allNavItems.length &&
        bridge.allNavItems.every((i) => {
          const cur = prev.get(i.id);
          return cur && cur.label === i.label && cur.color === i.color && cur.customColor === i.customColor;
        })
      ) {
        return prev;
      }
      return new Map(bridge.allNavItems.map((i) => [i.id, i]));
    });
    setSidebarItemIds((prev) => {
      if (prev.length === bridge.sidebarItemIds.length && prev.every((id, idx) => id === bridge.sidebarItemIds[idx])) {
        return prev;
      }
      return bridge.sidebarItemIds;
    });
  }, []);

  const quickAdd = useMemo(
    () => quickAddItems ?? (canCreateTask ? (["task"] as QuickAddEntity[]) : []),
    [quickAddItems, canCreateTask]
  );

  const isWidgetVisible = useCallback(
    (id: ShellWidgetId): boolean => {
      switch (id) {
        case "widget:favorites":
          return true;
        case "widget:rooms":
          return roomsEnabled;
        case "widget:team_timers":
          return timeDeps != null && time.enabled && time.ready && time.viewer.canTeam;
        case "widget:timer":
          return timeDeps != null && time.enabled;
        case "widget:quick_add":
          return quickAdd.length > 0;
        case "widget:meetings":
          return canOpenRoute("meetings") || roomsEnabled;
        case "widget:workflows":
          return canRunWorkflows;
        case "widget:security_health":
          return isAdminUser;
        case "widget:notifications":
          return Boolean(onToggleNotificationSidebar);
        default:
          return false;
      }
    },
    [roomsEnabled, timeDeps, time.enabled, time.ready, time.viewer.canTeam, quickAdd.length, canOpenRoute, canRunWorkflows, isAdminUser, onToggleNotificationSidebar]
  );

  const isShellItemVisible = useCallback(
    (id: string): boolean => {
      if (isShellWidgetId(id)) return isWidgetVisible(id);
      if (id === "settings" || id === "personal-settings") return navItemsById.has(id);
      return canOpenRoute(id) && (navItemsById.size === 0 || navItemsById.has(id));
    },
    [isWidgetVisible, canOpenRoute, navItemsById]
  );

  const rawTopBarEntries = useMemo(
    () => normalizeTopBarEntries(storedTopBarItems),
    [storedTopBarItems]
  );

  const resolvedTopBarItems = useMemo(
    () => rawTopBarEntries.filter((e) => isShellItemVisible(e.id)),
    [rawTopBarEntries, isShellItemVisible]
  );

  const topBarIdSet = useMemo(() => new Set(rawTopBarEntries.map((e) => e.id)), [rawTopBarEntries]);
  const sidebarIdSet = useMemo(() => new Set(sidebarItemIds), [sidebarItemIds]);

  const pinToTopBar = useCallback(
    (id: string, index?: number, display?: TopBarItemDisplay) => {
      setStoredTopBarItems(upsertTopBarItem(rawTopBarEntries, id, index, display));
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const moveSidebarToTopBar = useCallback(
    (id: string, index?: number, display?: TopBarItemDisplay) => {
      setStoredTopBarItems(upsertTopBarItem(rawTopBarEntries, id, index, display));
      bridgeRef.current?.removeFromSidebar(id);
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const moveTopBarToSidebar = useCallback(
    (id: string, groupId?: string, index?: number) => {
      setStoredTopBarItems(removeTopBarItem(rawTopBarEntries, id));
      bridgeRef.current?.pinToSidebar(id, groupId, index);
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const pinGalleryToSidebar = useCallback((id: string, groupId?: string, index?: number) => {
    bridgeRef.current?.pinToSidebar(id, groupId, index);
  }, []);

  const removeFromTopBar = useCallback(
    (id: string) => {
      setStoredTopBarItems(removeTopBarItem(rawTopBarEntries, id));
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const reorderTopBar = useCallback(
    (fromIndex: number, toIndex: number) => {
      setStoredTopBarItems(reorderTopBarItems(rawTopBarEntries, fromIndex, toIndex));
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const setTopBarDisplay = useCallback(
    (id: string, display: TopBarItemDisplay) => {
      setStoredTopBarItems(setTopBarItemDisplay(rawTopBarEntries, id, display));
    },
    [rawTopBarEntries, setStoredTopBarItems]
  );

  const resetTopBar = useCallback(() => {
    const prev = storedTopBarItems;
    const next = [...DEFAULT_TOP_BAR_ITEMS];
    const s = menuEditStrings(systemLanguage);
    runUndoable({
      message: s.topBarReset,
      undoLabel: s.undo,
      apply: () => setStoredTopBarItems(next),
      revert: () => setStoredTopBarItems(prev),
    });
  }, [storedTopBarItems, setStoredTopBarItems, systemLanguage]);

  const rawMobileNavItems = useMemo(
    () => normalizeMobileNavEntries(storedMobileNavItems),
    [storedMobileNavItems]
  );

  const fallbackMobileIds = useMemo(
    () => sidebarItemIds.filter((id) => !isShellWidgetId(id)),
    [sidebarItemIds]
  );

  const resolvedMobileNavItems = useMemo(
    () =>
      normalizeMobileNavItems(
        storedMobileNavItems,
        (id) => !isShellWidgetId(id) && isShellItemVisible(id),
        fallbackMobileIds
      ),
    [storedMobileNavItems, isShellItemVisible, fallbackMobileIds]
  );

  const mobileNavIdSet = useMemo(() => new Set(rawMobileNavItems), [rawMobileNavItems]);

  const pinToMobileNav = useCallback(
    (id: string, index?: number) => {
      if (!id || isShellWidgetId(id)) return;
      setStoredMobileNavItems(upsertMobileNavItem(rawMobileNavItems, id, index));
    },
    [rawMobileNavItems, setStoredMobileNavItems]
  );

  const removeFromMobileNav = useCallback(
    (id: string) => {
      setStoredMobileNavItems(removeMobileNavItem(rawMobileNavItems, id));
    },
    [rawMobileNavItems, setStoredMobileNavItems]
  );

  const reorderMobileNav = useCallback(
    (fromIndex: number, toIndex: number) => {
      setStoredMobileNavItems(reorderMobileNavItems(rawMobileNavItems, fromIndex, toIndex));
    },
    [rawMobileNavItems, setStoredMobileNavItems]
  );

  const resetMobileNav = useCallback(() => {
    const prev = storedMobileNavItems;
    const next = [...DEFAULT_MOBILE_NAV_ITEMS];
    const s = menuEditStrings(systemLanguage);
    runUndoable({
      message: s.mobileBarReset,
      undoLabel: s.undo,
      apply: () => setStoredMobileNavItems(next),
      revert: () => setStoredMobileNavItems(prev),
    });
  }, [storedMobileNavItems, setStoredMobileNavItems, systemLanguage]);

  const openShellEdit = useCallback(() => {
    setIsShellEditOpen(true);
    bridgeRef.current?.openEditFromShell();
  }, []);

  const getNotificationState = useCallback(
    (id: string): { active: boolean; tone: NotificationTone } | null => {
      switch (id) {
        case "widget:notifications":
          return unreadNotifications > 0 ? { active: true, tone: "rose" } : null;
        case "widget:favorites":
          return favoritesCount > 0 ? { active: true, tone: "rose" } : null;
        case "widget:timer":
          if (time.primaryRunning) return { active: true, tone: "rose" };
          if (time.paused.length > 0) return { active: true, tone: "amber" };
          return null;
        case "widget:security_health": {
          const count = backupHealth.securityAlerts.length + backupHealth.unhealthyCount;
          if (!isAdminUser || backupHealth.lockdownActive || count <= 0) return null;
          const isErr =
            backupHealth.worstStatus === "error" ||
            backupHealth.securityAlerts.some((x) => x.severity === "error");
          return { active: true, tone: isErr ? "rose" : "amber" };
        }
        default: {
          const count = badges[id];
          if (count && count > 0) {
            return { active: true, tone: id === "whatsapp" ? "emerald" : "indigo" };
          }
          return null;
        }
      }
    },
    [unreadNotifications, favoritesCount, time.primaryRunning, time.paused.length, backupHealth, isAdminUser, badges]
  );

  const value = useMemo<ShellWidgetsContextValue>(
    () => ({
      systemLanguage,
      activeTab,
      setActiveTab,
      canOpenRoute,
      canEditNav,
      canCreateMeeting,
      canRunWorkflows,
      isAdminUser,
      quickAdd,
      timeDeps,
      roomsEnabled,
      roomsToday,
      openRoomBooking: bookRoom,
      onNavigateMeetings,
      onAddTask,
      unreadNotifications,
      isNotificationSidebarOpen,
      onToggleNotificationSidebar,
      badges,
      isSearchOpen,
      openSearch: () => setIsSearchOpen(true),
      closeSearch: () => setIsSearchOpen(false),
      isFavoritesOpen,
      setIsFavoritesOpen,
      favoritesCount,
      isProfileOpen,
      setIsProfileOpen,
      manualWorkflows,
      runningWfId,
      loadManualWorkflows,
      runWorkflow,
      backupHealth,
      isShellEditOpen,
      setIsShellEditOpen,
      openShellEdit,
      rawTopBarEntries,
      resolvedTopBarItems,
      topBarIdSet,
      sidebarIdSet,
      navItemsById,
      isWidgetVisible,
      isShellItemVisible,
      getNotificationState,
      pinToTopBar,
      moveSidebarToTopBar,
      moveTopBarToSidebar,
      pinGalleryToSidebar,
      removeFromTopBar,
      reorderTopBar,
      setTopBarDisplay,
      resetTopBar,
      rawMobileNavItems,
      resolvedMobileNavItems,
      mobileNavIdSet,
      pinToMobileNav,
      removeFromMobileNav,
      reorderMobileNav,
      resetMobileNav,
      registerSidebarBridge,
      sidebarItemIds,
    }),
    [
      systemLanguage,
      activeTab,
      setActiveTab,
      canOpenRoute,
      canEditNav,
      canCreateMeeting,
      canRunWorkflows,
      isAdminUser,
      quickAdd,
      timeDeps,
      roomsEnabled,
      roomsToday,
      bookRoom,
      onNavigateMeetings,
      onAddTask,
      unreadNotifications,
      isNotificationSidebarOpen,
      onToggleNotificationSidebar,
      badges,
      isSearchOpen,
      isFavoritesOpen,
      favoritesCount,
      isProfileOpen,
      manualWorkflows,
      runningWfId,
      loadManualWorkflows,
      runWorkflow,
      backupHealth,
      isShellEditOpen,
      openShellEdit,
      rawTopBarEntries,
      resolvedTopBarItems,
      topBarIdSet,
      sidebarIdSet,
      navItemsById,
      isWidgetVisible,
      isShellItemVisible,
      getNotificationState,
      pinToTopBar,
      moveSidebarToTopBar,
      moveTopBarToSidebar,
      pinGalleryToSidebar,
      removeFromTopBar,
      reorderTopBar,
      setTopBarDisplay,
      resetTopBar,
      rawMobileNavItems,
      resolvedMobileNavItems,
      mobileNavIdSet,
      pinToMobileNav,
      removeFromMobileNav,
      reorderMobileNav,
      resetMobileNav,
      registerSidebarBridge,
      sidebarItemIds,
    ]
  );

  return (
    <ShellWidgetsContext.Provider value={value}>
      {children}
      <GlobalSearchPalette
        open={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        systemLanguage={systemLanguage}
        canOpenRoute={canOpenRoute}
      />
      <FavoritesDrawer
        isOpen={isFavoritesOpen}
        onClose={() => setIsFavoritesOpen(false)}
        systemLanguage={systemLanguage}
        sources={favoriteSources}
      />
    </ShellWidgetsContext.Provider>
  );
};

export function useShellWidgets(): ShellWidgetsContextValue {
  const ctx = useContext(ShellWidgetsContext);
  if (!ctx) {
    throw new Error("useShellWidgets must be used inside <ShellWidgetsProvider>");
  }
  return ctx;
}
