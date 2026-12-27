import { useMemo, useState, type ReactNode } from "react";
import { Pause, Plus, Square } from "lucide-react";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { deliveredSeconds, workedClockSeconds } from "../../utils/timeContainer.ts";
import { orderTimers, readTimerSlots, writeTimerSlots } from "../../utils/timerOrder.ts";
import { elapsedSeconds, formatDuration, projectColor, type TimeEntry } from "../../utils/timeTracking.ts";
import { ClockDigits } from "./ClockDigits";
import { CycleRing } from "./CycleRing";
import { RoundTimerButton, roundButtonRadius } from "./RoundTimerButton";
import { RunningClock } from "./StartTimeButton";

interface Props {
  /** Name of a project by id (entries carry their own `projectName`, which wins). */
  projectName?: (id: string | null) => string;
  /** The normal bar inputs, shown under the rows after "+ Add timer"; `done` closes them. */
  renderAdd?: (done: () => void) => ReactNode;
  /** Instead of `renderAdd`: "+ Add timer" just calls this (the phone sheet sends the person to the timer bar). */
  onAdd?: () => void;
  /** A last item at the end of the footer (the header panel's "Open time tracking" link). */
  footer?: ReactNode;
  /** Bigger touch targets (the phone sheet). */
  touch?: boolean;
}

/** The remembered row order, shared by every container on the page (bar, header panel, phone sheet). */
let timerSlots: string[] | null = null;

const BTN =
  "inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-all active:scale-95 disabled:opacity-60 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity motion-reduce:transition-none motion-reduce:active:scale-100";

/**
 * The timer bar with two or more items (D5.4): one row per running or paused item, drawn like the
 * slim timer bar (dot, title, project, clock, round Pause/Resume and Stop), and a footer with
 * "+ Add timer", the worked and delivered clocks, Pause all and Stop all.
 */
export function TimerContainer({ projectName, renderAdd, onAdd, footer, touch = false }: Props) {
  const { t, running, paused, pause, pauseAll, resume, stop, stopAll } = useTimeTracking();
  const { nowMs } = useTimeTrackingClock();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const size = touch ? "min-h-11 min-w-11 px-3" : "h-9 px-3.5";
  const round = touch ? "touch" : "md";
  const stopLabel = t("Stop", "Zastaviť", "Leállítás");
  // Rows keep the order in which the items were added: pausing or resuming one does not move it.
  const rows = useMemo(() => {
    const pausedIds = new Set(paused.map((e) => e.id));
    const { ordered, slots } = orderTimers([...running, ...paused], timerSlots ?? (timerSlots = readTimerSlots()));
    if (slots.join() !== timerSlots.join()) {
      timerSlots = slots;
      writeTimerSlots(slots);
    }
    return ordered.map((e) => ({ e, isPaused: pausedIds.has(e.id) }));
  }, [running, paused]);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const row = (e: TimeEntry, isPaused: boolean) => {
    const project = e.projectName || (projectName && e.projectId ? projectName(e.projectId) : "");
    const seconds = isPaused ? e.durationSec ?? 0 : elapsedSeconds(e.startAt, nowMs);
    const color = e.projectId ? projectColor(e.projectId) : "#e11d48";
    return (
      <li
        key={e.id}
        data-testid="timer-container-row"
        data-state={isPaused ? "paused" : "ongoing"}
        className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 transition-colors hover:bg-gray-50 ${isPaused ? "opacity-70" : ""}`}
      >
        <span
          className={`size-2.5 shrink-0 rounded-full ${isPaused ? "" : "animate-pulse motion-reduce:animate-none"}`}
          style={{ backgroundColor: color }}
        />
        <div className="min-w-0 flex-1 basis-40 truncate text-body font-semibold text-gray-900" data-testid="timer-container-title">
          {e.title || t("No title", "Bez názvu", "Nincs cím")}
        </div>
        {project && (
          <span className="inline-flex h-8 max-w-56 items-center gap-1.5 rounded-full border px-3 type-meta font-semibold text-gray-700" style={{ backgroundColor: `${color}1a`, borderColor: `${color}40` }}>
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
            <span className="truncate">{project}</span>
          </span>
        )}
        {isPaused ? (
          <ClockDigits value={formatDuration(seconds, true)} className="text-title font-bold text-gray-500" data-testid="timer-container-elapsed" />
        ) : (
          <RunningClock entry={e} seconds={seconds} touch={touch} digitsClassName="text-title font-bold text-rose-600" digitsTestId="timer-container-elapsed" data-testid="timer-container-start-time" />
        )}
        {isPaused ? (
          <RoundTimerButton kind="resume" size={round} label={t("Resume", "Pokračovať", "Folytatás")} disabled={busy} onClick={() => void act(() => resume(e.id))} data-testid="timer-container-resume" />
        ) : (
          <RoundTimerButton kind="pause" size={round} label={t("Pause", "Pozastaviť", "Szünet")} disabled={busy} onClick={() => void act(() => pause(e.id))} data-testid="timer-container-pause" />
        )}
        <RoundTimerButton kind="stop" size={round} label={stopLabel} disabled={busy} onClick={() => void act(() => stop(e.id))} data-testid={isPaused ? "timer-container-stop-paused" : "timer-container-stop"} />
      </li>
    );
  };

  return (
    <div className="rounded-lg border border-gray-200/80 bg-white p-2 shadow-sm ws-sm:p-3" data-testid="timer-container">
      <ul className="flex flex-col gap-0.5">
        {rows.map(({ e, isPaused }) => row(e, isPaused))}
      </ul>
      {adding && renderAdd && <div className="mt-2 border-t border-gray-100 pt-2">{renderAdd(() => setAdding(false))}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-gray-100 px-1 pt-2" data-testid="timer-container-footer">
        {(renderAdd || onAdd) && (
          <button type="button" onClick={() => (renderAdd ? setAdding((v) => !v) : onAdd?.())} aria-expanded={renderAdd ? adding : undefined} data-testid="timer-container-add" className={`${BTN} ${size} text-ui text-entity-text hover:bg-gray-100`}>
            <Plus className="size-4" />
            {t("Add timer", "Pridať časovač", "Időzítő hozzáadása")}
          </button>
        )}
        {running.length > 0 && (
          <span className="type-meta text-gray-600" data-testid="timer-container-summary">
            {t("Worked", "Odpracované", "Dolgozott")}{" "}
            <ClockDigits value={formatDuration(workedClockSeconds(running, nowMs), true)} className="font-semibold text-gray-900" data-testid="timer-container-worked" />
            {" · "}
            {t("Delivered", "Dodané", "Teljesített")}{" "}
            <ClockDigits value={formatDuration(deliveredSeconds(running, nowMs), true)} className="font-semibold text-gray-900" data-testid="timer-container-delivered" />
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {running.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void act(pauseAll)} data-testid="timer-container-pause-all" className={`${BTN} ${size} border border-gray-200 bg-white text-ui text-gray-700 hover:bg-gray-100`}>
              <Pause className="size-4 fill-current" />
              {t("Pause all", "Pozastaviť všetko", "Mind szüneteltetése")}
            </button>
          )}
          {running.length > 0 && (
            <CycleRing radius={touch ? 22 : roundButtonRadius("md")}>
              <button type="button" disabled={busy} onClick={() => void act(stopAll)} data-testid="timer-container-stop-all" className={`${BTN} ${size} border border-rose-200 bg-white text-ui text-rose-700 hover:bg-rose-50`}>
                <Square className="size-4 fill-current" />
                {t("Stop all", "Zastaviť všetko", "Mind leállítása")}
              </button>
            </CycleRing>
          )}
          {footer}
        </div>
      </div>
    </div>
  );
}
