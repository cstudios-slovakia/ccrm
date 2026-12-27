import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const DEFAULT_PROGRESSIVE_INITIAL = 50;
export const DEFAULT_PROGRESSIVE_STEP = 50;

export interface ProgressiveSliceOptions {
  initial?: number;
  step?: number;
  resetKey?: unknown;
}

export interface ProgressiveSliceResult<T> {
  visibleItems: readonly T[];
  visibleCount: number;
  totalCount: number;
  hasMore: boolean;
  showMore: () => void;
  sentinelRef: (node: HTMLElement | null) => void;
}

/** Pure initial slice calculation clamped to `[0, totalCount]`. */
export function computeInitialSlice(
  totalCount: number,
  initial: number = DEFAULT_PROGRESSIVE_INITIAL,
): number {
  const safeTotal = Number.isFinite(totalCount) ? Math.max(0, Math.floor(totalCount)) : 0;
  const safeInitial = Number.isFinite(initial)
    ? Math.max(0, Math.floor(initial))
    : DEFAULT_PROGRESSIVE_INITIAL;
  return Math.min(safeTotal, safeInitial);
}

/** Pure next slice calculation advancing by `step`, clamped to `totalCount`. */
export function computeNextSlice(
  currentVisible: number,
  totalCount: number,
  step: number = DEFAULT_PROGRESSIVE_STEP,
): number {
  const safeTotal = Number.isFinite(totalCount) ? Math.max(0, Math.floor(totalCount)) : 0;
  const safeCurrent = Number.isFinite(currentVisible) ? Math.max(0, Math.floor(currentVisible)) : 0;
  const safeStep = Number.isFinite(step)
    ? Math.max(1, Math.floor(step))
    : DEFAULT_PROGRESSIVE_STEP;
  if (safeCurrent >= safeTotal) return safeTotal;
  return Math.min(safeTotal, safeCurrent + safeStep);
}

/**
 * Progressive continuous-scroll slicing hook.
 * Renders `initial` items first and appends `step` items whenever `sentinelRef`
 * approaches the viewport (`rootMargin: "800px 0px"`), resetting when `resetKey` changes.
 */
export function useProgressiveSlice<T>(
  items: readonly T[],
  opts?: ProgressiveSliceOptions,
): ProgressiveSliceResult<T> {
  const initial = opts?.initial ?? DEFAULT_PROGRESSIVE_INITIAL;
  const step = opts?.step ?? DEFAULT_PROGRESSIVE_STEP;
  const resetKey = opts?.resetKey;

  const totalCount = items.length;
  const totalRef = useRef(totalCount);
  totalRef.current = totalCount;

  const [state, setState] = useState<{ resetKey: unknown; count: number }>(() => ({
    resetKey,
    count: initial,
  }));
  const [sentinelEl, setSentinelEl] = useState<HTMLElement | null>(null);

  const requestedCount = Object.is(state.resetKey, resetKey) ? state.count : initial;
  const visibleCount = computeInitialSlice(totalCount, requestedCount);
  const hasMore = visibleCount < totalCount;

  const showMore = useCallback(() => {
    setState((prev) => {
      const current = Object.is(prev.resetKey, resetKey) ? prev.count : initial;
      const next = computeNextSlice(current, totalRef.current, step);
      if (Object.is(prev.resetKey, resetKey) && next === prev.count) return prev;
      return { resetKey, count: next };
    });
  }, [initial, resetKey, step]);

  const sentinelRef = useCallback((node: HTMLElement | null) => {
    setSentinelEl(node);
  }, []);

  useEffect(() => {
    if (!sentinelEl || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          showMore();
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(sentinelEl);
    return () => observer.disconnect();
  }, [sentinelEl, hasMore, visibleCount, showMore]);

  const visibleItems = useMemo(
    () => (visibleCount >= totalCount ? items : items.slice(0, visibleCount)),
    [items, totalCount, visibleCount],
  );

  return {
    visibleItems,
    visibleCount,
    totalCount,
    hasMore,
    showMore,
    sentinelRef,
  };
}
