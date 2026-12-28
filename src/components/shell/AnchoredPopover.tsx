import React, { useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../utils/cn";

export type AnchoredPopoverPlacement = "bottom-end" | "bottom-start" | "right-start";

interface AnchoredPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  placement?: AnchoredPopoverPlacement;
  className?: string;
  role?: string;
  ariaLabel?: string;
  dataTestId?: string;
  offset?: number;
  children: React.ReactNode;
}

const VIEWPORT_PAD = 8;

/**
 * Portal popover anchored via `getBoundingClientRect()` so dropdowns opened
 * from widgets inside `overflow-x-auto` (Top Bar) or `overflow-y-auto`
 * (Floating Sidebar) are never clipped.
 */
export const AnchoredPopover: React.FC<AnchoredPopoverProps> = ({
  open,
  anchorEl,
  onClose,
  placement = "bottom-end",
  className,
  role = "dialog",
  ariaLabel,
  dataTestId,
  offset = 8,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!open || !anchorEl) return;

    const place = () => {
      const panel = panelRef.current;
      const rect = anchorEl.getBoundingClientRect();
      const pw = panel?.offsetWidth || 260;
      const ph = panel?.offsetHeight || 160;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let top = rect.bottom + offset;
      let left = rect.right - pw;

      if (placement === "bottom-start") {
        top = rect.bottom + offset;
        left = rect.left;
      } else if (placement === "right-start") {
        top = rect.top;
        left = rect.right + offset;
        if (left + pw > vw - VIEWPORT_PAD) {
          left = Math.max(VIEWPORT_PAD, rect.left - pw - offset);
        }
      }

      if (left + pw > vw - VIEWPORT_PAD) left = vw - pw - VIEWPORT_PAD;
      if (left < VIEWPORT_PAD) left = VIEWPORT_PAD;
      if (top + ph > vh - VIEWPORT_PAD) {
        if (placement === "right-start") {
          top = Math.max(VIEWPORT_PAD, vh - ph - VIEWPORT_PAD);
        } else {
          const above = rect.top - ph - offset;
          top = above >= VIEWPORT_PAD ? above : Math.max(VIEWPORT_PAD, vh - ph - VIEWPORT_PAD);
        }
      }
      if (top < VIEWPORT_PAD) top = VIEWPORT_PAD;

      setCoords({ top, left, ready: true });
    };

    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchorEl, placement, offset]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchorEl, onClose]);

  if (!open || !anchorEl || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      role={role}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      data-shell-popover="true"
      style={{ top: coords.top, left: coords.left }}
      className={cn(
        "fixed z-[100020] rounded-xl border border-gray-200 bg-white shadow-xl text-left outline-none",
        coords.ready ? "opacity-100 animate-in fade-in duration-100" : "opacity-0 pointer-events-none",
        className
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body
  );
};
