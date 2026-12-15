import type { Language } from "./translations.ts";
import { PRODUCT_NAME } from "./brand.ts";
import type { NotificationPrefs, NotificationPrefsResponse } from "./notificationPrefs.ts";
import { formatDateLocalized, formatTimestampLocalized } from "./localTime.ts";

export type NotificationKind =
  | "task_assigned"
  | "task_comment"
  | "task_completed"
  | "chat_mention"
  | "mention"
  | "task_unassigned"
  | "task_status"
  | "task_priority"
  | "task_dates"
  | "task_tags"
  | "task_due_today"
  | "task_overdue"
  | "task_reminder"
  | "lead_quiet"
  | "room_reminder"
  | "room_cancelled"
  | "room_attendee"
  | "room_disabled"
  | "app_update";

export interface NotificationItem {
  id: number;
  actorName: string;
  kind: NotificationKind | string;
  entityType: string;
  entityId: string;
  title: string;
  body: string;
  url: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsResponse {
  success: boolean;
  items: NotificationItem[];
  unreadCount: number;
  latestId: number;
}

export async function fetchNotifications(opts?: {
  afterId?: number;
  limit?: number;
  unreadOnly?: boolean;
  signal?: AbortSignal;
}): Promise<NotificationsResponse> {
  const qs = new URLSearchParams();
  if (opts?.afterId && opts.afterId > 0) qs.set("after_id", String(opts.afterId));
  if (opts?.limit) qs.set("limit", String(opts.limit));
  if (opts?.unreadOnly) qs.set("unread_only", "1");
  const query = qs.toString();
  const res = await fetch(`/api/notifications.php${query ? `?${query}` : ""}`, {
    signal: opts?.signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return {
    success: true,
    items: Array.isArray(data.items) ? data.items : [],
    unreadCount: Number(data.unreadCount ?? 0),
    latestId: Number(data.latestId ?? 0),
  };
}

export async function fetchNotificationPrefs(signal?: AbortSignal): Promise<NotificationPrefsResponse> {
  const res = await fetch("/api/notifications.php?action=prefs", { signal, credentials: "same-origin" });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success || !data.prefs || !Array.isArray(data.events)) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return {
    prefs: data.prefs,
    defaults: data.defaults ?? data.prefs,
    presets: data.presets ?? {},
    events: data.events,
    mailConfigured: !!data.mailConfigured,
    hasEmail: !!data.hasEmail,
  };
}

export async function saveNotificationPrefs(
  prefs: NotificationPrefs,
  opts: { keepalive?: boolean } = {}
): Promise<NotificationPrefs> {
  const res = await fetch("/api/notifications.php", {
    method: "POST",
    credentials: "same-origin",
    // keepalive lets the request finish after the panel unmounts or the page unloads.
    keepalive: opts.keepalive === true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "save_prefs", prefs }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return (data.prefs as NotificationPrefs) ?? prefs;
}

export async function markNotificationRead(id: number): Promise<void> {
  await fetch("/api/notifications.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "mark_read", id }),
  });
}

export async function markAllNotificationsRead(): Promise<void> {
  await fetch("/api/notifications.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "mark_all_read" }),
  });
}

export async function fetchTaskFollow(taskId: string, signal?: AbortSignal): Promise<boolean> {
  const res = await fetch(
    `/api/notifications.php?action=task_follow&task_id=${encodeURIComponent(taskId)}`,
    { signal }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) return false;
  return !!data.following;
}

export async function toggleTaskFollow(taskId: string): Promise<boolean> {
  const res = await fetch("/api/notifications.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "toggle_follow", taskId }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return !!data.following;
}

export function mergeNotificationDelta(
  existing: NotificationItem[],
  incoming: NotificationItem[],
  maxItems = 100
): NotificationItem[] {
  if (!incoming.length) return existing;
  const byId = new Map<number, NotificationItem>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return Array.from(byId.values())
    .sort((a, b) => b.id - a.id)
    .slice(0, maxItems);
}

export function notificationKindLabel(
  kind: string,
  actorName: string,
  lang: Language
): string {
  const actor = actorName.trim() || (lang === "sk" ? "Niekto" : lang === "hu" ? "Valaki" : "Someone");
  const tr = (en: string, sk: string, hu: string) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;
  switch (kind) {
    case "task_assigned":
      return `${actor} ${tr("assigned a task to you", "vám priradil(a) úlohu", "feladatot jelölt ki önnek")}`;
    case "task_completed":
      return `${actor} ${tr("closed this task", "uzavrel(a) túto úlohu", "lezárta ezt a feladatot")}`;
    case "task_comment":
      return `${actor} ${tr("commented", "komentoval(a)", "hozzászólt")}`;
    case "task_unassigned":
      return `${actor} ${tr("removed you from a task", "vás odstránil(a) z úlohy", "eltávolított a feladatból")}`;
    case "task_status":
      return `${actor} ${tr("changed the status", "zmenil(a) stav", "módosította az állapotot")}`;
    case "task_priority":
      return `${actor} ${tr("changed the priority", "zmenil(a) prioritu", "módosította a prioritást")}`;
    case "task_dates":
      return `${actor} ${tr("changed the dates", "zmenil(a) termíny", "módosította a határidőt")}`;
    case "task_tags":
      return `${actor} ${tr("changed the tags", "zmenil(a) štítky", "módosította a címkéket")}`;
    case "task_due_today":
      return tr("Due today", "Termín dnes", "Ma esedékes");
    case "task_overdue":
      return tr("Overdue", "Po termíne", "Lejárt");
    case "task_reminder":
      return tr("Reminder", "Pripomienka", "Emlékeztető");
    case "lead_quiet":
      return tr("Lead without movement", "Lead bez pohybu", "Mozgás nélküli lead");
    case "room_reminder":
      return tr("Meeting room reminder", "Pripomienka zasadačky", "Tárgyaló emlékeztető");
    case "room_cancelled":
      return tr("Meeting room booking cancelled", "Zrušená rezervácia zasadačky", "Lemondott tárgyalófoglalás");
    case "room_attendee":
      return tr("Added as attendee", "Pridaný ako účastník", "Hozzáadva résztvevőként");
    case "room_disabled":
      return tr("Meeting room switched off", "Vypnutá zasadačka", "Kikapcsolt tárgyaló");
    case "app_update":
      return tr("New version is ready", "Nová verzia je pripravená", "Új verzió érhető el");
    case "chat_mention":
      return `${actor} ${tr("tagged you in chat", "vás označil(a) v chate", "megjelölt a csevegésben")}`;
    default:
      return `${actor} ${tr("mentioned you", "vás spomenul(a)", "megemlített téged")}`;
  }
}

export function notificationEntityLabel(entityType: string, lang: Language): string {
  const tr = (en: string, sk: string, hu: string) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;
  switch (entityType) {
    case "task":
      return tr("Task", "Úloha", "Feladat");
    case "lead":
      return tr("Lead", "Záujemca", "Érdeklődő");
    case "client":
      return tr("Client", "Klient", "Ügyfél");
    case "project":
      return tr("Project", "Projekt", "Projekt");
    case "ticket":
      return tr("Ticket", "Tiket", "Jegy");
    case "meeting":
      return tr("Meeting", "Stretnutie", "Megbeszélés");
    case "room_reservation":
      return tr("Meeting room", "Zasadačka", "Tárgyaló");
    case "agency_worker":
      return tr("Worker", "Pracovník", "Dolgozó");
    case "updates":
      return tr("Updates", "Novinky", "Újdonságok");
    default:
      // A module without its own label: the product name, never "CRM" (docs/BRANDING.md).
      return PRODUCT_NAME;
  }
}

export function formatRelativeNotificationTime(
  iso: string,
  lang: Language,
  nowMs = Date.now()
): string {
  const parsed = Date.parse(iso.replace(" ", "T"));
  if (Number.isNaN(parsed)) return formatTimestampLocalized(iso, lang);
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return lang === "sk" ? "teraz" : lang === "hu" ? "most" : "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return formatDateLocalized(iso, lang);
}
