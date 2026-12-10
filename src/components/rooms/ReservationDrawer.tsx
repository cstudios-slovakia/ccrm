// A booking's detail (canvas Lists: detail drawer): room, time, organiser, the series row
// ("Každý pondelok do … · 1. zo 17"), attendees, the linked meeting and the note. The author,
// or someone with rooms.others, may edit or cancel; a series asks which part first.
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarClock, Clock, LoaderCircle, Pencil, Repeat, StickyNote, Trash2, User, Users, X } from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { parseLocalDate, type RecurrenceRule, type SeriesScope } from "../../utils/roomBooking";
import { RoomsApiError, roomsApi } from "./roomsApi";
import type { Room, RoomReservation } from "./types";
import { fmtDate, fmtDayLabel, fmtRange, fmtWeekday, ms, showToast } from "./roomsData";
import { ROOMS_ACCENT, RoomBadge, roomsErrorText, roomsT, type RoomsT } from "./roomVisuals";
import { SeriesScopePicker } from "./SeriesScopePicker";
import { notifyRoomsChanged } from "./RoomsOccupancy";
import { openRoomBooking } from "./RoomsDialogHost";

export function describeRecurrence(rule: RecurrenceRule | null, firstStart: number, lang: Language, t: RoomsT): string {
  if (!rule) return "";
  const wd = (rule.weekdays?.length ? rule.weekdays : [((new Date(firstStart).getDay() + 6) % 7) + 1])
    .map((d) => fmtWeekday(new Date(2026, 0, 4 + d).getTime(), lang, "long"))
    .join(", ");
  const head =
    rule.freq === "daily"
      ? t("Every working day", "Každý pracovný deň", "Minden munkanap")
      : rule.freq === "weekly"
        ? t(`Every ${wd}`, `Každý ${wd}`, `Minden ${wd}`)
        : rule.freq === "biweekly"
          ? t(`Every other ${wd}`, `Každý druhý ${wd}`, `Minden második ${wd}`)
          : t("Every month", "Každý mesiac", "Minden hónapban");
  const until = rule.until ? parseLocalDate(rule.until) : null;
  if (until) return `${head} ${t("until", "do", "eddig:")} ${fmtDate(until, lang)}`;
  if (rule.count) return `${head} · ${t(`${rule.count} times`, `${rule.count}×`, `${rule.count} alkalom`)}`;
  return head;
}

export const ReservationDrawer: React.FC<{
  reservation: RoomReservation;
  room: Room | null;
  lang: Language;
  meId: string;
  canManageOthers: boolean;
  peopleById: Map<string, string>;
  onClose: () => void;
  /** Show the whole series in the list. */
  onShowSeries?: (seriesId: string) => void;
  onCancelled?: (ids: string[]) => void;
}> = ({ reservation: r, room, lang, meId, canManageOthers, peopleById, onClose, onShowSeries, onCancelled }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const [scopeFor, setScopeFor] = useState<null | "cancel">(null);
  const [scope, setScope] = useState<SeriesScope>("one");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = ms(r.start);
  const end = ms(r.end);
  const ended = end <= Date.now();
  const canEdit = !r.readOnly && (r.userId === meId || canManageOthers) && !ended;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const cancel = async (s: SeriesScope) => {
    setBusy(true);
    setError(null);
    try {
      const { ids } = await roomsApi.cancel(r.id, s);
      notifyRoomsChanged();
      onCancelled?.(ids);
      showToast(
        ids.length > 1
          ? t(`${ids.length} bookings cancelled`, `Zrušených ${ids.length} rezervácií`, `${ids.length} foglalás lemondva`)
          : t("Booking cancelled", "Rezervácia zrušená", "Foglalás lemondva"),
      );
      onClose();
    } catch (err) {
      setError(roomsErrorText(err instanceof RoomsApiError ? err.code : "request_failed", t));
    } finally {
      setBusy(false);
    }
  };

  const organiser = r.partnerName && r.userName !== r.partnerName ? `${r.userName} · ${r.partnerName}` : r.userName || r.partnerName || "";
  const attendees = r.attendeeIds.map((id) => peopleById.get(id) ?? id);
  const btn = "inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-ui font-semibold shadow-xs transition-colors disabled:opacity-45";

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex justify-end bg-gray-900/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()} style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}>
      <aside role="dialog" aria-modal="true" aria-label={r.title || t("Booking", "Rezervácia", "Foglalás")} className="flex h-full w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-2xl animate-in slide-in-from-right duration-200" data-testid="reservation-drawer">
        <div className="flex items-start gap-3 border-b border-gray-200 px-5 py-4">
          {room && <RoomBadge icon={room.icon} color={room.color} size="lg" />}
          <div className="min-w-0 flex-1">
            <h2 className="type-panel-title break-words text-gray-900">{r.title || t("Booked", "Obsadené", "Foglalt")}</h2>
            <p className="type-meta font-normal text-gray-500">{room?.name}{room?.external ? ` · ${room.external.ownerTitle}` : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("Close", "Zavrieť", "Bezárás")} className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100">
            <X className="size-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {scopeFor ? (
            <SeriesScopePicker
              t={t}
              value={scope}
              date={fmtDate(start, lang)}
              onChange={setScope}
              question={t("Which bookings do you want to cancel?", "Ktoré rezervácie chcete zrušiť?", "Mely foglalásokat szeretné lemondani?")}
            />
          ) : (
            <dl className="flex flex-col gap-3.5">
              <Row icon={<CalendarClock className="size-4" />} label={t("When", "Kedy", "Mikor")}>
                <span className="tabular-nums">{fmtDayLabel(start, lang)} · {fmtRange(start, end)}</span>
              </Row>
              {r.seriesId && (
                <Row icon={<Repeat className="size-4" />} label={t("Repeats", "Opakuje sa", "Ismétlődik")}>
                  <span>
                    {describeRecurrence(r.recurrence, start, lang, t)}
                    {r.seriesIndex && r.seriesCount ? ` · ${t(`${r.seriesIndex} of ${r.seriesCount}`, `${r.seriesIndex}. z ${r.seriesCount}`, `${r.seriesIndex}. / ${r.seriesCount}`)}` : ""}
                  </span>
                  {onShowSeries && (
                    <button type="button" onClick={() => onShowSeries(r.seriesId!)} className="ml-2 text-ui font-semibold text-entity-text hover:underline">
                      {t("Whole series", "Celá séria", "Teljes sorozat")}
                    </button>
                  )}
                </Row>
              )}
              <Row icon={<User className="size-4" />} label={t("Booked by", "Rezervoval/a", "Foglaló")}>
                {organiser}
                {r.userId === meId ? ` (${t("you", "vy", "Ön")})` : ""}
              </Row>
              {attendees.length > 0 && (
                <Row icon={<Users className="size-4" />} label={t("Attendees", "Účastníci", "Résztvevők")}>
                  <span className="flex flex-wrap gap-1">
                    {attendees.map((a) => (
                      <span key={a} className="inline-flex h-6 items-center rounded-full border border-gray-200 bg-gray-50 px-2 text-caption text-gray-700">
                        {a}
                      </span>
                    ))}
                  </span>
                </Row>
              )}
              {r.meetingId && (
                <Row icon={<Clock className="size-4" />} label={t("Meeting", "Stretnutie", "Megbeszélés")}>
                  <a href={`#meetings/${r.meetingId}`} onClick={onClose} className="font-semibold text-entity-text hover:underline">
                    {r.meetingTitle || t("Open meeting", "Otvoriť stretnutie", "Megbeszélés megnyitása")}
                  </a>
                </Row>
              )}
              {r.note && (
                <Row icon={<StickyNote className="size-4" />} label={t("Note", "Poznámka", "Megjegyzés")}>
                  <span className="whitespace-pre-wrap">{r.note}</span>
                </Row>
              )}
            </dl>
          )}
          {confirming && !scopeFor && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-caption text-rose-700" role="alert">
              {t("Cancel this booking? The room becomes free for others.", "Zrušiť túto rezerváciu? Zasadačka sa uvoľní pre ostatných.", "Lemondja ezt a foglalást? A tárgyaló felszabadul mások számára.")}
            </div>
          )}
          {error && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-caption text-rose-700" role="alert">
              {error}
            </div>
          )}
        </div>

        {canEdit && (
          <div className="flex items-center gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
            {scopeFor || confirming ? (
              <>
                <button type="button" className={`${btn} border border-gray-200 bg-white text-gray-700`} onClick={() => { setScopeFor(null); setConfirming(false); }}>
                  {t("Back", "Späť", "Vissza")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={`${btn} ml-auto bg-rose-600 text-white hover:bg-rose-700`}
                  onClick={() => void cancel(scopeFor ? scope : "one")}
                  data-testid="reservation-cancel-confirm"
                >
                  {busy && <LoaderCircle className="size-4 animate-spin" />}
                  {t("Cancel booking", "Zrušiť rezerváciu", "Foglalás lemondása")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`${btn} border border-gray-200 bg-white text-rose-700 hover:border-rose-200`}
                  onClick={() => (r.seriesId ? setScopeFor("cancel") : setConfirming(true))}
                  data-testid="reservation-cancel"
                >
                  <Trash2 className="size-4" />
                  {t("Cancel", "Zrušiť", "Lemondás")}
                </button>
                <button
                  type="button"
                  className={`${btn} ml-auto bg-entity-solid text-white hover:bg-entity-solid-hover`}
                  onClick={() => {
                    onClose();
                    openRoomBooking(undefined, r);
                  }}
                >
                  <Pencil className="size-4" />
                  {t("Edit", "Upraviť", "Szerkesztés")}
                </button>
              </>
            )}
          </div>
        )}
      </aside>
    </div>,
    document.body,
  );
};

const Row: React.FC<{ icon: React.ReactNode; label: string; children: React.ReactNode }> = ({ icon, label, children }) => (
  <div className="flex gap-3">
    <span className="mt-0.5 text-gray-400">{icon}</span>
    <div className="min-w-0 flex-1">
      <dt className="type-overline text-gray-500">{label}</dt>
      <dd className="type-body flex flex-wrap items-baseline text-gray-900">{children}</dd>
    </div>
  </div>
);
