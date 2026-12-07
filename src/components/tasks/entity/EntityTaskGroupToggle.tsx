import React from "react";
import { ChevronDown } from "lucide-react";

/** The full-width "Completed 3" / "Archived 2" row that folds a group of tasks (Entity artboard). */
export const EntityTaskGroupToggle: React.FC<{
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}> = ({ label, count, open, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={open}
    className="flex h-10 w-full cursor-pointer items-center gap-1.5 border-t border-gray-200 px-4 text-left text-micro font-semibold text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-entity-ring"
  >
    <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
    {label}
    <span className="tabular-nums opacity-75">{count}</span>
  </button>
);
