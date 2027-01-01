import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, Calendar, Check, ListPlus, Lock, User, X } from "lucide-react";
import type { Lead, UserProfile } from "../../types";
import { CustomSelect } from "../ui/CustomSelect";
import { todayLocal } from "../../utils/localTime";
import { entityAccentStyle } from "../../utils/entityAccent";
import { isPopupOpen, shouldCloseOnEscape } from "../tasks/panel/taskSidePanelState";
import { useTaskPanelClose } from "../tasks/panel/useTaskPanelClose";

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
 * Right-hand slideout launched from a lead list row or quick slideout to add a task
 * styled with the Tasks entity accent and with the lead permanently locked in.
 */
export const LeadQuickTaskModal: React.FC<LeadQuickTaskModalProps> = ({
  lead,
  users,
  defaultAssignee = "",
  t,
  onCreate,
  onClose,
}) => {
  const { closing, requestClose } = useTaskPanelClose(onClose);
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
      if (!shouldCloseOnEscape(e, { popupOpen: isPopupOpen(document) })) return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [requestClose]);

  const assigneeOptions = users.map((u) => ({ value: u.name, label: u.name }));
  if (assignee && !assigneeOptions.some((o) => o.value === assignee)) {
    assigneeOptions.unshift({ value: assignee, label: assignee });
  }

  const submitTask = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle || closing) return;
    onCreate(lead, {
      title: cleanTitle,
      description: description.trim(),
      assignee,
      deadline: deadline || todayLocal(),
    });
    requestClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitTask();
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      submitTask();
    }
  };

  const leadSubtitle = [lead.status, lead.city, lead.contactPerson].filter(Boolean).join(" · ");

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      style={entityAccentStyle("tasks")}
      className="fixed inset-0 z-[100000] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat hozzáadása")}
      data-testid="lead-quick-task-modal"
    >
      <div
        aria-hidden="true"
        onClick={requestClose}
        className={`absolute inset-0 bg-slate-900/40 backdrop-blur-xs ${closing ? "animate-fade-out" : "animate-fade-in"}`}
      />

      <div
        data-testid="lead-quick-task-panel"
        className={`relative flex h-full w-full max-w-md flex-col overflow-clip border-l border-entity-border bg-white shadow-2xl ${
          closing ? "animate-slide-out-right" : "animate-slide-in-right"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-2 py-0.5 text-micro font-bold uppercase tracking-wider text-entity-text">
              <ListPlus className="h-3 w-3 shrink-0" />
              {t("Task", "Úloha", "Feladat")}
            </span>
            <h2 className="mt-1.5 text-title font-bold text-slate-900">
              {t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat hozzáadása")}
            </h2>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {/* Explicitly labeled assigned lead card (Leads entity accent) */}
            <div
              style={entityAccentStyle("leads")}
              data-testid="quick-task-locked-lead"
              className="rounded-xl border border-entity-border bg-entity-subtle p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-micro font-bold uppercase tracking-wider text-entity-text">
                  {t("Assigned to lead", "Priradené k leadu", "Leadhez rendelve")}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-entity-border bg-white/80 px-1.5 py-0.5 text-micro font-bold uppercase text-entity-text">
                  <Lock className="h-2.5 w-2.5" />
                  {t("Locked", "Zamknuté", "Zárolva")}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-entity-border bg-entity-subtle text-entity-text">
                  {lead.clientType === "business" ? <Building2 className="h-4 w-4" /> : <User className="h-4 w-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-bold text-slate-900">{lead.name}</div>
                  {leadSubtitle && <div className="truncate text-caption text-slate-600">{leadSubtitle}</div>}
                </div>
              </div>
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
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-ui font-medium text-slate-900 transition-colors focus:border-entity-solid focus:bg-white focus:outline-none focus:ring-2 focus:ring-entity-ring"
              />
            </div>

            <div className="space-y-1">
              <label className="type-overline text-slate-500">
                {t("Description", "Popis", "Leírás")}
              </label>
              <textarea
                rows={4}
                data-testid="quick-task-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("Optional details...", "Voliteľné podrobnosti...", "Opcionális részletek...")}
                className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-ui font-medium text-slate-800 transition-colors focus:border-entity-solid focus:bg-white focus:outline-none focus:ring-2 focus:ring-entity-ring"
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
                  className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-ui font-medium text-slate-800 transition-colors focus:border-entity-solid focus:bg-white focus:outline-none focus:ring-2 focus:ring-entity-ring"
                />
              </div>
            </div>
          </div>

          {/* Pinned footer */}
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 bg-white px-5 py-3.5">
            <button
              type="button"
              onClick={requestClose}
              className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-ui font-semibold text-slate-600 transition-colors hover:bg-slate-50"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="submit"
              data-testid="quick-task-submit"
              disabled={!title.trim() || closing}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-entity-solid px-4 py-2 text-ui font-semibold text-white shadow-xs transition-colors hover:bg-entity-solid-hover disabled:cursor-not-allowed disabled:opacity-50"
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
