import React, { useEffect, useRef, useState } from "react";
import { ListChecks, Plus, Trash2 } from "lucide-react";
import type { TaskAcceptanceCriterion } from "../../types";
import type { Language } from "../../utils/translations";

interface TaskAcceptanceCriteriaSectionProps {
  items: TaskAcceptanceCriterion[];
  onChange: (next: TaskAcceptanceCriterion[]) => void;
  canEdit: boolean;
  systemLanguage: Language;
  compact?: boolean;
  autoFocusInput?: boolean;
}

const makeCriterionId = () =>
  `ac-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const TaskAcceptanceCriteriaSection: React.FC<TaskAcceptanceCriteriaSectionProps> = ({
  items,
  onChange,
  canEdit,
  systemLanguage,
  compact = false,
  autoFocusInput = false,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocusInput && canEdit) {
      inputRef.current?.focus();
    }
  }, [autoFocusInput, canEdit]);

  const doneCount = items.filter((item) => item.done).length;
  const totalCount = items.length;
  const allDone = totalCount > 0 && doneCount === totalCount;

  const addItem = () => {
    const title = draft.trim().slice(0, 300);
    if (!title) return;
    onChange([...items, { id: makeCriterionId(), title, done: false }]);
    setDraft("");
    inputRef.current?.focus();
  };

  const toggleItem = (id: string) => {
    onChange(items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)));
  };

  const renameItem = (id: string, title: string) => {
    const clean = title.trim().slice(0, 300);
    if (!clean) return;
    onChange(items.map((item) => (item.id === id ? { ...item, title: clean } : item)));
  };

  const removeItem = (id: string) => {
    onChange(items.filter((item) => item.id !== id));
  };

  return (
    <div
      data-testid="task-acceptance-criteria-section"
      className={compact ? "space-y-1.5" : "space-y-2"}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-caption font-bold uppercase text-slate-700">
          <ListChecks className="size-3.5 text-emerald-600" />
          <span>{t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok")}</span>
        </div>
        {totalCount > 0 && (
          <span
            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-bold tabular-nums ${
              allDone
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-slate-100 text-slate-600"
            }`}
          >
            {doneCount}/{totalCount}
          </span>
        )}
      </div>

      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid="task-ac-item"
              className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2 py-1"
            >
              <input
                type="checkbox"
                checked={item.done}
                disabled={!canEdit}
                aria-label={item.title}
                onChange={() => toggleItem(item.id)}
                className="size-3.5 shrink-0 cursor-pointer accent-emerald-600 disabled:cursor-default"
              />
              {canEdit ? (
                <CriterionTitleInput
                  value={item.title}
                  done={item.done}
                  onCommit={(next) => renameItem(item.id, next)}
                />
              ) : (
                <span
                  className={`min-w-0 flex-1 truncate text-ui ${
                    item.done ? "text-slate-400 line-through" : "text-slate-800"
                  }`}
                >
                  {item.title}
                </span>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  aria-label={t("Remove criterion", "Odstrániť kritérium", "Kritérium törlése")}
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            maxLength={300}
            value={draft}
            data-testid="task-ac-input"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem();
              }
            }}
            placeholder={t(
              "Add acceptance criterion…",
              "Pridať akceptačné kritérium…",
              "Elfogadási kritérium hozzáadása…",
            )}
            className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-ui text-slate-800 placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100"
          />
          <button
            type="button"
            data-testid="task-ac-add-btn"
            onClick={addItem}
            disabled={!draft.trim()}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-caption font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="size-3.5" />
            {t("Add", "Pridať", "Új")}
          </button>
        </div>
      )}
    </div>
  );
};

const CriterionTitleInput: React.FC<{
  value: string;
  done: boolean;
  onCommit: (next: string) => void;
}> = ({ value, done, onCommit }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = () => {
    const clean = draft.trim();
    if (clean && clean !== value) onCommit(clean);
    else setDraft(value);
  };

  return (
    <input
      type="text"
      maxLength={300}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      className={`h-7 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 text-ui hover:border-slate-200 focus:border-emerald-400 focus:bg-white focus:outline-none ${
        done ? "text-slate-400 line-through" : "text-slate-800"
      }`}
    />
  );
};
