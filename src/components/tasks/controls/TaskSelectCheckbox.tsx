import { Check } from "lucide-react";
import type { Translate } from "../../../utils/taskLabels";
import { selectCheckboxName } from "./taskControlModel";

/**
 * The square checkbox that SELECTS a row (bulk bar). Square always means "select", the round
 * `TaskCompleteCheck` always means "complete". Accessible name "Select: <task title>".
 */
export function TaskSelectCheckbox({
  checked,
  onChange,
  taskTitle,
  t,
  disabled,
  testId,
  className = "",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  taskTitle: string;
  t: Translate;
  disabled?: boolean;
  testId?: string;
  className?: string;
}) {
  return (
    <span className={`relative inline-grid size-4.5 shrink-0 place-items-center ${className}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        aria-label={selectCheckboxName(taskTitle, t)}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          e.stopPropagation();
          onChange(e.target.checked);
        }}
        className="peer m-0 block size-4.5 cursor-pointer appearance-none rounded-md border border-gray-400/55 bg-gray-400/10 transition-colors checked:border-entity-solid checked:bg-entity-solid hover:border-gray-400 checked:hover:border-entity-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
      />
      <Check aria-hidden="true" className="pointer-events-none absolute size-3 stroke-[3.5] text-white opacity-0 transition-opacity peer-checked:opacity-100" />
    </span>
  );
}
