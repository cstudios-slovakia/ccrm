/**
 * The followers of a task: everyone notified about its activity. Backed by
 * `/api/notifications.php` (`task_followers` / `set_follower`, see task_followers_lib.php).
 */

export interface TaskFollower {
  id: string;
  name: string;
  /** Owner or assignee: only they unfollow themselves. */
  assignee: boolean;
  creator: boolean;
}

export interface TaskFollowersState {
  /** The signed-in user follows the task. */
  following: boolean;
  /** The signed-in user may add and remove other people (same right as editing the task). */
  canManage: boolean;
  followers: TaskFollower[];
  /** People who can see the task and do not follow it yet. Empty without `canManage`. */
  candidates: { id: string; name: string }[];
}

const asState = (data: unknown): TaskFollowersState | null => {
  const d = data as Partial<TaskFollowersState> & { success?: boolean };
  if (!d || d.success !== true || !Array.isArray(d.followers)) return null;
  return {
    following: d.following === true,
    canManage: d.canManage === true,
    followers: d.followers.map((f) => ({
      id: String(f.id),
      name: String(f.name),
      assignee: f.assignee === true,
      creator: f.creator === true,
    })),
    candidates: Array.isArray(d.candidates) ? d.candidates.map((c) => ({ id: String(c.id), name: String(c.name) })) : [],
  };
};

/**
 * Why the server gave no followers list: the task is not on the server yet (created here, sync
 * pending, or deleted meanwhile), the viewer may not see it there, or the request failed.
 */
export type TaskFollowersUnavailable = { unavailable: "not_saved" | "no_access" | "error" };

/**
 * The task's followers; null when the server does not know the action yet (an older backend
 * answers an unknown GET action with its notification list, so only the plain toggle works);
 * `{ unavailable }` when it refused or failed.
 */
export async function fetchTaskFollowers(
  taskId: string,
  signal?: AbortSignal,
): Promise<TaskFollowersState | TaskFollowersUnavailable | null> {
  let res: Response;
  try {
    res = await fetch(`/api/notifications.php?action=task_followers&task_id=${encodeURIComponent(taskId)}`, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    return { unavailable: "error" };
  }
  if (res.status === 404) return { unavailable: "not_saved" };
  if (res.status === 403) return { unavailable: "no_access" };
  if (!res.ok) return { unavailable: "error" };
  return asState(await res.json().catch(() => null));
}

/** Follow or unfollow the task for `userId` (oneself, or someone else with `canManage`). */
export async function setTaskFollower(taskId: string, userId: string, following: boolean): Promise<TaskFollowersState> {
  const res = await fetch("/api/notifications.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "set_follower", taskId, userId, following }),
  });
  const data = await res.json().catch(() => null);
  const state = res.ok ? asState(data) : null;
  if (!state) throw new Error((data as { error?: string } | null)?.error || `HTTP ${res.status}`);
  return state;
}
