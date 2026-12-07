import { Repeat } from "lucide-react";
import type { RecurringTaskTemplate, Task, TaskRecurrence } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { describeRecurrence } from "../../../utils/recurringTasks";
import { isClickUpTask } from "../../../utils/clickupTasks";
import { TaskSwitchRow } from "../controls/TaskSwitchRow";
import { TaskRecurrenceFields, createDefaultRecurrence } from "../../TaskRecurrenceFields";

/**
 * The "Repeat" row of the detail page's Details grid, plus the recurrence block under the grid.
 * Render it as a direct child of the grid: it adds one cell, and a full-width one while the switch is on.
 *
 * - A plain task: the switch "Make this task repeat". `recurrence` is the pending series (null = off);
 *   nothing is converted here: the page's explicit save does it (`convertTaskToRecurring`).
 * - An occurrence of a series: no switch, a "Part of a recurring series" note with a link to the series.
 * - ClickUp tasks, archived tasks, a viewer who may not edit, or a page without the series list: no switch.
 */
export function TaskRepeatField({
  task,
  recurrence,
  onRecurrenceChange,
  canEdit,
  templates,
  canConvert,
  onEditSeries,
  lang,
  t,
}: {
  task: Task;
  recurrence: TaskRecurrence | null;
  onRecurrenceChange: (next: TaskRecurrence | null) => void;
  canEdit: boolean;
  templates?: RecurringTaskTemplate[];
  /** The page may write the series list (`recurringTasks` and `setRecurringTasks` were given). */
  canConvert: boolean;
  /** Opens the series template (the sidebar's template mode). Without it the note links to the task list. */
  onEditSeries?: (templateId: string) => void;
  lang: Language;
  t: Translate;
}) {
  if (isClickUpTask(task)) return null;

  if (task.recurringSourceId) {
    // An archived occurrence is history: it no longer shows what the series does next.
    if (!templates || task.archived) return null;
    const series = templates.find((r) => r.id === task.recurringSourceId);
    return (
      <div className="grid min-w-0 gap-1.5" data-testid="task-detail-series-note">
        <span className="type-label text-gray-600">{t("Repeat", "Opakovanie", "Ismétlés")}</span>
        <div className="flex min-h-9 items-center gap-2.5 rounded-md border border-entity-border bg-entity-subtle px-3 text-ui font-medium text-entity-text">
          <Repeat className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {(series && describeRecurrence(series.recurrence, lang)) ||
              t("Part of a recurring series", "Súčasť opakovanej série", "Egy ismétlődő sorozat része")}
          </span>
          {series && onEditSeries ? (
            <button
              type="button"
              data-testid="task-detail-edit-series"
              onClick={() => onEditSeries(series.id)}
              className="shrink-0 cursor-pointer border-0 bg-transparent p-0 font-semibold underline hover:opacity-80"
            >
              {t("Edit series", "Upraviť sériu", "Sorozat szerkesztése")}
            </button>
          ) : (
            <a href="#tasks" data-testid="task-detail-edit-series" className="shrink-0 font-semibold underline hover:opacity-80">
              {t("Edit series", "Upraviť sériu", "Sorozat szerkesztése")}
            </a>
          )}
        </div>
      </div>
    );
  }

  if (!canConvert || !canEdit || task.archived) return null;

  const label = t("Make this task repeat", "Nastaviť opakovanie úlohy", "Feladat ismétlődővé tétele");
  return (
    <>
      <div className="grid min-w-0 gap-1.5">
        <span className="type-label text-gray-600">{t("Repeat", "Opakovanie", "Ismétlés")}</span>
        <TaskSwitchRow
          density="inline"
          icon={<Repeat />}
          title={label}
          checked={recurrence !== null}
          testId="task-detail-repeat"
          onChange={(next) => onRecurrenceChange(next ? createDefaultRecurrence(task.deadline) : null)}
        />
      </div>
      {recurrence && (
        <div className="min-w-0 ws-md:col-span-2" data-testid="task-detail-repeat-fields">
          <TaskRecurrenceFields recurrence={recurrence} onChange={onRecurrenceChange} t={t} language={lang} />
        </div>
      )}
    </>
  );
}
