import React from "react";
import { ArrowUpRight, Lock, UserCheck } from "lucide-react";
import type { Lead, Project, Task, Ticket } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { taskCategoryOptions } from "../../../utils/taskCategory";
import { isClientRecord, recordHref } from "../../../utils/clientRecord";
import { staleLeadIdsForTasks } from "../../../utils/taskLeadPicker";
import { AgencyWorkerSelect } from "../../agency/AgencyWorkerSelect";
import { CustomSelect, type DropdownOption } from "../../ui/CustomSelect";
import { ClientSelect } from "../../ui/ClientSelect";
import { TaskSwitchRow } from "../controls/TaskSwitchRow";
import { FIELD, FIELD_FULL, FIELD_GRID, FIELD_LABEL, INPUT, OPEN_LINK, PanelSection, SELECT_TRIGGER } from "./TaskEditParts";

/**
 * The "Detaily" block of the sidebar, in the order of the artboards: start date, category, the repeat row
 * (`repeat`, drawn by the caller), lead / client, project, support ticket, rented employee, pipeline lock.
 * A series template has no start date of its own (the server sets it), so `template` swaps it for the estimate.
 * `children` are drawn under the grid (the recurrence settings of a task that is being made recurring).
 */
export function TaskEditDetails({
  draft,
  task,
  update,
  canEdit,
  template,
  repeat,
  leads,
  projects,
  tickets,
  leadStageGroups,
  leadStateParents,
  projectOptions,
  ticketOptions,
  resolvedTicketId,
  linkedTicket,
  agencyEnabled,
  systemLanguage,
  t,
  children,
}: {
  draft: Task;
  /** The task as stored: "Open lead" only shows for a link that is saved (leaving drops unsaved edits). */
  task: Task;
  update: (patch: Partial<Task>) => void;
  canEdit: boolean;
  template: boolean;
  repeat?: React.ReactNode;
  leads: Lead[];
  projects: Project[];
  tickets: Ticket[];
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
  projectOptions: DropdownOption[];
  ticketOptions: DropdownOption[];
  resolvedTicketId: string;
  /** The ticket the reference resolves to, for the "Open ticket" link. */
  linkedTicket?: Ticket;
  agencyEnabled: boolean;
  systemLanguage: Language;
  t: Translate;
  children?: React.ReactNode;
}) {
  const linkedLead = task.relatedLeadId ? leads.find((l) => String(l.id) === String(task.relatedLeadId)) : undefined;

  return (
    <PanelSection title={t("Details", "Detaily", "Részletek")} className="gap-3.5">
      <fieldset disabled={!canEdit} className="m-0 min-w-0 border-0 p-0">
        <legend className="sr-only">{t("Details", "Detaily", "Részletek")}</legend>
        <div className={FIELD_GRID}>
          {!template && (
            <label className={FIELD}>
              <span className={FIELD_LABEL}>{t("Start date", "Dátum začiatku", "Kezdő dátum")}</span>
              <input
                type="date"
                value={draft.startDate || ""}
                onChange={(e) => update({ startDate: e.target.value })}
                className={INPUT}
              />
            </label>
          )}

          <div className={FIELD}>
            <span className={FIELD_LABEL}>{t("Category", "Kategória", "Kategória")}</span>
            <CustomSelect
              unstyled
              value={draft.category || ""}
              disabled={!canEdit}
              onChange={(v) => update({ category: v || null })}
              options={taskCategoryOptions(t)}
              className={SELECT_TRIGGER}
            />
          </div>

          {repeat && (
            <div className={FIELD_FULL}>
              <span className={FIELD_LABEL}>{t("Repeat", "Opakovanie", "Ismétlés")}</span>
              {repeat}
            </div>
          )}

          <div className={FIELD_FULL}>
            <span className="flex items-center justify-between gap-2">
              <span className={FIELD_LABEL}>{t("Lead / client", "Lead / klient", "Lead / ügyfél")}</span>
              {/* Straight to the linked lead, instead of hunting for it in the pipeline. */}
              {linkedLead && draft.relatedLeadId === task.relatedLeadId && (
                <a href={recordHref(linkedLead)} data-testid="task-drawer-lead-link" className={OPEN_LINK}>
                  {isClientRecord(linkedLead) ? t("Open client", "Otvoriť klienta", "Ügyfél megnyitása") : t("Open lead", "Otvoriť lead", "Lead megnyitása")}
                  <ArrowUpRight className="size-3" />
                </a>
              )}
            </span>
            <ClientSelect
              leads={leads}
              excludeIds={staleLeadIdsForTasks(
                leads,
                projects,
                leadStageGroups,
                leadStateParents,
                draft.relatedLeadId || task.relatedLeadId || undefined,
              )}
              value={draft.relatedLeadId || ""}
              disabled={!canEdit}
              onChange={(v) => {
                const leadId = v || undefined;
                update({ relatedLeadId: leadId, isLocking: leadId ? draft.isLocking : false });
              }}
              showCity={false}
              showKind
              addKind="lead"
              noneLabel={t("-- None --", "-- Žiadny --", "-- Nincs --")}
            />
          </div>

          <div className={FIELD}>
            <span className="flex items-center justify-between gap-2">
              <span className={FIELD_LABEL}>{t("Project", "Projekt", "Projekt")}</span>
              {draft.relatedProjectId && (
                <a href={`#project-${encodeURIComponent(draft.relatedProjectId)}`} className={OPEN_LINK}>
                  {t("Open project", "Otvoriť projekt", "Projekt megnyitása")}
                  <ArrowUpRight className="size-3" />
                </a>
              )}
            </span>
            <CustomSelect
              unstyled
              searchable
              value={draft.relatedProjectId || ""}
              disabled={!canEdit}
              onChange={(v) => update({ relatedProjectId: v || undefined })}
              options={projectOptions}
              className={SELECT_TRIGGER}
            />
          </div>

          {(tickets.length > 0 || resolvedTicketId) && (
            <div className={FIELD}>
              <span className="flex items-center justify-between gap-2">
                <span className={FIELD_LABEL}>{t("Support ticket", "Podporný tiket", "Támogatási jegy")}</span>
                {resolvedTicketId && (
                  <a
                    href={`#tickets/${encodeURIComponent(linkedTicket?.id || resolvedTicketId)}`}
                    data-testid="task-drawer-ticket-link"
                    className={OPEN_LINK}
                  >
                    {t("Open ticket", "Otvoriť tiket", "Jegy megnyitása")}
                    {linkedTicket?.ticketNumber ? ` (${linkedTicket.ticketNumber})` : ""}
                    <ArrowUpRight className="size-3" />
                  </a>
                )}
              </span>
              <CustomSelect
                unstyled
                searchable
                value={resolvedTicketId}
                disabled={!canEdit}
                onChange={(v) => update({ relatedTicketId: v || undefined })}
                options={ticketOptions}
                className={SELECT_TRIGGER}
              />
            </div>
          )}

          {(agencyEnabled || Boolean(draft.relatedAgencyWorkerId)) && (
            <div className={FIELD}>
              <span className="flex items-center justify-between gap-2">
                <span className={`${FIELD_LABEL} flex items-center gap-1`}>
                  <UserCheck className="size-3.5 text-emerald-600" />
                  {t("Rented employee", "Prenajatý zamestnanec", "Kölcsönzött munkavállaló")}
                </span>
                {draft.relatedAgencyWorkerId && draft.relatedAgencyWorkerId === task.relatedAgencyWorkerId && (
                  <a
                    href={`#agency/worker/${encodeURIComponent(draft.relatedAgencyWorkerId)}`}
                    data-testid="task-drawer-agency-worker-link"
                    className={OPEN_LINK}
                  >
                    {t("Open worker", "Otvoriť pracovníka", "Dolgozó megnyitása")}
                    <ArrowUpRight className="size-3" />
                  </a>
                )}
              </span>
              <AgencyWorkerSelect
                value={draft.relatedAgencyWorkerId || ""}
                onChange={(v) => update({ relatedAgencyWorkerId: template ? v || null : v || undefined } as Partial<Task>)}
                lang={systemLanguage}
                disabled={!canEdit}
                testId="task-drawer-agency-worker"
              />
            </div>
          )}

          {draft.relatedLeadId && (
            <div className={FIELD_FULL}>
              <span className={FIELD_LABEL}>{t("Pipeline", "Pipeline", "Folyamat")}</span>
              <TaskSwitchRow
                density="inline"
                icon={<Lock />}
                title={t("Block pipeline stage", "Zablokovať fázu pipeline", "Folyamat szakasz zárolása")}
                checked={draft.isLocking || false}
                disabled={!canEdit}
                testId="task-drawer-pipeline-lock"
                onChange={(next) => update({ isLocking: next })}
              />
            </div>
          )}

          {template && (
            <label className={FIELD_FULL}>
              <span className={FIELD_LABEL}>{t("Estimate (minutes)", "Odhad (minúty)", "Becslés (perc)")}</span>
              <input
                type="number"
                min={0}
                inputMode="numeric"
                placeholder={t("e.g. 90", "napr. 90", "pl. 90")}
                value={draft.estimateMinutes ?? ""}
                onChange={(e) => update({ estimateMinutes: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
                className={INPUT}
              />
            </label>
          )}
        </div>
        {children && <div className="mt-3.5">{children}</div>}
      </fieldset>
    </PanelSection>
  );
}
