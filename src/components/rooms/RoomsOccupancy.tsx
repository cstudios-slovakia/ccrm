// Meeting-room occupancy in the header: a chip that shows what is on in one room right now
// (swipe or the arrows switch rooms), and a panel with every room — the meeting in progress,
// the rest of the day as a bar, the next booking and quick "book now" lengths up to the
// longest the room allows. Desktop: a popover under the chip. Phone: a full-screen sheet.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarPlus, ChevronLeft, ChevronRight, DoorOpen, LoaderCircle, WifiOff, X } from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { addLocalDays, atLocalMinute, startOfLocalDay, type RoomBookingRules } from "../../utils/roomBooking";
import { countFree, roomNow, type RoomNow } from "../../utils/roomOccupancy";
import type { Room, RoomReservation } from "./types";
import { fmtTime, ms, usePhone, useRoomsData } from "./roomsData";
import { ROOMS_ACCENT, RoomBadge, formatMinutes, roomsT, tint, type RoomsT } from "./roomVisuals";
import type { ReservationDialogInitial } from "./ReservationDialog";
import { AnchoredPopover } from "../shell/AnchoredPopover";

/** Fired after any booking change in this tab, so open occupancy views refresh at once. */
export const ROOMS_CHANGED_EVENT = "koperniq:rooms-changed";
export const notifyRoomsChanged = (): void => {
  window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
};

type Iv = RoomReservation & { start: string; end: string };
type B = { start: number; end: number; r: Iv };
export interface RoomStatus {
  room: Room;
  rules: RoomBookingRules;
  now: RoomNow<B>;
  day: B[];
  unreachable: boolean;
}

/** Today's bookings of every active room, refreshed every minute, on focus and after changes. */
export function useRoomsToday(enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  const day = startOfLocalDay(now);
  const { data, error, loading, reload } = useRoomsData(day, addLocalDays(day, 1), enabled);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    const refresh = () => {
      tick();
      if (document.visibilityState === "visible") void reload();
    };
    const id = window.setInterval(refresh, 60000);
    window.addEventListener(ROOMS_CHANGED_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(ROOMS_CHANGED_EVENT, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, reload]);

  const statuses: RoomStatus[] = useMemo(() => {
    if (!data) return [];
    return data.rooms
      .filter((room) => room.active)
      .map((room) => {
        const rules = (room as Room & { rules?: RoomBookingRules | null }).rules ?? data.settings;
        const dayB = data.reservations
          .filter((r) => r.roomId === room.id)
          .map((r) => ({ start: ms(r.start), end: ms(r.end), r }))
          .sort((a, b) => a.start - b.start);
        return { room, rules, now: roomNow(dayB, rules, room.maxMinutes, now), day: dayB, unreachable: room.external?.status === "unreachable" };
      });
  }, [data, now]);

  return { data, statuses, now, error, loading, reload };
}

const who = (r: RoomReservation, t: RoomsT): string => {
  const name = r.partnerName && r.userName !== r.partnerName ? `${r.userName} · ${r.partnerName}` : r.userName || r.partnerName || "";
  return r.title ? `${r.title}${name ? ` (${name})` : ""}` : t(`Booked · ${name}`, `Obsadené · ${name}`, `Foglalt · ${name}`);
};

export function statusLine(s: RoomStatus, t: RoomsT): { dot: string; text: string } {
  if (s.unreachable) return { dot: "bg-gray-400", text: t("Unavailable — the owner cannot be reached", "Nedostupná — vlastník neodpovedá", "Nem elérhető — a tulajdonos nem válaszol") };
  const n = s.now;
  if (n.state === "busy" && n.current)
    return { dot: "bg-rose-600", text: `${who(n.current.r, t)} · ${t("until", "do", "eddig:")} ${fmtTime(n.busyUntil ?? n.current.end)}` };
  if (n.state === "free") {
    const close = atLocalMinute(startOfLocalDay(n.startNow ?? Date.now()), s.rules.closeMinute);
    return {
      dot: "bg-emerald-600",
      text:
        n.freeUntil !== null && n.freeUntil < close
          ? t(`Free until ${fmtTime(n.freeUntil)}`, `Voľná do ${fmtTime(n.freeUntil)}`, `Szabad ${fmtTime(n.freeUntil)}-ig`)
          : t("Free for the rest of the day", "Voľná do konca dňa", "A nap hátralévő részében szabad"),
    };
  }
  return { dot: "bg-gray-300", text: t("Closed now", "Teraz sa nedá rezervovať", "Most nem foglalható") };
}

/** "R" anywhere outside a text field opens the booking dialog (canvas: the menu's shortcut badge). */
export function useRoomsShortcut(enabled: boolean, onBook: () => void): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "r" && e.key !== "R") return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest("[role=dialog],[contenteditable=true]"))) return;
      e.preventDefault();
      onBook();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, onBook]);
}

// ── Header chip ──────────────────────────────────────────────────────────────
const STORE_KEY = "koperniq.roomsChip.roomId";

export const RoomsHeaderWidget: React.FC<{
  lang: Language;
  onBook: (initial?: ReservationDialogInitial) => void;
  today?: ReturnType<typeof useRoomsToday>;
  display?: "icon" | "icon-label";
  surface?: "topbar" | "sidebar-expanded" | "sidebar-collapsed";
  sidebarHeightClass?: string;
}> = ({ lang, onBook, today, display = "icon-label", surface = "topbar", sidebarHeightClass = "h-10" }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const phone = usePhone();
  const ownToday = useRoomsToday(!today);
  const { data, statuses, now, loading, error, reload } = today ?? ownToday;
  const [open, setOpen] = useState(false);
  const [roomId, setRoomId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const index = Math.max(0, statuses.findIndex((s) => s.room.id === roomId));
  const current = statuses[index] ?? null;
  const shift = useCallback(
    (d: number) => {
      if (statuses.length < 2) return;
      const next = statuses[(index + d + statuses.length) % statuses.length]!;
      setRoomId(next.room.id);
      try {
        window.localStorage.setItem(STORE_KEY, next.room.id);
      } catch {
        /* private mode */
      }
    },
    [index, statuses],
  );

  useEffect(() => {
    if (!open || !phone) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [open, phone]);

  // Nothing to show: module off, no permission, or no rooms (the menu still offers setup).
  if (!data || !data.moduleEnabled || !data.caps.view || statuses.length === 0) return null;
  const line = current ? statusLine(current, t) : null;
  const free = countFree(statuses.map((s) => s.now));
  const book = (initial?: ReservationDialogInitial) => {
    setOpen(false);
    onBook(initial);
  };

  const isSidebar = surface === "sidebar-expanded" || surface === "sidebar-collapsed";
  const isCompactIcon = surface === "sidebar-collapsed" || (surface === "topbar" && display === "icon");

  return (
    <div ref={wrapRef} className={isSidebar ? "relative w-full min-w-0" : "relative min-w-0"} style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}>
      {isCompactIcon ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-testid="rooms-occupancy-chip"
          title={current && line ? `${current.room.name} — ${line.text}` : t("Meeting rooms now", "Zasadačky teraz", "Tárgyalók most")}
          className={`relative inline-flex shrink-0 items-center justify-center transition-colors cursor-pointer ${
            surface === "sidebar-collapsed"
              ? `w-full rounded-md text-gray-600 hover:bg-gray-100 ${sidebarHeightClass}`
              : "h-9 w-9 rounded-xl border border-gray-200 bg-white text-gray-700 shadow-2xs hover:bg-gray-50"
          }`}
        >
          <DoorOpen className="size-4.5 shrink-0" style={{ color: "#d9480f" }} />
          {line?.dot && (
            <span className={`absolute top-1.5 right-1.5 size-2 rounded-full ring-1 ring-white ${line.dot}`} />
          )}
        </button>
      ) : (
      <div
        className={`group flex min-w-0 items-center border bg-white shadow-2xs ${
          surface === "sidebar-expanded"
            ? `w-full rounded-md border-gray-200 ${sidebarHeightClass}`
            : "h-9 w-48 rounded-xl border-gray-200"
        }`}
        onTouchStart={(e) => {
          const p = e.touches[0];
          if (p) touch.current = { x: p.clientX, y: p.clientY };
        }}
        onTouchEnd={(e) => {
          const s = touch.current;
          const p = e.changedTouches[0];
          touch.current = null;
          if (!s || !p) return;
          const dx = p.clientX - s.x;
          if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(p.clientY - s.y)) shift(dx < 0 ? 1 : -1);
        }}
      >
        {statuses.length > 1 && (
          <button
            type="button"
            onClick={() => shift(-1)}
            aria-label={t("Previous room", "Predchádzajúca zasadačka", "Előző tárgyaló")}
            className="hidden h-full w-6 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700 sm:flex cursor-pointer"
          >
            <ChevronLeft className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-testid="rooms-occupancy-chip"
          title={current && line ? `${current.room.name} — ${line.text}` : undefined}
          className={`flex h-full min-w-0 flex-1 items-center gap-2 pr-2.5 text-left cursor-pointer ${statuses.length > 1 ? "pl-1.5 sm:pl-0" : "pl-1.5"}`}
        >
          {current && <RoomBadge icon={current.room.icon} color={current.room.color} size="sm" />}
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-caption font-semibold text-gray-900">{current?.room.name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-micro text-gray-500">
              <span className={`size-1.5 shrink-0 rounded-full ${line?.dot ?? ""}`} />
              <span className="truncate">{line?.text}</span>
            </span>
          </span>
          {statuses.length > 1 && (
            <span className="ml-auto flex shrink-0 gap-0.5 pl-1 sm:hidden" aria-hidden="true">
              {statuses.map((s, i) => (
                <span key={s.room.id} className={`size-1 rounded-full ${i === index ? "bg-gray-700" : "bg-gray-300"}`} />
              ))}
            </span>
          )}
        </button>
        {statuses.length > 1 && (
          <button
            type="button"
            onClick={() => shift(1)}
            aria-label={t("Next room", "Ďalšia zasadačka", "Következő tárgyaló")}
            className="hidden h-full w-6 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700 sm:flex cursor-pointer"
          >
            <ChevronRight className="size-3.5" />
          </button>
        )}
      </div>
      )}

      {open &&
        (phone ? (
          createPortal(
            <div className="fixed inset-0 z-[1000] flex flex-col bg-white" role="dialog" aria-modal="true" style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}>
              <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-3">
                <button type="button" onClick={() => setOpen(false)} aria-label={t("Close", "Zavrieť", "Bezárás")} className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100">
                  <X className="size-5" />
                </button>
                <h2 className="type-panel-title flex-1 text-gray-900">{t("Meeting rooms now", "Zasadačky teraz", "Tárgyalók most")}</h2>
                <span className="type-meta pr-1 font-normal text-gray-500">{t(`${free} of ${statuses.length} free`, `${free} z ${statuses.length} voľných`, `${statuses.length}-ből ${free} szabad`)}</span>
              </div>
              <OccupancyList statuses={statuses} now={now} t={t} onBook={book} canBook={data.caps.book} loading={loading} error={error} onRetry={() => void reload()} />
              <PanelFooter t={t} onSchedule={() => setOpen(false)} phone />
            </div>,
            document.body,
          )
        ) : (
          <AnchoredPopover
            open={open}
            anchorEl={wrapRef.current}
            onClose={() => setOpen(false)}
            placement={isSidebar ? "right-start" : "bottom-end"}
            ariaLabel={t("Meeting rooms now", "Zasadačky teraz", "Tárgyalók most")}
            className="flex max-h-[min(36rem,calc(100vh-6rem))] w-[26rem] flex-col overflow-hidden"
          >
            <div style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties} className="flex flex-col flex-1 min-h-0">
              <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3">
                <span className="type-card-title flex-1 text-gray-900">{t("Meeting rooms now", "Zasadačky teraz", "Tárgyalók most")}</span>
                <span className="type-meta font-normal text-gray-500">{t(`${free} of ${statuses.length} free`, `${free} z ${statuses.length} voľných`, `${statuses.length}-ből ${free} szabad`)}</span>
              </div>
              <OccupancyList statuses={statuses} now={now} t={t} onBook={book} canBook={data.caps.book} loading={loading} error={error} onRetry={() => void reload()} />
              <PanelFooter t={t} onSchedule={() => setOpen(false)} />
            </div>
          </AnchoredPopover>
        ))}
    </div>
  );
};

const PanelFooter: React.FC<{ t: RoomsT; onSchedule: () => void; phone?: boolean }> = ({ t, onSchedule, phone }) => (
  <div className={`flex items-center border-t border-gray-200 bg-gray-50 ${phone ? "px-4 py-3" : "px-4 py-2.5"}`}>
    <a href="#rooms" onClick={onSchedule} className="text-ui font-semibold text-entity-text hover:underline">
      {t("Room schedule", "Rozvrh zasadačiek", "Tárgyalók beosztása")}
    </a>
  </div>
);

/** Every room: status, the day as a bar, the next booking and quick lengths to book now. */
export const OccupancyList: React.FC<{
  statuses: RoomStatus[];
  now: number;
  t: RoomsT;
  onBook: (initial: ReservationDialogInitial) => void;
  /** False hides each room's book button (the user may view rooms but not book). */
  canBook?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}> = ({ statuses, now, t, onBook, canBook = true, loading, error, onRetry }) => (
  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" aria-busy={loading}>
    {error && (
      <div className="flex items-center gap-2 border-b border-gray-100 bg-amber-50 px-4 py-2 text-caption text-amber-700">
        <span className="flex-1">{t("Could not refresh the schedule.", "Rozvrh sa nepodarilo obnoviť.", "A beosztást nem sikerült frissíteni.")}</span>
        {onRetry && (
          <button type="button" className="font-semibold underline" onClick={onRetry}>
            {t("Try again", "Skúsiť znova", "Újra")}
          </button>
        )}
      </div>
    )}
    {statuses.map((s) => (
      <OccupancyRow key={s.room.id} s={s} now={now} t={t} onBook={onBook} canBook={canBook} />
    ))}
    {loading && statuses.length === 0 && (
      <div className="flex items-center justify-center gap-2 p-6 text-gray-500">
        <LoaderCircle className="size-4 animate-spin" />
      </div>
    )}
  </div>
);

const OccupancyRow: React.FC<{ s: RoomStatus; now: number; t: RoomsT; onBook: (initial: ReservationDialogInitial) => void; canBook: boolean }> = ({ s, now, t, onBook, canBook }) => {
  const { room, rules, day } = s;
  const n = s.now;
  const line = statusLine(s, t);
  const dayStart = startOfLocalDay(now);
  const open = atLocalMinute(dayStart, rules.openMinute);
  const close = atLocalMinute(dayStart, rules.closeMinute);
  const span = Math.max(1, close - open);
  const pct = (v: number) => `${(Math.min(Math.max(v, open), close) - open) / span * 100}%`;
  const quick =
    n.state === "free" && !s.unreachable && n.startNow !== null
      ? Array.from(new Set([30, 60, n.bookableMinutes].filter((m) => m > 0 && m <= n.bookableMinutes && m % Math.max(1, rules.stepMinutes) === 0))).sort((a, b) => a - b)
      : [];
  const laterStart = n.state === "busy" && n.busyUntil !== null && n.busyUntil < close ? n.busyUntil : null;

  return (
    <div className="flex flex-col gap-2 border-b border-gray-100 px-4 py-3 last:border-b-0" data-testid="rooms-occupancy-row">
      <div className="flex items-start gap-2.5">
        <RoomBadge icon={room.icon} color={room.color} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-ui font-semibold text-gray-900">{room.name}</span>
            {room.external && (
              <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-gray-200 bg-gray-100 px-1.5 text-micro font-semibold text-gray-600">
                {s.unreachable && <WifiOff className="size-3" />}
                {room.external.ownerTitle}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-start gap-1.5 text-caption text-gray-600">
            <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${line.dot}`} />
            <span className="min-w-0">{line.text}</span>
          </span>
          {n.next && (
            <span className="type-meta truncate font-normal text-gray-500">
              {t("Next", "Ďalej", "Következő")} {fmtTime(n.next.start)} · {who(n.next.r, t)}
            </span>
          )}
        </div>
        {canBook && !s.unreachable && (
          <button
            type="button"
            onClick={() => onBook({ roomId: room.id })}
            aria-label={t(`Book ${room.name}`, `Rezervovať ${room.name}`, `${room.name} foglalása`)}
            title={t("Book this room", "Rezervovať túto zasadačku", "Tárgyaló foglalása")}
            data-testid="rooms-occupancy-book"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 shadow-xs transition-colors hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
          >
            <CalendarPlus className="size-4" />
          </button>
        )}
      </div>
      {/* The day from opening to closing: bookings as blocks, now as a line. */}
      <div className="relative h-2 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        {day.map((b) => (
          <span key={b.r.id} className="absolute inset-y-0" style={{ left: pct(b.start), right: `calc(100% - ${pct(b.end)})`, backgroundColor: tint(room.color, 70) }} />
        ))}
        {now > open && now < close && <span className="absolute inset-y-0 w-0.5 bg-gray-900" style={{ left: pct(now) }} />}
      </div>
      <div className="flex justify-between text-micro tabular-nums text-gray-400" aria-hidden="true">
        <span>{fmtTime(open)}</span>
        <span>{fmtTime(close)}</span>
      </div>
      {!s.unreachable && (quick.length > 0 || laterStart !== null || n.state === "closed") && (
        <div className="flex flex-wrap items-center gap-1.5">
          {quick.length > 0 && <span className="type-meta pr-0.5 font-normal text-gray-500">{t("Book now for", "Rezervovať teraz na", "Foglalás most")}</span>}
          {quick.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onBook({ roomId: room.id, start: n.startNow!, durationMinutes: m })}
              className="h-7 rounded-md border border-gray-200 bg-white px-2 text-caption font-semibold text-gray-700 shadow-xs hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
            >
              {m === n.bookableMinutes && quick.length > 1 ? `${formatMinutes(m)} (max.)` : formatMinutes(m)}
            </button>
          ))}
          {laterStart !== null && (
            <button
              type="button"
              onClick={() => onBook({ roomId: room.id, start: laterStart })}
              className="h-7 rounded-md border border-gray-200 bg-white px-2 text-caption font-semibold text-gray-700 shadow-xs hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
            >
              {t(`Book from ${fmtTime(laterStart)}`, `Rezervovať od ${fmtTime(laterStart)}`, `Foglalás ${fmtTime(laterStart)}-tól`)}
            </button>
          )}
          {n.state === "closed" && (
            <button
              type="button"
              onClick={() => onBook({ roomId: room.id })}
              className="h-7 rounded-md border border-gray-200 bg-white px-2 text-caption font-semibold text-gray-700 shadow-xs hover:border-gray-300"
            >
              {t("Book another time", "Rezervovať iný termín", "Másik időpont foglalása")}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** The "Meeting rooms" group of the header Meetings menu: book, schedule, "x of y free now". */
export const RoomsMenuGroup: React.FC<{
  lang: Language;
  itemClass: string;
  labelClass: string;
  onBook: () => void;
  onDone: () => void;
  today?: ReturnType<typeof useRoomsToday>;
}> = ({ lang, itemClass, labelClass, onBook, onDone, today }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const ownToday = useRoomsToday(!today);
  const { data, statuses } = today ?? ownToday;
  if (data && (!data.moduleEnabled || !data.caps.view)) return null;
  const free = countFree(statuses.map((s) => s.now));
  return (
    <>
      <div className={labelClass}>{t("Meeting rooms", "Zasadačky", "Tárgyalók")}</div>
      {(!data || data.caps.book) && (
        <button type="button" className={itemClass} onClick={onBook} data-testid="rooms-menu-book">
          <DoorOpen className="h-4 w-4 shrink-0 text-gray-500" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{t("Book a room", "Rezervácia zasadačky", "Tárgyaló foglalása")}</span>
            {data && statuses.length > 0 && (
              <span className="type-meta font-normal text-gray-500">
                {t(`${free} of ${statuses.length} free now`, `${free} z ${statuses.length} voľných teraz`, `${statuses.length}-ből ${free} szabad most`)}
              </span>
            )}
          </span>
          <kbd className="rounded border border-gray-200 bg-gray-50 px-1.5 text-micro font-semibold text-gray-500">R</kbd>
        </button>
      )}
      <a href="#rooms" className={itemClass} onClick={onDone}>
        <CalendarPlus className="h-4 w-4 shrink-0 text-gray-500" />
        <span>{t("Room schedule", "Rozvrh zasadačiek", "Tárgyalók beosztása")}</span>
      </a>
    </>
  );
};

/** The rooms card of the phone "quick options" sheet. */
export const RoomsMobileCard: React.FC<{
  lang: Language;
  onBook: () => void;
  onDone: () => void;
  today?: ReturnType<typeof useRoomsToday>;
}> = ({ lang, onBook, onDone, today }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const ownToday = useRoomsToday(!today);
  const { data, statuses } = today ?? ownToday;
  if (data && (!data.moduleEnabled || !data.caps.view)) return null;
  const free = countFree(statuses.map((s) => s.now));
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/90 bg-slate-50/90 p-3.5 shadow-2xs" style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}>
      <div className="flex items-center gap-2">
        <span className="rounded-lg bg-entity-subtle p-1.5 text-entity-text">
          <DoorOpen className="h-3.5 w-3.5" />
        </span>
        <span className="flex-1 text-ui font-bold text-slate-800">{t("Meeting rooms", "Zasadačky", "Tárgyalók")}</span>
        {data && statuses.length > 0 && (
          <span className="type-meta font-normal text-gray-500">{t(`${free} of ${statuses.length} free now`, `${free} z ${statuses.length} voľných teraz`, `${statuses.length}-ből ${free} szabad most`)}</span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(!data || data.caps.book) && (
          <button type="button" onClick={onBook} className="flex items-center justify-center gap-1.5 rounded-xl bg-entity-solid px-3 py-2.5 text-ui font-bold text-white">
            <CalendarPlus className="h-4 w-4" />
            {t("Book", "Rezervovať", "Foglalás")}
          </button>
        )}
        <a href="#rooms" onClick={onDone} className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-ui font-bold text-slate-700">
          {t("Schedule", "Rozvrh", "Beosztás")}
        </a>
      </div>
    </div>
  );
};
