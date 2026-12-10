import { Check } from "lucide-react";
import type { Translate } from "../../../utils/taskLabels";
import { completeCheckTexts } from "./taskControlModel";

/**
 * The round check that COMPLETES or reopens a task (entity tab, WhatsApp panel, list). Round always
 * means "complete", the square `TaskSelectCheckbox` always means "select". Accessible name "Mark as
 * done" / "Mark as open"; when it is disabled the tooltip says why (ClickUp-managed or read-only).
 */
export function TaskCompleteCheck({
  done,
  onToggle,
  canEdit,
  t,
  isClickUp,
  archived,
  size = "md",
  testId,
  className = "",
  label: labelOverride,
  title: titleOverride,
}: {
  /** A view with its own wording (the WhatsApp panel) passes the accessible name and tooltip. */
  label?: string;
  title?: string;
  done: boolean;
  onToggle: () => void;
  /** The signed-in user may change this task. */
  canEdit: boolean;
  t: Translate;
  isClickUp?: boolean;
  /** An archived task cannot be completed or reopened. */
  archived?: boolean;
  size?: "md" | "sm";
  testId?: string;
  className?: string;
}) {
  const { label, title } = completeCheckTexts({ done, canEdit, isClickUp }, t);
  return (
    <button
      type="button"
      aria-label={labelOverride ?? label}
      title={titleOverride ?? title}
      data-testid={testId}
      disabled={!canEdit || Boolean(archived) || Boolean(isClickUp)}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`grid shrink-0 place-items-center rounded-full border transition-all active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${
        size === "sm" ? "size-4.5" : "size-5"
      } ${done ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs" : "cursor-pointer border-gray-300 bg-white hover:border-emerald-500"} ${className}`}
    >
      {done && <Check aria-hidden="true" className={`${size === "sm" ? "size-3" : "size-3.5"} stroke-[3]`} />}
    </button>
  );
}
