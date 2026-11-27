import { Handshake } from "lucide-react";
import type { Lead } from "../../types";
import { ClientSelect } from "../ui/ClientSelect";
import { getStoredLanguage } from "../../utils/translations";
import { PartyBadge } from "./ReferralsCard";

const tr = (en: string, sk: string, hu: string) => {
  const l = getStoredLanguage();
  return l === "sk" ? sk : l === "hu" ? hu : en;
};

interface PickerProps {
  leads: Lead[];
  value: string;
  onChange: (id: string) => void;
  /** Off: the referrer as a link, or "No referral source". */
  canEdit: boolean;
  excludeIds?: string[];
  /**
   * Shown while nothing is picked: a project counts its paired lead's referrer, so the empty picker
   * names that referrer instead of "No referral source".
   */
  inherited?: Lead | null;
  size?: "sm" | "md";
}

/** The one "Referred by" picker: the lead form, the new-lead form and the project card all use it. */
export function ReferralPicker({ leads, value, onChange, canEdit, excludeIds, inherited, size }: PickerProps) {
  const none = tr("No referral source", "Bez odporúčania", "Nincs ajánló");
  if (canEdit) {
    return (
      <ClientSelect
        leads={leads}
        value={value}
        onChange={onChange}
        excludeIds={excludeIds}
        size={size}
        icon={<Handshake className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
        noneLabel={inherited ? inherited.name : none}
      />
    );
  }
  const shown = (value ? leads.find((l) => l.id === value) : null) || inherited;
  return shown ? <PartyBadge party={shown} size="md" /> : <span className="text-slate-300 italic font-semibold text-ui">{none}</span>;
}

/** The project card's "Referred by" field: label plus the shared picker. */
export function ReferralField(props: PickerProps) {
  return (
    <div>
      <label className="block type-overline text-slate-400 mb-1">{tr("Referred by", "Odporučil", "Ajánlotta")}</label>
      <ReferralPicker {...props} />
    </div>
  );
}
