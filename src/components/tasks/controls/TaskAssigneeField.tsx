import type { Task, UserProfile } from "../../../types";
import type { Translate } from "../../../utils/taskLabels";
import { initials } from "../../timeTracking/shared";
import { CustomSelect } from "../../ui/CustomSelect";
import { TaskCoAssignees } from "../TaskCoAssignees";
import { assigneeOptions } from "./taskControlModel";

/** The round initials badge of a person. */
export const UserAvatar = ({ name, className = "size-5.5" }: { name: string; className?: string }) => (
  <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-entity-subtle text-micro font-bold text-entity-text ${className}`}>
    {initials(name)}
  </span>
);

/**
 * The assignee picker: avatar and name, every user offered (never filtered by role, roles are custom
 * per install). `allowEmpty` adds the "Unassigned" entry, `me` lists the signed-in user first with a
 * "(me)" suffix (the gate form), `coAssignees` shows the other people on the task and the "Add person"
 * picker under the field. `onChange` gets the person's name, "" for unassigned; the caller decides how
 * it lands on the task (`replacePrimaryAssignee` keeps the co-assignees).
 */
export function TaskAssigneeField({
  value,
  onChange,
  users,
  t,
  disabled,
  allowEmpty = false,
  me,
  coAssignees,
  className = "",
}: {
  value: string;
  onChange: (name: string) => void;
  users: UserProfile[];
  t: Translate;
  disabled?: boolean;
  allowEmpty?: boolean;
  me?: string;
  coAssignees?: { assignedUsers: string[] | undefined; update: (patch: Partial<Task>) => void };
  className?: string;
}) {
  return (
    <>
      <CustomSelect
        unstyled
        searchable
        value={value}
        disabled={disabled}
        onChange={onChange}
        options={assigneeOptions({ users, value, allowEmpty, me, t }).map((o) => ({ ...o, icon: o.value ? <UserAvatar name={o.value} /> : undefined }))}
        className={`h-9 w-full justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 shadow-2xs hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${className}`}
      />
      {coAssignees && <TaskCoAssignees assignedUsers={coAssignees.assignedUsers} users={users} canEdit={!disabled} update={coAssignees.update} t={t} />}
    </>
  );
}
