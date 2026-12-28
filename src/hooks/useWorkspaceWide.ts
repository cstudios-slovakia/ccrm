import { useSyncExternalStore } from "react";

const DEFAULT_MIN_EM = 72;

const listeners = new Set<() => void>();
let currentEl: HTMLElement | null = null;
let ro: ResizeObserver | null = null;
let attrMo: MutationObserver | null = null;
let rootAttrMo: MutationObserver | null = null;
let mountMo: MutationObserver | null = null;
let winResizeAttached = false;

const notify = () => {
  for (const fn of listeners) fn();
};

const queryWorkspace = (): HTMLElement | null => {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(".workspace");
};

const measureEl = (el: HTMLElement | null, minEm: number): boolean => {
  if (!el) {
    return typeof window !== "undefined" ? window.innerWidth >= minEm * 16 : true;
  }
  const cs = getComputedStyle(el);
  const contentWidth = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  const fontSize = parseFloat(cs.fontSize) || 16;
  return contentWidth / fontSize >= minEm;
};

const detachMountObserver = () => {
  if (mountMo) {
    mountMo.disconnect();
    mountMo = null;
  }
};

const detachElObservers = () => {
  if (ro) {
    ro.disconnect();
    ro = null;
  }
  if (attrMo) {
    attrMo.disconnect();
    attrMo = null;
  }
  currentEl = null;
};

const handleResize = () => {
  ensureBound();
  notify();
};

const detachAll = () => {
  detachElObservers();
  detachMountObserver();
  if (rootAttrMo) {
    rootAttrMo.disconnect();
    rootAttrMo = null;
  }
  if (winResizeAttached && typeof window !== "undefined") {
    window.removeEventListener("resize", handleResize);
    winResizeAttached = false;
  }
};

const ensureMountObserver = () => {
  if (mountMo || typeof document === "undefined" || !document.body || typeof MutationObserver === "undefined") {
    return;
  }
  mountMo = new MutationObserver(() => {
    if (queryWorkspace()) {
      ensureBound();
      notify();
    }
  });
  mountMo.observe(document.body, { childList: true, subtree: true });
};

const ensureBound = (): HTMLElement | null => {
  const el = queryWorkspace();
  if (el === currentEl && (!el || el.isConnected)) {
    if (!el) ensureMountObserver();
    return el;
  }
  detachElObservers();
  if (!el) {
    ensureMountObserver();
    return null;
  }
  detachMountObserver();
  currentEl = el;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      if (currentEl && !currentEl.isConnected) {
        ensureBound();
      }
      notify();
    });
    ro.observe(el);
  }
  if (typeof MutationObserver !== "undefined") {
    attrMo = new MutationObserver(() => notify());
    attrMo.observe(el, {
      attributes: true,
      attributeFilter: ["class", "style", "data-view-size"],
    });
  }
  return el;
};

const subscribe = (listener: () => void): (() => void) => {
  if (typeof window === "undefined") return () => {};
  listeners.add(listener);
  if (listeners.size === 1) {
    if (
      !rootAttrMo &&
      typeof MutationObserver !== "undefined" &&
      typeof document !== "undefined" &&
      document.documentElement
    ) {
      rootAttrMo = new MutationObserver(() => notify());
      rootAttrMo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-view-size"],
      });
    }
    if (!winResizeAttached) {
      window.addEventListener("resize", handleResize);
      winResizeAttached = true;
    }
  }
  ensureBound();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) detachAll();
  };
};

/**
 * Shared container-query hook matching `@container workspace (width >= <minEm>em)`.
 * Uses a single module-level ResizeObserver + attribute MutationObserver on `.workspace`
 * and re-binds cleanly if `.workspace` mounts later or is replaced.
 */
export function useWorkspaceWide(minEm: number = DEFAULT_MIN_EM): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      const el = currentEl?.isConnected ? currentEl : queryWorkspace();
      return measureEl(el, minEm);
    },
    () => true,
  );
}
