import type { Task, UserProfile } from "../types";

export type TaskAccess = {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  /** Whether Global Tasks shows the whole team's workload or only your own. */
  viewAll: boolean;
  /** Dedicated RBAC permissions for the Weekly Plan board inside Tasks. */
  weeklyPlanView?: boolean;
  weeklyPlanEdit?: boolean;
};

/** RBAC slug behind the team-wide Global Tasks board. */
export const TASK_VIEW_ALL_SLUG = "tasks.view_all";

/**
 * Who may see the whole team's workload in Global Tasks.
 *
 * Team-wide visibility is the default for every role: a shared board is only
 * useful when everybody can read it, and until 1.6.48 the check was hardcoded
 * to the Admin role, so every other user opened Global Tasks and found a single
 * column — their own. A workspace that wants the old behaviour back sets
 * `tasks.view_all` to "nothing" for that role in Settings → Roles & RBAC; an
 * absent value keeps the default, so existing role records need no migration.
 */
export const resolveTaskViewAll = (
  permissions: Record<string, string | undefined> | undefined,
  isAdmin: boolean,
): boolean => {
  if (isAdmin) return true;
  const value = permissions?.[TASK_VIEW_ALL_SLUG];
  if (value === undefined || value === null || value === "") return true;
  return value === "edit" || value === "view";
};

/**
 * A person a task is checked against: a user (compared by id, which survives a rename and is
 * never shared by a namesake) or, where only a name is at hand, the name.
 */
export type TaskPersonRef = string | Pick<UserProfile, "name"> & { id?: string };

const refId = (ref: TaskPersonRef | undefined): string =>
  ref && typeof ref === "object" ? (ref.id ?? "") : "";
const refName = (ref: TaskPersonRef | undefined): string =>
  !ref ? "" : typeof ref === "string" ? ref : ref.name ?? "";

/**
 * Whether one stored person (its id, if the server sent one, and its name label) is `ref`.
 * With both ids at hand only the ids count: a rename changes the label, not the person, and
 * a namesake is somebody else. Without an id on either side the name decides, as before.
 */
export const isSamePerson = (
  id: string | null | undefined,
  name: string | null | undefined,
  ref: TaskPersonRef | undefined,
): boolean => {
  const rid = refId(ref);
  if (id && rid) return id === rid;
  const rname = refName(ref);
  return Boolean(rname && name && name === rname);
};

/**
 * `assigneeIds` lines up with `assignedUsers` (the same person at the same index) only while
 * both have the same length; an edit that changed one list without the other (an older code
 * path) leaves the ids out of the decision rather than misattributing them.
 */
export const alignedAssigneeIds = (task: Pick<Task, "assignedUsers" | "assigneeIds">): (string | null)[] | null =>
  Array.isArray(task.assigneeIds) && Array.isArray(task.assignedUsers) && task.assigneeIds.length === task.assignedUsers.length
    ? task.assigneeIds
    : null;

export const isTaskAssignedTo = (task: Task, user: TaskPersonRef): boolean => {
  if (!refName(user) && !refId(user)) return false;
  if (!Array.isArray(task.assignedUsers)) return false;
  const ids = alignedAssigneeIds(task);
  return task.assignedUsers.some((name, i) => isSamePerson(ids?.[i], name, user));
};

/**
 * The assignee list is the only thing that puts a task on a calendar (see
 * isTaskAssignedTo), so a task assigned to a name that belongs to no registered
 * user is invisible to everyone — including the person who created it. Resolve
 * to the closest name that is a real user: the preferred one, else whoever is
 * creating the task.
 */
export const resolveAssigneeName = (
  preferred: string | undefined,
  currentUserName: string | undefined,
  knownUsers: string[],
): string => {
  const isKnown = (name?: string) => Boolean(name && knownUsers.includes(name));
  if (isKnown(preferred)) return preferred as string;
  if (isKnown(currentUserName)) return currentUserName as string;
  return currentUserName || knownUsers[0] || "";
};

export const isTaskCreatedBy = (task: Task, user: TaskPersonRef): boolean =>
  Boolean(task.createdBy || task.createdById) && isSamePerson(task.createdById, task.createdBy, user);

/**
 * Membership of a user's personal dashboard — the calendar and the
 * overdue/today/upcoming buckets. A task qualifies when it is assigned to them,
 * or when they created it for somebody else and still have to follow it up.
 *
 * Assignment used to be the only rule. Tasks created from a lead profile take
 * the lead's owner as their assignee, so everything a non-owner scheduled there
 * — a gate task, a booked appointment — landed in no calendar its author could
 * reach, while still showing on the lead itself.
 */
export const isOnPersonalDashboard = (task: Task, user: TaskPersonRef): boolean =>
  isTaskAssignedTo(task, user) || isTaskCreatedBy(task, user);

export const isActiveTask = (
  task: Task,
  isDoneState: (status: string) => boolean,
): boolean => !task.archived && !isDoneState(task.status);

export const canViewTask = (
  task: Task,
  user: UserProfile | undefined,
  canSeeAllTasks: boolean,
): boolean =>
  Boolean(user && (canSeeAllTasks || isTaskAssignedTo(task, user)));

export const canEditTask = (
  task: Task,
  user: UserProfile | undefined,
  access: TaskAccess,
): boolean =>
  Boolean(
    user &&
      access.edit &&
      (user.role.toLowerCase() === "admin" ||
        isTaskAssignedTo(task, user) ||
        isTaskCreatedBy(task, user)),
  );

/**
 * Who may archive a task, or bring an archived one back: the person who
 * created it, and nobody else — not an assignee, not an admin. Archiving hides
 * the task from every calendar at once, so it is the author's call.
 *
 * Tasks created before `createdBy` was recorded have no author to ask; for
 * those the assignees stand in, the same fallback canDeleteTask uses, so a
 * legacy task is never left with nobody able to archive it.
 */
export const canArchiveTask = (
  task: Task,
  user: UserProfile | undefined,
): boolean =>
  Boolean(
    user &&
      (isTaskCreatedBy(task, user) ||
        (!task.createdBy && !task.createdById && isTaskAssignedTo(task, user))),
  );

export const canDeleteTask = (
  task: Task,
  user: UserProfile | undefined,
  access: TaskAccess,
): boolean =>
  Boolean(
    user &&
      (user.role.toLowerCase() === "admin" ||
        access.delete ||
        isTaskCreatedBy(task, user) ||
        (!task.createdBy && !task.createdById && isTaskAssignedTo(task, user))),
  );

type PeopleUser = Pick<UserProfile, "name"> & { id?: string };

/**
 * Keep the id fields of edited tasks in step with their names. Most editors change
 * `assignedUsers` / `owner` / `completedBy` only (the pickers work with names), which would leave
 * the server's ids pointing at the previous people. For every task whose names changed while its
 * ids did not, the ids are re-derived: a name that was already on the task keeps its id, a name
 * that exactly one user carries gets that user's id, anything else gets null (the server resolves
 * it, see api/task_people.php). An editor that set the ids itself is trusted. Returns `next`
 * itself when nothing needed fixing, so callers can compare by reference.
 */
export function keepTaskPeopleIds(prev: readonly Task[], next: Task[], users: readonly PeopleUser[] = []): Task[] {
  const before = new Map(prev.map((t) => [t.id, t]));
  const byName = new Map<string, string | null>();
  for (const u of users) {
    if (!u.id || !u.name) continue;
    byName.set(u.name, byName.has(u.name) ? null : u.id); // a shared name resolves to nobody
  }
  let changed = false;
  const out = next.map((task) => {
    const old = before.get(task.id);
    if (!old || old === task) return task;
    const known = new Map<string, string | null>();
    const oldIds = alignedAssigneeIds(old);
    old.assignedUsers?.forEach((n, i) => oldIds?.[i] && known.set(n, oldIds[i]));
    if (old.owner && old.ownerId) known.set(old.owner, old.ownerId);
    const idOf = (name: string): string | null => known.get(name) ?? byName.get(name) ?? null;
    let fixed = task;
    if (task.assignedUsers !== old.assignedUsers && task.assigneeIds === old.assigneeIds && old.assigneeIds !== undefined) {
      fixed = { ...fixed, assigneeIds: (task.assignedUsers ?? []).map(idOf) };
    }
    if (task.owner !== old.owner && task.ownerId === old.ownerId && old.ownerId !== undefined) {
      fixed = { ...fixed, ownerId: task.owner ? idOf(task.owner) : null };
    }
    if (task.completedBy !== old.completedBy && task.completedById === old.completedById && old.completedById !== undefined) {
      fixed = { ...fixed, completedById: task.completedBy ? (byName.get(task.completedBy) ?? null) : null };
    }
    if (fixed !== task) changed = true;
    return fixed;
  });
  return changed ? out : next;
}
