import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, Check, ListPlus, Lock, User, X } from "lucide-react";
import type { Lead, UserProfile } from "../../types";
import { CustomSelect } from "../ui/CustomSelect";
import { todayLocal } from "../../utils/localTime";

export interface LeadQuickTaskPayload {
  title: string;
  description: string;
  assignee: string;
  deadline: string;
}

interface LeadQuickTaskModalProps {
  lead: Lead;
  users: UserProfile[];
  defaultAssignee?: string;
  t: (en: string, sk: string, hu: string) => string;
  onCreate: (lead: Lead, payload: LeadQuickTaskPayload) => void;
  onClose: () => void;
}

/**
 * Compact popup launched from a lead list row or quick slideout to add a task
 * with the lead permanently locked in.
 */
export const LeadQuickTaskModal: React.FC<LeadQuickTaskModalProps> = ({
  lead,
  users,
  defaultAssignee = "",
  t,
  onCreate,
  onClose,
}) => {
  const initialAssignee =
    defaultAssignee ||
    (lead.owner && users.some((u) => u.name === lead.owner) ? lead.owner : "") ||
    users[0]?.name ||
    "";

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assignee, setAssignee] = useState(initialAssignee);
  const [deadline, setDeadline] = useState(todayLocal());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const assigneeOptions = users.map((u) => ({ value: u.name, label: u.name }));
  if (assignee && !assigneeOptions.some((o) => o.value === assignee)) {
    assigneeOptions.unshift({ value: assignee, label: assignee });
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    onCreate(lead, {
      title: cleanTitle,
      description: description.trim(),
      assignee,
      deadline: deadline || todayLocal(),
    });
    onClose();
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat hozzáadása")}
      data-testid="lead-quick-task-modal"
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2 text-body font-bold text-slate-900">
            <ListPlus className="h-4 w-4 text-blue-600" />
            <span>{t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat hozzáadása")}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          {/* Permanently locked lead badge */}
          <div
            data-testid="quick-task-locked-lead"
            className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-caption font-semibold text-blue-800"
          >
            <Lock className="h-3.5 w-3.5 shrink-0 text-blue-600" />
            <span className="truncate">{lead.name}</span>
            <span className="ml-auto shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-micro font-bold uppercase text-blue-700">
              {t("Locked", "Zamknuté", "Zárolva")}
            </span>
          </div>

          <div className="space-y-1">
            <label className="type-overline text-slate-500">
              {t("Task title *", "Názov úlohy *", "Feladat címe *")}
            </label>
            <input
              type="text"
              required
              autoFocus
              data-testid="quick-task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("What needs to be done?", "Čo treba urobiť?", "Mit kell elvégezni?")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-ui font-medium text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="type-overline text-slate-500">
              {t("Description", "Popis", "Leírás")}
            </label>
            <textarea
              rows={3}
              data-testid="quick-task-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("Optional details...", "Voliteľné podrobnosti...", "Opcionális részletek...")}
              className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-ui font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="flex items-center gap-1 type-overline text-slate-500">
                <User className="h-3 w-3 text-slate-400" />
                {t("Assignee", "Riešiteľ", "Felelős")}
              </label>
              <div data-testid="quick-task-assignee">
                <CustomSelect
                  value={assignee}
                  onChange={setAssignee}
                  options={assigneeOptions}
                  size="sm"
                  placeholder={t("Select assignee", "Vybrať riešiteľa", "Felelős választása")}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="flex items-center gap-1 type-overline text-slate-500">
                <Calendar className="h-3 w-3 text-slate-400" />
                {t("Deadline", "Termín", "Határidő")}
              </label>
              <input
                type="date"
                required
                data-testid="quick-task-deadline"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-ui font-medium text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-ui font-semibold text-slate-600 transition-colors hover:bg-slate-50"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="submit"
              data-testid="quick-task-submit"
              disabled={!title.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-ui font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {t("Create task", "Vytvoriť úlohu", "Feladat létrehozása")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
};
