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
