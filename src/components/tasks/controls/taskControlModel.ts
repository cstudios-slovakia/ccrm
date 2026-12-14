import { taskPriorityLabel, taskStateLabel, type Translate } from "../../../utils/taskLabels.ts";

/** Colour of a state the Settings do not colour (slate-500). */
export const FALLBACK_STATE_COLOR = "#64748b";

export type TaskPriorityValue = "low" | "medium" | "high";

export const TASK_PRIORITIES: readonly TaskPriorityValue[] = ["low", "medium", "high"];

export interface StatusOption {
  value: string;
  label: string;
  color: string;
}

/** Every task state, labelled by `taskStateLabel` (custom states keep their own name) and coloured from Settings. */
export const taskStatusOptions = (taskStates: string[], taskStateColors: Record<string, string>, t: Translate): StatusOption[] =>
  taskStates.map((st) => ({ value: st, label: taskStateLabel(st, t), color: taskStateColors[st] || FALLBACK_STATE_COLOR }));

/** The accessible name of a status chip: "Task status: In progress". */
export const taskStatusChipName = (status: string, t: Translate): string =>
  `${t("Task status", "Stav úlohy", "Feladat állapota")}: ${taskStateLabel(status, t)}`;

/** The accessible name of a priority flag: "Priority: High". */
export const taskPriorityFlagName = (priority: string, t: Translate): string =>
  `${t("Priority", "Priorita", "Prioritás")}: ${taskPriorityLabel(priority, t)}`;

export interface AssigneeOption {
  value: string;
  label: string;
  searchText?: string;
}

/**
 * The options of an assignee picker. Every user is offered, whatever their role (roles are custom per
 * install). The unassigned entry is optional (`allowEmpty`); `me`, when given, puts that user first with
 * a "(me)" suffix; a current value that is not a known user is kept so the field never shows blank.
 */
export const assigneeOptions = ({
  users,
  value,
  allowEmpty = false,
  me,
  t,
}: {
  users: ReadonlyArray<{ name: string; role?: string }>;
  value: string;
  allowEmpty?: boolean;
  me?: string;
  t: Translate;
}): AssigneeOption[] => {
  const mine = me ? users.find((u) => u.name === me) : undefined;
  const ordered = mine ? [mine, ...users.filter((u) => u !== mine)] : [...users];
  const options: AssigneeOption[] = [];
  if (allowEmpty) options.push({ value: "", label: t("Unassigned", "Nepriradený", "Kijelöletlen") });
  for (const u of ordered) {
    options.push({
      value: u.name,
      label: u === mine ? `${u.name} ${t("(me)", "(ja)", "(én)")}` : u.name,
      searchText: `${u.name} ${u.role ?? ""}`.trim(),
    });
  }
  // A person no longer in the user list (a deleted account): the last known name, marked as such.
  if (value && !users.some((u) => u.name === value)) options.push({ value, label: `${value} (${deletedUserLabel(t)})` });
  return options;
};

/** Suffix for a task person whose account no longer exists (the task keeps their last known name). */
export const deletedUserLabel = (t: Translate): string => t("deleted user", "zmazaný používateľ", "törölt felhasználó");

/** The tooltip / accessible texts of the round complete check. */
export const completeCheckTexts = (
  { done, canEdit, isClickUp }: { done: boolean; canEdit: boolean; isClickUp?: boolean },
  t: Translate,
): { label: string; title: string } => ({
  label: done ? t("Mark as open", "Označiť ako otvorené", "Megjelölés nyitottként") : t("Mark as done", "Označiť ako hotové", "Megjelölés készként"),
  title: isClickUp
    ? t("Managed in ClickUp (read-only)", "Spravované v ClickUpe (iba na čítanie)", "ClickUpban kezelve (csak olvasható)")
    : !canEdit
      ? t("Read-only access — you cannot change this task.", "Iba na čítanie — túto úlohu nemôžete meniť.", "Csak olvasható — ez a feladat nem módosítható.")
      : done
        ? t("Reopen task", "Znovu otvoriť úlohu", "Feladat újranyitása")
        : t("Mark as done", "Označiť ako hotové", "Megjelölés készként"),
});

/** The aria-label of the square select checkbox: "Select: <title>". */
export const selectCheckboxName = (taskTitle: string, t: Translate): string => `${t("Select", "Vybrať", "Kijelölés")}: ${taskTitle}`;
