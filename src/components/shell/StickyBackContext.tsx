import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";

interface StickyBackEntry {
  id: string;
  label: string;
  text?: string;
  stuck: boolean;
  trigger: () => void;
}

interface StickyBackContextValue {
  entry: StickyBackEntry | null;
  setEntry: (entry: StickyBackEntry | null) => void;
  clearEntry: (id: string) => void;
}

const StickyBackContext = createContext<StickyBackContextValue | null>(null);

export const StickyBackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [entry, setEntryState] = useState<StickyBackEntry | null>(null);

  const setEntry = useCallback((next: StickyBackEntry | null) => {
    setEntryState((prev) => {
      if (prev === next) return prev;
      if (
        prev &&
        next &&
        prev.id === next.id &&
        prev.label === next.label &&
        prev.text === next.text &&
        prev.stuck === next.stuck &&
        prev.trigger === next.trigger
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const clearEntry = useCallback((id: string) => {
    setEntryState((prev) => (prev && prev.id === id ? null : prev));
  }, []);

  const value = useMemo<StickyBackContextValue>(
    () => ({ entry, setEntry, clearEntry }),
    [entry, setEntry, clearEntry],
  );

  return (
    <StickyBackContext.Provider value={value}>
      {children}
    </StickyBackContext.Provider>
  );
};

export const useStickyBack = (): StickyBackEntry | null => {
  const ctx = useContext(StickyBackContext);
  return ctx?.entry ?? null;
};

/**
 * Registers a detail view's inline back button so that once the page scrolls
 * past the floating top CRM title pill, Header renders a matching frosted
 * sticky back pill directly beneath that title.
 *
 * Skips registration inside modals/drawers (`[role="dialog"]`) or when there
 * is no `main.workspace` scroller.
 */
export function useStickyBackAnchor({
  onBack,
  label = "Back",
  text,
  enabled = true,
}: {
  onBack?: () => void;
  label?: string;
  text?: string;
  enabled?: boolean;
}) {
  const ctx = useContext(StickyBackContext);
  const id = useId();
  const ref = useRef<HTMLButtonElement | null>(null);
  const onBackRef = useRef(onBack);
  const [isStuck, setIsStuck] = useState(false);

  onBackRef.current = onBack;

  const trigger = useCallback(() => {
    onBackRef.current?.();
  }, []);

  const hasBack = Boolean(onBack && enabled && ctx);

  useEffect(() => {
    if (!hasBack || !ctx) {
      setIsStuck(false);
      return;
    }
    const el = ref.current;
    if (!el) return;
    if (el.closest('[role="dialog"]')) {
      setIsStuck(false);
      return;
    }
    const scroller = el.closest("main.workspace");
    if (!scroller) {
      setIsStuck(false);
      return;
    }

    let raf = 0;
    let lastStuck = false;

    const measure = () => {
      raf = 0;
      const anchor = document.querySelector('[data-shell-title-anchor="true"]');
      const threshold = (anchor ? anchor.getBoundingClientRect().bottom : 64) + 8;
      const rect = el.getBoundingClientRect();
      const nextStuck = scroller.scrollTop > 4 && rect.top <= threshold;
      if (nextStuck !== lastStuck) {
        lastStuck = nextStuck;
        setIsStuck(nextStuck);
      }
      ctx.setEntry({
        id,
        label,
        text,
        stuck: nextStuck,
        trigger,
      });
    };

    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(measure);
    };

    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      ctx.clearEntry(id);
      setIsStuck(false);
    };
  }, [ctx, hasBack, id, label, text, trigger]);

  return { ref, isStuck };
}
