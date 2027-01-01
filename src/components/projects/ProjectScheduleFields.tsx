import React, { useEffect, useId, useRef, useState } from "react";
import { Calendar, ChevronDown, Flag, X } from "lucide-react";
import type { ProjectType } from "../../types";
import type { Language } from "../../utils/translations";
import { formatDateLocalized, todayLocal } from "../../utils/localTime";
import {
  evaluateProjectDeadline,
  projectMissedDeadline,
  projectTypeHasInvoiceDate,
  type ProjectStatusDef,
} from "../../utils/projects";

const inputCls =
  "h-9 w-full min-w-0 px-2.5 rounded-md border border-slate-200 bg-slate-50/70 text-ui font-medium text-slate-800 tabular-nums hover:border-slate-300 focus:outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 transition-[border-color,background-color,box-shadow] duration-150";

const clearBtnCls =
  "inline-flex items-center justify-center rounded p-0.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors duration-150 cursor-pointer";

/**
 * Contractable "Schedule & dates" section in the project detail's left card.
 *
 * Groups invoice date, completion deadline, start/finish timeline, countdown status,
 * and required delay reason into a balanced 2x2 grid matching ProjectGithubFields.
 * Collapses cleanly when a project has no dates set, and auto-expands whenever a
 * required deadline, finish-before-start error, or missed-deadline reason needs attention.
 */
export const ProjectScheduleFields: React.FC<{
  projectId: string;
  userLanguage: Language;
  canEdit: boolean;
  projectType: ProjectType;
  projectStatuses: readonly ProjectStatusDef[];
  status: string;
  invoiceDate: string;
  onInvoiceDateChange: (value: string) => void;
  completionDeadline: string;
  onCompletionDeadlineChange: (value: string) => void;
  startDate: string;
  onStartDateChange: (value: string) => void;
  finishedAt: string;
  onFinishedAtChange: (value: string) => void;
  delayReason: string;
  onDelayReasonChange: (value: string) => void;
  finishBeforeStart: boolean;
}> = ({
  projectId,
  userLanguage,
  canEdit,
  projectType,
  projectStatuses,
  status,
  invoiceDate,
  onInvoiceDateChange,
  completionDeadline,
  onCompletionDeadlineChange,
  startDate,
  onStartDateChange,
  finishedAt,
  onFinishedAtChange,
  delayReason,
  onDelayReasonChange,
  finishBeforeStart,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  const id = useId();
  const panelId = `${id}-panel`;

  const hasInvoice = projectTypeHasInvoiceDate(projectType);
  const hasDeadline = Boolean(projectType.hasDeadline);
  const dl = hasDeadline || hasInvoice
    ? evaluateProjectDeadline({ completionDeadline, status, finishedAt }, projectType, todayLocal(), projectStatuses)
    : null;
  const missedDeadline = projectMissedDeadline(dl);
  const needsAttention =
    missedDeadline ||
    finishBeforeStart ||
    (canEdit && hasDeadline && Boolean(projectType.deadlineRequired) && !completionDeadline);
  const hasAnyDate = Boolean(invoiceDate || completionDeadline || startDate || finishedAt);

  const [open, setOpen] = useState<boolean>(hasAnyDate || needsAttention);
  const userToggledRef = useRef(false);

  // Reset disclosure default whenever switching to a different project.
  useEffect(() => {
    userToggledRef.current = false;
    setOpen(hasAnyDate || needsAttention);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // ProjectDetailsView hydrates date state from the project in an effect after first mount;
  // mirror that hydrated default until the user manually toggles the section.
  useEffect(() => {
    if (!userToggledRef.current && hasAnyDate) {
      setOpen(true);
    }
  }, [hasAnyDate]);

  // Never hide validation errors, required deadlines, or missed-deadline reasons.
  useEffect(() => {
    if (needsAttention) setOpen(true);
  }, [needsAttention]);

  if (!hasInvoice && !hasDeadline) return null;

  const statusToneCls = missedDeadline
    ? "text-rose-600"
    : dl?.tone === "soon"
      ? "text-amber-600"
      : dl?.tone === "finished"
        ? "text-emerald-600"
        : "text-slate-500";

  const statusText = dl
    ? dl.tone === "finished"
      ? dl.finishedLateDays > 0
        ? t(
            `Finished ${dl.finishedLateDays} days after the deadline`,
            `Dokončené ${dl.finishedLateDays} dní po termíne`,
            `${dl.finishedLateDays} nappal a határidő után befejezve`,
          )
        : dl.plannedDeadline
          ? t("Finished on time", "Dokončené v termíne", "Határidőre befejezve")
          : t("Finished", "Dokončené", "Befejezve")
      : dl.tone === "closed"
        ? t(
            "Closed. The deadline no longer applies.",
            "Uzavretý. Termín už neplatí.",
            "Lezárva. A határidő már nem érvényes.",
          )
        : dl.isOverdue
          ? t(
              `${dl.overdueDays} days overdue`,
              `${dl.overdueDays} dní po termíne`,
              `${dl.overdueDays} nappal késésben`,
            )
          : dl.daysLeft === 0
            ? t("Due today", "Termín je dnes", "Ma esedékes")
            : t(
                `${dl.daysLeft} days left`,
                `Ostáva ${dl.daysLeft} dní`,
                `${dl.daysLeft} nap van hátra`,
              )
    : null;

  const collapsedSummary = (() => {
    if (missedDeadline && statusText) {
      return { text: statusText, cls: "text-rose-600" };
    }
    if (completionDeadline) {
      const cls =
        dl?.tone === "soon"
          ? "text-amber-600"
          : dl?.tone === "finished"
            ? "text-emerald-600"
            : "text-slate-600";
      return { text: formatDateLocalized(completionDeadline, userLanguage), cls };
    }
    if (invoiceDate) {
      return { text: formatDateLocalized(invoiceDate, userLanguage), cls: "text-slate-600" };
    }
    if (startDate) {
      return { text: formatDateLocalized(startDate, userLanguage), cls: "text-slate-600" };
    }
    return { text: t("No dates", "Bez termínov", "Nincs dátum"), cls: "text-slate-400" };
  })();

  return (
    <section className="border-t border-slate-100 pt-3.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="project-schedule-toggle"
        onClick={() => {
          userToggledRef.current = true;
          setOpen((prev) => !prev);
        }}
        className="group flex w-full items-center justify-between gap-3 rounded-md py-0.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/30 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-slate-600 transition-colors duration-150" />
          <span className="text-ui font-semibold text-slate-800 truncate">
            {t("Schedule & dates", "Termíny a časová os", "Ütemterv és dátumok")}
          </span>
        </span>
        <span className="inline-flex items-center gap-2 min-w-0 shrink-0">
          {!open && (
            <span className={`text-caption font-medium tabular-nums truncate max-w-[14rem] ${collapsedSummary.cls}`}>
              {collapsedSummary.text}
            </span>
          )}
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      <div
        id={panelId}
        aria-hidden={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className={`overflow-hidden ${open ? "" : "invisible"}`}>
          <div className="pt-3">
            {/* Row 1: Invoice date & Deadline */}
            <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
              {hasInvoice && (
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label htmlFor={`${id}-invoice`} className="block type-label text-slate-600 truncate">
                      {t("Invoice date", "Termín fakturácie", "Számlázási határidő")}
                    </label>
                    {canEdit && invoiceDate && (
                      <button
                        type="button"
                        onClick={() => onInvoiceDateChange("")}
                        className={clearBtnCls}
                        title={t("Clear invoice date", "Zrušiť termín fakturácie", "Számlázási határidő törlése")}
                        aria-label={t("Clear invoice date", "Zrušiť termín fakturácie", "Számlázási határidő törlése")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {!canEdit ? (
                    <p className="text-ui font-medium text-slate-800 tabular-nums">
                      {invoiceDate ? (
                        formatDateLocalized(invoiceDate, userLanguage)
                      ) : (
                        <span className="text-slate-400 italic font-normal">
                          {t("No invoice date set", "Bez termínu fakturácie", "Nincs számlázási határidő")}
                        </span>
                      )}
                    </p>
                  ) : (
                    <input
                      id={`${id}-invoice`}
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => onInvoiceDateChange(e.target.value)}
                      className={inputCls}
                    />
                  )}
                </div>
              )}

              {hasDeadline && (
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label htmlFor={`${id}-deadline`} className="block type-label text-slate-600 truncate">
                      {t("Deadline", "Termín dokončenia", "Határidő")}
                      {canEdit && projectType.deadlineRequired && (
                        <span className="ml-0.5 text-rose-500">*</span>
                      )}
                    </label>
                    {canEdit && completionDeadline && (
                      <button
                        type="button"
                        onClick={() => onCompletionDeadlineChange("")}
                        className={clearBtnCls}
                        title={t("Clear deadline", "Zrušiť termín dokončenia", "Határidő törlése")}
                        aria-label={t("Clear deadline", "Zrušiť termín dokončenia", "Határidő törlése")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {!canEdit ? (
                    <p className="text-ui font-medium text-slate-800 tabular-nums">
                      {completionDeadline ? (
                        formatDateLocalized(completionDeadline, userLanguage)
                      ) : (
                        <span className="text-slate-400 italic font-normal">
                          {t("No deadline set", "Bez termínu dokončenia", "Nincs határidő")}
                        </span>
                      )}
                    </p>
                  ) : (
                    <input
                      id={`${id}-deadline`}
                      type="date"
                      value={completionDeadline}
                      onChange={(e) => onCompletionDeadlineChange(e.target.value)}
                      className={inputCls}
                    />
                  )}
                  {canEdit && projectType.deadlineRequired && !completionDeadline && (
                    <p className="mt-1.5 text-caption font-medium text-rose-600 leading-snug">
                      {t(
                        "A deadline is required for this project type.",
                        "Termín dokončenia je pre tento typ projektu povinný.",
                        "Ennél a projekt típusnál a határidő kötelező.",
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Row 2: Start & Finish side-by-side */}
            {hasDeadline && (
              <div className="border-t border-slate-100 mt-3 pt-3">
                {!canEdit ? (
                  <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <span className="block type-label text-slate-600 mb-1">
                        {t("Start", "Začiatok", "Kezdés")}
                      </span>
                      <p className="text-ui font-medium text-slate-800 tabular-nums">
                        {startDate ? formatDateLocalized(startDate, userLanguage) : "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <span className="block type-label text-slate-600 mb-1">
                        {t("Finish", "Koniec", "Befejezés")}
                      </span>
                      <p className="text-ui font-medium text-slate-800 tabular-nums">
                        {finishedAt ? (
                          formatDateLocalized(finishedAt, userLanguage)
                        ) : (
                          <span className="text-slate-400 italic font-normal">
                            {t("in progress", "prebieha", "folyamatban")}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor={`${id}-start`} className="block type-label text-slate-600 truncate">
                          {t("Start", "Začiatok", "Kezdés")}
                        </label>
                      </div>
                      <input
                        id={`${id}-start`}
                        type="date"
                        value={startDate}
                        onChange={(e) => onStartDateChange(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor={`${id}-finish`} className="block type-label text-slate-600 truncate">
                          {t("Finish", "Koniec", "Befejezés")}
                        </label>
                        {finishedAt && (
                          <button
                            type="button"
                            onClick={() => onFinishedAtChange("")}
                            className={clearBtnCls}
                            title={t("Clear finish date", "Zrušiť dátum dokončenia", "Befejezés törlése")}
                            aria-label={t("Clear finish date", "Zrušiť dátum dokončenia", "Befejezés törlése")}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <input
                        id={`${id}-finish`}
                        type="date"
                        value={finishedAt}
                        min={startDate || undefined}
                        onChange={(e) => onFinishedAtChange(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  </div>
                )}

                {finishBeforeStart && (
                  <p className="mt-2 text-caption font-medium text-rose-600 leading-snug">
                    {t(
                      "The finish cannot be before the start. Changes are not saved until it is fixed.",
                      "Koniec nemôže byť pred začiatkom. Zmeny sa neuložia, kým to neopravíte.",
                      "A befejezés nem lehet a kezdés előtt. A módosítások a javításig nem mentődnek.",
                    )}
                  </p>
                )}
              </div>
            )}

            {/* Deadline status line */}
            {statusText && (
              <p className={`mt-2.5 text-caption font-medium tabular-nums ${statusToneCls}`}>
                {statusText}
              </p>
            )}

            {/* Delay reason callout when project missed its deadline */}
            {missedDeadline && (
              <div className="mt-3 p-3 rounded-lg border border-rose-200 bg-rose-50/80">
                <label
                  htmlFor={`${id}-delay-reason`}
                  className="flex items-center gap-1.5 type-label text-rose-700 mb-1.5"
                >
                  <Flag className="h-3.5 w-3.5 shrink-0 fill-current" />
                  <span>{t("Reason for the delay", "Dôvod meškania", "A késés oka")}</span>
                  <span className="text-rose-500">*</span>
                </label>

                {canEdit ? (
                  <>
                    <textarea
                      id={`${id}-delay-reason`}
                      value={delayReason}
                      onChange={(e) => onDelayReasonChange(e.target.value)}
                      rows={2}
                      maxLength={500}
                      placeholder={t(
                        "e.g. waiting on the client's approval of the design",
                        "napr. čakáme na schválenie návrhu klientom",
                        "pl. az ügyfél jóváhagyására várunk",
                      )}
                      className={`w-full px-2.5 py-2 rounded-md border text-ui font-medium bg-white text-slate-800 resize-y focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-[border-color,box-shadow] duration-150 ${
                        delayReason.trim() ? "border-rose-200" : "border-rose-400"
                      }`}
                    />
                    {!delayReason.trim() && (
                      <p className="mt-1.5 text-caption font-medium text-rose-600 leading-snug">
                        {t(
                          "Required while the project is past its deadline. It stays flagged in the list until one is given.",
                          "Povinné, kým je projekt po termíne. V zozname ostane označený, kým ho nedoplníte.",
                          "Kötelező, amíg a projekt határidőn túl van. Addig megjelölve marad a listában.",
                        )}
                      </p>
                    )}
                  </>
                ) : delayReason.trim() ? (
                  <p className="text-ui font-medium text-slate-700 whitespace-pre-wrap break-words">
                    {delayReason}
                  </p>
                ) : (
                  <p className="text-caption font-medium text-rose-600 leading-snug">
                    {t(
                      "No reason given yet. This project is flagged in the list until one is.",
                      "Zatiaľ bez zdôvodnenia. Projekt je v zozname označený, kým ho nedoplníte.",
                      "Még nincs indoklás. A projekt megjelölve marad a listában, amíg meg nem adja.",
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
