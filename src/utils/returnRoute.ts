/**
 * "Back" goes where you came from.
 *
 * A link from one record's page to a related record's page (a lead's paired project,
 * a ticket's client, a project's ticket…) carries the page it left in `?from=<route>`.
 * The target's back button then returns to that page, labelled "Back to lead" and so on,
 * instead of dropping the user on the target's list. The param survives tab switches
 * (every detail view's tab writer keeps the other params) and a reload.
 *
 * `from` may itself carry a `from`, so a chain lead → project → ticket unwinds one step
 * per click. Following a link straight back to the page one came from does not grow the
 * chain: it reuses that page's own origin.
 */
import { useEffect, useState } from "react";
import { parseAppHash } from "./hash.ts";

export type ReturnKind = "lead" | "client" | "project" | "ticket" | "order";

const KIND_PATTERNS: Array<[ReturnKind, RegExp]> = [
  ["lead", /^(lead-|leads\/).+/],
  ["client", /^(client-|clients\/).+/],
  ["project", /^(project-|projects\/).+/],
  ["ticket", /^(ticket-|tickets\/).+/],
  ["order", /^orders\/(?!new(\?|$)).+/],
];

/** Longest `from` we keep; anything longer is cut back to its own route (no nested origin). */
const MAX_RETURN_LENGTH = 1500;

const stripHash = (route: string) => (route.startsWith("#") ? route.slice(1) : route);

/** The kind of record page a route opens, or null when it is not one (a list, settings…). */
export const returnKind = (route: string | null | undefined): ReturnKind | null => {
  if (!route) return null;
  const path = parseAppHash(stripHash(route)).route;
  for (const [kind, re] of KIND_PATTERNS) if (re.test(path)) return kind;
  return null;
};

/** `from` is only ever a record page inside the app: never a list, a URL or a script. */
export const safeReturnRoute = (from: string | null | undefined): string | null => {
  if (!from) return null;
  const route = stripHash(from.trim());
  return returnKind(route) ? route : null;
};

/** The return route the given (default: current) hash carries. */
export const readReturnRoute = (hash: string = typeof window !== "undefined" ? window.location.hash : ""): string | null =>
  safeReturnRoute(parseAppHash(stripHash(hash)).params.get("from"));

/** The record a route points at, for comparing two routes regardless of tab params. */
const routeIdentity = (route: string) => parseAppHash(stripHash(route)).route;

/**
 * `target` with `from` set to the page we are leaving (default: the current page).
 * Returns `target` unchanged when the current page is not a record page.
 */
export const withReturn = (
  target: string,
  from: string = typeof window !== "undefined" ? window.location.hash : "",
): string => {
  const cleanTarget = stripHash(target);
  let origin = safeReturnRoute(from);
  if (!origin || routeIdentity(origin) === routeIdentity(cleanTarget)) return cleanTarget;
  // Going back to the very page we came from by its link: take over that page's own origin.
  const originsOrigin = readReturnRoute(origin);
  if (originsOrigin && routeIdentity(originsOrigin) === routeIdentity(cleanTarget)) {
    origin = readReturnRoute(originsOrigin);
    if (!origin) return cleanTarget;
  }
  if (origin.length > MAX_RETURN_LENGTH) origin = routeIdentity(origin);
  const { route, params } = parseAppHash(cleanTarget);
  params.set("from", origin);
  return `${route}?${params.toString()}`;
};

type Translate = (en: string, sk: string, hu: string) => string;

/** The back button's words for a return route. */
export const returnLabel = (route: string | null | undefined, t: Translate): string | null => {
  switch (returnKind(route)) {
    case "lead": return t("Back to lead", "Späť na lead", "Vissza a leadhez");
    case "client": return t("Back to client", "Späť na klienta", "Vissza az ügyfélhez");
    case "project": return t("Back to project", "Späť na projekt", "Vissza a projekthez");
    case "ticket": return t("Back to ticket", "Späť na tiket", "Vissza a jegyhez");
    case "order": return t("Back to order", "Späť na objednávku", "Vissza a rendeléshez");
    default: return null;
  }
};

/** The current page's return route, kept in step with the hash. */
export const useReturnRoute = (): string | null => {
  const [route, setRoute] = useState<string | null>(() => readReturnRoute());
  useEffect(() => {
    const onHash = () => setRoute(readReturnRoute());
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
};
