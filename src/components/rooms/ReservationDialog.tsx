// "Rezervácia zasadačky" — the booking dialog (canvases ReservationModal, ModalStates, Extras,
// Mobile). Desktop: form on the left, week strip + day timeline on the right. Phone: one
// full-screen column with free start times as chips. The server has the last word: a 409 shows
// the "taken meanwhile" alternatives, or for a series the colliding dates with skip / go back.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
  LoaderCircle,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import {
  addLocalDays,
  atLocalMinute,
  dayStartTimes,
  durationOptions,
  findConflict,
  floorToStep,
  intervalsOverlap,
  isWeekend,
  isoWeekday,
  localDayDiff,
  localMinuteOfDay,
  nextFreeStart,
  startOfLocalDay,
  validateBooking,
  type BookingInterval,
  type SeriesScope,
} from "../../utils/roomBooking";
import { RoomsApiError, roomsApi } from "./roomsApi";
import type { Room, RoomConflict, RoomReservation } from "./types";
import { DayTimeline } from "./DayTimeline";
import { MonthPicker } from "./MonthPicker";
import {
  NO_REPEAT,
  ReservationExtras,
  ruleOf,
  type MeetingOption,
  type PersonOption,
  type RepeatState,
} from "./ReservationExtras";
import { notifyRoomsChanged } from "./RoomsOccupancy";
import { RadioRow, SeriesScopePicker } from "./SeriesScopePicker";
import { ROOM_INPUT_CLS } from "./RoomEditorDrawer";
import {
  fmtDate,
  fmtDayLabel,
  fmtMonth,
  fmtRange,
  fmtRelativeDay,
  fmtTime,
  fmtWeekday,
  initials,
  ms,
  showToast,
  usePhone,
  useRoomsData,
} from "./roomsData";
import { ROOMS_ACCENT, RoomBadge, formatMinutes, maxLabel, plural, roomsErrorText, roomsT } from "./roomVisuals";

export interface ReservationDialogInitial {
  roomId?: string;
  start?: number;
  /** Local midnight of a preferred day: the first free start that day (or later) is chosen. */
  day?: number;
  durationMinutes?: number;
  title?: string;
  meetingId?: string | null;
  attendeeIds?: string[];
}

export interface ReservationDialogProps {
  lang: Language;
  onClose: () => void;
  /** Called with what the server stored. */
  onSaved?: (reservations: RoomReservation[]) => void;
  initial?: ReservationDialogInitial;
  /** Edit an existing booking instead of creating one. */
  editing?: RoomReservation | null;
  people: PersonOption[];
  meetings?: MeetingOption[];
}

type Phase =
  | { kind: "form" }
  | { kind: "taken"; blocking: RoomConflict | null }
  | { kind: "series"; conflicts: RoomConflict[]; total: number; choice: "skip" | "back" }
  | { kind: "scope"; scope: SeriesScope };

const btnBase = "inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-ui font-semibold shadow-xs transition-colors";
const btnPrimary = `${btnBase} bg-entity-solid text-white hover:bg-entity-solid-hover disabled:cursor-not-allowed disabled:opacity-45`;
const btnSecondary = `${btnBase} border border-gray-200 bg-white text-gray-700 hover:border-gray-300`;
const iconBtn = "inline-flex size-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 shadow-xs hover:border-gray-300";

const chip = (on: boolean) =>
  `h-8 rounded-md border px-2.5 text-ui font-semibold shadow-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
    on ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
  }`;

export const ReservationDialog: React.FC<ReservationDialogProps> = ({
  lang,
  onClose,
  onSaved,
  initial,
  editing,
  people,
  meetings = [],
}) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const phone = usePhone();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  const firstStart = editing ? ms(editing.start) : initial?.start;
  const [day, setDay] = useState(() => startOfLocalDay(firstStart ?? initial?.day ?? now));
  const [windowMonth, setWindowMonth] = useState(() => {
    const d = new Date(firstStart ?? now);
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  });
  const fromMs = Math.min(addLocalDays(windowMonth, -7), addLocalDays(day, -7));
  const toMs = Math.max(addLocalDays(windowMonth, 45), addLocalDays(day, 8));
  const { data, error, reload, loading } = useRoomsData(fromMs, toMs);
  // The form mounts once the first load is in; focus the name then (not on phones: no keyboard jump).
  const loaded = !!data;
  useEffect(() => {
    if (loaded && !phone) titleRef.current?.focus();
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const [title, setTitle] = useState(editing?.title ?? initial?.title ?? "");
  const [note, setNote] = useState(editing?.note ?? "");
  const [roomId, setRoomId] = useState<string>(editing?.roomId ?? initial?.roomId ?? "");
  const [duration, setDuration] = useState<number>(() =>
    editing ? Math.round((ms(editing.end) - ms(editing.start)) / 60000) : initial?.durationMinutes ?? 60,
  );
  const [start, setStart] = useState<number | null>(firstStart ?? null);
  const [repeat, setRepeat] = useState<RepeatState>(NO_REPEAT);
  const [attendeeIds, setAttendeeIds] = useState<string[]>(editing?.attendeeIds ?? initial?.attendeeIds ?? []);
  const [meetingId, setMeetingId] = useState<string | null>(editing?.meetingId ?? initial?.meetingId ?? null);
  const [moreOpen, setMoreOpen] = useState(
    Boolean(editing?.attendeeIds?.length || editing?.meetingId || editing?.note || initial?.attendeeIds?.length || initial?.meetingId),
  );
  const [monthOpen, setMonthOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<{ code: string; data: Record<string, unknown> } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (monthOpen) setMonthOpen(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [monthOpen, onClose]);
  useEffect(() => {
    if (!monthOpen) return;
    const onDown = (e: MouseEvent) => {
      if (monthRef.current && !monthRef.current.contains(e.target as Node)) setMonthOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [monthOpen]);

  const rooms: Room[] = useMemo(
    () => (data?.rooms ?? []).filter((r) => r.active || r.id === editing?.roomId),
    [data?.rooms, editing?.roomId],
  );
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0] ?? null;
  // Each room is booked under its own rules (an external room under its host's); the rest follow the company's.
  const rulesOf = (r: Room | null | undefined) => (data ? r?.rules ?? data.settings : undefined);
  const rules = rulesOf(room);

  // First load: pick the room, a bookable day and a free start.
  const seeded = useRef(false);
  useEffect(() => {
    if (!data || seeded.current) return;
    seeded.current = true;
    const r = rooms.find((x) => x.id === roomId) ?? rooms[0];
    if (!r) return;
    setRoomId(r.id);
    const seedRules = rulesOf(r)!;
    const opts = durationOptions(r.maxMinutes, seedRules);
    const dur = opts.includes(duration) ? duration : opts.filter((m) => m <= duration).pop() ?? opts[0] ?? seedRules.stepMinutes;
    setDuration(dur);
    // Opened from a meeting: bring its team along.
    if (initial?.meetingId && !initial.attendeeIds) {
      const m = meetings.find((x) => x.id === initial.meetingId);
      if (m) pickMeeting(m);
    }
    if (start !== null) return;
    const firstDay = Math.max(startOfLocalDay(now), initial?.day ? startOfLocalDay(initial.day) : 0);
    let d = firstDay;
    for (let i = 0; i < 14; i++) {
      const candidate = addLocalDays(firstDay, i);
      if (!seedRules.allowWeekends && isWeekend(candidate)) continue;
      const busy = data.reservations.filter((b) => b.roomId === r.id).map((b) => ({ start: ms(b.start), end: ms(b.end) }));
      const free = nextFreeStart(atLocalMinute(candidate, seedRules.openMinute), dur, busy, seedRules, now);
      if (free !== null) {
        d = candidate;
        setDay(d);
        setStart(free);
        return;
      }
    }
    setDay(d);
    setStart(atLocalMinute(d, seedRules.openMinute));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const durations = room && rules ? durationOptions(room.maxMinutes, rules) : [];
  const effectiveDuration =
    durations.length === 0 || durations.includes(duration) || editing ? duration : durations.filter((m) => m <= duration).pop() ?? durations[0]!;

  // Keep the chosen time of day when the day changes; clamp it inside the bookable hours.
  const startMs = (() => {
    if (!rules) return start ?? now;
    const base = start ?? atLocalMinute(day, rules.openMinute);
    const minute = localMinuteOfDay(base);
    const latest = rules.closeMinute - effectiveDuration;
    const clamped = Math.max(rules.openMinute, Math.min(minute, Math.max(rules.openMinute, latest)));
    return atLocalMinute(day, clamped);
  })();
  const endMs = startMs + effectiveDuration * 60000;
  const interval: BookingInterval = { start: startMs, end: endMs };

  const roomBookings = useMemo(
    () => (data?.reservations ?? []).filter((b) => b.roomId === room?.id),
    [data?.reservations, room?.id],
  );
  const busyIntervals = useMemo(
    () => roomBookings.filter((b) => b.id !== editing?.id).map((b) => ({ start: ms(b.start), end: ms(b.end), id: b.id, roomId: b.roomId })),
    [roomBookings, editing?.id],
  );
  const dayBookings = roomBookings.filter((b) => intervalsOverlap({ start: ms(b.start), end: ms(b.end) }, { start: day, end: addLocalDays(day, 1) }));
  const conflict = room ? findConflict(busyIntervals, room.id, interval, editing ? [editing.id] : []) : null;
  const conflictRow = conflict ? roomBookings.find((b) => b.id === conflict.id) ?? null : null;
  const ruleError =
    room && rules
      ? validateBooking({
          interval,
          room: { id: room.id, active: room.active, maxMinutes: room.maxMinutes },
          rules,
          now,
          existingStart: editing ? ms(editing.start) : undefined,
        })
      : null;
  const next = rules && conflict ? nextFreeStart(startMs, effectiveDuration, busyIntervals, rules, now) : null;
  const rule = editing ? null : ruleOf(repeat, startMs);
  const repeatIncomplete = !editing && repeat.freq !== "none" && !rule;
  const canSubmit = !!room && !!title.trim() && !conflict && !ruleError && !repeatIncomplete && !saving && phase.kind === "form";

  const me = data?.me ?? { id: "", name: "" };
  const capsOk = data?.caps.book ?? false;
  const weekStart = addLocalDays(day, 1 - isoWeekday(day));
  const weekDays = Array.from({ length: 7 }, (_, i) => addLocalDays(weekStart, i));
  const dayClosed = (d: number) =>
    !rules || localDayDiff(now, d) < 0 || (!rules.allowWeekends && isWeekend(d)) || (!editing && localDayDiff(now, d) > rules.maxDaysAhead);

  const pickDay = (d: number) => {
    setDay(d);
    const dm = new Date(d);
    const first = new Date(dm.getFullYear(), dm.getMonth(), 1).getTime();
    if (first !== windowMonth) setWindowMonth(first);
  };

  const describe = (code: string, extra: Record<string, unknown> = {}) => {
    if (code === "too_long" && room)
      return t(
        `${room.name} can be booked for at most ${maxLabel(room.maxMinutes, t)}. Shorten the booking or choose another room.`,
        `${room.name} sa dá rezervovať najviac na ${maxLabel(room.maxMinutes, t)}. Skráťte rezerváciu alebo vyberte inú miestnosť.`,
        `${room.name} legfeljebb ${maxLabel(room.maxMinutes, t)} időtartamra foglalható. Rövidítse a foglalást, vagy válasszon másik helyiséget.`,
      );
    return roomsErrorText(code, t, extra);
  };

  const finish = (saved: RoomReservation[], skipped = 0) => {
    onSaved?.(saved);
    notifyRoomsChanged();
    const firstSaved = saved[0];
    const where = firstSaved ? `${room?.name ?? ""} · ${fmtRelativeDay(ms(firstSaved.start), lang, now)} ${fmtRange(ms(firstSaved.start), ms(firstSaved.end))}` : "";
    const head = editing
      ? t("Booking saved", "Rezervácia uložená", "Foglalás mentve")
      : saved.length > 1
        ? t(`${saved.length} dates booked`, `Rezervovaných ${saved.length} termínov`, `${saved.length} időpont lefoglalva`)
        : t("Room booked", "Zasadačka je rezervovaná", "Tárgyaló lefoglalva");
    const tail = skipped ? t(` (${skipped} skipped)`, ` (${skipped} preskočených)`, ` (${skipped} kihagyva)`) : "";
    showToast(`${head}${tail} — ${where}`, firstSaved ? {
      label: t("Show", "Zobraziť", "Megnyitás"),
      onClick: () => {
        window.location.hash = `#rooms/r/${firstSaved.id}`;
      },
    } : undefined);
    onClose();
  };

  const handleError = async (err: unknown) => {
    const e = err instanceof RoomsApiError ? err : null;
    if (e?.code === "conflict") {
      const conflicts = e.conflicts;
      const total = Number(e.data.total) || 1;
      await reload();
      if (total > 1) setPhase({ kind: "series", conflicts, total, choice: conflicts.length < total ? "skip" : "back" });
      else setPhase({ kind: "taken", blocking: conflicts[0] ?? null });
      return;
    }
    setServerError({ code: e?.code ?? "", data: e?.data ?? {} });
  };

  const submit = async (opts: { skipConflicts?: boolean; scope?: SeriesScope } = {}) => {
    if (!room) return;
    setServerError(null);
    if (editing?.seriesId && !opts.scope) {
      setPhase({ kind: "scope", scope: "one" });
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const { reservations } = await roomsApi.update(
          editing.id,
          {
            title: title.trim(),
            roomId: room.id,
            start: new Date(startMs).toISOString(),
            end: new Date(endMs).toISOString(),
            note: note.trim(),
            meetingId,
            attendeeIds,
          },
          opts.scope ?? "one",
        );
        finish(reservations);
      } else {
        const { reservations, skipped } = await roomsApi.create({
          roomId: room.id,
          title: title.trim(),
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          note: note.trim(),
          meetingId,
          attendeeIds,
          recurrence: rule,
          skipConflicts: opts.skipConflicts,
        });
        finish(reservations, skipped);
      }
    } catch (err) {
      setPhase({ kind: "form" });
      await handleError(err);
    } finally {
      setSaving(false);
    }
  };

  // Alternatives after "taken meanwhile": this room later the same day, then other rooms at the same time.
  const alternatives = useMemo(() => {
    if (phase.kind !== "taken" || !rules || !room || !data) return [];
    const out: Array<{ room: Room; start: number }> = [];
    const later = nextFreeStart(startMs, effectiveDuration, busyIntervals, rules, now);
    if (later !== null) out.push({ room, start: later });
    for (const other of rooms) {
      if (other.id === room.id || !other.active || out.length >= 3) continue;
      if (other.maxMinutes && other.maxMinutes > 0 && other.maxMinutes < effectiveDuration) continue;
      const busy = data.reservations.filter((b) => b.roomId === other.id).map((b) => ({ start: ms(b.start), end: ms(b.end), roomId: b.roomId }));
      if (!findConflict(busy, other.id, interval)) out.push({ room: other, start: startMs });
    }
    return out;
  }, [phase.kind, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickMeeting = (m: MeetingOption | null) => {
    setMeetingId(m?.id ?? null);
    if (!m) return;
    if (!title.trim() && m.title) setTitle(m.title);
    // Meetings keep their team as user names (older rows) or ids; match either.
    const byKey = new Map<string, string>();
    for (const p of people) {
      byKey.set(p.id, p.id);
      byKey.set(p.name, p.id);
    }
    const extra = Array.from(new Set((m.attachedUsers ?? []).flatMap((k) => (byKey.has(k) ? [byKey.get(k)!] : []))))
      .filter((id) => id !== me.id && !attendeeIds.includes(id));
    if (extra.length) setAttendeeIds([...attendeeIds, ...extra]);
  };

  const dialogTitle = editing
    ? t("Edit room booking", "Úprava rezervácie", "Foglalás szerkesztése")
    : t("Book a meeting room", "Rezervácia zasadačky", "Tárgyaló foglalása");
  const primaryLabel = editing ? t("Save", "Uložiť", "Mentés") : t("Book", "Rezervovať", "Foglalás");

  // ── Pieces ──────────────────────────────────────────────────────────────────
  const titleField = (
    <label className="flex flex-col gap-1.5">
      <span className="type-label text-gray-700">{t("Meeting name", "Názov stretnutia", "Megbeszélés neve")}</span>
      <input
        ref={titleRef}
        className={ROOM_INPUT_CLS}
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && canSubmit) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder={t("E.g. Weekly team meeting", "Napr. Týždenná porada", "Pl. Heti csapatmegbeszélés")}
        data-testid="reservation-title"
      />
    </label>
  );

  const roomList = (
    <div className="flex flex-col gap-1.5">
      <span className="type-label text-gray-700">{t("Room", "Zasadačka", "Tárgyaló")}</span>
      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t("Room", "Zasadačka", "Tárgyaló")}>
        {rooms.map((r) => {
          const on = r.id === room?.id;
          return (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setRoomId(r.id)}
              className={`flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
                on ? "border-entity-solid bg-entity-subtle" : "border-gray-200 bg-white hover:border-gray-300"
              }`}
              data-testid="reservation-room"
            >
              <RoomBadge icon={r.icon} color={r.color} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-ui font-semibold text-gray-900">{r.name}</span>
                {!phone && r.description && <span className="type-meta truncate font-normal text-gray-500">{r.description}</span>}
                {phone && <span className="type-meta font-normal text-gray-500">max. {maxLabel(r.maxMinutes, t).toLowerCase()}</span>}
              </span>
              {!phone && (
                <span className="inline-flex h-5.5 shrink-0 items-center rounded-full border border-gray-200 bg-gray-100 px-2 text-micro font-semibold text-gray-600">
                  max. {maxLabel(r.maxMinutes, t).toLowerCase()}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const durationChips = (
    <div className="flex flex-col gap-1.5">
      <span className="type-label text-gray-700">{t("Length", "Dĺžka", "Időtartam")}</span>
      <div className="flex flex-wrap gap-1.5" role="radiogroup">
        {durations.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={m === effectiveDuration} onClick={() => setDuration(m)} className={chip(m === effectiveDuration)}>
            {formatMinutes(m)}
          </button>
        ))}
        {editing && !durations.includes(effectiveDuration) && (
          <button type="button" role="radio" aria-checked className={chip(true)}>
            {formatMinutes(effectiveDuration)}
          </button>
        )}
      </div>
      {room && room.maxMinutes ? (
        <span className="type-meta font-normal text-gray-500">
          {t(
            `${room.name} can be booked for at most ${maxLabel(room.maxMinutes, t)}.`,
            `${room.name} sa dá rezervovať najviac na ${maxLabel(room.maxMinutes, t)}.`,
            `${room.name} legfeljebb ${maxLabel(room.maxMinutes, t)} időtartamra foglalható.`,
          )}
        </span>
      ) : null}
    </div>
  );

  const extras = (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={() => setMoreOpen((v) => !v)}
        aria-expanded={moreOpen}
        className={`${btnSecondary} justify-between`}
        data-testid="reservation-more"
      >
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-gray-500" />
          {t("Repeat, attendees, meeting", "Opakovanie, účastníci, stretnutie", "Ismétlődés, résztvevők, megbeszélés")}
        </span>
        <ChevronDown className={`size-4 text-gray-400 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
      </button>
      {moreOpen && room && rules && (
        <>
          <ReservationExtras
            repeat={repeat}
            onRepeat={setRepeat}
            repeatLocked={!!editing}
            first={interval}
            allowWeekends={rules.allowWeekends}
            attendeeIds={attendeeIds}
            onAttendees={setAttendeeIds}
            people={people}
            meId={me.id}
            capacity={room.capacity}
            roomName={room.name}
            meetingId={meetingId}
            meetings={meetings}
            canSeeMeetings={!!data?.caps.seeMeetings && meetings.length > 0}
            onMeeting={pickMeeting}
            lang={lang}
            t={t}
          />
          <label className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Note", "Poznámka", "Megjegyzés")}</span>
            <textarea className={`${ROOM_INPUT_CLS} h-auto py-2`} rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </>
      )}
    </div>
  );

  const bookedBy = (
    <div className="flex flex-col gap-1.5">
      <span className="type-label text-gray-700">{t("Booked by", "Rezervuje", "Foglaló")}</span>
      <div className="flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3">
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-gray-200 text-micro font-bold text-gray-700">
          {initials(editing?.userName || me.name)}
        </span>
        <span className="flex-1 truncate text-ui text-gray-800">{editing?.userName || me.name}</span>
        {(!editing || editing.userId === me.id) && <span className="type-meta font-normal text-gray-500">{t("you", "vy", "Ön")}</span>}
      </div>
    </div>
  );

  const banners = (
    <>
      {conflict && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-caption text-rose-700" role="alert">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {conflictRow
              ? t(
                  `The room is booked at this time: ${conflictRow.title} (${conflictRow.userName}).`,
                  `V tomto čase je zasadačka obsadená: ${conflictRow.title} (${conflictRow.userName}).`,
                  `A tárgyaló ekkor foglalt: ${conflictRow.title} (${conflictRow.userName}).`,
                )
              : roomsErrorText("conflict", t)}
          </span>
          <button type="button" className={`${btnSecondary} h-8`} disabled={next === null} onClick={() => next !== null && setStart(next)}>
            {next !== null ? t(`Next free: ${fmtTime(next)}`, `Najbližší voľný: ${fmtTime(next)}`, `Következő szabad: ${fmtTime(next)}`) : t("No free time", "Žiadny voľný termín", "Nincs szabad időpont")}
          </button>
        </div>
      )}
      {!conflict && ruleError && (
        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-caption text-amber-700" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{describe(ruleError)}</span>
        </div>
      )}
      {serverError && (
        <div className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-caption text-rose-700" role="alert">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{describe(serverError.code, serverError.data)}</span>
        </div>
      )}
    </>
  );

  const calendarHeader = (
    <div className="flex items-center gap-2">
      <span className="type-card-title flex-1 text-gray-900">{fmtMonth(day, lang)}</span>
      <button type="button" className={`${btnSecondary} h-8 px-2.5`} onClick={() => pickDay(startOfLocalDay(now))}>
        {t("Today", "Dnes", "Ma")}
      </button>
      <button type="button" className={iconBtn} aria-label={t("Previous week", "Predchádzajúci týždeň", "Előző hét")} onClick={() => pickDay(addLocalDays(day, -7))}>
        <ChevronLeft className="size-4" />
      </button>
      <button type="button" className={iconBtn} aria-label={t("Next week", "Nasledujúci týždeň", "Következő hét")} onClick={() => pickDay(addLocalDays(day, 7))}>
        <ChevronRight className="size-4" />
      </button>
      <div className="relative" ref={monthRef}>
        <button
          type="button"
          className={iconBtn}
          aria-label={t("Pick a date from the calendar", "Vybrať dátum z kalendára", "Dátum választása a naptárból")}
          aria-expanded={monthOpen}
          onClick={() => setMonthOpen((v) => !v)}
          data-testid="reservation-month-toggle"
        >
          <CalendarDays className="size-4" />
        </button>
        {monthOpen && rules && (
          <div className="absolute right-0 top-full z-10 mt-1 rounded-lg border border-gray-200 bg-white shadow-xl">
            <MonthPicker
              value={day}
              rules={rules}
              roomBookings={busyIntervals}
              now={now}
              lang={lang}
              t={t}
              onPick={(d) => {
                pickDay(d);
                setMonthOpen(false);
              }}
              onMonth={(m) => setWindowMonth(m)}
            />
          </div>
        )}
      </div>
    </div>
  );

  const weekStrip = (
    <div className="flex gap-1">
      {weekDays.map((d) => {
        const on = d === day;
        const closed = dayClosed(d);
        return (
          <button
            key={d}
            type="button"
            disabled={closed}
            aria-pressed={on}
            aria-label={fmtDayLabel(d, lang)}
            onClick={() => pickDay(d)}
            className={`flex h-12 flex-1 flex-col items-center justify-center gap-px rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              on ? "border-entity-border bg-entity-subtle text-entity-text" : `border-transparent hover:bg-gray-100 ${isWeekend(d) ? "text-gray-500" : "text-gray-700"}`
            }`}
          >
            <span className="text-micro font-semibold">{fmtWeekday(d, lang, "short")}</span>
            <span className="text-ui font-bold tabular-nums">{new Date(d).getDate()}</span>
          </button>
        );
      })}
    </div>
  );

  const desktopForm = (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,23.75rem)_minmax(0,1fr)] overflow-hidden">
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto border-r border-gray-200 p-5">
        {titleField}
        {roomList}
        {durationChips}
        {extras}
        {bookedBy}
      </div>
      <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-5">
        {calendarHeader}
        {weekStrip}
        {room && rules && (
          <DayTimeline
            day={day}
            rules={rules}
            busy={dayBookings}
            start={startMs}
            end={endMs}
            title={title}
            now={now}
            ignoreId={editing?.id}
            label={`${room.name} · ${fmtDayLabel(day, lang)}`}
            t={t}
            onPick={(s) => setStart(s)}
          />
        )}
        {banners}
      </div>
    </div>
  );

  const phoneStarts = rules
    ? dayStartTimes(day, rules).filter((s) => localMinuteOfDay(s) + effectiveDuration <= rules.closeMinute)
    : [];
  const phoneForm = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      {titleField}
      {roomList}
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center justify-between">
          <span className="type-label text-gray-700">{t("Day", "Deň", "Nap")}</span>
          <span className="flex gap-1">
            <button type="button" className={iconBtn} aria-label={t("Previous week", "Predchádzajúci týždeň", "Előző hét")} onClick={() => pickDay(addLocalDays(day, -7))}>
              <ChevronLeft className="size-4" />
            </button>
            <button type="button" className={iconBtn} aria-label={t("Next week", "Nasledujúci týždeň", "Következő hét")} onClick={() => pickDay(addLocalDays(day, 7))}>
              <ChevronRight className="size-4" />
            </button>
          </span>
        </span>
        {weekStrip}
      </div>
      {durationChips}
      <div className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="type-label text-gray-700">{t("Start", "Začiatok", "Kezdés")}</span>
          <span className="type-meta font-normal text-gray-500">{t("struck-through times are booked", "prečiarknuté sú obsadené", "az áthúzottak foglaltak")}</span>
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {phoneStarts.map((s) => {
            const iv = { start: s, end: s + effectiveDuration * 60000 };
            const busy = !!(room && findConflict(busyIntervals, room.id, iv, editing ? [editing.id] : []));
            const past = s < floorToStep(now, rules!.stepMinutes) && !(editing && s === ms(editing.start));
            const on = s === startMs;
            return (
              <button
                key={s}
                type="button"
                disabled={busy || past}
                aria-pressed={on}
                onClick={() => setStart(s)}
                className={`${chip(on)} tabular-nums ${busy ? "line-through" : ""}`}
              >
                {fmtTime(s)}
              </button>
            );
          })}
        </div>
      </div>
      {banners}
      {extras}
    </div>
  );

  const takenPanel = (
    <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
      <div className="flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-caption text-rose-700" role="alert">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>
          <b>{t("The booking could not be saved.", "Rezerváciu sa nepodarilo uložiť.", "A foglalást nem sikerült menteni.")}</b>{" "}
          {phase.kind === "taken" && phase.blocking
            ? t(
                `${room?.name} is already taken at ${fmtRange(startMs, endMs)}: ${phase.blocking.blockingTitle} (${phase.blocking.blockingUserName}). The schedule has been refreshed.`,
                `${room?.name} je na ${fmtRange(startMs, endMs)} už obsadená: ${phase.blocking.blockingTitle} (${phase.blocking.blockingUserName}). Rozvrh sme obnovili.`,
                `${room?.name} ${fmtRange(startMs, endMs)} között már foglalt: ${phase.blocking.blockingTitle} (${phase.blocking.blockingUserName}). A beosztást frissítettük.`,
              )
            : t("Someone booked the room meanwhile. The schedule has been refreshed.", "Niekto medzitým zasadačku obsadil. Rozvrh sme obnovili.", "Közben valaki lefoglalta a tárgyalót. A beosztást frissítettük.")}
        </span>
      </div>
      <div className="flex flex-col gap-2 rounded-md border border-gray-200/80 bg-gray-50 p-3">
        <span className="type-overline text-gray-500">{t("Nearest free times", "Najbližšie voľné termíny", "Legközelebbi szabad időpontok")}</span>
        {alternatives.length === 0 && (
          <span className="type-meta font-normal text-gray-500">{t("Nothing free nearby. Go back and pick another day.", "Nablízku nič voľné. Vráťte sa a vyberte iný deň.", "A közelben nincs szabad időpont. Lépjen vissza, és válasszon másik napot.")}</span>
        )}
        {alternatives.map((a) => (
          <button
            key={`${a.room.id}-${a.start}`}
            type="button"
            onClick={() => {
              setRoomId(a.room.id);
              setStart(a.start);
              setPhase({ kind: "form" });
            }}
            className={`${btnSecondary} h-auto justify-between whitespace-normal py-2 text-left`}
          >
            <span className="flex items-center gap-2.5">
              <RoomBadge icon={a.room.icon} color={a.room.color} size="sm" />
              <span className="flex flex-col">
                <span>{a.room.name}</span>
                <span className="type-meta font-normal tabular-nums text-gray-500">
                  {fmtRelativeDay(a.start, lang, now)} {fmtRange(a.start, a.start + effectiveDuration * 60000)}
                </span>
              </span>
            </span>
            <span className="text-entity-text">{t("Use", "Použiť", "Kiválaszt")}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const seriesPanel = (() => {
    if (phase.kind !== "series") return null;
    const free = phase.total - phase.conflicts.length;
    return (
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-caption text-amber-700" role="alert">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            <b>
              {t(
                `${phase.conflicts.length} of ${phase.total} dates are taken.`,
                `${phase.conflicts.length} z ${phase.total} termínov ${plural(phase.conflicts.length, "sk", "je obsadený", "sú obsadené", "je obsadených")}.`,
                `${phase.total} időpontból ${phase.conflicts.length} foglalt.`,
              )}
            </b>{" "}
            {t("Choose what to do with them.", "Vyberte, čo s nimi.", "Válassza ki, mi legyen velük.")}
          </span>
        </div>
        <div className="flex flex-col">
          {phase.conflicts.map((c) => (
            <div key={c.index} className="flex items-center gap-2.5 border-b border-gray-100 py-2 last:border-b-0">
              <span className="min-w-0 flex-1">
                <b className="tabular-nums text-ui text-gray-900">{fmtDate(ms(c.start), lang)}</b>
                <br />
                <span className="type-meta font-normal text-gray-500">
                  {c.blockingTitle} · {c.blockingUserName}
                </span>
              </span>
              <span className="inline-flex h-5.5 items-center rounded-full border border-rose-200 bg-rose-50 px-2 text-micro font-semibold text-rose-700">
                {t("Taken", "Obsadené", "Foglalt")}
              </span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2.5" role="radiogroup">
          <RadioRow
            on={phase.choice === "skip"}
            disabled={free === 0}
            onClick={() => setPhase({ ...phase, choice: "skip" })}
            title={t("Skip the taken dates", "Preskočiť obsadené termíny", "A foglalt időpontok kihagyása")}
            hint={t(
              `${free} ${free === 1 ? "booking" : "bookings"} will be created`,
              `${plural(free, "sk", "Vytvorí sa", "Vytvoria sa", "Vytvorí sa")} ${free} ${plural(free, "sk", "rezervácia", "rezervácie", "rezervácií")}`,
              `${free} foglalás jön létre`,
            )}
          />
          <RadioRow
            on={phase.choice === "back"}
            onClick={() => setPhase({ ...phase, choice: "back" })}
            title={t("Change the time or room", "Upraviť čas alebo zasadačku", "Időpont vagy tárgyaló módosítása")}
            hint={t("Back to the dialog, nothing is created", "Vrátite sa do dialógu, nič sa nevytvorí", "Vissza a párbeszédhez, semmi sem jön létre")}
          />
        </div>
      </div>
    );
  })();

  const body = (() => {
    if (!data) {
      return (
        <div className="flex flex-1 items-center justify-center gap-2 p-10 text-gray-500">
          {error ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="type-body text-rose-700">{roomsErrorText(error, t)}</p>
              <button type="button" className={btnSecondary} onClick={() => void reload()}>
                {t("Try again", "Skúsiť znova", "Újra")}
              </button>
            </div>
          ) : (
            <>
              <LoaderCircle className="size-4 animate-spin" />
              <span className="type-body">{t("Loading…", "Načítava sa…", "Betöltés…")}</span>
            </>
          )}
        </div>
      );
    }
    if (!data.moduleEnabled || !capsOk) {
      return (
        <EmptyNote
          title={!data.moduleEnabled ? t("Meeting rooms are switched off", "Zasadačky sú vypnuté", "A tárgyalók ki vannak kapcsolva") : t("You cannot book rooms", "Zasadačky nemôžete rezervovať", "Nem foglalhat tárgyalót")}
          body={
            !data.moduleEnabled
              ? t("An administrator can switch the module on in Settings → Modules.", "Správca ich môže zapnúť v Nastaveniach → Moduly.", "Egy rendszergazda bekapcsolhatja a Beállítások → Modulok alatt.")
              : t("Ask an administrator for the “Room schedule and bookings” permission.", "Požiadajte správcu o oprávnenie „Rozvrh a rezervácie zasadačiek“.", "Kérje a „Tárgyalók beosztása és foglalásai” jogosultságot egy rendszergazdától.")
          }
        />
      );
    }
    if (rooms.length === 0 || !room || !rules) {
      return data.caps.manageRooms ? (
        <EmptyNote
          icon
          title={t("You have no meeting rooms yet", "Zatiaľ nemáte žiadne zasadačky", "Még nincs tárgyalója")}
          body={t("Add the first room in Settings and the team can book it.", "Pridajte prvú miestnosť v nastaveniach a tím si ju bude môcť rezervovať.", "Adja hozzá az első helyiséget a beállításokban, és a csapat foglalhatja.")}
          action={
            <a href="#settings/rooms/rooms" onClick={onClose} className={btnPrimary}>
              <Plus className="size-4" />
              {t("Add room", "Pridať zasadačku", "Tárgyaló hozzáadása")}
            </a>
          }
        />
      ) : (
        <EmptyNote
          title={t("Meeting rooms are not set up yet", "Zasadačky ešte nie sú nastavené", "A tárgyalók még nincsenek beállítva")}
          body={t("Ask your system administrator to add them in Settings.", "Požiadajte správcu systému, aby ich pridal v nastaveniach.", "Kérje meg a rendszergazdát, hogy adja hozzá őket a beállításokban.")}
        />
      );
    }
    if (phase.kind === "taken") return takenPanel;
    if (phase.kind === "series") return seriesPanel;
    if (phase.kind === "scope")
      return (
        <div className="p-5">
          <SeriesScopePicker
            t={t}
            value={phase.scope}
            date={editing ? fmtDate(ms(editing.start), lang) : ""}
            onChange={(scope) => setPhase({ kind: "scope", scope })}
            question={t("Which bookings do you want to change?", "Ktoré rezervácie chcete zmeniť?", "Mely foglalásokat szeretné módosítani?")}
          />
        </div>
      );
    return phone ? phoneForm : desktopForm;
  })();

  // ── Footer ──────────────────────────────────────────────────────────────────
  const footer = (() => {
    if (!data || !room || !rules || !capsOk || !data.moduleEnabled) {
      return (
        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("Close", "Zavrieť", "Bezárás")}
          </button>
        </div>
      );
    }
    if (phase.kind === "taken")
      return (
        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("Cancel", "Zrušiť", "Mégse")}
          </button>
          <button type="button" className={btnSecondary} onClick={() => setPhase({ kind: "form" })}>
            {t("Back", "Späť", "Vissza")}
          </button>
        </div>
      );
    if (phase.kind === "series") {
      const free = phase.total - phase.conflicts.length;
      return (
        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button type="button" className={btnSecondary} onClick={() => setPhase({ kind: "form" })}>
            {t("Back", "Späť", "Vissza")}
          </button>
          <button
            type="button"
            className={btnPrimary}
            disabled={saving || (phase.choice === "skip" && free === 0)}
            onClick={() => (phase.choice === "skip" ? void submit({ skipConflicts: true }) : setPhase({ kind: "form" }))}
            data-testid="reservation-series-confirm"
          >
            {saving && <LoaderCircle className="size-4 animate-spin" />}
            {phase.choice === "skip"
              ? t(`Book ${free} dates`, `Rezervovať ${free} ${plural(free, "sk", "termín", "termíny", "termínov")}`, `${free} időpont foglalása`)
              : t("Back to the dialog", "Späť do dialógu", "Vissza a párbeszédhez")}
          </button>
        </div>
      );
    }
    if (phase.kind === "scope")
      return (
        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button type="button" className={btnSecondary} onClick={() => setPhase({ kind: "form" })}>
            {t("Cancel", "Zrušiť", "Mégse")}
          </button>
          <button type="button" className={btnPrimary} disabled={saving} onClick={() => void submit({ scope: phase.scope })}>
            {saving && <LoaderCircle className="size-4 animate-spin" />}
            {t("Continue", "Pokračovať", "Folytatás")}
          </button>
        </div>
      );
    const summary = (
      <span className="flex min-w-0 flex-1 items-center gap-2 text-ui text-gray-700">
        <Clock className="size-4 shrink-0 text-gray-400" />
        <span className="truncate">
          <b>{room.name}</b> · {fmtDayLabel(day, lang)} ·{" "}
          <span className="tabular-nums">
            {fmtRange(startMs, endMs)} ({formatMinutes(effectiveDuration)})
          </span>
        </span>
      </span>
    );
    return phone ? (
      <div className="flex flex-col gap-2 border-t border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2 text-ui text-gray-700">
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-gray-200 text-micro font-bold text-gray-700">{initials(me.name)}</span>
          <span className="min-w-0 flex-1 truncate">
            {t("Booked by", "Rezervuje", "Foglaló")} <b>{editing?.userName || me.name}</b>
          </span>
          <span className="tabular-nums">{fmtRange(startMs, endMs)}</span>
        </div>
        <button type="button" className={`${btnPrimary} h-11 w-full`} disabled={!canSubmit} onClick={() => void submit()} data-testid="reservation-submit">
          {saving && <LoaderCircle className="size-4 animate-spin" />}
          {primaryLabel}
        </button>
      </div>
    ) : (
      <div className="flex items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
        {summary}
        <button type="button" className={btnSecondary} onClick={onClose}>
          {t("Cancel", "Zrušiť", "Mégse")}
        </button>
        <button type="button" className={btnPrimary} disabled={!canSubmit} onClick={() => void submit()} data-testid="reservation-submit">
          {saving ? <LoaderCircle className="size-4 animate-spin" /> : editing ? <Check className="size-4" /> : <CalendarPlus className="size-4" />}
          {primaryLabel}
        </button>
      </div>
    );
  })();

  return createPortal(
    <div
      style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}
      className={`fixed inset-0 z-[1000] flex bg-gray-900/45 ${phone ? "" : "items-center justify-center p-4"}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !phone) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={dialogTitle}
        aria-busy={loading || saving}
        data-testid="reservation-dialog"
        className={
          phone
            ? "flex h-full w-full flex-col bg-white"
            : `flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-2xl ${
                phase.kind === "form" && rooms.length > 0 ? "max-w-[56.25rem]" : "max-w-lg"
              }`
        }
      >
        <div className={`flex items-center gap-3 border-b border-gray-200 ${phone ? "px-3 py-3" : "px-5 py-4"}`}>
          {phone ? (
            <button type="button" onClick={onClose} aria-label={t("Close", "Zavrieť", "Bezárás")} className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100">
              <X className="size-5" />
            </button>
          ) : (
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-entity-border bg-entity-subtle text-entity-text">
              <DoorOpen className="size-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="type-panel-title truncate text-gray-900">{dialogTitle}</h2>
            {!phone && phase.kind === "form" && (
              <div className="type-meta font-normal text-gray-500">{t("Choose a room and a free time", "Vyberte miestnosť a voľný čas", "Válasszon helyiséget és szabad időpontot")}</div>
            )}
          </div>
          {!phone && (
            <button type="button" onClick={onClose} aria-label={t("Close", "Zavrieť", "Bezárás")} className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100">
              <X className="size-4" />
            </button>
          )}
        </div>
        {body}
        {footer}
      </div>
    </div>,
    document.body,
  );
};

const EmptyNote: React.FC<{ title: string; body: string; action?: React.ReactNode; icon?: boolean }> = ({ title, body, action, icon }) => (
  <div className="flex flex-col items-center gap-2.5 px-6 py-8 text-center">
    {icon && (
      <span className="inline-flex size-12 items-center justify-center rounded-md border border-entity-border bg-entity-subtle text-entity-text">
        <DoorOpen className="size-6" />
      </span>
    )}
    <h3 className="type-card-title text-gray-900">{title}</h3>
    <p className="type-body max-w-xs text-gray-500">{body}</p>
    {action && <div className="mt-1.5">{action}</div>}
  </div>
);

export default ReservationDialog;
