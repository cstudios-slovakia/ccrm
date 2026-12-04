import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, CheckCircle2, CheckSquare, X } from "lucide-react";
import type { Task } from "../types";
import type { Language } from "../utils/translations";
import { CONCLUSION_MAX, cleanConclusion } from "../utils/taskConclusion";
import { entityAccentStyle } from "../utils/entityAccent";

const makeT =
  (lang: Language) =>
  (en: string, sk: string, hu: string): string =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;

export interface ConclusionStatus {
  label: string;
  color: string;
}

/** The status the task leaves and the one it lands in, shown above the conclusion when known. */
export interface ConclusionTransition {
  from: ConclusionStatus;
  to: ConclusionStatus;
}

const StatusPill: React.FC<ConclusionStatus> = ({ label, color }) => (
  <span
    className="inline-flex h-5.5 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-caption font-semibold text-gray-800"
    style={{ backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`, borderColor: `color-mix(in srgb, ${color} 30%, transparent)` }}
  >
    <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
    {label}
  </span>
);

interface TaskConclusionDialogProps {
  task: Pick<Task, "title">;
  lang: Language;
  transition?: ConclusionTransition;
  /** Called with the trimmed, non-empty conclusion. */
  onConfirm: (conclusion: string) => void;
  onCancel: () => void;
}

/**
 * Asks for the conclusion of a task that is about to be completed. Used wherever
 * a task can be completed without opening its drawer (the board's status
 * dropdown, the project / client task lists, the pipeline gate).
 */
export const TaskConclusionDialog: React.FC<TaskConclusionDialogProps> = ({ task, lang, transition, onConfirm, onCancel }) => {
  const t = makeT(lang);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const cleaned = cleanConclusion(text);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[100001] flex items-center justify-center p-4">
      <div onClick={onCancel} className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm animate-fade-in" />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("Conclusion required", "Vyžaduje sa záver", "Összegzés szükséges")}
        data-testid="task-conclusion-dialog"
        style={entityAccentStyle("tasks")}
        onSubmit={(e) => {
          e.preventDefault();
          if (cleaned) onConfirm(cleaned);
        }}
        className="relative w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 shadow-lg space-y-4 text-ui font-semibold animate-fade-in"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span className="type-overline text-entity-text bg-entity-subtle border border-entity-border px-2 py-0.5 rounded-md inline-flex items-center gap-1.5">
              <CheckSquare className="h-3.5 w-3.5 text-entity-text" />
              {t("Conclusion required", "Vyžaduje sa záver", "Összegzés szükséges")}
            </span>
            <h2 className="type-panel-title text-gray-900 break-words">{task.title}</h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="p-1 hover:bg-gray-100 active:scale-95 rounded-md text-gray-400 hover:text-gray-600 transition-all cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {transition && (
          <div data-testid="task-conclusion-transition" className="flex flex-wrap items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5">
            <span className="mr-auto type-meta text-gray-500">{t("Status after completing", "Stav po dokončení", "Állapot a befejezés után")}</span>
            <StatusPill {...transition.from} />
            <ArrowRight className="size-3.5 text-gray-400" aria-hidden="true" />
            <StatusPill {...transition.to} />
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label className="type-overline text-gray-500" htmlFor="task-conclusion-text">
              {t("Conclusion", "Záver", "Összegzés")}
            </label>
            <span className="type-meta tabular-nums text-gray-500">
              {text.length} / {CONCLUSION_MAX}
            </span>
          </div>
          <textarea
            id="task-conclusion-text"
            ref={ref}
            rows={4}
            required
            maxLength={CONCLUSION_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t(
              "A short note or report on how the task was finished…",
              "Krátka poznámka alebo správa o tom, ako úloha dopadla…",
              "Rövid jegyzet vagy beszámoló arról, hogyan zárult a feladat…",
            )}
            className="w-full px-3 py-2 rounded-md border border-gray-200 focus:border-entity-solid focus:ring-2 focus:ring-entity-ring focus:outline-none resize-none text-ui font-medium"
          />
          <p className="type-meta text-gray-500">
            {t("This task cannot be completed without a conclusion.", "Bez záveru sa táto úloha nedá dokončiť.", "Összegzés nélkül ez a feladat nem fejezhető be.")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 rounded-md font-semibold text-ui transition-colors cursor-pointer shrink-0"
          >
            {t("Cancel", "Zrušiť", "Mégse")}
          </button>
          <button
            type="submit"
            disabled={!cleaned}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2 bg-entity-solid hover:opacity-90 active:scale-[0.98] text-white rounded-md font-semibold text-ui shadow-xs transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="size-4" aria-hidden="true" />
            {t("Complete task", "Dokončiť úlohu", "Feladat befejezése")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};

type Pending = { task: Pick<Task, "title">; transition?: ConclusionTransition; resolve: (conclusion: string | null) => void };

/**
 * `ask(task)` opens the dialog and resolves with the conclusion, or null when
 * the person backs out. Render `dialog` once anywhere in the component.
 *
 *   const { ask, dialog } = useTaskConclusionPrompt(lang);
 *   const conclusion = await ask(task);
 *   if (conclusion === null) return;   // cancelled — leave the task as it was
 */
export const useTaskConclusionPrompt = (lang: Language) => {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  const ask = useCallback(
    (task: Pick<Task, "title">, transition?: ConclusionTransition) =>
      new Promise<string | null>((resolve) => {
        // A second request while one is open cancels the first.
        pendingRef.current?.resolve(null);
        setPending({ task, transition, resolve });
      }),
    [],
  );

  const close = useCallback((conclusion: string | null) => {
    pendingRef.current?.resolve(conclusion);
    setPending(null);
  }, []);

  const dialog = pending ? (
    <TaskConclusionDialog
      task={pending.task}
      transition={pending.transition}
      lang={lang}
      onConfirm={(text) => close(text)}
      onCancel={() => close(null)}
    />
  ) : null;

  return { ask, dialog };
};
