import { useCallback, useEffect, useRef, useState } from "react";
import { TASK_PANEL_CLOSE_ANIMATION_MS } from "./taskSidePanelState";

/**
 * Plays the panel's slide-out before it unmounts: `requestClose()` sets `closing` (pass it to
 * `TaskSidePanel`) and calls `onClose` once the animation has run. A second call while closing does nothing.
 * Use it in the component that mounts the panel; call `requestClose` after the unsaved-changes decision.
 */
export function useTaskPanelClose(onClose: () => void): { closing: boolean; requestClose: () => void } {
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | null>(null);
  // Callers pass an inline onClose; a ref keeps the pending timeout pointed at the latest one.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const requestClose = useCallback(() => {
    if (timer.current !== null) return;
    setClosing(true);
    timer.current = window.setTimeout(() => {
      // Reset, so a host that outlives the panel can open and close the next one.
      timer.current = null;
      setClosing(false);
      onCloseRef.current();
    }, TASK_PANEL_CLOSE_ANIMATION_MS);
  }, []);

  return { closing, requestClose };
}
