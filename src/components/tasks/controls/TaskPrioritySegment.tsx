import { Flag } from "lucide-react";
import { taskPriorityLabel, type Translate } from "../../../utils/taskLabels";
import { TASK_PRIORITIES, taskPriorityFlagName, type TaskPriorityValue } from "./taskControlModel";

/** Text and ring colour of the lit segment. */
const PRIORITY_ON: Record<TaskPriorityValue, string> = {
  low: "text-gray-700 ring-gray-300",
  medium: "text-amber-700 ring-amber-300",
  high: "text-rose-700 ring-rose-300",
};

/**
 * The three-way priority control (Low / Medium / High). `testIdPrefix` names the buttons
 * (`<prefix>-low|medium|high`); the detail page keeps `task-detail-priority`.
 */
export function TaskPrioritySegment({
  value,
  onChange,
  disabled,
  t,
  testIdPrefix = "task-detail-priority",
  className = "",
}: {
  value: string | undefined;
  onChange: (priority: TaskPriorityValue) => void;
  disabled?: boolean;
  t: Translate;
  testIdPrefix?: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={t("Priority", "Priorita", "Prioritás")} className={`flex h-9 min-w-0 gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5 ${className}`}>
      {TASK_PRIORITIES.map((prio) => {
        const on = value === prio;
        return (
          <button
            key={prio}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            data-testid={`${testIdPrefix}-${prio}`}
            onClick={() => onChange(prio)}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 text-ui font-semibold transition-all cursor-pointer disabled:cursor-not-allowed ${
              on ? `bg-white shadow-2xs ring-1 ${PRIORITY_ON[prio]}` : "text-gray-600 hover:bg-white/60 hover:text-gray-900"
            }`}
          >
            {on && prio === "high" && <Flag className="size-3.5" />}
            {taskPriorityLabel(prio, t)}
          </button>
        );
      })}
    </div>
  );
}

/** Read-only priority mark for rows (the artboards' flag): rose for high, amber for medium, gray for low. */
export function TaskPriorityFlag({
  priority,
  t,
  className = "size-3.5",
}: {
  priority: string | undefined;
  t: Translate;
  /** Size of the icon. */
  className?: string;
}) {
  const prio = (priority || "").toLowerCase();
  const tone = prio === "high" ? "text-rose-500" : prio === "medium" ? "text-amber-500" : "text-gray-400";
  const name = taskPriorityFlagName(prio || "low", t);
  return (
    <span role="img" aria-label={name} title={name} className={`flex shrink-0 items-center ${tone}`}>
      <Flag aria-hidden="true" className={`${className} ${prio === "high" ? "fill-rose-500/20" : ""}`} />
    </span>
  );
}
