import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AtSign, Bell, BellRing, CalendarClock, CheckCheck, CheckCircle2, Flag, MessageSquare, PanelRightClose,
  Tag, UserMinus, UserPlus, Volume2, AlarmClock, Activity, Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { EntityBadge } from "../tremor/EntityBadge";
import {
  getBrowserNotificationPermission,
  playNotificationChime,
  requestBrowserNotificationPermission,
  sendTaskPushNotification,
  type NotificationPermissionState,
} from "../../utils/browserNotifications";
import { inAppAlertsEnabled } from "../../utils/notificationDevice";
import {
  fetchNotifications,
  formatRelativeNotificationTime,
  markAllNotificationsRead,
  markNotificationRead,
  mergeNotificationDelta,
  notificationEntityLabel,
  notificationKindLabel,
  type NotificationItem,
} from "../../utils/notifications";

const POLL_MS = 8000;

const KIND_ICONS: Record<string, LucideIcon> = {
  task_assigned: UserPlus,
  task_unassigned: UserMinus,
  task_comment: MessageSquare,
  task_completed: CheckCircle2,
  task_status: Activity,
  task_priority: Flag,
  task_dates: CalendarClock,
  task_tags: Tag,
  task_due_today: AlarmClock,
  task_overdue: BellRing,
  task_reminder: Bell,
  lead_quiet: BellRing,
  room_reminder: AlarmClock,
  room_cancelled: BellRing,
  room_attendee: UserPlus,
  room_disabled: BellRing,
  mention: AtSign,
  chat_mention: AtSign,
  app_update: Sparkles,
};

export function useNotifications(
  currentUser: UserProfile | null | undefined,
  language: Language
) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const latestIdRef = useRef(0);
  const initialLoadedRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const itemsRef = useRef<NotificationItem[]>([]);
  itemsRef.current = items;
  const userKey = currentUser?.id || currentUser?.email || "";

  const loadFull = useCallback(
    async (onlyUnread: boolean) => {
      if (!userKey) return;
      setLoading(true);
      try {
        const res = await fetchNotifications({ limit: 50, unreadOnly: onlyUnread });
        setItems(res.items);
        setUnreadCount(res.unreadCount);
        latestIdRef.current = Math.max(latestIdRef.current, res.latestId);
        initialLoadedRef.current = true;
      } catch {
        // Offline or mock without notifications endpoint — stay quiet.
      } finally {
        setLoading(false);
      }
    },
    [userKey]
  );

  const pollDelta = useCallback(async () => {
    if (!userKey || pollInFlightRef.current || document.visibilityState === "hidden") return;
    if (!initialLoadedRef.current) {
      await loadFull(unreadOnly);
      return;
    }
    pollInFlightRef.current = true;
    try {
      const res = await fetchNotifications({ afterId: latestIdRef.current, limit: 50 });
      setUnreadCount(res.unreadCount);
      if (res.latestId > latestIdRef.current) {
        latestIdRef.current = res.latestId;
      }
      if (res.items.length > 0) {
        setItems((prev) => mergeNotificationDelta(prev, unreadOnly ? res.items.filter((i) => !i.isRead) : res.items));
        const newestUnread = res.items.find((i) => !i.isRead);
        if (newestUnread && inAppAlertsEnabled()) {
          playNotificationChime();
          const showToast = typeof window !== "undefined" ? (window as any).showToast : null;
          if (typeof showToast === "function") {
            showToast(
              `${newestUnread.title}: ${notificationKindLabel(newestUnread.kind, newestUnread.actorName, language)}`,
              "info"
            );
          }
        }
      }
    } catch {
      // Transient background poll errors stay silent.
    } finally {
      pollInFlightRef.current = false;
    }
  }, [userKey, unreadOnly, language, loadFull]);

  useEffect(() => {
    latestIdRef.current = 0;
    initialLoadedRef.current = false;
    if (!userKey) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    void loadFull(unreadOnly);
  }, [userKey, unreadOnly, loadFull]);

  useEffect(() => {
    if (!userKey) return;
    const id = window.setInterval(() => void pollDelta(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void pollDelta();
    };
    const onSwMessage = (ev: MessageEvent) => {
      if (ev.data?.type === "ccrm-notification-received") void pollDelta();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [userKey, pollDelta]);

  const markRead = useCallback(async (id: number) => {
    const wasUnread = itemsRef.current.some((it) => it.id === id && !it.isRead);
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, isRead: true } : it)));
    if (wasUnread) {
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    try {
      await markNotificationRead(id);
    } catch {
      // Keep UI responsive even if background request fails.
    }
  }, []);

  const markAllRead = useCallback(async () => {
    setItems((prev) => (unreadOnly ? [] : prev.map((it) => ({ ...it, isRead: true }))));
    setUnreadCount(0);
    try {
      await markAllNotificationsRead();
    } catch {
      // Quiet fallback
    }
  }, [unreadOnly]);

  return {
    items,
    unreadCount,
    loading,
    unreadOnly,
    setUnreadOnly,
    markRead,
    markAllRead,
    refresh: () => void loadFull(unreadOnly),
  };
}

interface NotificationSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  items: NotificationItem[];
  unreadCount: number;
  loading: boolean;
  unreadOnly: boolean;
  onSetUnreadOnly: (v: boolean) => void;
  onMarkRead: (id: number) => void;
  onMarkAllRead: () => void;
  language: Language;
  currentUser?: UserProfile | null;
}

export const NotificationSidebar: React.FC<NotificationSidebarProps> = ({
  isOpen,
  onClose,
  items,
  unreadCount,
  loading,
  unreadOnly,
  onSetUnreadOnly,
  onMarkRead,
  onMarkAllRead,
  language,
  currentUser,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    language === "sk" ? sk : language === "hu" ? hu : en;
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false
  );

  useEffect(() => {
    const syncPerm = () => setNotifPermission(getBrowserNotificationPermission());
    const syncSize = () => setIsMobile(window.innerWidth < 1024);
    syncPerm();
    syncSize();
    window.addEventListener("focus", syncPerm);
    window.addEventListener("resize", syncSize);
    return () => {
      window.removeEventListener("focus", syncPerm);
      window.removeEventListener("resize", syncSize);
    };
  }, []);

  if (!isOpen) return null;

  const visibleItems = unreadOnly ? items.filter((it) => !it.isRead) : items;

  const handleEnablePush = async () => {
    const granted = await requestBrowserNotificationPermission(currentUser);
    setNotifPermission(getBrowserNotificationPermission());
    if (granted) {
      sendTaskPushNotification({
        title: t("Notifications Active", "Upozornenia aktívne", "Értesítések bekapcsolva"),
        body: t("Push alerts enabled for this browser.", "Push hlásenia pre tento prehliadač zapnuté.", "Push értesítések engedélyezve."),
        type: "info",
      });
    }
  };

  const handleOpenItem = (item: NotificationItem) => {
    if (!item.isRead) onMarkRead(item.id);
    const rawHash = (item.url || "").replace(/^\/?#?/, "").trim();
    const isGenericTasks = !rawHash || /^tasks\/?$/i.test(rawHash);
    // A room reservation opens its card; a room-level notice (switched-off room) keeps its own url.
    const hash =
      isGenericTasks && item.entityType === "task" && item.entityId
        ? `task-${encodeURIComponent(item.entityId)}`
        : !rawHash && item.entityType === "room_reservation" && item.entityId
          ? `rooms/r/${encodeURIComponent(item.entityId)}`
          : rawHash || "tasks";
    window.location.hash = hash;
    // Sidebar stays open on click on both desktop and mobile by design.
  };

  const panelBody = (
    <div className="flex flex-col h-full bg-white text-slate-900 select-none">
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-gray-200 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Bell className="h-4 w-4 text-slate-700 shrink-0" />
          <h2 className="text-ui font-bold text-slate-900 truncate">
            {t("Notifications", "Upozornenia", "Értesítések")}
          </h2>
          {unreadCount > 0 && (
            <span
              data-testid="notification-sidebar-unread-badge"
              className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-micro font-bold tabular-nums"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          data-testid="notification-sidebar-close"
          className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
          title={t("Close sidebar", "Zavrieť panel", "Oldalsáv bezárása")}
          aria-label={t("Close sidebar", "Zavrieť panel", "Oldalsáv bezárása")}
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      {/* Filter & Mark All Read bar */}
      <div className="px-3 py-2 border-b border-gray-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 shrink-0">
        <div className="inline-flex rounded-md bg-gray-100 p-0.5 border border-gray-200/80">
          <button
            type="button"
            data-testid="notif-filter-all"
            onClick={() => onSetUnreadOnly(false)}
            className={`px-2.5 py-1 rounded text-micro font-bold transition-colors cursor-pointer ${
              !unreadOnly ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {t("All", "Všetky", "Mind")}
          </button>
          <button
            type="button"
            data-testid="notif-filter-unread"
            onClick={() => onSetUnreadOnly(true)}
            className={`px-2.5 py-1 rounded text-micro font-bold transition-colors cursor-pointer ${
              unreadOnly ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {t("Unread", "Neprečítané", "Olvasatlan")}
          </button>
        </div>

        <button
          type="button"
          disabled={unreadCount === 0}
          data-testid="notif-mark-all-read"
          onClick={onMarkAllRead}
          className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-2 py-1 rounded text-micro font-semibold text-slate-600 hover:text-slate-900 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-default cursor-pointer transition-colors"
        >
          <CheckCheck className="h-3.5 w-3.5" />
          <span>{t("Mark all read", "Označiť prečítané", "Mind olvasott")}</span>
        </button>
      </div>

      {/* Inline Push Permission Strip */}
      {notifPermission !== "granted" && notifPermission !== "unsupported" && (
        <div className="px-3 py-2 border-b border-amber-200 bg-amber-50/80 flex items-center justify-between gap-2 shrink-0">
          <span className="text-micro font-medium text-amber-900 leading-snug">
            {notifPermission === "denied"
              ? t("Push notifications blocked in browser.", "Push hlásenia sú zablokované v prehliadači.", "A push értesítések le vannak tiltva.")
              : t("Turn on push alerts for instant updates.", "Zapnite push hlásenia pre okamžité upozornenia.", "Kapcsolja be a push értesítéseket.")}
          </span>
          {notifPermission !== "denied" && (
            <button
              type="button"
              onClick={handleEnablePush}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-600 text-white text-micro font-bold cursor-pointer transition-colors"
            >
              <Volume2 className="h-3 w-3" />
              <span>{t("Enable", "Zapnúť", "Bekapcsol")}</span>
            </button>
          )}
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
        {loading && visibleItems.length === 0 ? (
          <div className="py-12 text-center text-caption text-slate-400">
            {t("Loading notifications…", "Načítavam upozornenia…", "Értesítések betöltése…")}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1.5">
            <Bell className="h-7 w-7 text-slate-300 mx-auto" />
            <p className="text-ui font-semibold text-slate-500">
              {unreadOnly
                ? t("No unread notifications", "Žiadne neprečítané upozornenia", "Nincs olvasatlan értesítés")
                : t("No notifications yet", "Zatiaľ žiadne upozornenia", "Még nincs értesítés")}
            </p>
          </div>
        ) : (
          visibleItems.map((item) => {
            const accent = entityAccentStyle(item.entityType) as React.CSSProperties;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`notif-item-${item.id}`}
                data-entity-type={item.entityType}
                onClick={() => handleOpenItem(item)}
                style={{
                  ...accent,
                  borderLeftColor: "var(--entity-accent)",
                }}
                className={`w-full text-left px-3.5 py-3 border-l-[3px] transition-colors cursor-pointer flex flex-col gap-1 ${
                  item.isRead
                    ? "bg-white hover:bg-slate-50/80 opacity-80"
                    : "bg-entity-subtle/40 hover:bg-entity-subtle/70"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    data-testid={`notif-title-${item.id}`}
                    className="text-ui font-bold text-entity-text leading-snug line-clamp-2"
                  >
                    {item.title}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    {!item.isRead && (
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: "var(--entity-accent)" }}
                      />
                    )}
                    <span className="text-micro text-slate-400 tabular-nums">
                      {formatRelativeNotificationTime(item.createdAt, language)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <EntityBadge
                    entity={item.entityType}
                    label={notificationEntityLabel(item.entityType, language)}
                    showIcon={false}
                    size="sm"
                  />
                  <span className="text-micro font-medium text-slate-500 truncate inline-flex items-center gap-1">
                    {(() => {
                      const KindIcon = KIND_ICONS[item.kind] ?? AtSign;
                      return <KindIcon className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />;
                    })()}
                    {notificationKindLabel(item.kind, item.actorName, language)}
                  </span>
                </div>

                {item.body && item.body !== item.title && (
                  <p className="text-caption text-slate-600 line-clamp-2 leading-snug mt-0.5 select-text">
                    {item.body}
                  </p>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <>
        <div
          className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs z-[55]"
          onClick={onClose}
          aria-hidden="true"
        />
        <aside
          data-testid="notification-sidebar-mobile"
          aria-label={t("Notifications sidebar", "Bočný panel upozornení", "Értesítések oldalsáv")}
          className="fixed inset-y-0 right-0 w-full max-w-85 border-l border-gray-200 bg-white shadow-2xl z-[60] flex flex-col"
        >
          {panelBody}
        </aside>
      </>
    );
  }

  return (
    <aside
      data-testid="notification-sidebar"
      aria-label={t("Notifications sidebar", "Bočný panel upozornení", "Értesítések oldalsáv")}
      className="flex w-80 shrink-0 h-screen sticky top-0 border-l border-gray-200 bg-white z-30 flex-col"
    >
      {panelBody}
    </aside>
  );
};
