import React, { useEffect, useRef, useState } from "react";
import { CheckSquare } from "lucide-react";
import type { Task } from "../../types";
import { TaskPillText } from "../TaskPillText";
import { flattenConclusion } from "../../utils/taskConclusion";
import { ConclusionAiMark } from "./ConclusionAiMark";
import { AnchoredPopover } from "./detail/AnchoredPopover";

type Translate = (en: string, sk: string, hu: string) => string;
type PillProps = Pick<React.ComponentProps<typeof TaskPillText>, "onTagClick" | "knownEntities">;

const OPEN_DELAY_MS = 250;
const CLOSE_DELAY_MS = 120;

/**
 * The conclusion of a finished task in a list row: one truncated line (`Záver: Príčina: handler …`).
 * The whole text and the "via AI assistant" mark appear in a panel on hover or keyboard focus; a click does what
 * the caller says (open the task). `className` is the chip's own look, which differs per list.
 */
export const ConclusionChip: React.FC<
  PillProps & {
    task: Pick<Task, "conclusion" | "conclusionSource">;
    t: Translate;
    className?: string;
    iconClassName?: string;
    onClick?: () => void;
  }
> = ({ task, t, className = "", iconClassName = "h-3 w-3", onClick, onTagClick, knownEntities }) => {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const text = task.conclusion?.trim();
  if (!text) return null;

  const schedule = (next: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), next ? OPEN_DELAY_MS : CLOSE_DELAY_MS);
  };
  const label = t("Conclusion", "Záver", "Összegzés");

  return (
    <>
      <div
        ref={anchorRef}
        data-testid="task-conclusion-chip"
        tabIndex={0}
        onClick={onClick}
        onMouseEnter={() => schedule(true)}
        onMouseLeave={() => schedule(false)}
        onFocus={() => schedule(true)}
        onBlur={() => schedule(false)}
        className={`min-w-0 ${className}`}
      >
        <CheckSquare className={`${iconClassName} shrink-0 text-emerald-600`} />
        <span className="shrink-0 font-bold text-emerald-900">{label}:</span>
        <span className="min-w-0 truncate">
          <TaskPillText text={flattenConclusion(text)} onTagClick={onTagClick} knownEntities={knownEntities} />
        </span>
      </div>
      <AnchoredPopover
        anchorRef={anchorRef}
        open={open}
        onClose={() => setOpen(false)}
        align="left"
        className="w-[min(32rem,calc(100vw-1rem))] p-3"
        data-testid="task-conclusion-popover"
        onMouseEnter={() => schedule(true)}
        onMouseLeave={() => schedule(false)}
      >
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-micro font-bold text-emerald-800">
          <CheckSquare className="h-3 w-3 text-emerald-600" />
          {label}
          <ConclusionAiMark task={task} t={t} />
        </div>
        <div className="whitespace-pre-line break-words text-ui text-gray-800">
          <TaskPillText text={text} onTagClick={onTagClick} knownEntities={knownEntities} />
        </div>
      </AnchoredPopover>
    </>
  );
};
