import React from "react";
import type { Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { todayStr } from "../../../utils/taskDeadline";
import { QuickDeadlineChips } from "../../TaskDeadlineExtras";
import { TaskAssigneeField } from "../controls/TaskAssigneeField";
import { TaskPrioritySegment } from "../controls/TaskPrioritySegment";
import { TaskDeadlineField } from "../detail/TaskDeadlineField";
import { DICTATED_RING, DictatedBadge } from "./ComposerBits";
import type { Priority, Translate } from "./composerModel";

/** The deadline field wants a task for its "postponed" note only; a new task never moved. */
const NEW_TASK = { deadlineMoves: 0 } as Task;

const QUICK_PICKS = ["today", "tomorrow", "friday", "plusWeek"] as const;

const Cell: React.FC<{ label: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, className = "", children }) => (
  <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
    <div className="flex min-h-4.5 items-center">
      <span className="type-overline flex items-center gap-1.5 text-gray-500">{label}</span>
    </div>
    {children}
  </div>
);

/**
 * "Hlavné vlastnosti úlohy" of the new task window: priority, assignee and deadline in the strip
 * layout of the sidebar (`TaskPropertiesStrip`, panel density), with the quick picks on a row of their
 * own under the three cells. The controls are the shared ones; this only wires the composer's state
 * to them (the strip itself wants a whole stored task and offers co-assignees, which a new task has
 * no use for, so the three cells are composed here in its layout).
 *
 * A repeating task takes its dates from the repeat rule: the deadline cell then shows only the time
 * and the quick picks go away.
 */
export function ComposerProperties({
  t,
  language,
  users,
  priority,
  onPriority,
  assignee,
  onAssignee,
  deadline,
  deadlineTime,
  onDeadline,
  onDeadlineTime,
  repeat,
  dictated,
  compact,
}: {
  t: Translate;
  language: Language;
  users: UserProfile[];
  priority: Priority;
  onPriority: (next: Priority) => void;
  assignee: string;
  onAssignee: (name: string) => void;
  deadline: string;
  deadlineTime: string;
  onDeadline: (date: string) => void;
  onDeadlineTime: (time: string) => void;
  repeat: boolean;
  /** Which of the cells a dictation filled (shown as a mark until edited). */
  dictated: { priority: boolean; assignee: boolean; deadline: boolean };
  compact: boolean;
}) {
  const mark = t("From dictation", "Z diktátu", "Diktálásból");
  const min = todayStr();
  return (
    <section
      aria-label={t("Main task properties", "Hlavné vlastnosti úlohy", "A feladat fő tulajdonságai")}
      data-testid="task-composer-properties"
      className={`flex flex-col gap-2.5 border-t border-gray-200 ${compact ? "px-4 py-3" : "px-5 py-4"}`}
    >
      <div className="flex flex-wrap gap-x-3 gap-y-3.5">
        <Cell label={<>{t("Priority", "Priorita", "Prioritás")}{dictated.priority && <DictatedBadge label={mark} />}</>} className="grow-[1.3] basis-62">
          <div className={dictated.priority ? DICTATED_RING : ""}>
            <TaskPrioritySegment value={priority} t={t} testIdPrefix="task-composer-priority" onChange={onPriority} />
          </div>
        </Cell>
        <Cell label={<>{t("Assignee", "Riešiteľ", "Felelős")}{dictated.assignee && <DictatedBadge label={mark} />}</>} className="grow basis-47">
          <div className={dictated.assignee ? DICTATED_RING : ""}>
            <TaskAssigneeField value={assignee} users={users} t={t} allowEmpty onChange={onAssignee} />
          </div>
        </Cell>
        <TaskDeadlineField
          task={NEW_TASK}
          draft={{ deadline, deadlineTime }}
          done={false}
          minDeadline={min}
          postpones={false}
          disabled={false}
          lang={language}
          t={t}
          quickPicks="outside"
          timeOnly={repeat}
          overdueHint={false}
          labelAdornment={dictated.deadline ? <DictatedBadge label={mark} /> : undefined}
          className={`grow basis-47 ${dictated.deadline ? "[&>button]:ring-2 [&>button]:ring-blue-200" : ""}`}
          onChange={(patch) => {
            if (patch.deadline !== undefined) onDeadline(patch.deadline);
            if (patch.deadlineTime !== undefined) onDeadlineTime(patch.deadlineTime);
          }}
        />
      </div>
      {repeat ? (
        <p className="m-0 flex items-center gap-1.5 text-micro text-gray-500">
          {t(
            "The dates come from the repeat rule under Details.",
            "Termíny určuje opakovanie v časti Detaily.",
            "A határidőket a Részletek alatti ismétlési szabály adja.",
          )}
        </p>
      ) : (
        <QuickDeadlineChips variant="composer" picks={QUICK_PICKS} value={deadline} min={min} onPick={onDeadline} t={t} />
      )}
    </section>
  );
}
