/**
 * Swap the task's main person (the first assignee, mirrored into `owner`) without dropping the
 * co-assignees. The single-person pickers (task drawer, task detail strip) used to write `[picked]`,
 * which silently removed everyone else assigned to the task.
 * An empty pick removes only the main person; the next co-assignee, if any, becomes the owner.
 */
export function replacePrimaryAssignee(
  current: readonly string[] | undefined,
  picked: string,
): { assignedUsers: string[]; owner: string } {
  const rest = (current ?? []).slice(1).filter((name) => name && name !== picked);
  const assignedUsers = picked ? [picked, ...rest] : rest;
  return { assignedUsers, owner: assignedUsers[0] ?? "" };
}

/** Add a person to the task; a task without anyone assigned gets them as owner. */
export function addAssignee(
  current: readonly string[] | undefined,
  name: string,
): { assignedUsers: string[]; owner: string } {
  const list = (current ?? []).filter(Boolean);
  const assignedUsers = name && !list.includes(name) ? [...list, name] : list;
  return { assignedUsers, owner: assignedUsers[0] ?? "" };
}

/** Take a co-assignee off the task. The main person (first assignee, the owner) changes only through its own picker. */
export function removeCoAssignee(
  current: readonly string[] | undefined,
  name: string,
): { assignedUsers: string[]; owner: string } {
  const [primary = "", ...rest] = (current ?? []).filter(Boolean);
  const assignedUsers = primary ? [primary, ...rest.filter((n) => n !== name)] : [];
  return { assignedUsers, owner: primary };
}
