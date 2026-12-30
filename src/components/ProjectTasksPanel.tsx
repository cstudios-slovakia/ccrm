import React, { useState } from "react";
import type { ClickUpProjectList, Lead, Project, Task, UserProfile } from "../types";
import type { Language } from "../utils/translations";
import type { TaskAccess } from "../utils/taskSelectors";
import { EntityTasksPanel } from "./EntityTasksPanel";
import { ProjectClickUpListsBar } from "./projects/ProjectClickUpListsBar";
import { EntityDevSpecsPanel } from "./devSpecs/EntityDevSpecsPanel";
import { linkDevSpec, type DevSpecSummary } from "../utils/devSpecsApi";

interface ProjectTasksPanelProps {
  project: Project;
  /** Not saved yet: its tasks would point at a project that may never exist. */
  isNew: boolean;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  projects: Project[];
  leads: Lead[];
  users: UserProfile[];
  userLanguage: Language;
  taskStates: string[];
  taskStateColors?: Record<string, string>;
  taskAccess: TaskAccess;
  currentUser?: UserProfile;
  /** False when no outgoing mail server is set up; task e-mail reminders then warn. */
  mailConfigured?: boolean;
  clickupConnected?: boolean;
  clickupLists?: ClickUpProjectList[];
  canEditProject?: boolean;
  canManageDevSpecs?: boolean;
  onClickUpListsChange?: (next: ClickUpProjectList[]) => void;
}

/**
 * A project's Tasks tab. Powered by EntityTasksPanel, supporting quick task creation,
 * voice tasks, full edit drawer, and date interval filtering (all, last week, last month,
 * last quarter, last year to date, custom interval).
 */
export const ProjectTasksPanel: React.FC<ProjectTasksPanelProps> = ({
  project,
  isNew,
  tasks,
  setTasks,
  projects,
  leads,
  users,
  userLanguage,
  taskStates,
  taskStateColors = {},
  taskAccess,
  currentUser,
  mailConfigured,
  clickupConnected = false,
  clickupLists,
  canEditProject = false,
  canManageDevSpecs = false,
  onClickUpListsChange,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  const showClickUpBar = clickupConnected || (clickupLists?.length ?? 0) > 0;
  const [projectSpecs, setProjectSpecs] = useState<DevSpecSummary[]>([]);
  const [inheritSpecs, setInheritSpecs] = useState(true);

  const handleSetTasks: React.Dispatch<React.SetStateAction<Task[]>> = (updater) => {
    setTasks((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (inheritSpecs && projectSpecs.length > 0) {
        const prevIds = new Set(prev.map((tk) => tk.id));
        const activeIds = projectSpecs.filter((s) => s.status === "active").map((s) => s.id);
        for (const tk of next) {
          if (!prevIds.has(tk.id) && tk.relatedProjectId === project.id) {
            for (const sid of activeIds) {
              void linkDevSpec(sid, "task", tk.id).catch(() => {});
            }
          }
        }
      }
      return next;
    });
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {!isNew && (
        <EntityDevSpecsPanel
          entityType="project"
          entityId={project.id}
          systemLanguage={userLanguage}
          canManage={canManageDevSpecs}
          onChange={setProjectSpecs}
          compact
        />
      )}
      {!isNew && projectSpecs.some((s) => s.status === "active") && (
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-1.5 text-ui font-medium text-indigo-800">
          <input
            type="checkbox"
            checked={inheritSpecs}
            onChange={(e) => setInheritSpecs(e.target.checked)}
          />
          {t(
            `Inherit active project spec(s) into new tasks (${projectSpecs.filter((s) => s.status === "active").length})`,
            `Zdediť aktívne špecifikácie projektu do nových úloh (${projectSpecs.filter((s) => s.status === "active").length})`,
            `Aktív projekt specifikációk öröklése új feladatokba (${projectSpecs.filter((s) => s.status === "active").length})`,
          )}
        </label>
      )}
      {showClickUpBar && onClickUpListsChange && (
        <ProjectClickUpListsBar
          projectId={project.id}
          isNew={isNew}
          value={clickupLists ?? project.clickupLists ?? []}
          canEdit={canEditProject}
          userLanguage={userLanguage}
          onChange={onClickUpListsChange}
        />
      )}
      <EntityTasksPanel
        entityType="project"
        entityId={project.id}
        entityName={project.name || ""}
        isNew={isNew}
        tasks={tasks}
        setTasks={handleSetTasks}
        projects={projects}
        leads={leads}
        users={users}
        userLanguage={userLanguage}
        taskStates={taskStates}
        taskStateColors={taskStateColors}
        taskAccess={taskAccess}
        currentUser={currentUser}
        mailConfigured={mailConfigured}
        relatedLeadId={project.leadId || undefined}
        accentColor="indigo"
      />
    </div>
  );
};
