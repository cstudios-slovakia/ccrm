import type { UserProfile } from "../types";

/*
 * Who can be a Project Manager or an employee on a lead, client or project: every user.
 *
 * Never filter these by role. "Project Manager" is an ordinary role name that a company may rename,
 * delete or never use (many installs give everyone Admin or Employee), so a role-based picker came out
 * empty there. The 1.14.21 rule that did that was rolled back; the people are stored by name, the same
 * kind of id as `Project.managers`, `Project.employees`, `Lead.owner` and `Lead.assignedEmployees`.
 */

/** Every user's name, once each, in the users' order: the options of a PM or Employees picker and filter. */
export const userPickerNames = (users: ReadonlyArray<UserProfile> | null | undefined): string[] =>
  Array.from(new Set((users ?? []).map((u) => (u.name || "").trim()).filter(Boolean)));

/**
 * Options for a Project Manager picker: every user, plus the saved name when it is not a user (an imported
 * name, or a user deleted since), so it never silently disappears.
 */
export const projectManagerPickerNames = (users: ReadonlyArray<UserProfile> | null | undefined, current?: string | null): string[] => {
  const names = userPickerNames(users);
  const saved = (current || "").trim();
  return saved && saved.toLowerCase() !== "unassigned" && !names.includes(saved) ? [...names, saved] : names;
};
