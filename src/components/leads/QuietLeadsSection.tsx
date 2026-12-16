import React, { useMemo, useState } from "react";
import { BellOff, ChevronDown, ChevronUp, MoonStar } from "lucide-react";
import type { Lead } from "../../types";
import type { Language } from "../../utils/translations";
import { formatDateLocalized } from "../../utils/localTime";
import { recordHref } from "../../utils/clientRecord";
import { useLeadQuietDays, snoozeQuietLead } from "../../utils/leadQuietApi";
import { QUIET_SNOOZE_DAYS, addDaysYmd, computeQuietLeads, todayYmd } from "../../utils/quietLeads";
import { CustomSelect } from "../ui/CustomSelect";

interface QuietLeadsSectionProps {
  leads: Lead[];
  /** The signed-in user's name: owners and assignees are stored as names. */
  userName: string;
  systemLanguage: Language;
  t: (en: string, sk: string, hu: string) => string;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
}

/** What the newest movement was, in words ("Call", "E-mail" ...). */
const activityLabel = (kind: string, t: QuietLeadsSectionProps["t"]): string => {
  switch (kind) {
    case "phone": return t("Call", "Hovor", "Hívás");
    case "email": return t("E-mail", "E-mail", "E-mail");
    case "note":
    case "note_activity": return t("Note", "Poznámka", "Jegyzet");
    case "offer": return t("Offer", "Ponuka", "Ajánlat");
    case "appointment": return t("Meeting", "Stretnutie", "Megbeszélés");
    case "order": return t("Order", "Objednávka", "Rendelés");
    case "proforma_invoice":
    case "advance_receipt":
    case "invoice":
    case "delivery_note": return t("Document", "Doklad", "Dokumentum");
    case "status_change": return t("Stage change", "Zmena fázy", "Fázisváltás");
    case "whatsapp": return t("WhatsApp", "WhatsApp", "WhatsApp");
    case "attachment":
    case "attachment_deleted": return t("Attachment", "Príloha", "Melléklet");
    case "task": return t("Task", "Úloha", "Feladat");
    default: return t("Lead created", "Lead vytvorený", "Lead létrehozva");
  }
};

/**
 * "Leads without movement (N)" at the top of My Tasks: open leads nobody has touched for the
 * configured number of days, each with a snooze of 7 / 14 / 21 / 28 days. Starts collapsed. The rule is
 * utils/quietLeads.ts; the setting is Settings -> Leads. Renders nothing while the feature is off
 * or the list is empty.
 */
export const QuietLeadsSection: React.FC<QuietLeadsSectionProps> = ({
  leads,
  userName,
  systemLanguage,
  t,
  leadStageGroups,
  leadStateParents,
}) => {
  const thresholdDays = useLeadQuietDays();
  // Collapsed by default: the header and count say enough until someone opens it.
  const [open, setOpen] = useState(false);
  // Snoozes just made here, until the next sync brings the stored value back: lead id -> first day it may return.
  const [snoozed, setSnoozed] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const today = todayYmd();

  const quiet = useMemo(
    () =>
      computeQuietLeads({
        leads: leads.map((l) => (snoozed[l.id] && snoozed[l.id] > (l.quietSnoozeUntil || "") ? { ...l, quietSnoozeUntil: snoozed[l.id] } : l)),
        thresholdDays,
        today,
        userName,
        leadStageGroups,
        leadStateParents,
      }),
    [leads, snoozed, thresholdDays, today, userName, leadStageGroups, leadStateParents],
  );

  if (thresholdDays <= 0 || quiet.length === 0) return null;

  const snooze = async (leadId: string, days: number) => {
    const optimistic = addDaysYmd(today, days);
    setFailed(false);
    setSnoozed((prev) => ({ ...prev, [leadId]: optimistic }));
    try {
      const until = await snoozeQuietLead(leadId, days);
      setSnoozed((prev) => ({ ...prev, [leadId]: until }));
    } catch {
      setSnoozed((prev) => {
        const { [leadId]: _undone, ...rest } = prev;
        return rest;
      });
      setFailed(true);
    }
  };

  const options = QUIET_SNOOZE_DAYS.map((d) => ({ value: String(d), label: t(`${d} days`, `${d} dní`, `${d} nap`) }));

  return (
    <div data-testid="quiet-leads" className="border-b border-slate-200 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="quiet-leads-toggle"
        className="group/btn w-full px-4 py-3.5 flex items-center justify-between text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 cursor-pointer transition-colors bg-amber-50/40 hover:bg-amber-50/70"
      >
        <h3 className="text-title font-extrabold flex items-center gap-2.5 select-none [&_svg]:h-5 [&_svg]:w-5 text-amber-600">
          <MoonStar className="h-4 w-4" />
          <span>
            {t("Leads without movement", "Leady bez pohybu", "Mozgás nélküli leadek")}{" "}
            <span className="[font-variant-ligatures:none] [font-feature-settings:'calt'_0,'liga'_0]">({quiet.length})</span>
          </span>
        </h3>
        <span className="text-amber-500 transition-colors group-hover/btn:text-amber-700">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>
      {open && (
        <div className="divide-y divide-slate-100 bg-white animate-in fade-in slide-in-from-top-1 duration-150">
          {failed && (
            <div role="alert" className="px-4 py-2 text-caption font-semibold text-rose-600 bg-rose-50/60">
              {t("The snooze could not be saved. Try again.", "Odloženie sa nepodarilo uložiť. Skúste znova.", "Az elhalasztást nem sikerült menteni. Próbálja újra.")}
            </div>
          )}
          {quiet.map(({ lead, daysQuiet, lastActivity, noOwner }) => (
            <div
              key={lead.id}
              data-testid="quiet-lead-row"
              data-lead-id={lead.id}
              className="flex items-center gap-2 pr-3 transition-colors hover:bg-slate-50/80"
            >
              <button
                type="button"
                onClick={() => {
                  window.location.hash = recordHref(lead).replace(/^#/, "");
                }}
                className="flex-1 min-w-0 px-4 py-2.5 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 active:bg-slate-100 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-ui font-bold text-slate-800 truncate">{lead.name}</span>
                  <span className="px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-caption font-semibold text-slate-600 capitalize">
                    {lead.status}
                  </span>
                  {noOwner && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-200 bg-amber-50 text-caption font-semibold text-amber-700">
                      <BellOff className="h-3 w-3" />
                      {t("No owner", "Bez vlastníka", "Nincs felelős")}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-caption text-slate-500">
                  <span className="font-semibold text-amber-600">
                    {t(
                      daysQuiet === 1 ? "1 day quiet" : `${daysQuiet} days quiet`,
                      daysQuiet === 1 ? "1 deň bez pohybu" : daysQuiet >= 2 && daysQuiet <= 4 ? `${daysQuiet} dni bez pohybu` : `${daysQuiet} dní bez pohybu`,
                      `${daysQuiet} napja nincs mozgás`,
                    )}
                  </span>
                  {" · "}
                  {t("Last", "Posledné", "Utolsó")}: {activityLabel(lastActivity.kind, t)} {formatDateLocalized(lastActivity.at, systemLanguage)}
                </div>
              </button>
              <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                <CustomSelect
                  value=""
                  onChange={(v) => void snooze(lead.id, Number(v))}
                  options={options}
                  placeholder={t("Snooze", "Odložiť", "Elhalasztás")}
                  size="sm"
                  align="right"
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
