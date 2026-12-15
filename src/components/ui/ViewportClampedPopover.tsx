import React, { useLayoutEffect, useRef } from "react";

const MARGIN = 8;

/**
 * A positioned panel (give it its own `absolute …` classes) that never leaves the viewport.
 * A popover pinned to its button's edge runs off the screen when the button sits near the
 * opposite edge or the window is narrow; this nudges it sideways by exactly the overhang,
 * after every render and whenever the window is resized. The shift uses the individual `translate`
 * property, so it does not fight an `animate-in` slide that uses `transform`.
 */
export const ViewportClampedPopover: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = "",
  style,
  children,
  ...rest
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      el.style.translate = "";
      const { left, right } = el.getBoundingClientRect();
      const viewport = document.documentElement.clientWidth;
      let dx = 0;
      if (left < MARGIN) dx = MARGIN - left;
      else if (right > viewport - MARGIN) dx = viewport - MARGIN - right;
      if (dx) el.style.translate = `${Math.round(dx)}px 0`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // Every render: the button it hangs from can move (a longer label, a toolbar that re-wraps)
    // without this component's own props changing, and a shift measured earlier would be stale.
  });

  return (
    // No transition: the fit clears the shift to measure the popup where it would naturally sit, and a
    // transition (`duration-*` classes turn on `transition: all`) would report the half-way position instead.
    <div ref={ref} className={`${className} max-w-[calc(100vw-1rem)]`} style={{ ...style, transition: "none" }} {...rest}>
      {children}
    </div>
  );
};
