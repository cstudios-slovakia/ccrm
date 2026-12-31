import React from "react";
import { ArrowRight, ExternalLink, FileCode2, Plus, Trash2, Unlink } from "lucide-react";
import type {
  AdvancedTaskNode,
  ChainDeadlineMode,
  TaskChainRule,
} from "../../../utils/advancedTasksApi";
import { findStepInChains } from "../../../utils/taskChainModel";
import { projectDisplayName } from "../../../utils/projects";
import { staleLeadIdsForTasks } from "../../../utils/taskLeadPicker";
import { taskCategoryOptions } from "../../../utils/taskCategory";
import { parseNotesToBlocks, serializeTaskDescription } from "../../../utils/blockNotes";
import { replacePrimaryAssignee } from "../../../utils/taskAssignees";
import { BlockEditor } from "../../BlockEditor";
import { TaskTagMentionInput } from "../../TaskTagMentionInput";
import type { MentionEntity } from "../../TaskPillText";
import { CustomSelect } from "../../ui/CustomSelect";
import { ClientSelect } from "../../ui/ClientSelect";
import { AgencyWorkerSelect } from "../../agency/AgencyWorkerSelect";
import { FieldLabel, SELECT_TRIGGER } from "../composer/ComposerBits";
import { ComposerProperties } from "../composer/ComposerProperties";
import { TaskCoAssignees } from "../TaskCoAssignees";
import { TaskStatusSelect } from "../controls/TaskStatusSelect";
import { TaskPrioritySegment } from "../controls/TaskPrioritySegment";
import { TaskAssigneeField } from "../controls/TaskAssigneeField";
import { TaskSwitchRow } from "../controls/TaskSwitchRow";
import { TaskSidePanel } from "../panel/TaskSidePanel";
import { TaskPanelHeader } from "../panel/TaskPanelHeader";
import { TaskPanelFooter } from "../panel/TaskPanelFooter";
import { useTaskPanelClose } from "../panel/useTaskPanelClose";
import type { AdvancedTaskSharedLookups } from "./AdvancedTaskFormCard";
import { TaskSpecsAndCriteriaBox } from "./TaskSpecsAndCriteriaBox";
import { TaskAcceptanceCriteriaSection } from "../TaskAcceptanceCriteriaSection";

export type SlideoutTarget =
  | { kind: "prereq"; id: string }
  | { kind: "ruleStep"; ruleId: string; stepId: string }
  | { kind: "dependent"; id: string }
  | null;

interface TaskNodeSlideoutProps {
  target: SlideoutTarget;
  root: AdvancedTaskNode;
  subtasks: AdvancedTaskNode[];
  prerequisites: AdvancedTaskNode[];
  dependents: AdvancedTaskNode[];
  queuedFollowups: TaskChainRule[];
  lookups: AdvancedTaskSharedLookups;
  onClose: () => void;
  onUpdatePrereq: (id: string, patch: Partial<AdvancedTaskNode>) => void;
  onRemovePrereq: (id: string) => void;
  onUpdateStep: (ruleId: string, stepId: string, patch: Partial<TaskChainRule>) => void;
  onDeleteStep: (ruleId: string, stepId: string) => void;
  onAddNextInChain: (ruleId: string) => void;
  onOpenTask: (taskId: string) => void;
}

export const TaskNodeSlideout: React.FC<TaskNodeSlideoutProps> = ({
  target,
  root,
  subtasks,
  prerequisites,
  dependents,
  queuedFollowups,
  lookups,
  onClose,
  onUpdatePrereq,
  onRemovePrereq,
  onUpdateStep,
  onDeleteStep,
  onAddNextInChain,
  onOpenTask,
}) => {
  const {
    leads,
    projects,
    tickets,
    users,
    taskStates,
    taskStateColors,
    agencyEnabled,
    leadStageGroups,
    leadStateParents,
    canManageSpecs,
    availableSpecs,
    existingTags,
    mentionEntities,
    systemLanguage,
  } = lookups;

  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const { closing, requestClose } = useTaskPanelClose(onClose);

  if (!target) return null;

  const projectOptions = [
    { value: "", label: t("None", "Žiadny", "Nincs") },
    ...projects.map((p) => ({
      value: p.id,
      label: projectDisplayName(p, leads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt")),
    })),
  ];

  const ticketOptions = [
    { value: "", label: t("None", "Žiadny", "Nincs") },
    ...tickets.slice(0, 200).map((tk) => ({
      value: tk.id,
      label: `${tk.ticketNumber ? `#${tk.ticketNumber} ` : ""}${tk.title}`,
      searchText: `${tk.ticketNumber || ""} ${tk.title}`,
    })),
  ];

  const toggleSpec = (current: string[], specId: string) =>
    current.includes(specId) ? current.filter((x) => x !== specId) : [...current, specId];

  // --- Dependent (read-only summary + open) ---
  if (target.kind === "dependent") {
    const dep = dependents.find((d) => d.id === target.id);
    if (!dep) return null;
    return (
      <TaskSidePanel
        t={t}
        closing={closing}
        onRequestClose={requestClose}
        ariaLabel={dep.title}
        testId="task-node-slideout"
        header={
          <TaskPanelHeader
            overline={t("Active dependent", "Aktívna nadväzujúca", "Aktív követő")}
            title={dep.title}
            onClose={requestClose}
            lang={systemLanguage}
            t={t}
          />
        }
        main={
          <div className="space-y-4 px-5 pb-6">
            <div className="flex flex-wrap items-center gap-2 text-ui text-gray-600">
              <span className="rounded bg-sky-50 px-2 py-0.5 text-caption font-semibold uppercase text-sky-700">
                {dep.status}
              </span>
              <span className="tabular-nums">{dep.deadline}</span>
            </div>
            {dep.description && (
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-ui text-gray-700">
                <BlockEditor
                  key={`dep-ro-${dep.id}`}
                  readOnly
                  compact
                  initialBlocks={parseNotesToBlocks(dep.description)}
                  onChange={() => {}}
                  systemLanguage={systemLanguage === "sk" || systemLanguage === "hu" ? systemLanguage : "en"}
                />
              </div>
            )}
          </div>
        }
        footer={
          <TaskPanelFooter
            t={t}
            onSecondary={() => {
              requestClose();
              onOpenTask(dep.id);
            }}
            secondaryIcon={<ExternalLink className="size-4" />}
            secondaryLabel={t("Open full task", "Otvoriť celú úlohu", "Teljes feladat")}
            onSave={requestClose}
            saveLabel={t("Done", "Hotovo", "Kész")}
          />
        }
      />
    );
  }

  // --- Prerequisite editor ---
  if (target.kind === "prereq") {
    const prereq = prerequisites.find((p) => p.id === target.id);
    if (!prereq) return null;
    const isDraft = prereq.id.startsWith("tmp-");
    const assignees = prereq.assignees || [];
    const specIds = prereq.dev_spec_ids ?? (prereq.dev_specs?.map((s) => s.id) ?? []);
    const update = (patch: Partial<AdvancedTaskNode>) => onUpdatePrereq(prereq.id, patch);

    const onAssignEntity = (entity: MentionEntity) => {
      if (entity.type === "user") {
        update({ assignees: replacePrimaryAssignee(assignees, entity.name).assignedUsers });
      } else if (entity.type === "project") {
        update({ related_project_id: entity.id });
      } else if (entity.type === "client" || entity.type === "lead") {
        update({ related_lead_id: entity.id });
      }
    };

    return (
      <TaskSidePanel
        t={t}
        closing={closing}
        onRequestClose={requestClose}
        ariaLabel={prereq.title || t("Prerequisite task", "Predchádzajúca úloha", "Előfeltétel")}
        testId="task-node-slideout"
        header={
          <TaskPanelHeader
            overline={
              isDraft
                ? t("New prerequisite", "Nová predchádzajúca", "Új előfeltétel")
                : t("Prerequisite", "Predchádzajúca úloha", "Előfeltétel")
            }
            title={prereq.title}
            titleSlot={
              <TaskTagMentionInput
                multiline
                rows={1}
                autoFocus={isDraft && !prereq.title}
                value={prereq.title}
                onChange={(v) => update({ title: v })}
                existingTags={existingTags}
                mentionEntities={mentionEntities}
                onAssignEntity={onAssignEntity}
                placeholder={t("Prerequisite task title…", "Názov predchádzajúcej úlohy…", "Előfeltétel címe…")}
                className="box-border min-h-11 w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2 text-title-sm font-semibold text-gray-900 outline-none focus:border-entity-solid focus:ring-3 focus:ring-entity-ring"
              />
            }
            meta={
              <div className="flex items-center gap-2">
                <TaskStatusSelect
                  variant="chip"
                  size="sm"
                  value={prereq.status}
                  taskStates={taskStates}
                  taskStateColors={taskStateColors}
                  t={t}
                  onChange={(status) => update({ status })}
                />
                {!isDraft && (
                  <button
                    type="button"
                    onClick={() => onOpenTask(prereq.id)}
                    className="inline-flex cursor-pointer items-center gap-1 text-caption font-semibold text-indigo-700 hover:underline"
                  >
                    <ExternalLink className="size-3" />
                    {t("Open task", "Otvoriť", "Megnyitás")}
                  </button>
                )}
              </div>
            }
            onClose={requestClose}
            lang={systemLanguage}
            t={t}
          />
        }
        main={
          <div className="flex flex-col">
            <div className="px-5 pb-4">
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Description", "Popis", "Leírás")}</FieldLabel>
                <div
                  data-testid="slideout-description-editor"
                  className="box-border flex max-h-72 min-h-24 w-full cursor-text flex-col overflow-y-auto rounded-md border border-gray-200 bg-white px-3 py-1.5 text-ui text-gray-800 focus-within:border-entity-solid focus-within:ring-3 focus-within:ring-entity-ring"
                >
                  <BlockEditor
                    key={`slide-pre-${prereq.id}`}
                    compact
                    fillHeight
                    initialBlocks={parseNotesToBlocks(prereq.description || "")}
                    onChange={(blocks) => update({ description: serializeTaskDescription(blocks) })}
                    systemLanguage={systemLanguage === "sk" || systemLanguage === "hu" ? systemLanguage : "en"}
                    exportTitle={prereq.title || "prerequisite"}
                    placeholder={t(
                      "Details, links, checklists… (type '/' for blocks)",
                      "Podrobnosti, odkazy, zoznamy… (napíšte '/' pre bloky)",
                      "Részletek, linkek, teendők… ('/' a blokkokhoz)",
                    )}
                  />
                </div>
              </div>
            </div>

            <ComposerProperties
              t={t}
              language={systemLanguage}
              users={users}
              priority={prereq.priority}
              onPriority={(priority) => update({ priority })}
              assignee={assignees[0] || ""}
              onAssignee={(name) => update({ assignees: replacePrimaryAssignee(assignees, name).assignedUsers })}
              deadline={prereq.deadline}
              deadlineTime={prereq.deadline_time || "16:00"}
              onDeadline={(deadline) => deadline && update({ deadline })}
              onDeadlineTime={(deadline_time) => update({ deadline_time })}
              repeat={false}
              dictated={{ priority: false, assignee: false, deadline: false }}
              compact
            />

            {assignees.length > 0 && (
              <div className="border-t border-gray-100 px-5 py-2.5">
                <TaskCoAssignees
                  assignedUsers={assignees}
                  users={users}
                  canEdit
                  update={(patch) => {
                    if ("assignedUsers" in patch && patch.assignedUsers) {
                      update({ assignees: patch.assignedUsers });
                    }
                  }}
                  t={t}
                />
              </div>
            )}

            <div className="space-y-3 border-t border-gray-200 px-5 py-4">
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Lead / client", "Lead / klient", "Lead / ügyfél")}</FieldLabel>
                <ClientSelect
                  unstyled
                  leads={leads}
                  excludeIds={staleLeadIdsForTasks(leads, projects, leadStageGroups, leadStateParents, prereq.related_lead_id || "")}
                  value={prereq.related_lead_id || ""}
                  onChange={(id) => update({ related_lead_id: id || null })}
                  showCity={false}
                  showKind
                  addKind="lead"
                  placeholder={t("Search…", "Vyhľadať…", "Keresés…")}
                  noneLabel={prereq.related_lead_id ? t("None", "Žiadny", "Nincs") : undefined}
                  className={SELECT_TRIGGER}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t("Project", "Projekt", "Projekt")}</FieldLabel>
                  <CustomSelect
                    unstyled
                    searchable
                    value={prereq.related_project_id || ""}
                    onChange={(v) => update({ related_project_id: v || null })}
                    options={projectOptions}
                    className={SELECT_TRIGGER}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t("Category", "Kategória", "Kategória")}</FieldLabel>
                  <CustomSelect
                    unstyled
                    value={prereq.category || ""}
                    onChange={(v) => update({ category: v || null })}
                    options={taskCategoryOptions(t)}
                    className={SELECT_TRIGGER}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Ticket", "Tiket", "Jegy")}</FieldLabel>
                <CustomSelect
                  unstyled
                  searchable
                  value={prereq.related_ticket_id || ""}
                  onChange={(v) => update({ related_ticket_id: v || null })}
                  options={ticketOptions}
                  className={SELECT_TRIGGER}
                />
              </div>
              {agencyEnabled && (
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t("Agency Worker", "Agentúrny pracovník", "Kölcsönzött dolgozó")}</FieldLabel>
                  <AgencyWorkerSelect
                    unstyled
                    value={prereq.related_agency_worker_id || ""}
                    onChange={(v) => update({ related_agency_worker_id: v || null })}
                    lang={systemLanguage}
                    className={SELECT_TRIGGER}
                  />
                </div>
              )}

              <TaskSwitchRow
                density="inline"
                title={t("Requires conclusion", "Vyžaduje záver", "Összegzés szükséges")}
                checked={Boolean(prereq.requires_conclusion)}
                onChange={(requires_conclusion) => update({ requires_conclusion })}
              />

              <TaskSpecsAndCriteriaBox
                nodeId={prereq.id}
                relatedProjectId={prereq.related_project_id}
                selectedSpecIds={specIds}
                acceptanceCriteria={prereq.acceptance_criteria || []}
                canManageSpecs={canManageSpecs}
                availableSpecs={availableSpecs}
                projects={projects}
                workspaceFiles={lookups.workspaceFiles}
                stagedUploads={lookups.stagedUploadsByNode[prereq.id] || []}
                stagedCopies={lookups.stagedCopiesByNode[prereq.id] || []}
                fileRefreshTick={lookups.fileRefreshTick}
                systemLanguage={systemLanguage}
                onChangeSpecIds={(dev_spec_ids) => update({ dev_spec_ids })}
                onChangeCriteria={(acceptance_criteria) => update({ acceptance_criteria })}
                onStageUpload={lookups.onStageUpload}
                onRemoveStagedUpload={lookups.onRemoveStagedUpload}
                onStageCopySource={lookups.onStageCopySource}
                onRemoveStagedCopy={lookups.onRemoveStagedCopy}
              />
            </div>
          </div>
        }
        footer={
          <TaskPanelFooter
            t={t}
            onSecondary={() => {
              onRemovePrereq(prereq.id);
              onClose();
            }}
            secondaryIcon={isDraft ? <Trash2 className="size-4" /> : <Unlink className="size-4" />}
            secondaryLabel={
              isDraft
                ? t("Delete draft", "Odstrániť návrh", "Vázlat törlése")
                : t("Remove prerequisite", "Odobrať väzbu", "Előfeltétel törlése")
            }
            onSave={requestClose}
            saveLabel={t("Done", "Hotovo", "Kész")}
          />
        }
      />
    );
  }

  // --- On-Done chain step editor ---
  const located = findStepInChains(queuedFollowups, target.stepId);
  if (!located) return null;
  const { chainIndex, stepIndex, rule, step, isHead, isLocked } = located;
  const update = (patch: Partial<TaskChainRule>) => onUpdateStep(rule.id, step.id, patch);
  const anchorSubtask = rule.trigger_task_id !== root.id ? subtasks.find((s) => s.id === rule.trigger_task_id) : undefined;
  const anchorLabel = anchorSubtask
    ? `↳ ${anchorSubtask.title || t("Subtask", "Podúloha", "Alfeladat")}`
    : `${t("Root", "Hlavná", "Fő")}: ${root.title || t("Untitled", "Bez názvu", "Névtelen")}`;

  const fanInOptions = [
    { id: anchorSubtask ? anchorSubtask.id : root.id, title: anchorLabel },
    ...(anchorSubtask
      ? [{ id: root.id, title: `${t("Root", "Hlavná", "Fő")}: ${root.title || t("Untitled", "Bez názvu", "Névtelen")}` }]
      : []),
    ...prerequisites.map((p) => ({ id: p.id, title: p.title || t("Untitled prerequisite", "Predchádzajúca", "Előfeltétel") })),
    ...subtasks
      .filter((s) => !anchorSubtask || s.id !== anchorSubtask.id)
      .map((s) => ({ id: s.id, title: `↳ ${s.title || t("Subtask", "Podúloha", "Alfeladat")}` })),
  ];

  const onAssignEntity = (entity: MentionEntity) => {
    if (entity.type === "user") {
      update({ assignees: replacePrimaryAssignee(step.assignees || [], entity.name).assignedUsers });
    } else if (entity.type === "project") {
      update({ related_project_id: entity.id });
    } else if (entity.type === "client" || entity.type === "lead") {
      update({ related_lead_id: entity.id });
    }
  };

  return (
    <TaskSidePanel
      t={t}
      closing={closing}
      onRequestClose={requestClose}
      ariaLabel={step.title || t("On Done step", "Úloha po dokončení", "Kész utáni feladat")}
      testId="task-node-slideout"
      header={
        <TaskPanelHeader
          overline={
            isLocked
              ? t("Already spawned", "Už vytvorená", "Már létrejött")
              : `${t("On Done", "Po dokončení", "Kész után")}${anchorSubtask ? ` · ↳ ${anchorSubtask.title || t("Subtask", "Podúloha", "Alfeladat")}` : ""} · ${t("Chain", "Reťazec", "Lánc")} ${chainIndex + 1} · ${t("Step", "Krok", "Lépés")} ${stepIndex + 1}`
          }
          title={step.title}
          titleSlot={
            <TaskTagMentionInput
              multiline
              rows={1}
              autoFocus={!isLocked && !step.title}
              value={step.title}
              onChange={(v) => !isLocked && update({ title: v })}
              existingTags={existingTags}
              mentionEntities={mentionEntities}
              onAssignEntity={onAssignEntity}
              placeholder={t("Follow-up task title…", "Názov nadväzujúcej úlohy…", "Követő feladat címe…")}
              className="box-border min-h-11 w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2 text-title-sm font-semibold text-gray-900 outline-none focus:border-indigo-500 focus:ring-3 focus:ring-indigo-100 disabled:bg-gray-50"
            />
          }
          meta={
            isLocked && rule.spawned_task_id ? (
              <button
                type="button"
                onClick={() => onOpenTask(rule.spawned_task_id!)}
                className="inline-flex cursor-pointer items-center gap-1 text-caption font-semibold text-emerald-700 hover:underline"
              >
                <ExternalLink className="size-3" />
                {t("Open spawned task", "Otvoriť vytvorenú úlohu", "Létrejött feladat megnyitása")}
              </button>
            ) : undefined
          }
          onClose={requestClose}
          lang={systemLanguage}
          t={t}
        />
      }
      main={
        <div className="space-y-4 px-5 pb-6">
          <div className="flex flex-col gap-1.5">
            <FieldLabel>{t("Description", "Popis", "Leírás")}</FieldLabel>
            <div
              data-testid="slideout-description-editor"
              className="box-border flex max-h-72 min-h-24 w-full cursor-text flex-col overflow-y-auto rounded-md border border-gray-200 bg-white px-3 py-1.5 text-ui text-gray-800 focus-within:border-indigo-500 focus-within:ring-3 focus-within:ring-indigo-100"
            >
              <BlockEditor
                key={`slide-rule-${step.id}`}
                readOnly={isLocked}
                compact
                fillHeight
                initialBlocks={parseNotesToBlocks(step.description || "")}
                onChange={(blocks) => !isLocked && update({ description: serializeTaskDescription(blocks) })}
                systemLanguage={systemLanguage === "sk" || systemLanguage === "hu" ? systemLanguage : "en"}
                exportTitle={step.title || "follow-up"}
                placeholder={t(
                  "Details, links, checklists… (type '/' for blocks)",
                  "Podrobnosti, odkazy, zoznamy… (napíšte '/' pre bloky)",
                  "Részletek, linkek, teendők… ('/' a blokkokhoz)",
                )}
              />
            </div>
          </div>

          {/* Relative Due Date */}
          <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5">
            <div className="text-caption font-bold uppercase text-indigo-800">
              {t("Relative due date", "Relatívny termín", "Relatív határidő")}
            </div>
            <select
              disabled={isLocked}
              value={step.deadline_mode}
              onChange={(e) => update({ deadline_mode: e.target.value as ChainDeadlineMode })}
              className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-ui outline-none focus:border-indigo-400"
            >
              <option value="after_completion_workdays">{t("Workdays after completion (default)", "Pracovné dni po dokončení", "Munkanap a befejezés után")}</option>
              <option value="after_completion_days">{t("Calendar days after completion", "Kalendárne dni po dokončení", "Naptári nap a befejezés után")}</option>
              <option value="after_parent_deadline_workdays">{t("Workdays after parent deadline", "Pracovné dni po termíne", "Munkanap a szülő határideje után")}</option>
              <option value="after_parent_deadline_days">{t("Calendar days after parent deadline", "Kalendárne dni po termíne", "Naptári nap a szülő határideje után")}</option>
              <option value="fixed_date">{t("Fixed date", "Pevný dátum", "Fix dátum")}</option>
            </select>
            {step.deadline_mode === "fixed_date" ? (
              <input
                type="date"
                disabled={isLocked}
                value={step.fixed_deadline || ""}
                onChange={(e) => update({ fixed_deadline: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-ui outline-none"
              />
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-ui font-semibold text-gray-600">+</span>
                <input
                  type="number"
                  min={0}
                  max={365}
                  disabled={isLocked}
                  value={step.deadline_offset_days}
                  onChange={(e) =>
                    update({ deadline_offset_days: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-24 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-ui tabular-nums outline-none"
                />
                <span className="text-caption text-gray-600">
                  {step.deadline_mode.includes("workdays")
                    ? t("workdays (skips holidays)", "prac. dní (bez sviatkov)", "munkanap (ünnepnapok nélkül)")
                    : t("calendar days", "kalendárnych dní", "naptári nap")}
                </span>
              </div>
            )}
          </div>

          {/* Priority & Assignees */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <FieldLabel>{t("Priority", "Priorita", "Prioritás")}</FieldLabel>
              <TaskPrioritySegment
                value={step.priority}
                t={t}
                disabled={isLocked}
                onChange={(priority) => update({ priority })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel>{t("Assignee", "Riešiteľ", "Felelős")}</FieldLabel>
              <TaskAssigneeField
                value={step.assignees?.[0] || ""}
                users={users}
                t={t}
                disabled={isLocked}
                allowEmpty
                onChange={(name) =>
                  update({ assignees: replacePrimaryAssignee(step.assignees || [], name).assignedUsers })
                }
              />
            </div>
          </div>

          {(step.assignees?.length || 0) > 0 && !isLocked && (
            <TaskCoAssignees
              assignedUsers={step.assignees}
              users={users}
              canEdit
              update={(patch) => {
                if ("assignedUsers" in patch && patch.assignedUsers) {
                  update({ assignees: patch.assignedUsers });
                }
              }}
              t={t}
            />
          )}

          {/* Fan-in (on chain head only) */}
          {isHead && (
            <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50/70 p-3">
              <div className="text-caption font-semibold text-gray-700">
                {t("Wait for ALL selected tasks before creating (fan-in)", "Čakať na VŠETKY označené úlohy", "Várakozás MINDEN kijelölt feladatra")}
              </div>
              <div className="space-y-1">
                {fanInOptions.map((opt) => {
                  const checked = rule.prerequisite_task_ids.includes(opt.id);
                  return (
                    <label
                      key={opt.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-ui"
                    >
                      <input
                        type="checkbox"
                        disabled={isLocked || (checked && rule.prerequisite_task_ids.length === 1)}
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? rule.prerequisite_task_ids.filter((x) => x !== opt.id)
                            : [...rule.prerequisite_task_ids, opt.id];
                          update({ prerequisite_task_ids: next });
                        }}
                      />
                      <span className="truncate">{opt.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Inheritance & explicit entity links */}
          <div className="space-y-3 border-t border-gray-200 pt-3">
            <TaskSwitchRow
              density="inline"
              title={t("Inherit Project, Client, Ticket & Specs", "Zdediť projekt, klienta, tiket a špecifikácie", "Projekt, ügyfél, jegy és specifikációk öröklése")}
              checked={step.inherit_links}
              disabled={isLocked}
              onChange={(inherit_links) => update({ inherit_links })}
            />
            <TaskSwitchRow
              density="inline"
              title={t("Requires conclusion", "Vyžaduje záver", "Összegzés szükséges")}
              checked={Boolean(step.requires_conclusion)}
              disabled={isLocked}
              onChange={(requires_conclusion) => update({ requires_conclusion })}
            />

            <div className="flex flex-col gap-1.5">
              <FieldLabel>{t("Lead / client override", "Lead / klient (prepísať)", "Lead / ügyfél (felülírás)")}</FieldLabel>
              <ClientSelect
                unstyled
                leads={leads}
                excludeIds={staleLeadIdsForTasks(leads, projects, leadStageGroups, leadStateParents, step.related_lead_id || "")}
                value={step.related_lead_id || ""}
                onChange={(id) => !isLocked && update({ related_lead_id: id || null })}
                showCity={false}
                showKind
                addKind="lead"
                placeholder={t("Inherit from parent…", "Zdediť z rodiča…", "Öröklés a szülőtől…")}
                noneLabel={step.related_lead_id ? t("Inherit from parent", "Zdediť z rodiča", "Öröklés a szülőtől") : undefined}
                className={SELECT_TRIGGER}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Project override", "Projekt (prepísať)", "Projekt (felülírás)")}</FieldLabel>
                <CustomSelect
                  unstyled
                  searchable
                  disabled={isLocked}
                  value={step.related_project_id || ""}
                  onChange={(v) => update({ related_project_id: v || null })}
                  options={projectOptions}
                  className={SELECT_TRIGGER}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Category", "Kategória", "Kategória")}</FieldLabel>
                <CustomSelect
                  unstyled
                  disabled={isLocked}
                  value={step.category || ""}
                  onChange={(v) => update({ category: v || null })}
                  options={taskCategoryOptions(t)}
                  className={SELECT_TRIGGER}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <FieldLabel>{t("Ticket override", "Tiket (prepísať)", "Jegy (felülírás)")}</FieldLabel>
              <CustomSelect
                unstyled
                searchable
                disabled={isLocked}
                value={step.related_ticket_id || ""}
                onChange={(v) => update({ related_ticket_id: v || null })}
                options={ticketOptions}
                className={SELECT_TRIGGER}
              />
            </div>

            {agencyEnabled && (
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t("Agency Worker", "Agentúrny pracovník", "Kölcsönzött dolgozó")}</FieldLabel>
                <AgencyWorkerSelect
                  unstyled
                  value={step.related_agency_worker_id || ""}
                  onChange={(v) => !isLocked && update({ related_agency_worker_id: v || null })}
                  lang={systemLanguage}
                  className={SELECT_TRIGGER}
                />
              </div>
            )}

            {canManageSpecs && availableSpecs.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/30 p-3">
                <div className="flex items-center gap-1.5 text-caption font-bold uppercase text-indigo-700">
                  <FileCode2 className="size-3.5" />
                  {t("Extra developer specs", "Ďalšie špecifikácie", "További specifikációk")}
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {availableSpecs.map((sp) => (
                    <label key={sp.id} className="flex cursor-pointer items-center gap-2 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-ui">
                      <input
                        type="checkbox"
                        disabled={isLocked}
                        checked={step.dev_spec_ids.includes(sp.id)}
                        onChange={() => update({ dev_spec_ids: toggleSpec(step.dev_spec_ids, sp.id) })}
                      />
                      <span className="shrink-0 font-mono text-caption font-semibold text-indigo-700">{sp.code}</span>
                      <span className="truncate">{sp.title}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <TaskAcceptanceCriteriaSection
                items={step.acceptance_criteria || []}
                onChange={(acceptance_criteria) => !isLocked && update({ acceptance_criteria })}
                canEdit={!isLocked}
                systemLanguage={systemLanguage}
                compact
              />
            </div>
          </div>

          {/* Subtasks blueprint created with this step */}
          <div className="space-y-2 border-t border-gray-200 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-caption font-semibold text-gray-700">
                {t("Subtasks created with this step", "Podúlohy vytvorené s týmto krokom", "Ezzel a lépéssel létrehozott alfeladatok")}
              </span>
              {!isLocked && (
                <button
                  type="button"
                  onClick={() =>
                    update({
                      subtasks_blueprint: [...(step.subtasks_blueprint || []), { title: "" }],
                    })
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-gray-200 bg-white px-2 py-0.5 text-caption font-semibold text-gray-700 hover:bg-gray-50"
                >
                  <Plus className="size-3" /> {t("Add", "Pridať", "Új")}
                </button>
              )}
            </div>
            {(step.subtasks_blueprint || []).map((bp, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={isLocked}
                  value={bp.title}
                  onChange={(e) => {
                    const next = [...step.subtasks_blueprint];
                    next[i] = { ...bp, title: e.target.value };
                    update({ subtasks_blueprint: next });
                  }}
                  placeholder={t("Subtask title…", "Názov podúlohy…", "Alfeladat címe…")}
                  className="flex-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-ui outline-none focus:border-indigo-400"
                />
                {!isLocked && (
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        subtasks_blueprint: step.subtasks_blueprint.filter((_, idx) => idx !== i),
                      })
                    }
                    className="cursor-pointer rounded p-1 text-gray-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      }
      footer={
        <TaskPanelFooter
          t={t}
          onSecondary={
            !isLocked
              ? () => {
                  onDeleteStep(rule.id, step.id);
                  onClose();
                }
              : undefined
          }
          secondaryIcon={<Trash2 className="size-4" />}
          secondaryLabel={t("Delete step", "Odstrániť krok", "Lépés törlése")}
          onSave={requestClose}
          saveLabel={t("Done", "Hotovo", "Kész")}
        >
          {!isLocked && (
            <button
              type="button"
              data-testid="slideout-next-in-chain-button"
              onClick={() => onAddNextInChain(rule.id)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 text-caption font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <ArrowRight className="size-3.5" />
              {t("Next in chain", "Ďalší v reťazci", "Következő a láncban")}
            </button>
          )}
        </TaskPanelFooter>
      }
    />
  );
};
