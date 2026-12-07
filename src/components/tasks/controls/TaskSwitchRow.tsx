import type { ReactNode } from "react";
import { Switch } from "../../ui/Switch";

/**
 * One on/off option of a task: icon (optional), title, hint (optional) and a `ui/Switch`, inside a
 * `<label>` so a click on the text toggles it too.
 *
 * - `card`: the roomy row of the detail page's "Requires conclusion": switch first, title and the hint
 *   under it.
 * - `inline`: the 36 px row of Details grids and the composer ("Block pipeline stage"): icon, title,
 *   switch at the right end. A hint is shown as a tooltip only.
 */
export function TaskSwitchRow({
  checked,
  onChange,
  title,
  hint,
  icon,
  density = "card",
  disabled,
  tooltip,
  testId,
  className = "",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  hint?: string;
  icon?: ReactNode;
  density?: "card" | "inline";
  disabled?: boolean;
  /** Native tooltip of the whole row. */
  tooltip?: string;
  testId?: string;
  className?: string;
}) {
  const cursor = disabled ? "cursor-not-allowed" : "cursor-pointer";
  if (density === "inline") {
    return (
      <label title={tooltip ?? hint} className={`flex h-9 items-center gap-2.5 rounded-md border border-gray-200 bg-gray-50 px-3 cursor-pointer ${className}`}>
        {icon && <span className="grid shrink-0 place-items-center text-gray-400 [&>svg]:size-4">{icon}</span>}
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-gray-800">{title}</span>
        <Switch checked={checked} disabled={disabled} testId={testId} onChange={onChange} />
      </label>
    );
  }
  return (
    <label title={tooltip} className={`flex items-center gap-3 rounded-md border border-gray-200 bg-gray-50 px-3.5 py-3 ${cursor} ${className}`}>
      <Switch checked={checked} disabled={disabled} testId={testId} onChange={onChange} />
      {icon && <span className="grid shrink-0 place-items-center text-gray-400 [&>svg]:size-4">{icon}</span>}
      <span className="min-w-0">
        <span className="block text-ui font-semibold text-gray-800">{title}</span>
        {hint && <span className="block type-meta text-gray-500">{hint}</span>}
      </span>
    </label>
  );
}
