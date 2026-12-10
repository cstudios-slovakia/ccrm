import { useEffect, useLayoutEffect, useRef } from "react";

/** The route of a hash: without `#` and without the query (as `parseAppHash` in utils/hash.ts). */
function routeOf(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const q = raw.indexOf("?");
  return q === -1 ? raw : raw.slice(0, q);
}

/**
 * Where the workspace scroll should land after a route change.
 *
 * The workspace (`main.workspace`) is one scroller shared by every view, so without this a new
 * page opened at the scroll offset of the previous one: a detail view opened from far down a
 * list started half-way down, and so did the next module in the start menu.
 *
 * Rules:
 * - Another module (first route segment), or deeper/shallower (list <-> detail): start at the top.
 * - Same module and depth, but another record (the last segment carries an id: a digit or an
 *   encoded character, as `employees/demo-employees-2` or `client-Spr%C3%A1va`): the top.
 * - Same module and depth with a word as the last segment (`agency/workers` -> `agency/schedule`,
 *   `time-tracking/day`): a sub-tab of the page already on screen, so the scroll stays.
 * - Only the query changed (`?tab=`, filters): the scroll stays.
 */
export function shouldResetWorkspaceScroll(prevHash: string, nextHash: string): boolean {
  const prev = routeOf(prevHash);
  const next = routeOf(nextHash);
  if (prev === next) return false;
  const a = prev.split("/");
  const b = next.split("/");
  if (a[0] !== b[0] || a.length !== b.length) return true;
  return /[0-9%]/.test(b[b.length - 1] ?? "");
}

/** Remembered offsets per route, for back/forward. In memory only: a reload starts at the top. */
const offsets = new Map<string, number>();

function workspace(): HTMLElement | null {
  return document.querySelector<HTMLElement>("main.workspace");
}

/** Whether the navigation in progress is a back/forward step (Navigation API, where supported). */
function useTraverseFlag() {
  const traverse = useRef(false);
  useEffect(() => {
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    if (!nav) return;
    const onNavigate = (e: Event) => {
      traverse.current = (e as Event & { navigationType?: string }).navigationType === "traverse";
    };
    nav.addEventListener("navigate", onNavigate);
    return () => nav.removeEventListener("navigate", onNavigate);
  }, []);
  return traverse;
}

/**
 * Puts the workspace at the top when the route changes to another page (see
 * `shouldResetWorkspaceScroll`), and back where it was when the user returns with Back.
 */
export function useWorkspaceScrollReset(activeTab: string): void {
  const prev = useRef(activeTab);
  const traverse = useTraverseFlag();

  useEffect(() => {
    const el = workspace();
    if (!el) return;
    const onScroll = () => offsets.set(routeOf(prev.current), el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
    // Re-attached per route: `main.workspace` only exists once the user is signed in.
  }, [activeTab]);

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = activeTab;
    const wasTraverse = traverse.current;
    traverse.current = false;
    if (!shouldResetWorkspaceScroll(before, activeTab)) return;
    const el = workspace();
    if (!el) return;
    const saved = wasTraverse ? offsets.get(routeOf(activeTab)) : undefined;
    el.scrollTop = saved ?? 0;
    // A list restored on Back may still be laying out its rows; try once more next frame.
    if (saved) requestAnimationFrame(() => (el.scrollTop = saved));
  }, [activeTab, traverse]);
}
