import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { elapsedSeconds, formatDuration } from "../../utils/timeTracking.ts";
import { formatEstimateMinutes, parseEstimateMinutes } from "../../utils/taskEstimate";
import type { Task } from "../../types";
import { StatTile } from "../layout/StatGrid";
import { ClockDigits } from "./ClockDigits";

/**
 * The task's Tracked / Estimate tiles. With `onEstimateChange` the Estimate tile is edited in place:
 * click the value, type "1:30", "2h" or "45m", Enter or leave the field to keep it, Escape to cancel.
 */
export function TaskTimeTiles({
  task,
  estimateOnly = false,
  onEstimateChange,
}: {
  task: Task;
  /** Time tracking is off (or not for this viewer): only the Estimate tile. */
  estimateOnly?: boolean;
  /** Minutes, or null to clear. Without it the estimate is read-only. */
  onEstimateChange?: (minutes: number | null) => void;
}) {
  const tt = useTimeTracking();
  const { nowMs } = useTimeTrackingClock();
  const t = tt.t;
  const runningSec = tt.running
    .filter((e) => e.taskId === task.id)
    .reduce((sum, e) => sum + elapsedSeconds(e.startAt, nowMs), 0);
  const tracked = (tt.totals.byTask[task.id] ?? 0) + runningSec;
  const estimateSec = task.estimateMinutes && task.estimateMinutes > 0 ? task.estimateMinutes * 60 : null;
  const over = estimateSec !== null && tracked > estimateSec;

  return (
    <span className={`grid gap-3 ${estimateOnly ? "grid-cols-1" : "grid-cols-2"}`}>
      {!estimateOnly && <StatTile
        label={t("Tracked", "Sledované", "Rögzített")}
        value={<span data-testid="task-time-chip" className="tabular-nums"><ClockDigits value={formatDuration(tracked)} /></span>}
        progress={estimateSec ? { value: (tracked / estimateSec) * 100, label: t("Tracked of estimate", "Sledované z odhadu", "Rögzített a becslésből") } : undefined}
        delta={
          estimateSec
            ? over
              ? <span className="text-rose-600">{t(`+${formatDuration(tracked - estimateSec)} over`, `+${formatDuration(tracked - estimateSec)} navyše`, `+${formatDuration(tracked - estimateSec)} túllépés`)}</span>
              : t(`${formatDuration(estimateSec - tracked)} left`, `zostáva ${formatDuration(estimateSec - tracked)}`, `${formatDuration(estimateSec - tracked)} maradt`)
            : undefined
        }
      />}
      <StatTile
        label={t("Estimate", "Odhad", "Becslés")}
        value={
          onEstimateChange ? (
            <EstimateEditor minutes={task.estimateMinutes ?? null} onChange={onEstimateChange} />
          ) : estimateSec ? (
            <span className="tabular-nums">{formatDuration(estimateSec)}</span>
          ) : (
            <span className="text-gray-400">—</span>
          )
        }
        delta={onEstimateChange && !estimateSec ? t("Click to set", "Kliknutím nastavíte", "Kattintson a megadáshoz") : undefined}
      />
    </span>
  );
}

function EstimateEditor({ minutes, onChange }: { minutes: number | null; onChange: (minutes: number | null) => void }) {
  const { t, notify } = useTimeTracking();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const open = () => {
    cancelled.current = false;
    setText(formatEstimateMinutes(minutes));
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    if (cancelled.current) return;
    const next = parseEstimateMinutes(text);
    if (next === undefined) {
      notify(t("Type the estimate like 1:30, 2h or 45m.", "Odhad zadajte napr. ako 1:30, 2h alebo 45m.", "A becslést így adja meg: 1:30, 2h vagy 45m."), "warning");
      return;
    }
    if (next !== (minutes && minutes > 0 ? minutes : null)) onChange(next);
  };

  const label = t("Estimate", "Odhad", "Becslés");
  if (editing) {
    return (
      <input
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        placeholder="1:30"
        aria-label={label}
        data-testid="task-estimate-input"
        className="-mx-1.5 w-full max-w-36 rounded-md border border-entity-border bg-white px-1.5 tabular-nums text-gray-900 outline-none [font:inherit] focus:ring-2 focus:ring-entity-ring"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      aria-label={`${label}: ${minutes ? formatEstimateMinutes(minutes) : t("none", "nezadaný", "nincs")}. ${t("Edit", "Upraviť", "Szerkesztés")}`}
      data-testid="task-estimate-edit"
      className="group -mx-1.5 inline-flex max-w-full items-center gap-2 rounded-md px-1.5 tabular-nums [font:inherit] hover:bg-gray-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity"
    >
      {minutes && minutes > 0 ? formatEstimateMinutes(minutes) : <span className="text-gray-400">—</span>}
      <Pencil className="size-3.5 shrink-0 text-gray-400 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  );
}
