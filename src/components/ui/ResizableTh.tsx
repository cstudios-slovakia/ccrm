import { useEffect, useLayoutEffect, useRef } from "react";
import type { ThHTMLAttributes } from "react";
import { useColumnWidths } from "../../hooks/useColumnWidths";
import { clampColumnWidth } from "../../utils/columnWidths";
import { ColumnResizeHandle } from "./ColumnResizeHandle";

interface Props extends ThHTMLAttributes<HTMLTableCellElement> {
  /** Which list's stored widths this header belongs to, e.g. "leads". */
  listKey: string;
  /** Column id within the list; also the key of the stored width. */
  colKey: string;
}

const setW = (el: HTMLElement, w: number | string) => {
  const v = typeof w === "number" ? `${w}px` : w;
  el.style.width = el.style.minWidth = el.style.maxWidth = v;
};

/**
 * A `<th>` whose right edge can be dragged. Until a width is stored the column
 * keeps its auto layout; the first drag stores the widths of its sibling
 * headers too (so nothing jumps) and switches the table to a fixed layout.
 * Cells then truncate (see `[data-col-resized]` in index.css).
 */
export function ResizableTh({ listKey, colKey, className, style, children, ...rest }: Props) {
  const ref = useRef<HTMLTableCellElement>(null);
  const { getWidth, setWidth, seedWidths, hasWidths } = useColumnWidths(listKey);
  const width = getWidth(colKey);

  // The handle needs a positioned cell. A sticky header (`.table-page-sticky-head th`) already is one, and
  // a `relative` class there would override its `position: sticky`: the head stops sticking and the sticky
  // head mirror covers it. So `relative` is set only on a cell that would otherwise be static.
  useLayoutEffect(() => {
    const th = ref.current;
    if (th && getComputedStyle(th).position === "static") th.style.position = "relative";
  }, []);

  useLayoutEffect(() => {
    const table = ref.current?.closest("table");
    if (!table) return;
    if (hasWidths) table.setAttribute("data-col-resized", "");
    else table.removeAttribute("data-col-resized");
  }, [hasWidths]);

  const start = () => {
    const th = ref.current;
    const row = th?.parentElement;
    if (!th || !row) return;
    const cells = Array.from(row.querySelectorAll<HTMLElement>("th[data-col-key]"));
    const seed: Record<string, number> = {};
    cells.forEach((el) => {
      if (el.dataset.colKey) seed[el.dataset.colKey] = el.offsetWidth;
    });
    // Fixed layout reads the widths from the first row, so apply them now.
    th.closest("table")?.setAttribute("data-col-resized", "");
    cells.forEach((el) => {
      if (!el.style.width && el.dataset.colKey) setW(el, clampColumnWidth(seed[el.dataset.colKey]));
    });
    seedWidths(seed);
  };

  // Double-click: fit the column to its widest content (header and every body / totals cell), like a
  // spreadsheet. Clearing the stored width alone did nothing visible: once one column was dragged, every
  // sibling has a stored width and the fixed layout hands the cleared column the leftover space.
  const autoFit = () => {
    const th = ref.current;
    const row = th?.parentElement as HTMLTableRowElement | null;
    const table = th?.closest("table");
    if (!th || !row || !table) return;
    start();
    // Match body cells by column position, not index: a header cell may span two columns. Cells that are
    // not displayed take no column: every leads row starts with a mobile-only cell (hidden on desktop),
    // and counting it measured the column to the left of the one double-clicked.
    const shown = (tr: HTMLTableRowElement) => Array.from(tr.cells).filter((c) => getComputedStyle(c).display !== "none");
    const startOf = (cells: HTMLTableCellElement[], cell: HTMLTableCellElement) => {
      let col = 0;
      for (const c of cells) {
        if (c === cell) return col;
        col += c.colSpan || 1;
      }
      return -1;
    };
    const col = startOf(shown(row), th);
    const bodyCells: HTMLElement[] = [];
    const footerCells: HTMLElement[] = [];
    table.querySelectorAll<HTMLTableRowElement>("tbody > tr, tfoot > tr").forEach((tr) => {
      const rowCells = shown(tr);
      const cell = rowCells.find((c) => startOf(rowCells, c) === col);
      if (cell && cell.colSpan === (th.colSpan || 1)) {
        if (tr.parentElement?.tagName === "TFOOT") footerCells.push(cell);
        else bodyCells.push(cell);
      }
    });
    // Sample at most ~60 body/footer cells (first 30 + top 30 longest textContent.length, deduplicated),
    // always keeping the header cell and any footer/totals rows.
    const sampleSet = new Set<HTMLElement>([th, ...footerCells]);
    const allSamples = bodyCells;
    for (let i = 0; i < Math.min(30, allSamples.length); i++) {
      sampleSet.add(allSamples[i]);
    }
    if (allSamples.length > 30) {
      const longest = allSamples
        .slice(30)
        .map((cell) => ({ cell, len: (cell.textContent ?? "").length }))
        .sort((a, b) => b.len - a.len)
        .slice(0, 30);
      for (const entry of longest) sampleSet.add(entry.cell);
    }
    const cells = Array.from(sampleSet);
    // A cell clips its content (overflow hidden, truncating spans), so its own scrollWidth lies. Measure
    // a copy of each sampled cell's content laid out at its natural width inside the cell (same fonts),
    // plus the cell's padding; the resize handle itself is left out.
    // Batched: insert all probes -> read all widths in one reflow -> remove all probes.
    const probes: Array<{ cell: HTMLElement; probe: HTMLDivElement }> = cells.map((cell) => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;width:max-content;white-space:nowrap;pointer-events:none";
      cell.childNodes.forEach((n) => {
        if (!(n instanceof Element && n.matches('[role="separator"]'))) probe.appendChild(n.cloneNode(true));
      });
      cell.appendChild(probe);
      return { cell, probe };
    });
    const natural = Math.max(
      ...probes.map(({ cell, probe }) => {
        const cs = getComputedStyle(cell);
        return probe.offsetWidth + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      })
    );
    for (const { probe } of probes) probe.remove();
    const fit = clampColumnWidth(natural + 2);
    setW(th, fit);
    setWidth(colKey, fit);
  };

  // A column added after the widths were stored (a new built-in, a custom field) has none, and the fixed
  // layout squeezed it into whatever was left, often a few pixels. Fit it to its content once instead.
  const fitted = useRef(false);
  useEffect(() => {
    if (!hasWidths || width !== undefined || fitted.current) return;
    fitted.current = true;
    autoFit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasWidths, width]);

  return (
    <th
      {...rest}
      ref={ref}
      data-col-key={colKey}
      className={className}
      style={width ? { ...style, width, minWidth: width, maxWidth: width } : style}
    >
      {children}
      <ColumnResizeHandle
        getWidth={() => ref.current?.offsetWidth ?? 0}
        onStart={start}
        onLive={(w) => ref.current && setW(ref.current, w)}
        onCommit={(w) => {
          if (ref.current) setW(ref.current, w);
          setWidth(colKey, w);
        }}
        onReset={autoFit}
      />
    </th>
  );
}
