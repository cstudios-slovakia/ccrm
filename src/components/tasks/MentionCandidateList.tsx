import React from "react";
import type { UserProfile } from "../../types";

interface MentionCandidateListProps {
  candidates: UserProfile[];
  onPick: (name: string) => void;
  /** Placement: the composer floats it above itself, the edit box keeps it in the flow. */
  className?: string;
}

export const MentionCandidateList: React.FC<MentionCandidateListProps> = ({ candidates, onPick, className = "" }) => {
  if (candidates.length === 0) return null;
  return (
    <div
      data-testid="task-mention-list"
      className={`bg-white border border-gray-200 rounded-lg shadow-lg p-1 max-h-40 overflow-y-auto ${className}`}
    >
      {candidates.map((u) => (
        <button
          key={u.id}
          type="button"
          onClick={() => onPick(u.name)}
          className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-entity-subtle text-caption font-medium text-gray-800 flex items-center justify-between cursor-pointer"
        >
          <span>{u.name}</span>
          <span className="text-micro text-gray-400">{u.role}</span>
        </button>
      ))}
    </div>
  );
};
