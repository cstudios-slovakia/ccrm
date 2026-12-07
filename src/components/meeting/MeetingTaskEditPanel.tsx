import React, { useId, useState } from "react";
import type { Task, UserProfile } from "../../types";
import { parseNotesToBlocks, serializeTaskDescription } from "../../utils/blockNotes";
import { formatDateLocalized } from "../../utils/localTime";
import { BlockEditor } from "../BlockEditor";
import { TaskAssigneeField } from "../tasks/controls/TaskAssigneeField";
import { TaskPrioritySegment } from "../tasks/controls/TaskPrioritySegment";
import { TaskStatusSelect } from "../tasks/controls/TaskStatusSelect";
import { TaskDeadlineField } from "../tasks/detail/TaskDeadlineField";
import { TaskPanelFooter } from "../tasks/panel/TaskPanelFooter";
import { TaskPanelHeader } from "../tasks/panel/TaskPanelHeader";
import { TaskSidePanel } from "../tasks/panel/TaskSidePanel";
import { useTaskPanelClose } from "../tasks/panel/useTaskPanelClose";
import { meetingStatusStates, meetingStatusToTaskState, taskStateToMeetingStatus } from "./meetingTaskStatus";
import type { MeetingTask } from "../MeetingRoomView";

type Translate = (en: string, sk: string, hu: string) => string;

/** The deadline field wants a task for its "postponed" note only; a suggestion has none. */
const NO_TASK = { deadlineMoves: 0 } as Task;

/** The colours the app starts with for the built-in states (App.tsx); Settings overrides them. */
const DEFAULT_STATE_COLORS: Record<string, string> = { New: "#3b82f6", "In progress": "#f59e0b", Blocked: "#ef4444", Done: "#10b981" };

const SECTION = "flex flex-col gap-3 border-t border-gray-200 px-5 py-4";
const FIELD_LABEL = "type-label text-gray-600";

const Cell: React.FC<{ label: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, className = "", children }) => (
  <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
    <div className="flex min-h-4.5 items-center">
      <span className="type-overline text-gray-500">{label}</span>
    </div>
    {children}
  </div>
);

/**
 * The edit panel of one task suggestion of a meeting (artboard `Meeting` of docs/TASK-VIEWS-REDESIGN.md):
 * a task side panel without the activity pane. The draft lives here; "Uložiť zmeny" hands it to `onSave`,
 * which stores it (and creates the task when an assignee was set), then the panel slides out.
 *
 * The status control shows task statuses; the stored `MeetingTask.status` stays `todo | in_progress | done`
 * (see `meetingTaskStatus.ts`), so saved meetings and the MCP tools are unchanged. The strip is composed
 * from the shared controls here because `TaskPropertiesStrip` wants a stored task and offers every state.
 */
export const MeetingTaskEditPanel: React.FC<{
  task: MeetingTask;
  /** The meeting's date (YYYY-MM-DD) for "Suggested from the meeting …". */
  meetingDate?: string;
  /** The real task already exists (assigning it created it). */
  created: boolean;
  users: UserProfile[];
  taskStates: string[];
  /** Settings colours of the task states; the built-in four are the default. */
  taskStateColors?: Record<string, string>;
  systemLanguage: "en" | "sk" | "hu";
  onSave: (task: MeetingTask) => void;
  onClose: () => void;
  t: Translate;
}> = ({ task, meetingDate, created, users, taskStates, taskStateColors = DEFAULT_STATE_COLORS, systemLanguage, onSave, onClose, t }) => {
  const [draft, setDraft] = useState<MeetingTask>(task);
  const update = (patch: Partial<MeetingTask>) => setDraft((prev) => ({ ...prev, ...patch }));
  const { closing, requestClose } = useTaskPanelClose(onClose);
  const titleId = useId();

  const offeredStates = meetingStatusStates(taskStates);
  const status = meetingStatusToTaskState(draft.status, taskStates);
  const when = meetingDate ? formatDateLocalized(meetingDate, systemLanguage) : "";
  const subtitle = created
    ? t(`Suggested from the meeting ${when} · task created`, `Navrhnuté zo stretnutia ${when} · úloha je vytvorená`, `Javasolva a(z) ${when} megbeszélésből · feladat létrehozva`)
    : t(
        `Suggested from the meeting ${when} · not created yet`,
        `Navrhnuté zo stretnutia ${when} · úloha ešte nie je vytvorená`,
        `Javasolva a(z) ${when} megbeszélésből · még nincs létrehozva`,
      );

  const save = () => {
    onSave(draft);
    requestClose();
  };

  return (
    <TaskSidePanel
      testId="meeting-task-panel"
      ariaLabel={draft.title || t("Task suggestion", "Návrh úlohy", "Feladatjavaslat")}
      closing={closing}
      onRequestClose={requestClose}
      t={t}
      header={
        <TaskPanelHeader
          kind="suggestion"
          title={draft.title}
          titleId={titleId}
          meta={when ? <span data-testid="meeting-task-panel-subtitle">{subtitle}</span> : undefined}
          onClose={requestClose}
          lang={systemLanguage}
          t={t}
        />
      }
      main={
        <>
          <section aria-label={t("Main task properties", "Hlavné vlastnosti úlohy", "A feladat fő tulajdonságai")} className="flex flex-wrap gap-x-3 gap-y-3.5 border-t border-gray-200 px-5 py-4">
            <Cell label={t("Status", "Stav", "Állapot")} className="grow basis-47">
              <TaskStatusSelect
                value={status}
                taskStates={offeredStates}
                taskStateColors={taskStateColors}
                t={t}
                onChange={(next) => update({ status: taskStateToMeetingStatus(next, taskStates) })}
              />
            </Cell>
            <Cell label={t("Priority", "Priorita", "Prioritás")} className="grow-[1.3] basis-62">
              <TaskPrioritySegment value={draft.priority} t={t} testIdPrefix="meeting-task-priority" onChange={(priority) => update({ priority })} />
            </Cell>
            <Cell label={t("Assignee", "Riešiteľ", "Felelős")} className="grow basis-47">
              <TaskAssigneeField value={draft.assignedUser} users={users} t={t} allowEmpty onChange={(assignedUser) => update({ assignedUser })} />
            </Cell>
            <TaskDeadlineField
              task={NO_TASK}
              draft={{ deadline: draft.dueDate, deadlineTime: "" }}
              done={draft.status === "done"}
              minDeadline=""
              postpones={false}
              disabled={false}
              lang={systemLanguage}
              t={t}
              dateOnly
              overdueHint={false}
              className="grow basis-47"
              onChange={(patch) => {
                if (patch.deadline !== undefined) update({ dueDate: patch.deadline });
              }}
            />
          </section>

          <section className={SECTION}>
            <h2 className="type-card-title text-gray-900">{t("Description", "Popis", "Leírás")}</h2>
            <div className="min-h-22 rounded-md transition-colors focus-within:ring-2 focus-within:ring-entity-ring">
              <BlockEditor
                key={task.id}
                compact
                fillHeight
                initialBlocks={parseNotesToBlocks(draft.description)}
                onChange={(blocks) => update({ description: serializeTaskDescription(blocks) })}
                systemLanguage={systemLanguage}
                exportTitle={draft.title}
                placeholder={t(
                  "Write task description... (type '/' for blocks)",
                  "Napíšte popis úlohy... (napíšte '/' pre bloky)",
                  "Írja be a feladat leírását... ('/' a blokkokhoz)",
                )}
              />
            </div>
            <p className="type-meta text-gray-500">
              {t("Type '/' for blocks and formatting", "Napíšte „/“ pre bloky a formátovanie", "Írjon „/” jelet a blokkokhoz és a formázáshoz")}
            </p>
          </section>

          <section className={`${SECTION} gap-3.5`}>
            <h2 className="type-card-title text-gray-900">{t("Details", "Detaily", "Részletek")}</h2>
            <label className="grid min-w-0 gap-1.5">
              <span className={FIELD_LABEL}>{t("Task Title", "Názov úlohy", "Feladat címe")}</span>
              <input
                type="text"
                data-testid="meeting-task-title"
                value={draft.title}
                onChange={(e) => update({ title: e.target.value })}
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui font-medium shadow-2xs outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
              />
            </label>
            <label className="grid min-w-0 gap-1.5 sm:max-w-[13.5rem]">
              <span className={FIELD_LABEL}>{t("Start date", "Dátum začiatku", "Kezdő dátum")}</span>
              <input
                type="date"
                data-testid="meeting-task-start-date"
                value={draft.startDate || ""}
                onChange={(e) => update({ startDate: e.target.value })}
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui tabular-nums shadow-2xs outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
              />
            </label>
          </section>
        </>
      }
      footer={
        <TaskPanelFooter
          onSecondary={requestClose}
          secondaryLabel={t("Cancel", "Zrušiť", "Mégse")}
          secondaryIcon={<></>}
          secondaryTestId="meeting-task-cancel-btn"
          onSave={save}
          saveTestId="meeting-task-save-btn"
          t={t}
        />
      }
    />
  );
};
