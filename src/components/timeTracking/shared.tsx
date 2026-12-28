import { useCallback, useMemo } from "react";
import type { Employee, EmployeeSalary, EmployeeVacation, Lead, Project, ProjectType, Task, Ticket, UserProfile } from "../../types";
import type { LockReasonCode } from "../../utils/timeLock";
import type { Language } from "../../utils/translations";
import { useProjectStatuses } from "../../hooks/useProjectStatuses";
import { useTimeTracking } from "../../hooks/useTimeTracking";
import { isClosedProjectStatus } from "../../utils/projects";
import { resolveTaskProject } from "../../utils/timeLinks.ts";
import { type TimeEntry } from "../../utils/timeTracking.ts";
import { deleteEntry, restoreEntry, timeErrorMessage, TimeApiError } from "../../utils/timeTrackingApi.ts";
import { formatMoney } from "../../utils/currency";
import { useMaskedMoney } from "./MoneyShield";
import type { NewProjectInput } from "./ProjectPicker";

/** What the module needs from the rest of the app. Built once in App and passed down. */
export interface TimeDeps {
  language: Language;
  currency: string;
  currentUser: UserProfile;
  users: UserProfile[];
  employees: Employee[];
  projects: Project[];
  projectTypes: ProjectType[];
  leads: Lead[];
  tasks: Task[];
  tickets: Ticket[];
  /** May the signed-in user link a ticket (the tickets module)? */
  canLinkTicket: boolean;
  /** May the signed-in user see time logged on a ticket (`tickets.time`)? */
  canSeeTicketTime: boolean;
  canEditTicket: (ticket: Ticket) => boolean;
  /** Rename a ticket through the normal ticket save path. */
  onRenameTicket: (ticketId: string, title: string) => void;
  /** Whether a task counts as finished (its status is a done state). */
  isTaskDone: (task: Task) => boolean;
  /** May the signed-in user pick a project directly (anyone with a project to pick from)? */
  canPickProject: boolean;
  onCreateProject?: (input: NewProjectInput) => Project | null | Promise<Project | null>;
  /** May the signed-in user edit this task (and so rename it)? */
  canEditTask: (task: Task) => boolean;
  /** Rename a task through the normal task save path (sync.php): conflict handling, audit, permissions. */
  onRenameTask: (taskId: string, title: string) => void;
  /** Approved leave, for the Team matrix. */
  vacations?: EmployeeVacation[];
  /**
   * Payroll rows already in the sync blob. A period with `status === "paid"`
   * locks that month in the Calendar and the Timesheet for a non-admin.
   */
  salaries?: EmployeeSalary[];
  /** `time_tracking_salary_report`. */
  canSalaryReport?: boolean;
}

/** The sentence the Calendar and Timesheet show when a lock stops an edit. */
export const describeTimeLock = (
  code: LockReasonCode,
  t: (en: string, sk: string, hu: string) => string,
): string => {
  if (code === "paid_payroll") {
    return t(
      "This entry is locked because its payroll month is paid.",
      "Tento záznam je uzamknutý, pretože jeho mzdový mesiac je uhradený.",
      "Ez a bejegyzés zárolt, mert a bérhónap ki van fizetve.",
    );
  }
  if (code === "approved") {
    return t(
      "This entry is locked because the week was submitted.",
      "Tento záznam je uzamknutý, pretože týždeň bol odoslaný.",
      "Ez a bejegyzés zárolt, mert a hét be lett küldve.",
    );
  }
  return t(
    "This entry is locked because it is older than the lock.",
    "Tento záznam je uzamknutý, pretože je starší ako zámok.",
    "Ez a bejegyzés zárolt, mert régebbi a zárolásnál.",
  );
};

/** Whole-currency amount with two decimals. */
export const useMoney = (deps: Pick<TimeDeps, "currency" | "language">) =>
  useMaskedMoney(useCallback((n: number) => formatMoney(n, deps.currency, deps.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [deps.currency, deps.language]));

/** Resolve names and the §7.1 project for a task, with the finished-status rule applied. */
export const useTimeLookups = (deps: TimeDeps) => {
  const statuses = useProjectStatuses();
  const { t } = useTimeTracking();
  const fallback = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
  const projectById = useMemo(() => new Map(deps.projects.map((p) => [p.id, p])), [deps.projects]);
  const leadsById = useMemo(() => new Map(deps.leads.map((l) => [l.id, l])), [deps.leads]);
  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of deps.projects) {
      const own = String(p.name ?? "").trim();
      if (own) {
        map.set(p.id, own);
        continue;
      }
      const lead = p.leadId ? leadsById.get(p.leadId) : undefined;
      map.set(p.id, String(lead?.name ?? "").trim() || fallback);
    }
    return map;
  }, [deps.projects, leadsById, fallback]);
  const taskById = useMemo(() => new Map(deps.tasks.map((x) => [x.id, x])), [deps.tasks]);
  const userById = useMemo(() => new Map(deps.users.filter((u) => u.id).map((u) => [u.id as string, u])), [deps.users]);
  const projectLabelFallback = t("Project", "Projekt", "Projekt");
  const projectName = useCallback(
    (id: string | null, serverName?: string | null): string => {
      if (!id) return "";
      return projectNameById.get(id) ?? (serverName || projectLabelFallback);
    },
    [projectNameById, projectLabelFallback],
  );
  return {
    projectName,
    projectNameById,
    leadsById,
    projectById,
    taskById,
    userById,
    resolveTaskProject: (task: Task) => resolveTaskProject(task, deps.projects, deps.leads, (p) => isClosedProjectStatus(p.status, statuses)),
  };
};

/** Can the viewer rename the thing this entry's title belongs to? Tickets arrive with the ticket entry points. */
export const canRenameTitle = (entry: TimeEntry, deps: TimeDeps): { can: boolean; why?: "readonly" | "ticket" } => {
  if (entry.titleSource === "entry") return { can: true };
  if (entry.titleSource === "task") {
    const task = deps.tasks.find((x) => x.id === entry.taskId);
    return task && deps.canEditTask(task) ? { can: true } : { can: false, why: "readonly" };
  }
  const ticket = deps.tickets.find((x) => x.id === entry.ticketId);
  return ticket && deps.canEditTicket(ticket) ? { can: true } : { can: false, why: "readonly" };
};

/** The hint printed next to the title of a linked entry. */
export const renameHint = (entry: TimeEntry, t: ReturnType<typeof useTimeTracking>["t"]): string | null =>
  entry.titleSource === "task"
    ? t("Renames the task", "Premenuje úlohu", "Átnevezi a feladatot")
    : entry.titleSource === "ticket"
      ? t("Renames the ticket", "Premenuje tiket", "Átnevezi a jegyet")
      : null;

/** Delete with an Undo toast: the entry is soft-deleted now, restored on Undo. */
export const useEntryDeletion = () => {
  const { t, bump } = useTimeTracking();
  return useCallback(
    async (entry: TimeEntry) => {
      try {
        await deleteEntry(entry.id);
        bump();
        window.showUndoToast?.({
          message: t("Time entry deleted.", "Záznam času bol odstránený.", "Az időbejegyzés törölve."),
          undoLabel: t("Undo", "Späť", "Visszavonás"),
          onUndo: () => {
            void restoreEntry(entry.id)
              .then(() => bump())
              .catch((e) => window.showToast?.(timeErrorMessage(e instanceof TimeApiError ? e.code : "save_failed", t), "error"));
          },
          onCommit: () => {},
        });
      } catch (e) {
        window.showToast?.(timeErrorMessage(e instanceof TimeApiError ? e.code : "save_failed", t), "error");
      }
    },
    [bump, t],
  );
};

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
