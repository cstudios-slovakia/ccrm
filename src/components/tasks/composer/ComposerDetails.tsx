import { useEffect, useState } from "react";
import { Bell, ChevronDown, ClipboardCheck, Lock, Mic, Repeat } from "lucide-react";
import type { Lead, Project, Task, TaskEmailReminder, TaskRecurrence, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { CustomSelect } from "../../ui/CustomSelect";
import { ClientSelect } from "../../ui/ClientSelect";
import { AgencyWorkerSelect } from "../../agency/AgencyWorkerSelect";
import { taskEmailReminderHint } from "../../TaskEmailReminderField";
import { TaskRecurrenceFields } from "../../TaskRecurrenceFields";
import { TaskSwitchRow } from "../controls/TaskSwitchRow";
import { projectDisplayName } from "../../../utils/projects";
import { staleLeadIdsForTasks } from "../../../utils/taskLeadPicker";
import { taskCategoryOptions } from "../../../utils/taskCategory";
import { describeRecurrenceWithEnd } from "../../../utils/recurringTasks";
import { TASK_EMAIL_REMINDERS } from "../../../utils/taskReminders";
import { DICTATED_RING, FieldLabel, SELECT_TRIGGER } from "./ComposerBits";
import { reminderTiming, type Translate } from "./composerModel";

/**
 * The "Detaily" card of the new task window: lead / client, project, category (and the rented
 * employee when the agency module is on), then the option switches: Opakovanie (its settings open
 * inline under it), Vyžaduje záver, Pripomenúť e-mailom and, with a lead, Zablokovať fázu pipeline.
 * The switches are the shared `TaskSwitchRow`, so the window reads like the sidebar and the detail page.
 */
export function ComposerDetails({
  t,
  language,
  compact,
  leads,
  projects,
  users,
  currentUserName,
  mailConfigured,
  agencyEnabled,
  leadStageGroups,
  leadStateParents,
  relatedLeadId,
  onLead,
  leadDictated,
  relatedProjectId,
  onProject,
  relatedAgencyWorkerId,
  onAgencyWorker,
  category,
  onCategory,
  canRepeat,
  repeat,
  onToggleRepeat,
  recurrence,
  onRecurrence,
  offerConclusion,
  requiresConclusion,
  onRequiresConclusion,
  emailReminders,
  onSetReminder,
  deadline,
  deadlineTime,
  isLocking,
  onLocking,
  dictatedNote,
}: {
  t: Translate;
  language: Language;
  compact: boolean;
  leads: Lead[];
  projects: Project[];
  users: UserProfile[];
  currentUserName: string;
  mailConfigured: boolean;
  agencyEnabled: boolean;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
  relatedLeadId: string;
  onLead: (id: string) => void;
  leadDictated: boolean;
  relatedProjectId: string;
  onProject: (id: string) => void;
  relatedAgencyWorkerId: string;
  onAgencyWorker: (id: string) => void;
  category: string;
  onCategory: (value: string) => void;
  canRepeat: boolean;
  repeat: boolean;
  onToggleRepeat: () => void;
  recurrence: TaskRecurrence;
  onRecurrence: (next: TaskRecurrence) => void;
  offerConclusion: boolean;
  requiresConclusion: boolean;
  onRequiresConclusion: (next: boolean) => void;
  emailReminders: Task["emailReminders"];
  onSetReminder: (when: TaskEmailReminder | null) => void;
  deadline: string;
  deadlineTime: string;
  isLocking: boolean;
  onLocking: (next: boolean) => void;
  /** Something was filled by dictation: explain the mark. */
  dictatedNote: boolean;
}) {
  const recLang = (language === "sk" || language === "hu" ? language : "en") as "en" | "sk" | "hu";
  const dictatedLabel = t("From dictation", "Z diktátu", "Diktálásból");

  const projectOptions = [
    { value: "", label: t("None", "Žiadny", "Nincs") },
    ...projects.map((p) => ({ value: p.id, label: projectDisplayName(p, leads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt")) })),
  ];

  // The composer offers one deadline preset, so it only ever holds the legacy string.
  const mineValue = currentUserName ? emailReminders?.[currentUserName] : undefined;
  const mine = typeof mineValue === "string" ? mineValue : undefined;
  const myEmail = users.find((u) => u.name === currentUserName)?.email || "";
  const reminderInfo = taskEmailReminderHint({
    task: { deadline, deadlineTime },
    mine,
    myEmail,
    mailConfigured,
    systemLanguage: language,
    t,
  });
  const reminderOn = !!mine;
  const reminderWarn = reminderOn && reminderInfo?.tone === "warn";

  const hasPrefilledDetail = Boolean(
    relatedLeadId || relatedProjectId || relatedAgencyWorkerId || category || repeat || isLocking || dictatedNote || mine,
  );
  const [expanded, setExpanded] = useState<boolean>(hasPrefilledDetail);

  useEffect(() => {
    if (leadDictated || dictatedNote || repeat) {
      setExpanded(true);
    }
  }, [leadDictated, dictatedNote, repeat]);

  const summaryParts: string[] = [];
  if (relatedLeadId) {
    const leadName = leads.find((l) => l.id === relatedLeadId)?.name;
    if (leadName) summaryParts.push(leadName);
  }
  if (relatedProjectId) {
    const proj = projects.find((p) => p.id === relatedProjectId);
    if (proj) summaryParts.push(projectDisplayName(proj, leads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt")));
  }
  if (category) {
    const catLabel = taskCategoryOptions(t).find((o) => o.value === category)?.label;
    if (catLabel) summaryParts.push(catLabel);
  }
  if (repeat) summaryParts.push(t("Repeat", "Opakovanie", "Ismétlés"));
  if (offerConclusion && requiresConclusion) summaryParts.push(t("Requires conclusion", "Vyžaduje záver", "Összegzés szükséges"));
  if (reminderOn) summaryParts.push(t("E-mail reminder", "E-mail pripomienka", "E-mail emlékeztető"));

  return (
    <section
      aria-label={t("Details", "Detaily", "Részletek")}
      data-testid="task-composer-details"
      className={`flex flex-col border-t border-gray-200 ${
        expanded ? (compact ? "gap-3 px-4 py-3" : "gap-3.5 px-5 py-4") : compact ? "px-4 py-2.5" : "px-5 py-3"
      }`}
    >
      <div
        onClick={() => setExpanded((v) => !v)}
        className="flex cursor-pointer items-center justify-between gap-2 select-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="type-card-title m-0 text-gray-900">
            <button
              type="button"
              data-testid="task-composer-details-toggle"
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((v) => !v);
              }}
              className="cursor-pointer rounded-sm bg-transparent p-0 text-left font-inherit text-inherit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
            >
              {t("Details", "Detaily", "Részletek")}
            </button>
          </h2>
          {!expanded && summaryParts.length > 0 && (
            <span className="truncate text-micro font-medium text-gray-500">
              {summaryParts.join(" · ")}
            </span>
          )}
        </div>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 text-gray-400 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
        />
      </div>

      {expanded && (
      <>
      <div className="flex flex-wrap gap-x-3 gap-y-3.5">
        <div className="flex min-w-0 basis-full flex-col gap-1.5">
          <FieldLabel badge={leadDictated && dictatedLabel}>{t("Lead / client", "Lead / klient", "Lead / ügyfél")}</FieldLabel>
          <div className={leadDictated ? DICTATED_RING : ""}>
            <ClientSelect
              unstyled
              leads={leads}
              excludeIds={staleLeadIdsForTasks(leads, projects, leadStageGroups, leadStateParents, relatedLeadId)}
              value={relatedLeadId}
              onChange={onLead}
              showCity={false}
              showKind
              addKind="lead"
              placeholder={t("Search…", "Vyhľadať…", "Keresés…")}
              noneLabel={relatedLeadId ? t("None", "Žiadny", "Nincs") : undefined}
              className={SELECT_TRIGGER}
            />
          </div>
        </div>
        <div className="flex min-w-0 grow basis-47 flex-col gap-1.5">
          <FieldLabel>{t("Project", "Projekt", "Projekt")}</FieldLabel>
          <CustomSelect unstyled searchable value={relatedProjectId} onChange={onProject} options={projectOptions} className={SELECT_TRIGGER} />
        </div>
        <div className="flex min-w-0 grow basis-47 flex-col gap-1.5">
          <FieldLabel>{t("Category", "Kategória", "Kategória")}</FieldLabel>
          <CustomSelect unstyled value={category} onChange={onCategory} options={taskCategoryOptions(t)} className={SELECT_TRIGGER} />
        </div>
        {agencyEnabled && (
          <div className="flex min-w-0 basis-full flex-col gap-1.5">
            <FieldLabel>{t("Agency Worker / Rented Employee", "Agentúrny pracovník", "Kölcsönzött dolgozó")}</FieldLabel>
            <AgencyWorkerSelect
              unstyled
              value={relatedAgencyWorkerId}
              onChange={onAgencyWorker}
              lang={language}
              className={SELECT_TRIGGER}
              testId="quick-task-agency-worker"
            />
          </div>
        )}
      </div>

      <div className="grid grid-flow-dense grid-cols-1 gap-x-3 gap-y-2 @md:grid-cols-2">
        {canRepeat && (
          <div data-testid="task-repeat" className="min-w-0">
            <TaskSwitchRow
              density="inline"
              icon={<Repeat />}
              title={t("Repeat", "Opakovanie", "Ismétlés")}
              tooltip={repeat ? describeRecurrenceWithEnd(recurrence, recLang) : t("Does not repeat", "Neopakuje sa", "Nem ismétlődik")}
              checked={repeat}
              onChange={onToggleRepeat}
              testId="task-repeat-toggle"
            />
          </div>
        )}
        {offerConclusion && (
          <div data-testid="task-conclusion-option" className="min-w-0">
            <TaskSwitchRow
              density="inline"
              icon={<ClipboardCheck />}
              title={t("Requires conclusion", "Vyžaduje záver", "Összegzés szükséges")}
              tooltip={t(
                "A result must be written when it is completed",
                "Pri dokončení treba zapísať výsledok",
                "Befejezéskor meg kell írni az eredményt",
              )}
              checked={requiresConclusion}
              onChange={onRequiresConclusion}
              testId="task-requires-conclusion"
            />
          </div>
        )}
        {canRepeat && repeat && (
          <div className="min-w-0 @md:col-span-2">
            <TaskRecurrenceFields recurrence={recurrence} onChange={onRecurrence} t={t} language={language} />
          </div>
        )}
        <div data-testid="task-email-reminder" className={`flex min-w-0 flex-col gap-2 ${reminderOn ? "@md:col-span-2" : ""}`}>
          <TaskSwitchRow
            density="inline"
            icon={<Bell />}
            title={t("Remind by e-mail", "Pripomenúť e-mailom", "Emlékeztetés e-mailben")}
            tooltip={reminderOn ? `${reminderTiming(mine as TaskEmailReminder, t)} · ${t("to my e-mail", "na môj e-mail", "az e-mailemre")}` : undefined}
            checked={reminderOn}
            disabled={!currentUserName}
            onChange={(on) => onSetReminder(on ? "morning" : null)}
            testId="task-email-reminder-toggle"
          />
          {reminderOn && (
            <div className="flex flex-col gap-1.5">
              <CustomSelect
                unstyled
                value={mine as string}
                onChange={(v) => onSetReminder(v as TaskEmailReminder)}
                options={TASK_EMAIL_REMINDERS.map((w) => ({ value: w, label: reminderTiming(w, t) }))}
                className={`${SELECT_TRIGGER} @md:w-1/2`}
              />
              {reminderInfo && (
                <p
                  data-testid={reminderWarn ? "task-email-reminder-warning" : "task-email-reminder-hint"}
                  className={`m-0 text-micro ${reminderWarn ? "text-amber-700" : "text-gray-500"}`}
                >
                  {reminderInfo.text}
                </p>
              )}
            </div>
          )}
        </div>
        {relatedLeadId && (
          <div data-testid="task-lock-option" className="min-w-0">
            <TaskSwitchRow
              density="inline"
              icon={<Lock />}
              title={t("Block pipeline stage", "Zablokovať fázu pipeline", "Folyamat szakasz zárolása")}
              tooltip={
                isLocking
                  ? t("The lead cannot move on until this task is done", "Lead sa nepresunie ďalej, kým úloha nie je hotová", "A lead nem léphet tovább, amíg a feladat el nem készül")
                  : t("The lead can move freely", "Lead sa môže presúvať voľne", "A lead szabadon mozoghat")
              }
              checked={isLocking}
              onChange={onLocking}
            />
          </div>
        )}
      </div>

      {dictatedNote && (
        <div role="note" className="flex items-center gap-2.5 rounded-md bg-blue-50 px-3 py-2.5 text-micro leading-[1.4] text-blue-900">
          <span className="flex h-5.5 shrink-0 items-center gap-1 rounded-full bg-blue-100 px-2 text-micro font-semibold text-blue-700">
            <Mic aria-hidden="true" className="h-3 w-3" strokeWidth={2.5} />
            {dictatedLabel}
          </span>
          <span>
            {t(
              "Fields with this mark were filled by dictation. Check them before saving.",
              "Polia s touto značkou vyplnil diktát. Skontrolujte ich pred uložením.",
              "Az ilyen jelölésű mezőket a diktálás töltötte ki. Mentés előtt ellenőrizze őket.",
            )}
          </span>
        </div>
      )}
      </>
      )}
    </section>
  );
}
