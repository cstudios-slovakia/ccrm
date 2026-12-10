import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";

/** Above drawers (`z-[100000]`), below the dropdown panels a popover may open (CustomSelect: 100001). */
const POPOVER_Z = 100000;
const GAP = 6;
const EDGE = 8;

interface Coords {
  top: number;
  left?: number;
  right?: number;
  maxHeight: number;
}

/**
 * A panel anchored under a trigger, portaled to <body> so a card's `overflow: hidden` never clips it.
 * Closes on Escape (focus returns to the trigger) and on a press outside both the trigger and the
 * panel; a press inside a dropdown it opened (`[data-dropdown-panel]`) counts as inside.
 */
export function AnchoredPopover({
  anchorRef,
  open,
  onClose,
  align = "right",
  className = "",
  children,
  ...rest
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  align?: "left" | "right";
  className?: string;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "className">) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<Coords | null>(null);
  // Callers pass an inline onClose; a ref keeps the document listeners from re-binding every render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const place = useCallback(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const top = rect.bottom + GAP;
    setCoords({
      top,
      maxHeight: Math.max(160, window.innerHeight - top - EDGE),
      ...(align === "right"
        ? { right: Math.max(EDGE, window.innerWidth - rect.right) }
        : { left: Math.max(EDGE, rect.left) }),
    });
  }, [anchorRef, align]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      if (target.closest?.("[data-dropdown-panel]")) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCloseRef.current();
      anchorRef.current?.focus();
    };
    // Deferred, so the click that opened the panel does not close it again.
    const id = window.setTimeout(() => document.addEventListener("mousedown", onPointer, true), 0);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place, anchorRef]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, scale: 0.97, y: -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
      style={{
        position: "fixed",
        top: coords?.top,
        left: coords?.left,
        right: coords?.right,
        maxHeight: coords?.maxHeight,
        zIndex: POPOVER_Z,
        transformOrigin: align === "right" ? "top right" : "top left",
        visibility: coords ? "visible" : "hidden",
      }}
      className={`overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg ${className}`}
      // Lets a side panel underneath know an open popover takes Escape (`isPopupOpen`).
      data-anchored-popover=""
      {...(rest as React.ComponentProps<typeof motion.div>)}
    >
      {children}
    </motion.div>,
    document.body,
  );
}
