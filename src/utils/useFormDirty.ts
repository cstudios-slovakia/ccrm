import { useCallback, useRef, useState } from "react";

export interface DirtyTrackerState {
  sessionKey: string | null;
  baseline: string | null;
}

/**
 * Pure state transition for dirty-form snapshot tracking.
 * Kept React-free so `node --test` can exercise every edge case directly.
 */
export function evaluateDirtySnapshot(
  prev: DirtyTrackerState,
  sessionKey: string | null | undefined,
  currentSnapshot: string,
): { next: DirtyTrackerState; isDirty: boolean } {
  if (sessionKey === null || sessionKey === undefined) {
    return { next: { sessionKey: null, baseline: null }, isDirty: false };
  }
  if (prev.sessionKey !== sessionKey || prev.baseline === null) {
    return { next: { sessionKey, baseline: currentSnapshot }, isDirty: false };
  }
  return { next: prev, isDirty: prev.baseline !== currentSnapshot };
}

/**
 * Synchronously tracks whether a form's serialized state differs from the snapshot
 * captured when the editing session (`sessionKey`) began (zero effect lag / zero flash).
 *
 * Pass `sessionKey = null` while not editing (or while loading) to reset the baseline.
 */
export function useFormDirty(
  sessionKey: string | null | undefined,
  currentSnapshot: string,
): { isDirty: boolean; markClean: (nextSnapshot?: string) => void } {
  const trackerRef = useRef<DirtyTrackerState>({ sessionKey: null, baseline: null });
  const latestSnapshotRef = useRef(currentSnapshot);
  latestSnapshotRef.current = currentSnapshot;
  const [, setTick] = useState(0);

  const { next, isDirty } = evaluateDirtySnapshot(trackerRef.current, sessionKey, currentSnapshot);
  trackerRef.current = next;

  const markClean = useCallback(
    (nextSnapshot?: string) => {
      if (trackerRef.current.sessionKey === null) return;
      trackerRef.current = {
        sessionKey: trackerRef.current.sessionKey,
        baseline: nextSnapshot ?? latestSnapshotRef.current,
      };
      setTick((n) => n + 1);
    },
    [],
  );

  return { isDirty, markClean };
}
