import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../utils/cn";
import type { TopBarEntry } from "../../utils/shellWidgets";
import type { NotificationTone } from "./ShellWidgetsContext";

export interface TopBarTrackItem {
  entry: TopBarEntry;
  node: React.ReactNode;
  notification: { active: boolean; tone: NotificationTone } | null;
}

const TONE_PRIORITY: Record<NotificationTone, number> = {
  rose: 4,
  amber: 3,
  indigo: 2,
  emerald: 1,
};

const LEFT_GLOW: Record<NotificationTone, string> = {
  rose: "bg-gradient-to-r from-rose-500/35 via-rose-400/15 to-transparent",
  amber: "bg-gradient-to-r from-amber-500/35 via-amber-400/15 to-transparent",
  indigo: "bg-gradient-to-r from-indigo-500/35 via-indigo-400/15 to-transparent",
  emerald: "bg-gradient-to-r from-emerald-500/35 via-emerald-400/15 to-transparent",
};

const RIGHT_GLOW: Record<NotificationTone, string> = {
  rose: "bg-gradient-to-l from-rose-500/35 via-rose-400/15 to-transparent",
  amber: "bg-gradient-to-l from-amber-500/35 via-amber-400/15 to-transparent",
  indigo: "bg-gradient-to-l from-indigo-500/35 via-indigo-400/15 to-transparent",
  emerald: "bg-gradient-to-l from-emerald-500/35 via-emerald-400/15 to-transparent",
};

const EDGE_BAR: Record<NotificationTone, string> = {
  rose: "bg-rose-500",
  amber: "bg-amber-500",
  indigo: "bg-indigo-500",
  emerald: "bg-emerald-500",
};

interface TopBarScrollTrackProps {
  items: TopBarTrackItem[];
  className?: string;
}

/**
 * Horizontally scrollable track for desktop floating top-bar items.
 * - Converts vertical wheel gestures into horizontal scrolling when overflowing.
 * - Shows a directional colored gradient glow on the left/right edge whenever
 *   an off-screen item has an active notification/badge/running alert.
 * - The glow disappears automatically once that item is scrolled into view.
 */
export const TopBarScrollTrack: React.FC<TopBarScrollTrackProps> = ({ items, className }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<{
    canLeft: boolean;
    canRight: boolean;
    leftTone: NotificationTone | null;
    rightTone: NotificationTone | null;
  }>({ canLeft: false, canRight: false, leftTone: null, rightTone: null });

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const { scrollLeft, clientWidth, scrollWidth } = el;
    const canLeft = scrollLeft > 2;
    const canRight = scrollLeft + clientWidth < scrollWidth - 2;

    let leftTone: NotificationTone | null = null;
    let rightTone: NotificationTone | null = null;

    if (canLeft || canRight) {
      const trackRect = el.getBoundingClientRect();
      const children = el.querySelectorAll<HTMLElement>("[data-topbar-notify]");
      children.forEach((child) => {
        const tone = child.getAttribute("data-topbar-notify") as NotificationTone | null;
        if (!tone || !(tone in TONE_PRIORITY)) return;
        const r = child.getBoundingClientRect();
        if (r.right < trackRect.left + 6) {
          if (!leftTone || TONE_PRIORITY[tone] > TONE_PRIORITY[leftTone]) leftTone = tone;
        } else if (r.left > trackRect.right - 6) {
          if (!rightTone || TONE_PRIORITY[tone] > TONE_PRIORITY[rightTone]) rightTone = tone;
        }
      });
    }

    setEdges((prev) =>
      prev.canLeft === canLeft &&
      prev.canRight === canRight &&
      prev.leftTone === leftTone &&
      prev.rightTone === rightTone
        ? prev
        : { canLeft, canRight, leftTone, rightTone }
    );
  }, []);

  const notifSig = items
    .map((i) => `${i.entry.id}:${i.entry.display || ""}:${i.notification?.active ? i.notification.tone : ""}`)
    .join("|");

  useLayoutEffect(() => {
    measure();
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, notifSig]);

  useEffect(() => {
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measure]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  };

  if (items.length === 0) return null;

  return (
    <div className={cn("relative min-w-0 flex items-center", className)}>
      <div
        ref={trackRef}
        data-topbar-track="true"
        onScroll={measure}
        onWheel={handleWheel}
        className="flex items-center gap-1.5 min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-0.5 px-0.5"
      >
        {items.map((item) => (
          <div
            key={item.entry.id}
            data-topbar-item-id={item.entry.id}
            data-topbar-notify={item.notification?.active ? item.notification.tone : undefined}
            className="shrink-0 flex items-center"
          >
            {item.node}
          </div>
        ))}
      </div>

      {/* Left directional fade / notification glow */}
      <div
        aria-hidden="true"
        data-testid="topbar-glow-left"
        data-topbar-glow-left={edges.leftTone ?? undefined}
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 w-10 rounded-l-xl transition-opacity duration-200",
          edges.leftTone
            ? cn("opacity-100", LEFT_GLOW[edges.leftTone])
            : edges.canLeft
              ? "opacity-100 bg-gradient-to-r from-white/65 dark:from-slate-900/65 to-transparent"
              : "opacity-0"
        )}
      >
        {edges.leftTone && (
          <span className={cn("absolute inset-y-1.5 left-0 w-0.5 rounded-full", EDGE_BAR[edges.leftTone])} />
        )}
      </div>

      {/* Right directional fade / notification glow */}
      <div
        aria-hidden="true"
        data-testid="topbar-glow-right"
        data-topbar-glow-right={edges.rightTone ?? undefined}
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 w-10 rounded-r-xl transition-opacity duration-200",
          edges.rightTone
            ? cn("opacity-100", RIGHT_GLOW[edges.rightTone])
            : edges.canRight
              ? "opacity-100 bg-gradient-to-l from-white/65 dark:from-slate-900/65 to-transparent"
              : "opacity-0"
        )}
      >
        {edges.rightTone && (
          <span className={cn("absolute inset-y-1.5 right-0 w-0.5 rounded-full", EDGE_BAR[edges.rightTone])} />
        )}
      </div>
    </div>
  );
};
