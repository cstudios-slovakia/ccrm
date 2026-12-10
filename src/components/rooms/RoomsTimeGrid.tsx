// The schedule grid (canvas Page: day grid and week view). Columns are rooms of one day, or
// days of one room; rows are time steps from opening to closing. Bookings sit as blocks in the
// room colour, a line marks now, and a click or a drag over free steps starts a booking.
// Below 640px the time column stays put and the columns scroll sideways.
import React, { useEffect, useRef, useState } from "react";
import { liftAccent } from "../../utils/accentColor";
import { atLocalMinute, intervalsOverlap, isWeekend, startOfLocalDay, type RoomBookingRules } from "../../utils/roomBooking";
import type { RoomReservation } from "./types";
import { fmtRange, fmtTime, ms } from "./roomsData";
import { tint, type RoomsT } from "./roomVisuals";

export interface GridColumn {
  key: string;
  label: React.ReactNode;
  sub?: React.ReactNode;
  /** Local midnight of the column's day. */
  day: number;
  roomId: string;
  color: string;
  rules: RoomBookingRules;
  bookings: RoomReservation[];
  /** No new bookings here (inactive or unreachable room, closed day). */
  locked?: boolean;
  highlight?: boolean;
}

const ROW = "1.75rem";

export const RoomsTimeGrid: React.FC<{
  columns: GridColumn[];
  rules: RoomBookingRules;
  now: number;
  meId: string;
  t: RoomsT;
  canBook: boolean;
  onPick: (roomId: string, start: number, minutes: number) => void;
  onOpen: (r: RoomReservation) => void;
}> = ({ columns, rules: fallback, now, meId, t, canBook, onPick, onOpen }) => {
  // Rooms have their own hours and step: the grid spans the earliest opening to the latest closing.
  const rules = columns.length
    ? {
        openMinute: Math.min(...columns.map((c) => c.rules.openMinute)),
        closeMinute: Math.max(...columns.map((c) => c.rules.closeMinute)),
        stepMinutes: Math.min(...columns.map((c) => c.rules.stepMinutes)),
      }
    : fallback;
  const step = Math.max(5, rules.stepMinutes);
  const stepMs = step * 60000;
  const rowCount = Math.max(1, Math.ceil((rules.closeMinute - rules.openMinute) / step));
  const rows = Array.from({ length: rowCount }, (_, i) => rules.openMinute + i * step);
  const [drag, setDrag] = useState<{ col: number; from: number; to: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return;
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      const col = columns[d.col];
      if (!col) return;
      const a = Math.min(d.from, d.to);
      const b = Math.max(d.from, d.to);
      onPick(col.roomId, atLocalMinute(col.day, rules.openMinute + a * step), (b - a + 1) * step);
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, [drag !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const free = (col: GridColumn, i: number) => {
    const s = atLocalMinute(col.day, rules.openMinute + i * step);
    const slot = { start: s, end: s + stepMs };
    if (col.locked || !canBook || slot.end <= now) return false;
    if (!col.rules.allowWeekends && isWeekend(col.day)) return false;
    const minute = rules.openMinute + i * step;
    if (minute < col.rules.openMinute || minute + step > col.rules.closeMinute) return false;
    return !col.bookings.some((b) => intervalsOverlap({ start: ms(b.start), end: ms(b.end) }, slot));
  };

  const today = startOfLocalDay(now);
  const nowMinute = (now - today) / 60000;

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white" data-testid="rooms-grid">
      <div className="grid min-w-full" style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(9rem, 1fr))` }}>
        {/* Header row */}
        <div className="sticky left-0 z-20 border-b border-gray-200 bg-gray-50" />
        {columns.map((c) => (
          <div key={c.key} className={`flex min-w-0 flex-col gap-0.5 border-b border-l border-gray-200 px-2.5 py-2 ${c.highlight ? "bg-entity-subtle" : "bg-gray-50"}`}>
            <div className="min-w-0 truncate text-ui font-semibold text-gray-900">{c.label}</div>
            {c.sub && <div className="type-meta truncate font-normal text-gray-500">{c.sub}</div>}
          </div>
        ))}

        {/* Time column */}
        <div className="sticky left-0 z-10 bg-white">
          {rows.map((m) => (
            <div key={m} className="flex items-start justify-end border-b border-gray-100 pr-2 text-micro tabular-nums text-gray-500" style={{ height: ROW }}>
              {m % 60 === 0 ? fmtTime(atLocalMinute(today, m)) : ""}
            </div>
          ))}
        </div>

        {columns.map((c, ci) => {
          const open = atLocalMinute(c.day, rules.openMinute);
          const close = open + rowCount * stepMs;
          const blocks = c.bookings.filter((b) => ms(b.end) > open && ms(b.start) < close);
          return (
            <div key={c.key} className="relative border-l border-gray-200" style={{ height: `calc(${ROW} * ${rowCount})` }}>
              {rows.map((m, i) => {
                const ok = free(c, i);
                const inDrag = drag && drag.col === ci && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to);
                return (
                  <div
                    key={m}
                    role={ok ? "button" : undefined}
                    tabIndex={ok ? 0 : -1}
                    aria-label={ok ? `${t("Book", "Rezervovať", "Foglalás")} ${fmtTime(atLocalMinute(c.day, m))}` : undefined}
                    onPointerDown={(e) => {
                      if (!ok || e.button !== 0) return;
                      e.preventDefault();
                      setDrag({ col: ci, from: i, to: i });
                    }}
                    onPointerEnter={() => {
                      if (drag && drag.col === ci && ok) setDrag({ ...drag, to: i });
                    }}
                    onKeyDown={(e) => {
                      if (ok && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onPick(c.roomId, atLocalMinute(c.day, m), step);
                      }
                    }}
                    className={`border-b border-gray-100 ${ok ? "cursor-pointer hover:bg-entity-subtle" : c.locked ? "bg-gray-50" : ""} ${inDrag ? "bg-entity-subtle" : ""} ${
                      m % 60 === 0 ? "" : "border-dashed"
                    }`}
                    style={{ height: ROW }}
                  />
                );
              })}
              {blocks.map((b) => {
                const s = Math.max(ms(b.start), open);
                const e = Math.min(ms(b.end), close);
                const top = (s - open) / stepMs;
                const h = Math.max(0.6, (e - s) / stepMs);
                const mine = b.userId === meId && !b.readOnly;
                const accent = liftAccent(c.color);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onOpen(b)}
                    className="absolute inset-x-1 flex flex-col overflow-hidden rounded-md border-l-[3px] px-2 py-1 text-left shadow-xs transition-shadow hover:shadow-md"
                    style={{
                      top: `calc(${ROW} * ${top} + 1px)`,
                      height: `calc(${ROW} * ${h} - 2px)`,
                      borderLeftColor: accent,
                      backgroundColor: b.readOnly && b.source === "remote" ? "var(--color-gray-100)" : tint(c.color, mine ? 26 : 14),
                    }}
                    data-testid="rooms-grid-booking"
                  >
                    <span className="truncate text-caption font-semibold text-gray-900">{b.title || t("Booked", "Obsadené", "Foglalt")}</span>
                    {h >= 1.5 && (
                      <span className="truncate text-micro tabular-nums text-gray-600">
                        {fmtRange(ms(b.start), ms(b.end))} · {b.partnerName && b.userName !== b.partnerName ? `${b.userName} · ${b.partnerName}` : b.userName || b.partnerName}
                      </span>
                    )}
                  </button>
                );
              })}
              {c.day === today && nowMinute > rules.openMinute && nowMinute < rules.openMinute + rowCount * step && (
                <div className="pointer-events-none absolute inset-x-0 z-[5] h-0.5 bg-rose-600" style={{ top: `calc(${ROW} * ${(nowMinute - rules.openMinute) / step})` }}>
                  {ci === 0 && <span className="absolute -left-1 -top-1 size-2.5 rounded-full bg-rose-600" />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
