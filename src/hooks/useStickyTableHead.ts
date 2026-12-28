import { useLayoutEffect, useState } from "react";

/**
 * Keeps a list table's head pinned to the top of the page scroller
 * (`main.workspace`) whether or not the table fits its card.
 *
 * Give the scrolling wrapper `table-page-wrap` and the table's <thead>
 * `table-page-sticky-head` (index.css explains the CSS half). This hook decides
 * which mode the wrapper is in and sets `data-hscroll` on it:
 *
 * - `false` — the table fits. The wrapper turns `overflow: visible`, so no scroll
 *   container sits between the <th> and the page, and CSS `position: sticky` does
 *   the whole job.
 * - `true` — the table is wider than its card. The wrapper has to scroll sideways,
 *   which makes it a scroll container that CSS sticky cannot see past. So the hook
 *   puts a copy of the head right before the wrapper (`table-page-head-mirror`),
 *   outside that scroll container, where `position: sticky` binds to the page
 *   again. At rest the copy lies exactly over the real head; scrolled, it pins.
 *   The copy only follows the wrapper sideways, from a scroll listener.
 *
 *   Anything that moves the head per vertical scroll step lands at least a frame
 *   late on some machines (a scroll listener always; a scroll-driven animation
 *   whenever the browser keeps it off the compositor), and the head jumps. Only
 *   native sticky moves with the page in the same frame, so the copy exists.
 *
 *   The copy is plain DOM cloned from the real head, so it has no React handlers:
 *   a click on it is replayed on the matching element of the real head (a sort
 *   button, the select-all box), and every change to the real head re-clones it.
 *   It is `aria-hidden`; assistive tech and the keyboard use the real head.
 *
 * `StickyHScrollbar` is the other half of the wide-table mode: it keeps the
 * sideways scrollbar reachable.
 *
 * Returns `[ref, element]`: put `ref` on the wrapper and hand `element` to
 * `StickyHScrollbar`. A callback ref rather than a ref object, because the
 * wrapper mounts and unmounts with the view (list/board toggle, loading states)
 * and an effect keyed on a ref object would never see it appear.
 */
/**
 * Moves the head and foot copies of a wide table to the wrapper's sideways scroll position, now.
 * Whoever sets `wrap.scrollLeft` from script calls this in the same task, so the copies move in the
 * same frame as the rows. Left to the wrapper's `scroll` event they land a frame later, and while the
 * table is dragged sideways the head's text visibly jumps against the columns under it.
 */
export function syncTableMirrors(wrap: HTMLElement) {
  for (const el of [wrap.previousElementSibling, wrap.nextElementSibling]) {
    if (el instanceof HTMLElement && /table-page-(head|foot)-mirror/.test(el.className) && el.scrollLeft !== wrap.scrollLeft) {
      el.scrollLeft = wrap.scrollLeft;
    }
  }
}

/** Pixels a wheel event asks to move sideways, or 0 when it is a vertical scroll. */
function sidewaysDelta(event: WheelEvent, page: number): number {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page : 1;
  if (event.shiftKey && !event.deltaX) return event.deltaY * unit;
  return Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX * unit : 0;
}

export function useStickyTableHead(): [(el: HTMLElement | null) => void, HTMLElement | null] {
  const [wrap, setWrap] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!wrap) return;
    let frame = 0;
    let stale = true;
    let mirror: HTMLDivElement | null = null;
    let copy: HTMLTableElement | null = null;
    let footMirror: HTMLDivElement | null = null;
    let footCopy: HTMLTableElement | null = null;
    let footStale = true;
    let lastWrapWidth = -1;
    let lastScrollWidth = -1;
    let lastTableWidth = -1;
    let lastHeadHeight = -1;
    let lastFootHeight = -1;
    const resetPlacementCache = () => {
      lastWrapWidth = lastScrollWidth = lastTableWidth = lastHeadHeight = lastFootHeight = -1;
    };

    const source = () => {
      const table = wrap.querySelector("table");
      return table?.tHead ? { table, head: table.tHead, foot: table.tFoot } : null;
    };

    /** The element at the same position under `to` as `el` is under `from`. */
    const counterpart = (el: Element, from: Element, to: Element): Element | null => {
      const path: number[] = [];
      for (let node: Element | null = el; node && node !== from; node = node.parentElement) {
        path.unshift(Array.prototype.indexOf.call(node.parentElement?.children ?? [], node));
      }
      let node: Element | undefined = to;
      for (const i of path) node = node?.children[i];
      return node ?? null;
    };

    const replayClick = (event: MouseEvent) => {
      const src = source();
      if (!copy || !src || !(event.target instanceof Element)) return;
      event.preventDefault();
      event.stopPropagation();
      // `dispatchEvent` rather than `.click()`: the target may be an <svg> icon
      // inside a button. A dispatched click still toggles a checkbox.
      counterpart(event.target, copy, src.table)?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, view: window }),
      );
      stale = true;
      schedule();
    };

    // A column resize handle in the copy (ui/ColumnResizeHandle) hands the gesture to the real one: the
    // pointerdown is re-dispatched there, the real handle captures the pointer and receives the moves.
    const forwardResize = (event: PointerEvent | MouseEvent) => {
      const src = source();
      const handle = event.target instanceof Element ? event.target.closest('[role="separator"]') : null;
      if (!copy || !src || !handle) return;
      const real = counterpart(handle, copy, src.table);
      if (!real) return;
      event.preventDefault();
      event.stopPropagation();
      real.dispatchEvent(
        event instanceof PointerEvent
          ? new PointerEvent(event.type, event)
          : new MouseEvent(event.type, event),
      );
      stale = true;
      schedule();
    };

    const syncScroll = () => {
      if (mirror && mirror.scrollLeft !== wrap.scrollLeft) mirror.scrollLeft = wrap.scrollLeft;
      if (footMirror && footMirror.scrollLeft !== wrap.scrollLeft) footMirror.scrollLeft = wrap.scrollLeft;
    };

    // A sideways wheel or touchpad swipe, over the table or over a copy, pans the table from script, and
    // the copies move in the same task (see syncTableMirrors). A native sideways scroll of the wrapper
    // would move the rows a frame before its `scroll` event could move the head.
    const panWheel = (event: WheelEvent) => {
      if (!mirror && !footMirror) return;
      const dx = sidewaysDelta(event, wrap.clientWidth);
      if (!dx || event.ctrlKey) return;
      event.preventDefault();
      wrap.scrollLeft += dx;
      syncScroll();
    };

    const removeFootMirror = () => {
      footMirror?.remove();
      footMirror = null;
      footCopy = null;
      lastFootHeight = -1;
    };

    const removeMirror = () => {
      mirror?.remove();
      mirror = null;
      copy = null;
      removeFootMirror();
      resetPlacementCache();
    };

    const clone = (table: HTMLTableElement, head: HTMLTableSectionElement) => {
      if (!mirror) {
        mirror = document.createElement("div");
        mirror.className = "table-page-head-mirror";
        mirror.setAttribute("aria-hidden", "true");
        mirror.addEventListener("click", replayClick);
        mirror.addEventListener("pointerdown", forwardResize);
        mirror.addEventListener("wheel", panWheel, { passive: false });
        mirror.append(document.createElement("div"));
      }
      if (mirror.nextElementSibling !== wrap) wrap.before(mirror);
      copy = table.cloneNode(false) as HTMLTableElement;
      const headCopy = head.cloneNode(true) as HTMLTableSectionElement;
      for (const el of Array.from(headCopy.querySelectorAll("[id]"))) el.removeAttribute("id");
      for (const el of Array.from(headCopy.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [tabindex]"))) {
        el.tabIndex = -1;
      }
      // Cloning copies attributes, not live state such as a half-checked box.
      const inputs = head.querySelectorAll("input");
      headCopy.querySelectorAll("input").forEach((input, i) => {
        input.checked = inputs[i]?.checked ?? false;
        input.indeterminate = inputs[i]?.indeterminate ?? false;
      });
      copy.append(headCopy);
      mirror.firstElementChild!.replaceChildren(copy);
    };

    /** Lays the copy exactly over the real head: same size, same columns. */
    const place = (table: HTMLTableElement, head: HTMLTableSectionElement) => {
      if (!mirror || !copy) return;
      const height = head.offsetHeight;
      mirror.hidden = height === 0;
      if (!height) return;
      const track = mirror.firstElementChild as HTMLElement;
      // Measure the copy where it lies in the flow, not where it is stuck. Read
      // while the page is scrolled past the head (every infinite-scroll page
      // re-places it), a stuck copy's box is the sticky offset away from its
      // slot; `drift` below took that offset for a gap and pushed the table down
      // by it, leaving a blank band above the rows once scrolled back up.
      mirror.style.position = "static";
      const wrapBox = wrap.getBoundingClientRect();
      const tableBox = table.getBoundingClientRect();
      mirror.style.width = `${wrap.clientWidth}px`;
      mirror.style.height = `${height}px`;
      // Take no room: the wrapper keeps its place and the copy covers the head.
      const lead = head.getBoundingClientRect().top - wrapBox.top;
      mirror.style.marginLeft = "0px";
      mirror.style.marginTop = `${lead}px`;
      mirror.style.marginBottom = `${-(lead + height)}px`;
      const box = mirror.getBoundingClientRect();
      mirror.style.marginLeft = `${wrapBox.left + wrap.clientLeft - box.left}px`;
      // A flex or grid gap between the two would still push the wrapper down.
      const drift = head.getBoundingClientRect().top - box.top;
      if (Math.abs(drift) > 0.5) mirror.style.marginBottom = `${-(lead + height) - drift}px`;
      mirror.style.position = "";

      track.style.width = `${wrap.scrollWidth}px`;
      // Exactly as wide as its columns: a set width would be spread over them.
      copy.style.width = "max-content";
      copy.style.marginLeft = `${tableBox.left - wrapBox.left - wrap.clientLeft + wrap.scrollLeft}px`;
      syncScroll();
      const cells = Array.from(head.querySelectorAll("th, td")).map((c) => c.getBoundingClientRect());
      const copies = Array.from(copy.querySelectorAll<HTMLElement>("th, td"));
      copies.forEach((cell, i) => {
        cell.style.width = cell.style.minWidth = cell.style.maxWidth = `${cells[i]?.width ?? 0}px`;
      });
      // Collapsed outer borders can put the first cell a pixel or two in from
      // the table's edge; line the cells up rather than the tables.
      if (copies[0] && cells[0]) {
        const shift = cells[0].left - copies[0].getBoundingClientRect().left;
        copy.style.marginLeft = `${parseFloat(copy.style.marginLeft) + shift}px`;
      }
    };

    const cloneFoot = (table: HTMLTableElement, foot: HTMLTableSectionElement) => {
      if (!footMirror) {
        footMirror = document.createElement("div");
        footMirror.className = "table-page-foot-mirror";
        footMirror.setAttribute("aria-hidden", "true");
        footMirror.addEventListener("wheel", panWheel, { passive: false });
        footMirror.append(document.createElement("div"));
      }
      if (footMirror.previousElementSibling !== wrap) wrap.after(footMirror);
      footCopy = table.cloneNode(false) as HTMLTableElement;
      const clonedSection = foot.cloneNode(true) as HTMLTableSectionElement;
      for (const el of Array.from(clonedSection.querySelectorAll("[id]"))) el.removeAttribute("id");
      for (const el of Array.from(clonedSection.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [tabindex]"))) {
        el.tabIndex = -1;
      }
      footCopy.append(clonedSection);
      footMirror.firstElementChild!.replaceChildren(footCopy);
    };

    const placeFoot = (table: HTMLTableElement, foot: HTMLTableSectionElement) => {
      if (!footMirror || !footCopy) return;
      const height = foot.offsetHeight;
      footMirror.hidden = height === 0;
      if (!height) return;
      const track = footMirror.firstElementChild as HTMLElement;
      footMirror.style.position = "static";
      const wrapBox = wrap.getBoundingClientRect();
      const tableBox = table.getBoundingClientRect();
      footMirror.style.width = `${wrap.clientWidth}px`;
      footMirror.style.height = `${height}px`;
      // Overlap the real footer at rest so it takes zero extra vertical space, then sticks to bottom while scrolling.
      const tail = wrapBox.bottom - foot.getBoundingClientRect().bottom;
      footMirror.style.marginLeft = "0px";
      footMirror.style.marginTop = `${-(height + tail)}px`;
      footMirror.style.marginBottom = `${tail}px`;
      const box = footMirror.getBoundingClientRect();
      footMirror.style.marginLeft = `${wrapBox.left + wrap.clientLeft - box.left}px`;
      footMirror.style.position = "";

      track.style.width = `${wrap.scrollWidth}px`;
      footCopy.style.width = "max-content";
      footCopy.style.marginLeft = `${tableBox.left - wrapBox.left - wrap.clientLeft + wrap.scrollLeft}px`;
      syncScroll();
      const cells = Array.from(foot.querySelectorAll("th, td")).map((c) => c.getBoundingClientRect());
      const copies = Array.from(footCopy.querySelectorAll<HTMLElement>("th, td"));
      copies.forEach((cell, i) => {
        cell.style.width = cell.style.minWidth = cell.style.maxWidth = `${cells[i]?.width ?? 0}px`;
      });
      if (copies[0] && cells[0]) {
        const shift = cells[0].left - copies[0].getBoundingClientRect().left;
        footCopy.style.marginLeft = `${parseFloat(footCopy.style.marginLeft) + shift}px`;
      }
    };

    const update = () => {
      frame = 0;
      const src = source();
      if (!src || wrap.dataset.hscroll !== "true") {
        removeMirror();
        return;
      }
      const nextWrapWidth = wrap.clientWidth;
      const nextScrollWidth = wrap.scrollWidth;
      const nextTableWidth = src.table.offsetWidth;
      const nextHeadHeight = src.head.offsetHeight;
      const nextFootHeight = src.foot ? src.foot.offsetHeight : 0;
      const needsHeadClone = stale || !mirror || !copy;
      const needsFootClone = !!src.foot && (footStale || !footMirror || !footCopy);
      const geometryUnchanged =
        Math.abs(nextWrapWidth - lastWrapWidth) < 0.5 &&
        Math.abs(nextScrollWidth - lastScrollWidth) < 0.5 &&
        Math.abs(nextTableWidth - lastTableWidth) < 0.5 &&
        Math.abs(nextHeadHeight - lastHeadHeight) < 0.5 &&
        Math.abs(nextFootHeight - lastFootHeight) < 0.5;
      if (!needsHeadClone && !needsFootClone && geometryUnchanged) {
        return;
      }
      lastWrapWidth = nextWrapWidth;
      lastScrollWidth = nextScrollWidth;
      lastTableWidth = nextTableWidth;
      lastHeadHeight = nextHeadHeight;
      lastFootHeight = nextFootHeight;
      if (needsHeadClone) {
        clone(src.table, src.head);
        stale = false;
        watchHead(src.head);
      }
      place(src.table, src.head);
      if (src.foot) {
        if (needsFootClone) {
          cloneFoot(src.table, src.foot);
          footStale = false;
          watchFoot(src.foot);
        }
        placeFoot(src.table, src.foot);
      } else {
        removeFootMirror();
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    const measure = () => {
      // `scrollWidth` reports the content's width even while `overflow` is
      // `visible`, so this reads the same in both modes and cannot flip-flop.
      const wide = wrap.scrollWidth > wrap.clientWidth + 1;
      const mode = wide ? "true" : "false";
      if (wrap.dataset.hscroll !== mode) {
        wrap.dataset.hscroll = mode;
        resetPlacementCache();
      }
      schedule();
    };

    const watched = new Set<Element>();
    const ro = new ResizeObserver(measure);
    const watch = (els: Iterable<Element>) => {
      for (const el of els) {
        if (!watched.has(el)) {
          watched.add(el);
          ro.observe(el);
        }
      }
    };
    // Any change to the real head (a sort arrow, the select-all icon, the
    // language) is copied over. Column widths follow the rows, so each cell is
    // watched for size as well.
    const headMo = new MutationObserver(() => {
      stale = true;
      schedule();
    });
    const footMo = new MutationObserver(() => {
      footStale = true;
      schedule();
    });
    let watchedHead: HTMLTableSectionElement | null = null;
    let watchedFoot: HTMLTableSectionElement | null = null;
    const watchHead = (head: HTMLTableSectionElement) => {
      watch(head.querySelectorAll("th, td"));
      if (watchedHead === head) return;
      headMo.disconnect();
      headMo.observe(head, { subtree: true, childList: true, attributes: true, characterData: true });
      watchedHead = head;
    };
    const watchFoot = (foot: HTMLTableSectionElement) => {
      watch(foot.querySelectorAll("th, td"));
      if (watchedFoot === foot) return;
      footMo.disconnect();
      footMo.observe(foot, { subtree: true, childList: true, attributes: true, characterData: true });
      watchedFoot = foot;
    };
    watch([wrap, ...Array.from(wrap.children)]);
    // The table can remount (rows arriving after a load, a filter swapping the
    // table out); a new child is a new thing to watch.
    const mo = new MutationObserver(() => {
      watch(Array.from(wrap.children));
      stale = true;
      footStale = true;
      measure();
    });
    mo.observe(wrap, { childList: true });

    // A checkbox's `checked` changes without touching the DOM; recopy after any
    // interaction with the table that might have flipped the select-all box.
    const onInteract = () => {
      stale = true;
      footStale = true;
      schedule();
    };
    wrap.addEventListener("change", onInteract);

    measure();
    wrap.addEventListener("scroll", syncScroll, { passive: true });
    wrap.addEventListener("wheel", panWheel, { passive: false });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      wrap.removeEventListener("scroll", syncScroll);
      wrap.removeEventListener("wheel", panWheel);
      wrap.removeEventListener("change", onInteract);
      ro.disconnect();
      mo.disconnect();
      headMo.disconnect();
      footMo.disconnect();
      removeMirror();
      delete wrap.dataset.hscroll;
    };
  }, [wrap]);
  return [setWrap, wrap];
}
