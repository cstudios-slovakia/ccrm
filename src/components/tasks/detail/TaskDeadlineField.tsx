import React, { useRef, useState } from "react";
import { CalendarDays, ChevronDown, Clock } from "lucide-react";
import type { Task } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { clampDeadline, daysPastDeadline, todayStr } from "../../../utils/taskDeadline";
import { formatDateLocalized } from "../../../utils/localTime";
import { DeadlinePostponedBadge, QuickDeadlineChips } from "../../TaskDeadlineExtras";
import { DeadlineTimePicker } from "../edit/DeadlineTimePicker";
import { AnchoredPopover } from "./AnchoredPopover";

/**
 * The "Deadline" cell of the task detail's properties strip: the date and time in one control,
 * an "N days overdue" badge above it, and a pop-over with the date, the time, the quick dates
 * and the postponement notes.
 */
export function TaskDeadlineField({
  task,
  draft,
  done,
  minDeadline,
  postpones,
  onChange,
  disabled,
  lang,
  t,
  className = "",
  quickPicks = false,
  dateOnly = false,
  timeOnly = false,
  overdueHint = true,
  labelAdornment,
}: {
  task: Task;
  draft: Pick<Task, "deadline" | "deadlineTime">;
  /** The task is in a done state: no overdue badge. */
  done: boolean;
  minDeadline: string;
  /** Saving the draft moves the deadline later. */
  postpones: boolean;
  onChange: (patch: Partial<Pick<Task, "deadline" | "deadlineTime">>) => void;
  disabled: boolean;
  lang: Language;
  t: Translate;
  className?: string;
  /**
   * Show the quick dates (today, tomorrow, …) as chips under the field; the pop-over then leaves them
   * out. `"outside"`: the caller draws the chips elsewhere (the new task window's row under all three
   * cells), so neither the field nor the pop-over shows them.
   */
  quickPicks?: boolean | "outside";
  /** No time of day: meeting suggestions and template mode only have a date. */
  dateOnly?: boolean;
  /** No date, only the time of day: a repeating task takes its dates from the repeat rule. */
  timeOnly?: boolean;
  /** Show the "N days overdue" and "Due today" badges above the field. */
  overdueHint?: boolean;
  /** Shown after the label (the "from dictation" mark of the new task window). */
  labelAdornment?: React.ReactNode;
}) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const overdue = !done && !timeOnly && draft.deadline ? daysPastDeadline(draft.deadline) : 0;
  const n = overdue;
  const few = n >= 2 && n <= 4;
  const showHint = overdueHint && !timeOnly;
  const CellIcon = timeOnly ? Clock : CalendarDays;
  const postponeHint = t("Saving counts as a postponement", "Uložením sa to započíta ako posunutie termínu", "A mentés halasztásnak számít");
  const inlineChips = quickPicks === true && !timeOnly && !disabled;
  const cellLabel = timeOnly ? t("Time", "Čas", "Időpont") : t("Deadline", "Termín", "Határidő");

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <div className="flex min-h-4.5 items-center justify-between gap-2">
        <span className="type-overline flex items-center gap-1.5 text-gray-500">
          {cellLabel}
          {labelAdornment}
        </span>
        {showHint && overdue > 0 && (
          <span data-testid="task-detail-overdue" className="whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2 text-micro font-semibold text-rose-700">
            {t(`${n} ${n === 1 ? "day" : "days"} overdue`, `${n} ${n === 1 ? "deň" : few ? "dni" : "dní"} po termíne`, `${n} napja lejárt`)}
          </span>
        )}
        {showHint && overdue === 0 && !done && draft.deadline === todayStr() && (
          <span className="whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 text-micro font-semibold text-amber-700">
            {t("Due today", "Dnes", "Ma esedékes")}
          </span>
        )}
      </div>
      <button
        ref={anchorRef}
        type="button"
        data-testid="task-detail-deadline"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 w-full items-center gap-2 rounded-md border bg-white px-3 text-left text-ui font-medium shadow-2xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring disabled:cursor-not-allowed disabled:opacity-60 ${
          open ? "border-entity-solid ring-2 ring-entity-ring" : overdue > 0 ? "border-rose-300 hover:bg-gray-50" : "border-gray-200 hover:bg-gray-50"
        }`}
      >
        <CellIcon className={`size-4 shrink-0 ${overdue > 0 ? "text-rose-500" : "text-gray-400"}`} />
        <span className="min-w-0 flex-1 truncate">
          {timeOnly ? (
            draft.deadlineTime ? (
              <span className="font-bold tabular-nums text-gray-900">{draft.deadlineTime}</span>
            ) : (
              <span className="text-gray-400">{t("No time", "Bez času", "Nincs időpont")}</span>
            )
          ) : draft.deadline ? (
            <>
              <span className="font-bold tabular-nums text-gray-900">{formatDateLocalized(draft.deadline, lang)}</span>
              {!dateOnly && draft.deadlineTime && <span className="text-gray-500"> · {draft.deadlineTime}</span>}
            </>
          ) : (
            <span className="text-gray-400">{t("No deadline", "Bez termínu", "Nincs határidő")}</span>
          )}
        </span>
        <ChevronDown className={`size-3.5 shrink-0 text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {inlineChips && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          {postpones ? (
            <span className="type-meta font-semibold text-amber-600" data-testid="deadline-will-postpone">
              {postponeHint}
            </span>
          ) : (
            <span />
          )}
          <QuickDeadlineChips value={draft.deadline} min={minDeadline} onPick={(date) => onChange({ deadline: date })} t={t} />
        </div>
      )}

      <AnchoredPopover
        anchorRef={anchorRef}
        open={open}
        onClose={() => setOpen(false)}
        align="left"
        role="dialog"
        aria-label={cellLabel}
        data-testid="task-detail-deadline-popover"
        className="w-80 max-w-[calc(100vw-1rem)] space-y-3 p-3.5 text-ui"
      >
        {!timeOnly && (
          <label className="grid gap-1.5">
            <span className="type-label text-gray-600">{t("Date", "Dátum", "Dátum")}</span>
            <input
              type="date"
              required={!dateOnly}
              value={draft.deadline}
              min={minDeadline || undefined}
              onChange={(e) => {
                // The input sits in a pop-over outside the form, so `required` stops nothing: a cleared
                // (or half-typed) date must not become an empty deadline, which the server skips and
                // the next pull overwrites. Only a date-only field ("Bez termínu") may be empty.
                if (!e.target.value && !dateOnly) return;
                onChange({ deadline: clampDeadline(e.target.value, minDeadline) });
              }}
              className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui tabular-nums outline-none focus:border-entity-solid"
            />
          </label>
        )}
        {!dateOnly && (
          <div className="grid gap-1.5">
            <span className="type-label text-gray-600">{t("Time", "Čas", "Időpont")}</span>
            <DeadlineTimePicker value={draft.deadlineTime || ""} onChange={(v) => onChange({ deadlineTime: v })} t={t} />
          </div>
        )}
        {!quickPicks && !timeOnly && <QuickDeadlineChips value={draft.deadline} min={minDeadline} onPick={(date) => onChange({ deadline: date })} t={t} />}
        {!timeOnly && (postpones || (task.deadlineMoves ?? 0) > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            <DeadlinePostponedBadge task={task} language={lang} t={t} />
            {postpones && (
              <span className="type-meta font-semibold text-amber-600" data-testid={inlineChips ? undefined : "deadline-will-postpone"}>
                {postponeHint}
              </span>
            )}
          </div>
        )}
      </AnchoredPopover>
    </div>
  );
}
