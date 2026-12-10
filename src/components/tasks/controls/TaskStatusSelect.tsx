import { CustomSelect } from "../../ui/CustomSelect";
import { FALLBACK_STATE_COLOR, taskStatusOptions } from "./taskControlModel";
import type { Translate } from "../../../utils/taskLabels";

/**
 * The task status picker. `field` is the strip cell of the detail page and the sidebar (a 36 px
 * control tinted with the state colour); `chip` is the compact pill of the list, entity and gate rows
 * (accessible name "Task status: <state>"). The colour dot, the label and the custom states come from
 * the task-state settings; `onChange` only reports the new state, the caller decides what else changes
 * (completed by / at, the conclusion prompt).
 */
export function TaskStatusSelect({
  value,
  onChange,
  taskStates,
  taskStateColors,
  disabled,
  size = "md",
  variant = "field",
  t,
  className = "",
}: {
  value: string;
  onChange: (status: string) => void;
  taskStates: string[];
  taskStateColors: Record<string, string>;
  disabled?: boolean;
  size?: "md" | "sm";
  variant?: "field" | "chip";
  t: Translate;
  className?: string;
}) {
  const color = taskStateColors[value] || FALLBACK_STATE_COLOR;
  const options = taskStatusOptions(taskStates, taskStateColors, t);
  const tint = {
    backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`,
    borderColor: `color-mix(in srgb, ${color} 32%, transparent)`,
  };

  if (variant === "chip") {
    return (
      <CustomSelect
        unstyled
        value={value}
        disabled={disabled}
        onChange={onChange}
        options={options}
        // The name is read from the content, so the chip announces "Task status: <state>".
        icon={
          <>
            <span className="sr-only">{`${t("Task status", "Stav úlohy", "Feladat állapota")}: `}</span>
            <span aria-hidden="true" className="inline-block size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          </>
        }
        className={`justify-between gap-1.5 rounded-md border px-2 text-left text-micro font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
          size === "sm" ? "h-6 w-24" : "h-7 w-28"
        } ${className}`}
        style={{ ...tint, color }}
      />
    );
  }

  return (
    <CustomSelect
      unstyled
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={options}
      className={`w-full justify-between gap-2 rounded-md border px-3 text-left text-ui font-semibold text-gray-900 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
        size === "sm" ? "h-8" : "h-9"
      } ${className}`}
      style={tint}
    />
  );
}
