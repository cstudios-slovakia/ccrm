// "More options" of the reservation dialog (canvas Extras.dc.html, first column): recurrence,
// attendees with a capacity warning, and a link to a meeting record.
import React, { useMemo } from "react";
import { AlertTriangle, Link2, Repeat, X } from "lucide-react";
import type { Language } from "../../utils/translations";
import { CustomSelect } from "../ui/CustomSelect";
import {
  addLocalDays,
  expandRecurrence,
  formatLocalDate,
  isoWeekday,
  parseLocalDate,
  type BookingInterval,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "../../utils/roomBooking";
import { fmtDate, fmtRange, fmtShortDate, fmtWeekday, initials } from "./roomsData";
import { plural, type RoomsT } from "./roomVisuals";
import { ROOM_INPUT_CLS } from "./RoomEditorDrawer";

export interface RepeatState {
  freq: "none" | RecurrenceFreq;
  weekdays: number[];
  endMode: "until" | "count";
  until: string;
  count: number;
}

export const NO_REPEAT: RepeatState = { freq: "none", weekdays: [], endMode: "until", until: "", count: 10 };

export interface PersonOption {
  id: string;
  name: string;
}

export interface MeetingOption {
  id: string;
  title: string;
  date: string;
  attachedUsers?: string[];
}

/** The server's rule for a repeat state, or null for a single booking. */
export const ruleOf = (r: RepeatState, firstStart: number): RecurrenceRule | null => {
  if (r.freq === "none") return null;
  const rule: RecurrenceRule = { freq: r.freq };
  if (r.freq === "weekly") rule.weekdays = r.weekdays.length ? [...r.weekdays].sort() : [isoWeekday(firstStart)];
  if (r.endMode === "count") rule.count = Math.max(1, Math.min(200, r.count || 1));
  else if (r.until && parseLocalDate(r.until) !== null) rule.until = r.until;
  else return null;
  return rule;
};

/** A sensible end date when the person switches recurrence on: three months ahead. */
export const defaultUntil = (firstStart: number): string => formatLocalDate(addLocalDays(firstStart, 91));

export const ReservationExtras: React.FC<{
  repeat: RepeatState;
  onRepeat: (r: RepeatState) => void;
  /** Recurrence cannot be changed when editing an existing booking. */
  repeatLocked?: boolean;
  first: BookingInterval;
  allowWeekends: boolean;
  attendeeIds: string[];
  onAttendees: (ids: string[]) => void;
  people: PersonOption[];
  meId: string;
  capacity: number | null;
  roomName: string;
  meetingId: string | null;
  meetings: MeetingOption[];
  canSeeMeetings: boolean;
  onMeeting: (m: MeetingOption | null) => void;
  lang: Language;
  t: RoomsT;
}> = ({
  repeat,
  onRepeat,
  repeatLocked,
  first,
  allowWeekends,
  attendeeIds,
  onAttendees,
  people,
  meId,
  capacity,
  roomName,
  meetingId,
  meetings,
  canSeeMeetings,
  onMeeting,
  lang,
  t,
}) => {
  const rule = ruleOf(repeat, first.start);
  const occurrences = useMemo(
    () => (rule ? expandRecurrence(first, rule, { allowWeekends }) : []),
    [first, rule ? JSON.stringify(rule) : "", allowWeekends], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const freqLabel = (f: RepeatState["freq"]) =>
    f === "none"
      ? t("Does not repeat", "Neopakuje sa", "Nem ismétlődik")
      : f === "daily"
        ? t("Every day", "Každý deň", "Minden nap")
        : f === "weekly"
          ? t("Every week", "Každý týždeň", "Minden héten")
          : f === "biweekly"
            ? t("Every 2 weeks", "Každé 2 týždne", "Kéthetente")
            : t("Every month", "Každý mesiac", "Minden hónapban");

  const weekdayList = allowWeekends ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
  const mondayOf = addLocalDays(first.start, 1 - isoWeekday(first.start));
  const pickedPeople = attendeeIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as PersonOption[];
  const headCount = attendeeIds.length + 1;
  const over = capacity !== null && capacity > 0 && headCount > capacity;

  const summary = (() => {
    if (!rule || occurrences.length === 0) return "";
    const last = occurrences[occurrences.length - 1]!;
    const n = occurrences.length;
    const when =
      repeat.freq === "weekly" && rule.weekdays
        ? rule.weekdays.map((d) => fmtWeekday(addLocalDays(mondayOf, d - 1), lang).toLowerCase()).join(", ")
        : freqLabel(repeat.freq).toLowerCase();
    return t(
      `${repeat.freq === "weekly" ? "Every " + when : freqLabel(repeat.freq)} ${fmtRange(first.start, first.end)} until ${fmtDate(last.start, lang)} · ${n} ${n === 1 ? "date" : "dates"}`,
      `${repeat.freq === "weekly" ? "Každý " + when : freqLabel(repeat.freq)} ${fmtRange(first.start, first.end)} do ${fmtDate(last.start, lang)} · ${n} ${plural(n, "sk", "termín", "termíny", "termínov")}`,
      `${repeat.freq === "weekly" ? "Minden " + when : freqLabel(repeat.freq)} ${fmtRange(first.start, first.end)}, utolsó: ${fmtDate(last.start, lang)} · ${n} időpont`,
    );
  })();

  const meetingOptions = useMemo(
    () => [
      { value: "", label: t("No meeting", "Bez prepojenia", "Nincs kapcsolat") },
      ...[...meetings]
        .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
        .slice(0, 300)
        .map((m) => ({
          value: m.id,
          label: `${m.title || t("Untitled meeting", "Stretnutie bez názvu", "Névtelen megbeszélés")} · ${Number.isFinite(Date.parse(m.date)) ? fmtShortDate(Date.parse(m.date), lang) : ""}`,
          searchText: m.title,
        })),
    ],
    [meetings, lang, t],
  );

  return (
    <div className="flex flex-col gap-4" data-testid="reservation-extras">
      <div className="flex flex-col gap-1.5">
        <span className="type-label text-gray-700">{t("Repeat", "Opakovanie", "Ismétlődés")}</span>
        {repeatLocked ? (
          <span className="type-meta font-normal text-gray-500">
            {t(
              "Recurrence is set when booking. To change it, cancel the series and book it again.",
              "Opakovanie sa nastavuje pri rezervácii. Ak ho chcete zmeniť, zrušte sériu a rezervujte znova.",
              "Az ismétlődés foglaláskor állítható be. Módosításához mondja le a sorozatot, és foglalja újra.",
            )}
          </span>
        ) : (
          <>
            <CustomSelect
              value={repeat.freq}
              icon={<Repeat className="size-4 text-gray-400" />}
              options={(["none", "daily", "weekly", "biweekly", "monthly"] as const).map((f) => ({ value: f, label: freqLabel(f) }))}
              onChange={(v) => {
                const freq = v as RepeatState["freq"];
                onRepeat({
                  ...repeat,
                  freq,
                  weekdays: freq === "weekly" && repeat.weekdays.length === 0 ? [isoWeekday(first.start)] : repeat.weekdays,
                  until: repeat.until || defaultUntil(first.start),
                });
              }}
            />
            {repeat.freq === "weekly" && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("Weekdays", "Dni v týždni", "A hét napjai")}>
                {weekdayList.map((d) => {
                  const on = repeat.weekdays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        onRepeat({
                          ...repeat,
                          weekdays: on ? repeat.weekdays.filter((x) => x !== d) : [...repeat.weekdays, d],
                        })
                      }
                      className={`inline-flex h-8 w-9 items-center justify-center rounded-md border text-ui font-semibold ${
                        on ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-white text-gray-700"
                      }`}
                    >
                      {fmtWeekday(addLocalDays(mondayOf, d - 1), lang, "short")}
                    </button>
                  );
                })}
              </div>
            )}
            {repeat.freq !== "none" && (
              <div className="grid grid-cols-2 gap-2">
                <CustomSelect
                  value={repeat.endMode}
                  options={[
                    { value: "until", label: t("Ends on a date", "Končí dátumom", "Dátummal ér véget") },
                    { value: "count", label: t("Ends after", "Končí po počte", "Alkalom után ér véget") },
                  ]}
                  onChange={(v) => onRepeat({ ...repeat, endMode: v as RepeatState["endMode"] })}
                />
                {repeat.endMode === "until" ? (
                  <input
                    type="date"
                    className={`${ROOM_INPUT_CLS} tabular-nums`}
                    value={repeat.until}
                    min={formatLocalDate(first.start)}
                    onChange={(e) => onRepeat({ ...repeat, until: e.target.value })}
                    aria-label={t("Last day", "Posledný deň", "Utolsó nap")}
                  />
                ) : (
                  <label className="flex items-center gap-2">
                    <input
                      className={`${ROOM_INPUT_CLS} tabular-nums`}
                      inputMode="numeric"
                      value={repeat.count || ""}
                      onChange={(e) => onRepeat({ ...repeat, count: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) || 0 })}
                      aria-label={t("Number of dates", "Počet termínov", "Időpontok száma")}
                    />
                    <span className="type-meta shrink-0 font-normal text-gray-500">{t("dates", "termínov", "alkalom")}</span>
                  </label>
                )}
              </div>
            )}
            {summary && <span className="type-meta font-normal text-gray-500">{summary}</span>}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="type-label text-gray-700">{t("Attendees", "Účastníci", "Résztvevők")}</span>
        <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-gray-200 bg-white p-1 shadow-xs">
          {pickedPeople.map((p) => (
            <span key={p.id} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-gray-200 bg-gray-100 pl-0.5 pr-1.5 text-ui font-medium text-gray-700">
              <span className="inline-flex size-5.5 items-center justify-center rounded-full bg-gray-200 text-micro font-bold text-gray-700">{initials(p.name)}</span>
              {p.name}
              <button
                type="button"
                onClick={() => onAttendees(attendeeIds.filter((x) => x !== p.id))}
                aria-label={t(`Remove ${p.name}`, `Odobrať ${p.name}`, `${p.name} eltávolítása`)}
                className="inline-flex size-4 items-center justify-center rounded-full text-gray-500 hover:text-gray-800"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <CustomSelect
            value=""
            unstyled
            searchable
            className="h-7 px-1.5 text-ui text-gray-400"
            placeholder={t("Add a colleague…", "Pridať kolegu…", "Kolléga hozzáadása…")}
            options={people
              .filter((p) => p.id !== meId && !attendeeIds.includes(p.id))
              .map((p) => ({ value: p.id, label: p.name }))}
            onChange={(id) => id && onAttendees([...attendeeIds, id])}
          />
        </div>
        <span className="type-meta font-normal text-gray-500">
          {t(
            "They get a notification and see the booking in their calendar.",
            "Dostanú upozornenie a rezerváciu uvidia vo svojom kalendári.",
            "Értesítést kapnak, és a naptárukban látják a foglalást.",
          )}
          {capacity ? ` ${t(`${headCount} of ${capacity} seats.`, `${headCount} z ${capacity} miest.`, `${headCount} / ${capacity} férőhely.`)}` : ""}
        </span>
        {over && (
          <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-caption text-amber-700" role="status">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              {t(
                `${roomName} has ${capacity} seats and ${headCount} people are invited. You can book it anyway.`,
                `${roomName} má ${capacity} ${plural(capacity!, "sk", "miesto", "miesta", "miest")}, pozvaných je ${headCount} ${plural(headCount, "sk", "človek", "ľudia", "ľudí")}. Rezervovať môžete aj tak.`,
                `${roomName}: ${capacity} férőhely, ${headCount} meghívott. Így is lefoglalhatja.`,
              )}
            </span>
          </div>
        )}
      </div>

      {canSeeMeetings && (
        <div className="flex flex-col gap-1.5">
          <span className="type-label text-gray-700">{t("Link to a meeting", "Prepojiť so stretnutím", "Megbeszélés csatolása")}</span>
          <CustomSelect
            value={meetingId ?? ""}
            searchable
            icon={<Link2 className="size-4 text-gray-400" />}
            options={meetingOptions}
            onChange={(id) => onMeeting(meetings.find((m) => m.id === id) ?? null)}
          />
          <span className="type-meta font-normal text-gray-500">
            {t(
              "Optional. The meeting's title and people are taken over; the meeting record shows the room.",
              "Nepovinné. Zo stretnutia sa prevezme názov a účastníci; v zázname stretnutia sa zobrazí zasadačka.",
              "Nem kötelező. A megbeszélés címe és résztvevői átkerülnek; a megbeszélés adatlapján látszik a tárgyaló.",
            )}
          </span>
        </div>
      )}
    </div>
  );
};
