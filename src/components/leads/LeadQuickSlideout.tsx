import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Briefcase,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  ListPlus,
  Mail,
  PencilLine,
  Phone,
  Star,
  User,
  X,
} from "lucide-react";
import type { Lead, Project, Task } from "../../types";
import type { Language } from "../../utils/translations";
import { CustomSelect } from "../ui/CustomSelect";
import { ListIcon } from "../ui/ListIcon";
import { WhatsAppChip } from "../WhatsAppChip";
import {
  projectDisplayName,
  projectStatusDotStyle,
  projectStatusLabel,
  type ProjectStatusDef,
} from "../../utils/projects";
import { entityAccentStyle } from "../../utils/entityAccent";
import { isPopupOpen, shouldCloseOnEscape } from "../tasks/panel/taskSidePanelState";
import { useTaskPanelClose } from "../tasks/panel/useTaskPanelClose";

interface LeadQuickSlideoutProps {
  lead: Lead;
  allLeads: Lead[];
  leadStates: string[];
  leadStateColors: Record<string, string>;
  leadCategoryColors: Record<string, string>;
  projects: Project[];
  projectStatuses: readonly ProjectStatusDef[];
  tasks: Task[];
  isDoneState: (status: string) => boolean;
  canEdit: boolean;
  canCreateTask: boolean;
  systemLanguage: Language;
  formatMoneyValue: (value: number) => string;
  t: (en: string, sk: string, hu: string) => string;
  onUpdateState: (leadId: string, nextStatus: string) => void;
  onPatchLead: (leadId: string, patch: Partial<Lead>) => void;
  onOpenProject: (projectId: string) => void;
  onQuickAddTask: (lead: Lead) => void;
  onClose: () => void;
}

/**
 * Right-hand quick-view slideout for a lead launched from the list Actions column.
 * Allows inspecting details, updating stage, editing Description/Interest inline,
 * opening linked projects, and quick-adding tasks without leaving the list view.
 */
export const LeadQuickSlideout: React.FC<LeadQuickSlideoutProps> = ({
  lead,
  allLeads,
  leadStates,
  leadStateColors,
  leadCategoryColors,
  projects,
  projectStatuses,
  tasks,
  isDoneState,
  canEdit,
  canCreateTask,
  systemLanguage,
  formatMoneyValue,
  t,
  onUpdateState,
  onPatchLead,
  onOpenProject,
  onQuickAddTask,
  onClose,
}) => {
  const { closing, requestClose } = useTaskPanelClose(onClose);
  const [editingTexts, setEditingTexts] = useState(false);
  const [descDraft, setDescDraft] = useState(lead.description || "");
  const [interestDraft, setInterestDraft] = useState(lead.interestNote || "");

  useEffect(() => {
    setEditingTexts(false);
    setDescDraft(lead.description || "");
    setInterestDraft(lead.interestNote || "");
  }, [lead.id, lead.description, lead.interestNote]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-testid="lead-quick-task-modal"]')) return;
      if (!shouldCloseOnEscape(e, { popupOpen: isPopupOpen(document) })) return;
      requestClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [requestClose]);

  const openTasks = tasks.filter((tk) => tk.relatedLeadId === lead.id && !isDoneState(tk.status));
  const recentTimeline = (lead.timeline || []).slice(0, 5);
  const stageColor = leadStateColors[lead.status] || "#3b82f6";

  const saveTexts = () => {
    onPatchLead(lead.id, {
      description: descDraft.trim(),
      interestNote: interestDraft.trim() || undefined,
    });
    setEditingTexts(false);
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[99990] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={lead.name}
      data-testid="lead-quick-slideout"
    >
      <div
        aria-hidden="true"
        onClick={requestClose}
        className={`absolute inset-0 bg-slate-900/35 backdrop-blur-xs ${closing ? "animate-fade-out" : "animate-fade-in"}`}
      />
      <div
        data-testid="lead-quick-slideout-panel"
        className={`relative flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl ${
          closing ? "animate-slide-out-right" : "animate-slide-in-right"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-title font-bold text-slate-900">{lead.name}</h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-caption text-slate-500">
              <span className="capitalize">{lead.clientType}</span>
              {lead.city && <span>· {lead.city}</span>}
              {lead.source && <span>· {lead.source}</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="lead-quick-slideout-full-btn"
              onClick={() => {
                onClose();
                window.location.hash = `lead-${lead.id}`;
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-caption font-semibold text-blue-700 transition-colors hover:bg-blue-100"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("Open full page", "Otvoriť celú stránku", "Teljes oldal")}
            </button>
            <button
              type="button"
              onClick={requestClose}
              aria-label={t("Close", "Zavrieť", "Bezárás")}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Status / Value / Owner / Rating */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="space-y-1">
              <span className="type-overline text-slate-500">{t("Stage", "Stav", "Állapot")}</span>
              {canEdit ? (
                <CustomSelect
                  value={lead.status}
                  onChange={(next) => onUpdateState(lead.id, next)}
                  options={leadStates.map((st) => ({ value: st, label: st }))}
                  size="sm"
                />
              ) : (
                <div
                  className="inline-flex items-center rounded-md border px-2 py-0.5 text-caption font-bold"
                  style={{
                    backgroundColor: `${stageColor}15`,
                    color: stageColor,
                    borderColor: `${stageColor}35`,
                  }}
                >
                  {lead.status}
                </div>
              )}
            </div>
            <div className="space-y-1 text-right">
              <span className="type-overline text-slate-500">{t("Value", "Hodnota", "Érték")}</span>
              <div className="text-body font-bold text-blue-700">{formatMoneyValue(lead.value || 0)}</div>
            </div>
            <div className="flex items-center gap-1.5 text-caption font-semibold text-slate-700">
              <User className="h-3.5 w-3.5 text-slate-400" />
              <span className="truncate">{lead.owner || "—"}</span>
            </div>
            <div className="flex items-center justify-end gap-0.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <Star
                  key={n}
                  className={`h-3.5 w-3.5 ${
                    n <= (lead.rating || 0) ? "fill-amber-400 text-amber-400" : "text-slate-200"
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Contact */}
          <div className="space-y-2">
            <span className="type-overline text-slate-500">{t("Contact", "Kontakt", "Kapcsolat")}</span>
            <div className="flex flex-wrap items-center gap-3 text-ui">
              {lead.phone?.trim() ? (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="font-semibold text-blue-700 hover:underline">
                    {lead.phone}
                  </a>
                  <WhatsAppChip lead={lead} leads={allLeads} userLanguage={systemLanguage} />
                </span>
              ) : (
                <span className="text-caption text-slate-400">{t("No phone", "Bez telefónu", "Nincs telefon")}</span>
              )}
              {lead.email?.trim() ? (
                <a
                  href={`mailto:${lead.email.trim()}`}
                  className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:underline"
                >
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  {lead.email}
                </a>
              ) : null}
              {lead.contactPerson?.trim() ? (
                <span className="inline-flex items-center gap-1 text-caption font-medium text-slate-600">
                  <User className="h-3.5 w-3.5 text-slate-400" />
                  {lead.contactPerson}
                </span>
              ) : null}
            </div>
          </div>

          {/* Description & Interest Note */}
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
            <div className="flex items-center justify-between">
              <span className="type-overline text-slate-500">
                {t("Description & Interest", "Popis a záujem", "Leírás és érdeklődés")}
              </span>
              {canEdit && !editingTexts && (
                <button
                  type="button"
                  onClick={() => setEditingTexts(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption font-semibold text-blue-600 hover:bg-blue-50"
                >
                  <PencilLine className="h-3 w-3" />
                  {t("Edit", "Upraviť", "Szerkesztés")}
                </button>
              )}
            </div>

            {editingTexts ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="type-overline text-slate-500">{t("Lead Description", "Popis leadu", "Lead leírása")}</label>
                  <textarea
                    rows={3}
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value)}
                    className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-ui text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="type-overline text-slate-500">{t("Interest", "Záujem", "Érdeklődés")}</label>
                  <textarea
                    rows={3}
                    value={interestDraft}
                    onChange={(e) => setInterestDraft(e.target.value)}
                    className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-ui text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDescDraft(lead.description || "");
                      setInterestDraft(lead.interestNote || "");
                      setEditingTexts(false);
                    }}
                    className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-caption font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    {t("Cancel", "Zrušiť", "Mégse")}
                  </button>
                  <button
                    type="button"
                    onClick={saveTexts}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-caption font-semibold text-white hover:bg-blue-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {t("Save", "Uložiť", "Mentés")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div>
                  <div className="text-micro font-bold uppercase text-slate-400">
                    {t("Lead Description", "Popis leadu", "Lead leírása")}
                  </div>
                  <div className="mt-0.5 whitespace-pre-wrap break-words text-ui text-slate-700">
                    {lead.description?.trim() || <span className="text-slate-400">—</span>}
                  </div>
                </div>
                <div className="border-t border-slate-100 pt-2">
                  <div className="text-micro font-bold uppercase text-slate-400">
                    {t("Interest", "Záujem", "Érdeklődés")}
                  </div>
                  <div className="mt-0.5 whitespace-pre-wrap break-words text-ui text-slate-700">
                    {lead.interestNote?.trim() || <span className="text-slate-400">—</span>}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Services / Categories */}
          {(lead.categories?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <span className="type-overline text-slate-500">{t("Services", "Služby", "Szolgáltatások")}</span>
              <div className="flex flex-wrap gap-1.5">
                {lead.categories!.map((cat) => {
                  const col = leadCategoryColors[cat] || "#6366f1";
                  return (
                    <span
                      key={cat}
                      className="inline-flex items-center rounded-md border px-2 py-0.5 text-caption font-semibold"
                      style={{
                        backgroundColor: `${col}14`,
                        color: col,
                        borderColor: `${col}35`,
                      }}
                    >
                      <ListIcon kind="leadCategories" itemKey={cat} className="mr-1" />
                      {cat}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Linked Projects */}
          <div className="space-y-2">
            <span className="type-overline text-slate-500">{t("Projects", "Projekty", "Projektek")}</span>
            {projects.length === 0 ? (
              <p className="text-caption text-slate-400">{t("No projects linked yet.", "Zatiaľ žiadne projekty.", "Még nincs projekt.")}</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {projects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenProject(p.id);
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-ui font-semibold text-slate-800 transition-colors hover:border-blue-200 hover:bg-blue-50/60"
                  >
                    <Briefcase className="h-4 w-4 shrink-0 text-blue-600" />
                    <span className="min-w-0 flex-1 truncate">
                      {projectDisplayName(p, allLeads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt"))}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded bg-white px-1.5 py-0.5 text-micro font-semibold text-slate-600 border border-slate-200">
                      <span className="h-1.5 w-1.5 rounded-full" style={projectStatusDotStyle(p.status, projectStatuses)} />
                      {projectStatusLabel(p.status, t, projectStatuses)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Open Tasks */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="type-overline text-slate-500">
                {t("Open tasks", "Otvorené úlohy", "Nyitott feladatok")} ({openTasks.length})
              </span>
              {canCreateTask && (
                <button
                  type="button"
                  style={entityAccentStyle("tasks")}
                  onClick={() => onQuickAddTask(lead)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-2 py-1 text-caption font-semibold text-entity-text transition-opacity hover:opacity-90"
                >
                  <ListPlus className="h-3.5 w-3.5" />
                  {t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat")}
                </button>
              )}
            </div>
            {openTasks.length === 0 ? (
              <p className="text-caption text-slate-400">{t("No open tasks.", "Žiadne otvorené úlohy.", "Nincsenek nyitott feladatok.")}</p>
            ) : (
              <ul className="space-y-1.5" style={entityAccentStyle("tasks")}>
                {openTasks.slice(0, 6).map((tk) => (
                  <li
                    key={tk.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-caption"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-entity-text/60" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{tk.title}</span>
                    {tk.deadline && <span className="shrink-0 tabular-nums text-slate-500">{tk.deadline}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Timeline */}
          {recentTimeline.length > 0 && (
            <div className="space-y-2">
              <span className="type-overline text-slate-500">
                {t("Recent activity", "Posledná aktivita", "Legutóbbi tevékenység")}
              </span>
              <ul className="space-y-1.5">
                {recentTimeline.map((ev) => (
                  <li key={ev.id} className="flex items-start gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-caption">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-700">{ev.title || ev.type}</div>
                      {ev.content && <div className="line-clamp-1 text-slate-500">{ev.content}</div>}
                    </div>
                    {ev.timestamp && <span className="shrink-0 text-micro text-slate-400">{ev.timestamp.slice(0, 10)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
