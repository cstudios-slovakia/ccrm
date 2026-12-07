/**
 * The header's "Add new" menu: one place that lists what can be created from
 * anywhere, who may create it, and how its form is reached.
 *
 * Three ways to reach a form:
 * - `hash`    — the view already opens its form from the URL (`warehouse/new`,
 *               `warehouse/issue/new`, `orders/new`).
 * - `request` — the view opens it itself: the header stores a short-lived request,
 *               navigates, and the view consumes it on mount, or at once through a
 *               window event when it is already on screen (useQuickAddRequest).
 * - `direct`  — the header opens it in place: the task composer and the
 *               lead/client quick form, both mounted above every route.
 */

import { useEffect, useRef } from "react";

export type QuickAddEntity =
  | "task"
  | "lead"
  | "client"
  | "project"
  | "ticket"
  | "price_offer"
  | "order"
  | "warehouse_item"
  | "goods_receipt"
  | "goods_issue"
  | "income"
  | "expense"
  | "email"
  | "document";

export type QuickAddGroup = "work" | "sales" | "warehouse" | "finance";

export interface QuickAddDef {
  id: QuickAddEntity;
  group: QuickAddGroup;
  /** Route the entry belongs to: it must be open to the user and its module visible. */
  route: string;
  /** Permission key the user needs edit rights on. */
  permission: string;
  via: "hash" | "request" | "direct";
  /** Where to navigate for `hash` and `request`. */
  hash?: string;
  /**
   * Add a one-off `?qa=` to the hash. OrdersView handles each `orders/new` route once
   * (keyed by the full hash) and stays mounted, so a second "Add new → Order" in the
   * same visit needs a hash it has not seen.
   */
  fresh?: boolean;
}

export const QUICK_ADD_DEFS: readonly QuickAddDef[] = [
  { id: "task", group: "work", route: "tasks", permission: "tasks", via: "direct" },
  { id: "ticket", group: "work", route: "tickets", permission: "tickets", via: "request", hash: "tickets" },
  { id: "email", group: "work", route: "email", permission: "email", via: "request", hash: "email" },
  { id: "document", group: "work", route: "files", permission: "files", via: "request", hash: "files" },
  { id: "lead", group: "sales", route: "leads", permission: "leads", via: "direct" },
  { id: "client", group: "sales", route: "clients", permission: "clients", via: "direct" },
  { id: "project", group: "sales", route: "projects", permission: "projects", via: "request", hash: "projects" },
  { id: "price_offer", group: "sales", route: "invoices", permission: "invoices", via: "request", hash: "invoices" },
  { id: "order", group: "sales", route: "orders", permission: "orders", via: "hash", hash: "orders/new", fresh: true },
  { id: "warehouse_item", group: "warehouse", route: "warehouse", permission: "warehouse", via: "hash", hash: "warehouse/new" },
  { id: "goods_receipt", group: "warehouse", route: "warehouse", permission: "warehouse", via: "request", hash: "warehouse" },
  { id: "goods_issue", group: "warehouse", route: "warehouse", permission: "warehouse", via: "hash", hash: "warehouse/issue/new" },
  { id: "income", group: "finance", route: "financial", permission: "financial", via: "request", hash: "financial" },
  { id: "expense", group: "finance", route: "financial", permission: "financial", via: "request", hash: "financial" },
];

export interface QuickAddAccess {
  canOpenRoute: (route: string) => boolean;
  canEdit: (permission: string) => boolean;
}

/** The entries this user may create: route open, module not hidden for the workspace, edit right held. */
export const allowedQuickAdd = (
  access: QuickAddAccess,
  disabledModules: readonly string[] = [],
): QuickAddEntity[] =>
  QUICK_ADD_DEFS.filter(
    (d) => !disabledModules.includes(d.route) && access.canOpenRoute(d.route) && access.canEdit(d.permission),
  ).map((d) => d.id);

const STORAGE_KEY = "ccrm_quick_add_request";
const EVENT_NAME = "ccrm:quick-add";
/** Long enough for a lazy route to load, short enough that a later visit does not pop a form. */
const REQUEST_TTL_MS = 20_000;

type RequestStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const sessionStore = (): RequestStore | null => {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

export const storeQuickAddRequest = (
  entity: QuickAddEntity,
  store: RequestStore | null = sessionStore(),
  now: number = Date.now(),
): void => {
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify({ entity, at: now }));
  } catch {
    // Storage full or blocked: the event below still reaches a mounted view.
  }
};

/** Removes and returns a fresh request for one of `entities`; leaves a request for another view alone. */
export const takeQuickAddRequest = (
  entities: readonly QuickAddEntity[],
  store: RequestStore | null = sessionStore(),
  now: number = Date.now(),
): QuickAddEntity | null => {
  if (!store) return null;
  let parsed: { entity?: unknown; at?: unknown } | null = null;
  try {
    parsed = JSON.parse(store.getItem(STORAGE_KEY) || "null");
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed.at !== "number" || now - parsed.at > REQUEST_TTL_MS || now < parsed.at) {
    if (parsed) store.removeItem(STORAGE_KEY);
    return null;
  }
  const entity = parsed.entity as QuickAddEntity;
  if (!entities.includes(entity)) return null;
  store.removeItem(STORAGE_KEY);
  return entity;
};

/** Navigates to the form of a `hash` or `request` entry. */
export const startQuickAdd = (def: QuickAddDef): void => {
  if (!def.hash) return;
  if (def.via === "request") storeQuickAddRequest(def.id);
  const target = def.fresh ? `${def.hash}?qa=${Date.now()}` : def.hash;
  if (window.location.hash.replace(/^#/, "") !== target) {
    window.location.hash = target;
  }
  if (def.via === "request") {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { entity: def.id } }));
  }
};

/**
 * For a view that owns a create form: calls `onRequest` when the header asked for
 * one of `entities`, whether the view mounts because of it or is already open.
 * Waits while `ready` is false (data a form needs is still loading).
 */
export function useQuickAddRequest(
  entities: readonly QuickAddEntity[],
  onRequest: (entity: QuickAddEntity) => void,
  ready = true,
): void {
  const handlerRef = useRef(onRequest);
  handlerRef.current = onRequest;
  const key = entities.join(",");

  useEffect(() => {
    if (!ready) return;
    const list = key.split(",") as QuickAddEntity[];
    const run = () => {
      const entity = takeQuickAddRequest(list);
      if (entity) handlerRef.current(entity);
    };
    run();
    window.addEventListener(EVENT_NAME, run);
    return () => window.removeEventListener(EVENT_NAME, run);
  }, [key, ready]);
}
