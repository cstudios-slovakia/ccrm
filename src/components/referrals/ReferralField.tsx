import { Handshake } from "lucide-react";
import type { Lead } from "../../types";
import { ClientSelect } from "../ui/ClientSelect";
import { getStoredLanguage } from "../../utils/translations";
import { PartyBadge } from "./ReferralsCard";

const tr = (en: string, sk: string, hu: string) => {
  const l = getStoredLanguage();
  return l === "sk" ? sk : l === "hu" ? hu : en;
};

/**
 * The project's "Referred by" field: the same lead / client picker the lead form uses. Read-only roles
 * see the referrer as a link. `inherited` is the paired lead's referrer, shown while the project has no
 * referral of its own (that is also what the lists and the Referrals card count).
 */
export function ReferralField({
  leads,
  value,
  onChange,
  canEdit,
  excludeIds,
  inherited,
}: {
  leads: Lead[];
  value: string;
  onChange: (id: string) => void;
  canEdit: boolean;
  excludeIds?: string[];
  inherited?: Lead | null;
}) {
  const picked = value ? leads.find((l) => l.id === value) : null;
  return (
    <div>
      <label className="block type-overline text-slate-400 mb-1">{tr("Referred by", "Odporučil", "Ajánlotta")}</label>
      {canEdit ? (
        <ClientSelect
          leads={leads}
          value={value}
          onChange={onChange}
          excludeIds={excludeIds}
          showKind
          icon={<Handshake className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
          noneLabel={
            inherited
              ? tr(`From the lead: ${inherited.name}`, `Z leadu: ${inherited.name}`, `A leadből: ${inherited.name}`)
              : tr("No referral source", "Bez odporúčania", "Nincs ajánló")
          }
        />
      ) : picked || inherited ? (
        <PartyBadge party={(picked || inherited)!} size="md" />
      ) : (
        <span className="text-slate-300 italic font-semibold text-ui">{tr("No referral source", "Bez odporúčania", "Nincs ajánló")}</span>
      )}
    </div>
  );
}
