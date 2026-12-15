import React from "react";
import { X } from "lucide-react";
import type { Task, UserProfile } from "../../types";
import type { Translate } from "../../utils/taskLabels";
import { addAssignee, removeCoAssignee } from "../../utils/taskAssignees";
import { CustomSelect } from "../ui/CustomSelect";
import { deletedUserLabel } from "./controls/taskControlModel";

/**
 * The other people on a task, under the main Assignee picker: one chip each (× takes them off)
 * and an "Add person" picker. The main person (the first assignee, the owner) has its own picker,
 * so it is not repeated here. Used by the task drawer and the task page.
 */
export const TaskCoAssignees: React.FC<{
  assignedUsers: string[] | undefined;
  users: UserProfile[];
  canEdit: boolean;
  update: (changes: Partial<Task>) => void;
  t: Translate;
}> = ({ assignedUsers, users, canEdit, update, t }) => {
  const list = (assignedUsers ?? []).filter(Boolean);
  const others = list.slice(1);
  const addable = users.filter((u) => !list.includes(u.name));
  if (!others.length && (!canEdit || !list.length)) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="task-co-assignees">
      <span className="type-meta text-gray-500">{t("Also assigned", "Ďalší riešitelia", "További felelősök")}:</span>
      {others.map((name) => (
        <span
          key={name}
          data-testid="task-co-assignee"
          className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 py-0.5 pl-2 pr-1 text-ui font-medium text-gray-700"
        >
          {name}
          {!users.some((u) => u.name === name) && <span className="text-gray-400">({deletedUserLabel(t)})</span>}
          {canEdit && (
            <button
              type="button"
              aria-label={t(`Remove ${name}`, `Odobrať: ${name}`, `${name} eltávolítása`)}
              title={t("Remove from the task", "Odobrať z úlohy", "Eltávolítás a feladatról")}
              onClick={() => update(removeCoAssignee(list, name))}
              className="grid size-4 place-items-center rounded text-gray-400 transition-colors hover:bg-gray-200 hover:text-gray-700 cursor-pointer"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit && addable.length > 0 && (
        <CustomSelect
          size="sm"
          searchable
          value=""
          placeholder={t("+ Add person", "+ Pridať osobu", "+ Személy hozzáadása")}
          onChange={(v) => v && update(addAssignee(list, v))}
          options={addable.map((u) => ({ value: u.name, label: `${u.name} (${u.role})`, searchText: `${u.name} ${u.role}` }))}
          className="w-auto"
        />
      )}
    </div>
  );
};
