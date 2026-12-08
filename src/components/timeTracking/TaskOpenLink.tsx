import { ExternalLink } from "lucide-react";
import { useTimeTracking } from "../../hooks/useTimeTracking";

/** Small icon link that opens a task's detail page (`#task-<id>`, the route every task link uses). */
export function TaskOpenLink({ taskId, className = "" }: { taskId: string; className?: string }) {
  const { t } = useTimeTracking();
  const label = t("Open task", "Otvoriť úlohu", "Feladat megnyitása");
  return (
    <a
      href={`#task-${encodeURIComponent(taskId)}`}
      onClick={(e) => e.stopPropagation()}
      title={label}
      aria-label={label}
      data-testid="open-task-link"
      className={`inline-flex shrink-0 items-center rounded p-0.5 text-gray-400 transition-colors hover:bg-gray-200 hover:text-gray-800 cursor-pointer ${className}`}
    >
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}
