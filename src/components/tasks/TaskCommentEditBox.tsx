import React, { useEffect, useRef } from "react";
import type { UserProfile } from "../../types";
import type { Translate } from "../../utils/taskLabels";
import { useOutsideDismiss } from "../../hooks/useOutsideDismiss";
import { MentionCandidateList } from "./MentionCandidateList";
import { useMentionPicker } from "./useMentionPicker";

interface TaskCommentEditBoxProps {
  value: string;
  onChange: (value: string) => void;
  users: UserProfile[];
  onCancel: () => void;
  onSave: () => void;
  t: Translate;
}

/** Inline editor of a posted task comment, with the same "@" picker as the composer. */
export const TaskCommentEditBox: React.FC<TaskCommentEditBoxProps> = ({ value, onChange, users, onCancel, onSave, t }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mention = useMentionPicker(users, inputRef, value, onChange);
  useOutsideDismiss(mention.open, boxRef, mention.close);

  // The list sits in the flow (the stream scrolls and would clip a floating one): bring it into view.
  const listed = mention.candidates.length;
  useEffect(() => {
    if (listed > 0) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [listed]);

  return (
    <div ref={boxRef} className="space-y-1.5">
      <textarea
        ref={inputRef}
        data-testid="task-comment-edit-input"
        rows={4}
        value={value}
        onChange={(e) => mention.handleChange(e.target.value)}
        className="w-full max-h-[12lh] resize-y px-2.5 py-1.5 rounded-md border border-entity-border text-caption focus:outline-none focus:ring-2 focus:ring-entity-ring"
      />
      <div ref={listRef} className="empty:hidden">
        <MentionCandidateList candidates={mention.candidates} onPick={mention.insert} />
      </div>
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="px-2 py-1 rounded text-micro font-semibold text-gray-600 hover:bg-gray-100 cursor-pointer"
        >
          {t("Cancel", "Zrušiť", "Mégse")}
        </button>
        <button
          type="button"
          data-testid="task-comment-edit-save"
          onClick={onSave}
          className="px-2.5 py-1 rounded bg-entity-solid text-white text-micro font-semibold hover:opacity-90 cursor-pointer"
        >
          {t("Save", "Uložiť", "Mentés")}
        </button>
      </div>
    </div>
  );
};
