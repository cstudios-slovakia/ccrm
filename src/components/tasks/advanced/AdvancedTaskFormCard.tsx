import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CornerDownRight,
  GitBranch,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  Unlink,
} from "lucide-react";
import type { Lead, Project, Ticket, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { AdvancedTaskNode } from "../../../utils/advancedTasksApi";
import type { DevSpecSummary } from "../../../utils/devSpecsApi";
import { MAX_SUBTASK_DEPTH } from "../../../utils/taskTree";
import { projectDisplayName } from "../../../utils/projects";
import { staleLeadIdsForTasks } from "../../../utils/taskLeadPicker";
import { taskCategoryOptions } from "../../../utils/taskCategory";
import { parseNotesToBlocks, serializeTaskDescription } from "../../../utils/blockNotes";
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
import { TaskSwitchRow } from "../controls/TaskSwitchRow";
import { addAssignee, removeCoAssignee, replacePrimaryAssignee } from "../../../utils/taskAssignees";
import type { TaskFileCopySource } from "../../../utils/taskFilesApi";
import {
  TaskSpecsAndCriteriaBox,
  type StagedTaskCopy,
  type StagedTaskUpload,
  type WorkspaceFileOption,
} from "./TaskSpecsAndCriteriaBox";

export interface AdvancedTaskSharedLookups {
  leads: Lead[];
  projects: Project[];
  tickets: Ticket[];
  users: UserProfile[];
  taskStates: string[];
  taskStateColors: Record<string, string>;
  agencyEnabled: boolean;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
  canManageSpecs: boolean;
  availableSpecs: DevSpecSummary[];
  existingTags: string[];
  mentionEntities: MentionEntity[];
  systemLanguage: Language;
  workspaceFiles: WorkspaceFileOption[];
  stagedUploadsByNode: Record<string, StagedTaskUpload[]>;
  stagedCopiesByNode: Record<string, StagedTaskCopy[]>;
  fileRefreshTick: number;
  onStageUpload: (nodeId: string, file: File) => void;
  onRemoveStagedUpload: (nodeId: string, localId: string) => void;
  onStageCopySource: (nodeId: string, source: TaskFileCopySource) => void;
  onRemoveStagedCopy: (nodeId: string, localId: string) => void;
}

interface AdvancedTaskFormCardProps {
  node: AdvancedTaskNode;
  depth: number;
  allSubtasks: AdvancedTaskNode[];
  lookups: AdvancedTaskSharedLookups;
  editorLoadKey: number;
  collapsedIds: Set<string>;
  followupCountByTaskId: Map<string, number>;
  setNodeRef: (key: string) => (el: HTMLElement | null) => void;
  onToggleCollapse: (id: string) => void;
  onUpdateNode: (id: string, patch: Partial<AdvancedTaskNode>) => void;
  onAddSubtask: (parentId: string) => void;
  onAddFollowupForTask: (taskId: string) => void;
  onRemoveSubtask: (id: string, isSaved: boolean) => void;
}

const indentClassForDepth = (depth: number): string => {
  if (depth <= 0) return "";
  if (depth === 1) return "ml-3 border-l-2 border-gray-200 pl-4";
  if (depth === 2) return "ml-3 border-l-2 border-gray-200 pl-4";
  if (depth === 3) return "ml-3 border-l-2 border-gray-200 pl-4";
  return "ml-2 border-l-2 border-dashed border-gray-200 pl-3";
};

/**
 * Shared basic-task-creation card used for both the Center Root task (`depth === 0`)
 * and every recursively indented Subtask (`depth >= 1`). Reuses Koperniq's existing
 * composer controls so creating advanced tasks feels identical to QuickTaskModal.
 */
export const AdvancedTaskFormCard: React.FC<AdvancedTaskFormCardProps> = ({
  node,
  depth,
  allSubtasks,
  lookups,
  editorLoadKey,
  collapsedIds,
  followupCountByTaskId,
  setNodeRef,
  onToggleCollapse,
  onUpdateNode,
  onAddSubtask,
  onAddFollowupForTask,
  onRemoveSubtask,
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

  const isRoot = depth === 0;
  const isSaved = Boolean(node.id && !node.id.startsWith("tmp-"));
  const isCollapsed = !isRoot && collapsedIds.has(node.id);
  const [detailsOpen, setDetailsOpen] = useState(true);

  const children = allSubtasks.filter((s) => s.parent_task_id === node.id);
  const assignees = node.assignees || [];
  const primaryAssignee = assignees[0] || "";
  const selectedSpecIds = node.dev_spec_ids ?? (node.dev_specs?.map((s) => s.id) ?? []);

  const update = (patch: Partial<AdvancedTaskNode>) => onUpdateNode(node.id, patch);

  const onAssignEntity = (entity: MentionEntity) => {
    if (entity.type === "user") {
      update({ assignees: replacePrimaryAssignee(assignees, entity.name).assignedUsers });
    } else if (entity.type === "project") {
      update({ related_project_id: entity.id });
    } else if (entity.type === "client" || entity.type === "lead") {
      update({ related_lead_id: entity.id });
    }
  };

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

  const handleCoAssigneePatch = (patch: { assignedUsers?: string[] }) => {
    if (patch.assignedUsers) {
      update({ assignees: patch.assignedUsers });
    }
  };

  const subtaskFollowupCount = !isRoot ? (followupCountByTaskId.get(node.id) ?? 0) : 0;

  return (
    <div className={indentClassForDepth(depth)}>
      <section
        ref={setNodeRef(isRoot ? `root:${node.id}` : `sub:${node.id}`)}
        data-testid={isRoot ? "flow-root-card" : `flow-subtask-${node.id}`}
        style={
          isRoot
            ? {
                boxShadow:
                  "0 0 0 1px color-mix(in oklab, var(--entity-accent) 22%, transparent), 0 12px 32px -6px color-mix(in oklab, var(--entity-accent) 26%, transparent), 0 4px 12px -2px rgba(15, 23, 42, 0.08)",
                backgroundImage:
                  "radial-gradient(110% 45% at 50% 0%, color-mix(in oklab, var(--entity-accent) 8%, transparent), transparent 72%)",
              }
            : undefined
        }
        className={`@container relative overflow-hidden rounded-xl border bg-white transition-shadow ${
          isRoot
            ? "border-entity-border"
            : "border-gray-200 shadow-xs hover:border-gray-300"
        }`}
      >
        {/* Header bar matching QuickTaskModal */}
        <header
          className={`flex flex-wrap items-center justify-between gap-2 ${
            isRoot ? "px-5 pb-3 pt-4" : "px-4 py-2.5"
          } ${isCollapsed ? "" : "border-b border-gray-100"}`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {!isRoot && (
              <button
                type="button"
                onClick={() => onToggleCollapse(node.id)}
                aria-label={
                  isCollapsed
                    ? t("Expand subtask", "Rozbaliť podúlohu", "Alfeladat kibontása")
                    : t("Collapse subtask", "Zbaliť podúlohu", "Alfeladat összecsukása")
                }
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-800"
              >
                {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            )}

            <span className="type-overline inline-flex shrink-0 items-center gap-1.5 rounded-md border border-entity-border bg-entity-subtle px-2 py-0.5 text-entity-text">
              {isRoot ? (
                <>
                  <ClipboardCheck className="size-3" aria-hidden="true" />
                  {t("Task", "Úloha", "Feladat")}
                </>
              ) : (
                <>
                  <CornerDownRight className="size-3" aria-hidden="true" />
                  {`${t("Subtask", "Podúloha", "Alfeladat")} · L${depth}`}
                </>
              )}
            </span>

            {isCollapsed ? (
              <button
                type="button"
                onClick={() => onToggleCollapse(node.id)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-ui font-semibold text-gray-900"
              >
                {node.title || t("Untitled subtask", "Podúloha bez názvu", "Névtelen alfeladat")}
              </button>
            ) : isRoot ? (
              <h2 className="m-0 text-title font-bold leading-tight tracking-tight text-gray-900">
                {isSaved ? t("Edit task", "Upraviť úlohu", "Feladat szerkesztése") : t("New task", "Nová úloha", "Új feladat")}
              </h2>
            ) : null}

            {children.length > 0 && isCollapsed && (
              <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-micro font-semibold text-gray-600">
                {children.length} {t("sub", "pod.", "alf.")}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!isRoot && (
              <button
                type="button"
                data-testid={`add-subtask-followup-${node.id}`}
                onClick={() => onAddFollowupForTask(node.id)}
                title={t("Add On-Done chain for this subtask", "Pridať reťazec po dokončení pre túto podúlohu", "Kész utáni lánc hozzáadása az alfeladathoz")}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 text-caption font-semibold text-violet-700 transition hover:bg-violet-100"
              >
                <Sparkles className="size-3" />
                <span>
                  {t("On Done", "Po dokončení", "Kész után")}
                  {subtaskFollowupCount > 0 ? ` (${subtaskFollowupCount})` : ""}
                </span>
              </button>
            )}
            <TaskStatusSelect
              variant="chip"
              size="sm"
              value={node.status}
              taskStates={taskStates}
              taskStateColors={taskStateColors}
              t={t}
              onChange={(status) => update({ status })}
            />
            {!isRoot && (
              <button
                type="button"
                data-testid={`remove-subtask-${node.id}`}
                onClick={() => onRemoveSubtask(node.id, isSaved)}
                title={
                  isSaved
                    ? t("Detach subtask (keeps the task in CRM)", "Odpojiť podúlohu (úloha zostane v CRM)", "Alfeladat leválasztása (megmarad a CRM-ben)")
                    : t("Remove subtask draft", "Odstrániť návrh podúlohy", "Alfeladat vázlat törlése")
                }
                aria-label={isSaved ? t("Detach subtask", "Odpojiť podúlohu", "Alfeladat leválasztása") : t("Remove subtask", "Odstrániť podúlohu", "Alfeladat törlése")}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border border-gray-200 bg-white text-gray-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
              >
                {isSaved ? <Unlink className="size-3.5" /> : <Trash2 className="size-3.5" />}
              </button>
            )}
          </div>
        </header>

        {!isCollapsed && (
          <div className="flex flex-col">
            {/* Title + BlockEditor Description */}
            <div className={`flex flex-col ${isRoot ? "gap-3.5 px-5 py-4" : "gap-3 px-4 py-3"}`}>
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor={`adv-title-${node.id}`}>
                  {isRoot ? t("Task title", "Názov úlohy", "Feladat címe") : t("Subtask title", "Názov podúlohy", "Alfeladat címe")}
                </FieldLabel>
                <TaskTagMentionInput
                  id={`adv-title-${node.id}`}
                  multiline
                  rows={1}
                  required={isRoot}
                  value={node.title}
                  onChange={(v) => update({ title: v })}
                  existingTags={existingTags}
                  mentionEntities={mentionEntities}
                  onAssignEntity={onAssignEntity}
                  placeholder={
                    isRoot
                      ? t("What needs to be done?", "Čo treba urobiť?", "Mit kell tenni?")
                      : t("Subtask title…", "Názov podúlohy…", "Alfeladat címe…")
                  }
                  className="box-border min-h-11 w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2.5 text-title-sm font-semibold leading-snug text-gray-900 shadow-2xs outline-none transition placeholder:font-medium placeholder:text-gray-400 focus:border-entity-solid focus:ring-3 focus:ring-entity-ring"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <FieldLabel>
                  {t("Description", "Popis", "Leírás")}{" "}
                  <span className="font-normal text-gray-500">({t("optional", "voliteľné", "opcionális")})</span>
                </FieldLabel>
                <div
                  data-testid={isRoot ? "root-description-editor" : `subtask-description-editor-${node.id}`}
                  className={`box-border flex w-full cursor-text flex-col overflow-y-auto rounded-md border border-gray-200 bg-white px-3 py-1.5 text-ui text-gray-800 transition focus-within:border-entity-solid focus-within:ring-3 focus-within:ring-entity-ring ${
                    isRoot ? "max-h-72 min-h-24" : "max-h-56 min-h-16"
                  }`}
                >
                  <BlockEditor
                    key={`adv-desc-${node.id}-${editorLoadKey}`}
                    compact
                    fillHeight
                    initialBlocks={parseNotesToBlocks(node.description || "")}
                    onChange={(blocks) => update({ description: serializeTaskDescription(blocks) })}
                    systemLanguage={systemLanguage === "sk" || systemLanguage === "hu" ? systemLanguage : "en"}
                    exportTitle={node.title || (isRoot ? "task" : "subtask")}
                    placeholder={t(
                      "Details, links, checklists… (type '/' for blocks)",
                      "Podrobnosti, odkazy, zoznamy… (napíšte '/' pre bloky)",
                      "Részletek, linkek, teendők… ('/' a blokkokhoz)",
                    )}
                  />
                </div>
              </div>
            </div>

            {/* Priority, Assignee & Deadline strip (exact QuickTaskModal component) */}
            <ComposerProperties
              t={t}
              language={systemLanguage}
              users={users}
              priority={node.priority}
              onPriority={(priority) => update({ priority })}
              assignee={primaryAssignee}
              onAssignee={(name) => update({ assignees: replacePrimaryAssignee(assignees, name).assignedUsers })}
              deadline={node.deadline}
              deadlineTime={node.deadline_time || "16:00"}
              onDeadline={(deadline) => deadline && update({ deadline })}
              onDeadlineTime={(deadline_time) => update({ deadline_time })}
              repeat={false}
              dictated={{ priority: false, assignee: false, deadline: false }}
              compact={!isRoot}
            />

            {assignees.length > 0 && (
              <div className={`border-t border-gray-100 ${isRoot ? "px-5 py-2.5" : "px-4 py-2"}`}>
                <TaskCoAssignees
                  assignedUsers={assignees}
                  users={users}
                  canEdit
                  update={(patch) => {
                    if ("assignedUsers" in patch) {
                      handleCoAssigneePatch({ assignedUsers: patch.assignedUsers });
                    }
                  }}
                  t={t}
                />
              </div>
            )}

            {/* Details section */}
            <div className={`border-t border-gray-200 ${isRoot ? "px-5 py-4" : "px-4 py-3"}`}>
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center gap-1.5 text-left"
              >
                <span className="type-card-title text-gray-900">{t("Details", "Detaily", "Részletek")}</span>
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 shrink-0 text-gray-400 transition-transform duration-150 ${detailsOpen ? "rotate-180" : ""}`}
                />
              </button>

              {detailsOpen && (
                <div className="mt-3 flex flex-col gap-3">
                  <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
                      <FieldLabel>{t("Lead / client", "Lead / klient", "Lead / ügyfél")}</FieldLabel>
                      <ClientSelect
                        unstyled
                        leads={leads}
                        excludeIds={staleLeadIdsForTasks(leads, projects, leadStageGroups, leadStateParents, node.related_lead_id || "")}
                        value={node.related_lead_id || ""}
                        onChange={(id) => update({ related_lead_id: id || null })}
                        showCity={false}
                        showKind
                        addKind="lead"
                        placeholder={t("Search…", "Vyhľadať…", "Keresés…")}
                        noneLabel={node.related_lead_id ? t("None", "Žiadny", "Nincs") : undefined}
                        className={SELECT_TRIGGER}
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <FieldLabel>{t("Project", "Projekt", "Projekt")}</FieldLabel>
                      <CustomSelect
                        unstyled
                        searchable
                        value={node.related_project_id || ""}
                        onChange={(v) => update({ related_project_id: v || null })}
                        options={projectOptions}
                        className={SELECT_TRIGGER}
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <FieldLabel>{t("Category", "Kategória", "Kategória")}</FieldLabel>
                      <CustomSelect
                        unstyled
                        value={node.category || ""}
                        onChange={(v) => update({ category: v || null })}
                        options={taskCategoryOptions(t)}
                        className={SELECT_TRIGGER}
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
                      <FieldLabel>{t("Ticket", "Tiket", "Jegy")}</FieldLabel>
                      <CustomSelect
                        unstyled
                        searchable
                        value={node.related_ticket_id || ""}
                        onChange={(v) => update({ related_ticket_id: v || null })}
                        options={ticketOptions}
                        className={SELECT_TRIGGER}
                      />
                    </div>
                    {agencyEnabled && (
                      <div className="flex min-w-0 flex-col gap-1.5 @md:col-span-2">
                        <FieldLabel>{t("Agency Worker / Rented Employee", "Agentúrny pracovník", "Kölcsönzött dolgozó")}</FieldLabel>
                        <AgencyWorkerSelect
                          unstyled
                          value={node.related_agency_worker_id || ""}
                          onChange={(v) => update({ related_agency_worker_id: v || null })}
                          lang={systemLanguage}
                          className={SELECT_TRIGGER}
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
                    <TaskSwitchRow
                      density="inline"
                      icon={<ClipboardCheck />}
                      title={t("Requires conclusion", "Vyžaduje záver", "Összegzés szükséges")}
                      checked={Boolean(node.requires_conclusion)}
                      onChange={(requires_conclusion) => update({ requires_conclusion })}
                    />
                    {!isRoot && (
                      <TaskSwitchRow
                        density="inline"
                        icon={<Link2 />}
                        title={t("Inherit links from parent", "Zdediť väzby z rodiča", "Kapcsolatok öröklése")}
                        checked={node.inherit_links !== false}
                        onChange={(inherit_links) => update({ inherit_links })}
                      />
                    )}
                  </div>

                  <TaskSpecsAndCriteriaBox
                    nodeId={node.id}
                    relatedProjectId={node.related_project_id}
                    selectedSpecIds={selectedSpecIds}
                    acceptanceCriteria={node.acceptance_criteria || []}
                    canManageSpecs={canManageSpecs}
                    availableSpecs={availableSpecs}
                    projects={projects}
                    workspaceFiles={lookups.workspaceFiles}
                    stagedUploads={lookups.stagedUploadsByNode[node.id] || []}
                    stagedCopies={lookups.stagedCopiesByNode[node.id] || []}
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
              )}
            </div>
          </div>
        )}
        {subtaskFollowupCount > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-1.5 top-12 hidden size-3 rounded-full border-2 border-white bg-violet-500 shadow-xs xl:block"
          />
        )}
      </section>

      {/* Indented recursive child subtasks */}
      {!isCollapsed && children.length > 0 && (
        <div className="mt-3 space-y-3">
          {children.map((child) => (
            <AdvancedTaskFormCard
              key={child.id}
              node={child}
              depth={depth + 1}
              allSubtasks={allSubtasks}
              lookups={lookups}
              editorLoadKey={editorLoadKey}
              collapsedIds={collapsedIds}
              followupCountByTaskId={followupCountByTaskId}
              setNodeRef={setNodeRef}
              onToggleCollapse={onToggleCollapse}
              onUpdateNode={onUpdateNode}
              onAddSubtask={onAddSubtask}
              onAddFollowupForTask={onAddFollowupForTask}
              onRemoveSubtask={onRemoveSubtask}
            />
          ))}
        </div>
      )}

      {/* + Add subtask button directly underneath the card (max subtask level 4) */}
      {!isCollapsed && depth < MAX_SUBTASK_DEPTH && (
        <div className={isRoot ? "mt-2.5" : "ml-3 mt-2.5"}>
          <button
            type="button"
            data-testid={isRoot ? "add-root-subtask-button" : `add-subtask-button-${node.id}`}
            onClick={() => onAddSubtask(node.id)}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 bg-white/70 px-3 py-2 text-ui font-semibold text-gray-600 transition hover:border-entity-solid hover:bg-entity-subtle hover:text-entity-text"
          >
            <Plus className="size-4" />
            {isRoot ? (
              <span>{t("Add subtask", "Pridať podúlohu", "Alfeladat hozzáadása")}</span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <GitBranch className="size-3.5" />
                {t(`Add L${depth + 1} subtask`, `Pridať podúlohu L${depth + 1}`, `L${depth + 1} alfeladat`)}
              </span>
            )}
          </button>
        </div>
      )}
    </div>
  );
};

// Re-export unused helpers guard so tree-shaking stays clean if callers check remove/add
export { addAssignee, removeCoAssignee };
