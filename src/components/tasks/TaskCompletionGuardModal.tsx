import React from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCheck, CheckCircle2, X } from "lucide-react";
import type { Language } from "../../utils/translations";

interface TaskCompletionGuardModalProps {
  taskTitle: string;
  openSubtasksCount: number;
  openPrerequisiteTitles: string[];
  systemLanguage: Language;
  busy?: boolean;
  onMarkDoneAnyway: () => void;
  onMarkWithSubtasks: () => void;
  onCancel: () => void;
}

export const TaskCompletionGuardModal: React.FC<TaskCompletionGuardModalProps> = ({
  taskTitle,
  openSubtasksCount,
  openPrerequisiteTitles,
  systemLanguage,
  busy = false,
  onMarkDoneAnyway,
  onMarkWithSubtasks,
  onCancel,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      data-testid="task-completion-guard-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-amber-50/70 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div>
              <h3 className="text-title-sm font-bold text-slate-900">
                {t("Incomplete dependencies or subtasks", "Nedokončené väzby alebo podúlohy", "Befejezetlen előfeltételek vagy alfeladatok")}
              </h3>
              <p className="mt-0.5 text-ui text-slate-600">{taskTitle}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="grid size-7 place-items-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-800"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4 text-body text-slate-700">
          {openPrerequisiteTitles.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
              <div className="text-ui font-semibold text-rose-800">
                {t(
                  `Waiting on ${openPrerequisiteTitles.length} open prerequisite(s):`,
                  `Čaká na ${openPrerequisiteTitles.length} nedokončených predchádzajúcich úloh:`,
                  `${openPrerequisiteTitles.length} nyitott előfeltételre vár:`,
                )}
              </div>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-ui text-rose-700">
                {openPrerequisiteTitles.map((title, idx) => (
                  <li key={idx}>{title}</li>
                ))}
              </ul>
            </div>
          )}

          {openSubtasksCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-ui text-amber-900">
              {t(
                `This task still has ${openSubtasksCount} open subtask(s).`,
                `Táto úloha má ešte ${openSubtasksCount} nedokončených podúloh.`,
                `Ennek a feladatnak még ${openSubtasksCount} nyitott alfeladata van.`,
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          {openPrerequisiteTitles.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-ui font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("Close", "Zavrieť", "Bezárás")}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-ui font-medium text-slate-700 hover:bg-slate-100"
              >
                {t("Cancel", "Zrušiť", "Mégse")}
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="guard-mark-done-anyway"
                onClick={onMarkDoneAnyway}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-100 px-3 text-ui font-semibold text-amber-900 hover:bg-amber-200"
              >
                <CheckCircle2 className="size-4" />
                {t("Mark Done anyway", "Aj tak označiť ako hotové", "Mégis készre jelölöm")}
              </button>
              {openSubtasksCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  data-testid="guard-complete-with-subtasks"
                  onClick={onMarkWithSubtasks}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-ui font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCheck className="size-4" />
                  {t("Also mark open subtasks Done", "Dokončiť aj podúlohy", "Alfeladatok készre jelölése is")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
