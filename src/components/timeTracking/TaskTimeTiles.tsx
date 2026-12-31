import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { formatDuration } from "../../utils/timeTracking.ts";
import { formatEstimateMinutes, parseEstimateMinutes } from "../../utils/taskEstimate";
import { computeLiveTaskTime } from "../../utils/taskTimeRollup.ts";
import type { Task } from "../../types";
import { StatTile } from "../layout/StatGrid";
import { ClockDigits } from "./ClockDigits";

/**
 * The task's Tracked / Estimate tiles. Tracked shows the full rolled-up total
 * (direct + subtasks + manual prerequisites + spawned On-Done tasks) when related
 * tasks exist, with a breakdown strip underneath. Estimate uses the parent's own
 * estimate when set, else falls back to the summed estimates of related tasks.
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
  const summary = computeLiveTaskTime(task, tt.totals, tt.running, nowMs);
  const tracked = summary.totalSeconds;
  const estimateSec = summary.effectiveEstimateSec;
  const over = estimateSec !== null && tracked > estimateSec;
  const fallbackEstMinutes = summary.estimateFromRelated ? Math.round(summary.relatedEstimateSec / 60) : null;

  const estimateDelta = summary.estimateFromRelated
    ? t("From subtasks & chain", "Z podúloh a reťazca", "Alfeladatokból és láncból")
    : summary.ownEstimateSec !== null && summary.relatedEstimateSec > 0
      ? t(
          `Chain est: ${formatDuration(summary.relatedEstimateSec)}`,
          `Odhad reťazca: ${formatDuration(summary.relatedEstimateSec)}`,
          `Lánc becslés: ${formatDuration(summary.relatedEstimateSec)}`,
        )
      : onEstimateChange && !estimateSec
        ? t("Click to set", "Kliknutím nastavíte", "Kattintson a megadáshoz")
        : undefined;

  const breakdownParts: Array<{ key: string; label: string; seconds: number }> = [];
  if (!estimateOnly && summary.hasRelatedTime) {
    breakdownParts.push({ key: "direct", label: t("Direct", "Priamo", "Közvetlen"), seconds: summary.directSeconds });
    if (summary.subtasksSeconds > 0) {
      breakdownParts.push({ key: "subtasks", label: t("Subtasks", "Podúlohy", "Alfeladatok"), seconds: summary.subtasksSeconds });
    }
    if (summary.prerequisitesSeconds > 0) {
      breakdownParts.push({ key: "prerequisites", label: t("Prerequisites", "Predpoklady", "Előfeltételek"), seconds: summary.prerequisitesSeconds });
    }
    if (summary.followupsSeconds > 0) {
      breakdownParts.push({ key: "followups", label: t("On-Done", "Po dokončení", "Kész után"), seconds: summary.followupsSeconds });
    }
  }

  return (
    <span className="grid gap-2">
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
              <EstimateEditor
                minutes={task.estimateMinutes ?? null}
                fallbackMinutes={fallbackEstMinutes}
                onChange={onEstimateChange}
              />
            ) : estimateSec ? (
              <span className={`tabular-nums ${summary.estimateFromRelated ? "text-gray-500" : ""}`}>
                {formatDuration(estimateSec)}
              </span>
            ) : (
              <span className="text-gray-400">—</span>
            )
          }
          delta={estimateDelta}
        />
      </span>
      {breakdownParts.length > 0 && (
        <span
          data-testid="task-time-rollup-breakdown"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 type-meta text-slate-600"
        >
          {breakdownParts.map((part, idx) => (
            <span key={part.key} className="inline-flex items-center gap-1 tabular-nums">
              {idx > 0 && <span aria-hidden className="mr-1.5 text-slate-300">·</span>}
              <span>{part.label}:</span>
              <span className="font-semibold text-slate-800">
                <ClockDigits value={formatDuration(part.seconds)} />
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function EstimateEditor({
  minutes,
  fallbackMinutes = null,
  onChange,
}: {
  minutes: number | null;
  fallbackMinutes?: number | null;
  onChange: (minutes: number | null) => void;
}) {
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
  const hasOwn = Boolean(minutes && minutes > 0);
  const shown = hasOwn ? formatEstimateMinutes(minutes) : fallbackMinutes && fallbackMinutes > 0 ? formatEstimateMinutes(fallbackMinutes) : null;
  return (
    <button
      type="button"
      onClick={open}
      aria-label={`${label}: ${shown ? shown : t("none", "nezadaný", "nincs")}. ${t("Edit", "Upraviť", "Szerkesztés")}`}
      data-testid="task-estimate-edit"
      className="group -mx-1.5 inline-flex max-w-full items-center gap-2 rounded-md px-1.5 tabular-nums [font:inherit] hover:bg-gray-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-entity"
    >
      {shown ? <span className={hasOwn ? "" : "text-gray-500"}>{shown}</span> : <span className="text-gray-400">—</span>}
      <Pencil className="size-3.5 shrink-0 text-gray-400 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  );
}
