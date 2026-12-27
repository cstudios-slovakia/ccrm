import { useEffect, useRef, useState, type ReactNode } from "react";
import { ClockDigits } from "./ClockDigits";
import { Pencil } from "lucide-react";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { clockTime, clockTimeSec, elapsedSeconds, formatDuration, localDateOf, localIsoDate, todayIso, type TimeEntry } from "../../utils/timeTracking.ts";
import { MAX_RUNNING_START_BACK_MS, localInstantMs, runningStartProblem, shiftedStartMs, startChanged } from "../../utils/runningStart.ts";
import { TimeApiError, timeErrorMessage, updateEntry } from "../../utils/timeTrackingApi.ts";

interface Props {
  /** The running entry whose start is edited. */
  entry: Pick<TimeEntry, "id" | "startAt">;
  /** Which edge of the button the popover lines up with. */
  align?: "left" | "right" | "center";
  /** The button text for the clock time ("09:12"); default is the time followed by a pencil. */
  label?: (time: string) => ReactNode;
  /** Replaces the default button look (the phone card and the task banner have their own). */
  className?: string;
  /** Bigger touch targets (the phone). */
  touch?: boolean;
  "data-testid"?: string;
}

const QUICK_SHIFTS = [5, 15, 30, 60] as const;

interface ClockProps {
  /** The running entry: its start is what the popover edits. */
  entry: Pick<TimeEntry, "id" | "startAt">;
  /** What the clock shows (the caller's own count, so it matches the rest of its surface). */
  seconds: number;
  /** Size and colour of the digits. */
  digitsClassName?: string;
  /** Test id of the digits (the trigger keeps `data-testid`). */
  digitsTestId?: string;
  align?: Props["align"];
  touch?: boolean;
  "data-testid"?: string;
}

/**
 * The running clock IS the start-time control: when the time is wrong, the clock is where you look.
 * Clicking it opens the start-time popover; hovering underlines it and the tooltip names the start.
 * Without edit rights (or with no start yet) it is only the clock.
 */
export function RunningClock({ entry, seconds, digitsClassName = "", digitsTestId, align, touch, "data-testid": testId }: ClockProps) {
  const { viewer } = useTimeTracking();
  const digits = (extra = "") => <ClockDigits value={formatDuration(seconds, true)} className={`${digitsClassName} ${extra}`} data-testid={digitsTestId} />;
  if (!entry.startAt || !viewer.canEdit) return digits();
  return (
    <StartTimeButton
      entry={entry}
      align={align}
      touch={touch}
      data-testid={testId}
      className={`group/clock -mx-1 inline-flex items-center rounded-md px-1 transition-colors hover:bg-gray-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity ${touch ? "min-h-11" : ""}`}
      label={() => digits("border-b border-dashed border-transparent group-hover/clock:border-current")}
    />
  );
}

/**
 * The start time of a RUNNING timer, as a button. It opens a small popover to move the start (forgot to press
 * start, or pressed it too early) while the timer keeps running. Every surface reaches it through
 * `RunningClock` (the timer bar and the header panel, the multi-timer container, the phone card, the task
 * drawer's banner and the list rows).
 *
 * The same rules as the server: not in the future, not more than 24 hours back (src/utils/runningStart.ts).
 */
export function StartTimeButton({ entry, align = "right", label, className, touch = false, "data-testid": testId = "start-time-button" }: Props) {
  const tt = useTimeTracking();
  const { t } = tt;
  const { nowMs } = useTimeTrackingClock();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const timeField = useRef<HTMLInputElement>(null);

  const openPopover = () => {
    setDate(entry.startAt ? localDateOf(entry.startAt) : todayIso());
    setTime(clockTimeSec(entry.startAt));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    timeField.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // closes this popover only, not the header panel around it (capture phase: we run first)
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  // Someone else's timer (or a view-only role): the time is shown, not editable.
  const shown = clockTime(entry.startAt);
  if (!entry.startAt) return null;
  if (!tt.viewer.canEdit) return <span className={className ?? "type-meta tabular-nums text-gray-500"}>{label ? label(shown) : shown}</span>;

  const startedBeforeToday = localDateOf(entry.startAt) !== todayIso(new Date(nowMs));
  const dayPrefix = startedBeforeToday ? `${new Date(entry.startAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })} ` : "";
  const nextMs = localInstantMs(date, time);
  const problem = runningStartProblem(nextMs, nowMs);
  const changed = startChanged(entry.startAt, nextMs);
  const problemText = problem
    ? timeErrorMessage(problem, t)
    : null;
  const canSave = !busy && !problem && changed;

  const shift = (minutes: number) => {
    const base = Number.isFinite(nextMs) ? nextMs : Date.parse(entry.startAt!);
    const moved = new Date(shiftedStartMs(base, minutes, nowMs));
    setDate(localIsoDate(moved));
    setTime(clockTimeSec(moved.toISOString()));
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      await updateEntry(entry.id, { startAt: new Date(nextMs).toISOString() });
      tt.bump();
      setOpen(false);
    } catch (e) {
      tt.notify(timeErrorMessage(e instanceof TimeApiError ? e.code : "save_failed", t), "error");
    } finally {
      setBusy(false);
    }
  };

  const title = t("Change start time", "Zmeniť čas začiatku", "Kezdési idő módosítása");
  const buttonClass =
    className ??
    `inline-flex items-center gap-1 rounded-md px-2 text-ui font-semibold tabular-nums text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity ${touch ? "min-h-11" : "h-9"}`;
  const popoverSide = align === "left" ? "left-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "right-0";
  const fieldClass = "h-10 min-w-0 rounded-md border border-gray-200 bg-white px-2 text-ui tabular-nums text-gray-900 outline-none focus:border-entity";
  const chipClass = "inline-flex h-8 items-center rounded-full border border-gray-200 bg-white px-3 type-meta font-semibold text-gray-700 hover:bg-gray-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity";

  return (
    <span ref={wrap} className="relative inline-flex">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPopover())}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`${title} (${dayPrefix}${shown})`}
        aria-label={`${title}: ${dayPrefix}${shown}`}
        data-testid={testId}
        className={buttonClass}
      >
        {label ? (
          label(`${dayPrefix}${shown}`)
        ) : (
          <>
            {dayPrefix}
            {shown}
            <Pencil className="size-3 shrink-0 text-gray-400" aria-hidden />
          </>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={title}
          data-testid="start-time-popover"
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full z-[960] mt-1 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-gray-200 bg-white p-3 text-left shadow-xl animate-in fade-in slide-in-from-top-1 duration-150 motion-reduce:animate-none ${popoverSide}`}
        >
          <p className="type-label text-gray-900">{t("Start time", "Čas začiatku", "Kezdési idő")}</p>
          <p className="type-meta text-gray-500">
            {t("The timer keeps running; only its start moves.", "Časovač beží ďalej; posunie sa len jeho začiatok.", "Az időzítő tovább fut; csak a kezdete módosul.")}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="date"
              value={date}
              min={localIsoDate(new Date(nowMs - MAX_RUNNING_START_BACK_MS))}
              max={todayIso(new Date(nowMs))}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label={t("Date", "Dátum", "Dátum")}
              data-testid="start-time-date"
              className={`${fieldClass} flex-1`}
            />
            <input
              ref={timeField}
              type="time"
              step={1}
              value={time}
              onChange={(e) => setTime(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void save();
              }}
              aria-label={t("Start", "Začiatok", "Kezdet")}
              data-testid="start-time-input"
              className={`${fieldClass} w-32`}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Move the start earlier by", "Posunúť začiatok skôr o", "Kezdet korábbra tolása ennyivel")}>
            {QUICK_SHIFTS.map((minutes) => (
              <button key={minutes} type="button" onClick={() => shift(minutes)} data-testid={`start-time-shift-${minutes}`} className={chipClass}>
                {minutes === 60 ? t("−1 h", "−1 h", "−1 ó") : t(`−${minutes} min`, `−${minutes} min`, `−${minutes} perc`)}
              </button>
            ))}
          </div>
          <p
            role={problemText ? "alert" : "status"}
            data-testid="start-time-preview"
            className={`mt-2 min-h-5 type-meta ${problemText ? "text-rose-600" : "text-gray-600"}`}
          >
            {problemText ??
              t(
                `Running for ${formatDuration(elapsedSeconds(new Date(nextMs).toISOString(), nowMs), true)}`,
                `Beží ${formatDuration(elapsedSeconds(new Date(nextMs).toISOString(), nowMs), true)}`,
                `Futási idő: ${formatDuration(elapsedSeconds(new Date(nextMs).toISOString(), nowMs), true)}`,
              )}
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="inline-flex h-9 items-center rounded-md px-3 text-ui font-semibold text-gray-600 hover:bg-gray-100 cursor-pointer">
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!canSave}
              data-testid="start-time-save"
              className="inline-flex h-9 items-center rounded-md bg-entity-solid px-4 text-ui font-semibold text-white shadow-sm transition-all hover:opacity-90 active:scale-95 disabled:opacity-50 disabled:active:scale-100 cursor-pointer disabled:cursor-default"
            >
              {t("Save", "Uložiť", "Mentés")}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
