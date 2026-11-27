import { useMemo, useState, type ReactNode } from "react";
import { Handshake } from "lucide-react";
import type { Lead, Project } from "../../types";
import { EntityBadge } from "../tremor/EntityBadge";
import { entityAccentStyle } from "../../utils/entityAccent";
import { isClientRecord, recordHref } from "../../utils/clientRecord";
import { buildReferralIndex, referrerLabel, type ReferralIndex, type ReferredParty } from "../../utils/referrals";
import { getStoredLanguage } from "../../utils/translations";

const tr = (en: string, sk: string, hu: string) => {
  const l = getStoredLanguage();
  return l === "sk" ? sk : l === "hu" ? hu : en;
};

/** One index per lead / project list; every referral widget of a view reads it. */
export function useReferralIndex(leads: Lead[], projects: Project[]): ReferralIndex {
  return useMemo(() => buildReferralIndex(leads, projects), [leads, projects]);
}

/** A lead or client row as a link to its detail page, in its own entity colour. */
export function PartyBadge({ party, size = "sm" }: { party: Lead; size?: "sm" | "md" }) {
  return (
    <EntityBadge
      entity={isClientRecord(party) ? "clients" : "leads"}
      label={referrerLabel(party)}
      href={recordHref(party)}
      size={size}
      title={isClientRecord(party) ? tr("Client", "Klient", "Ügyfél") : tr("Lead", "Lead", "Lead")}
    />
  );
}

/** "Referred by Acme" beside a lead's or project's name. Nothing when nobody referred it. */
export function ReferralChip({ referrer }: { referrer: Lead | null }) {
  if (!referrer) return null;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0" data-testid="referral-chip">
      <span className="type-meta text-gray-500 inline-flex items-center gap-1">
        <Handshake className="size-3.5 shrink-0" />
        {tr("Referred by", "Odporučil", "Ajánlotta")}
      </span>
      <PartyBadge party={referrer} />
    </span>
  );
}

const PREVIEW = 6;

function PartyList({ groups }: { groups: ReferredParty[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? groups : groups.slice(0, PREVIEW);
  return (
    <ul className="space-y-1.5">
      {shown.map((g) => (
        <li key={g.key} className="flex flex-wrap items-center gap-1.5 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-2">
          {g.party && <PartyBadge party={g.party} />}
          {g.projects.map((p) => (
            <EntityBadge key={p.id} entity="projects" label={p.name || tr("Project", "Projekt", "Projekt")} href={`#projects/${encodeURIComponent(p.id)}`} />
          ))}
        </li>
      ))}
      {groups.length > PREVIEW && (
        <li>
          <button type="button" onClick={() => setAll(!all)} className="text-caption font-semibold text-entity-text hover:underline cursor-pointer">
            {all ? tr("Show less", "Zobraziť menej", "Kevesebb") : tr(`Show all ${groups.length}`, `Zobraziť všetkých ${groups.length}`, `Mind a(z) ${groups.length} mutatása`)}
          </button>
        </li>
      )}
    </ul>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="type-overline text-gray-500">{label}</div>
      {children}
    </div>
  );
}

export type ReferralFocus =
  | { kind: "lead"; lead: Lead }
  | { kind: "project"; project: Project }
  /** A client page: `ids` are every leads row grouped under it (the register groups by name). */
  | { kind: "client"; name: string; ids: string[] };

const uniqueBy = <T,>(items: T[], key: (t: T) => string) => {
  const seen = new Set<string>();
  return items.filter((t) => !seen.has(key(t)) && !!seen.add(key(t)));
};

/**
 * Referrals of a lead, project or client, as one card for all three detail views:
 *
 * - **Referred by**: the client (or lead) who brought this one to us.
 * - **Also referred by them**: the others that same referrer brought, so related clients sit side by side.
 * - **Referred by this client**: whom this one has brought us, each with the projects that came of it.
 *
 * Every row is a link. The card stays hidden while there is nothing to show.
 */
export function ReferralsCard({ index, focus }: { index: ReferralIndex; focus: ReferralFocus }) {
  const selfIds = (
    focus.kind === "lead" ? [index.partyIdOf(focus.lead.id)] : focus.kind === "client" ? focus.ids.map(index.partyIdOf) : [index.partyOfProject(focus.project)]
  ).filter((id): id is string => !!id);
  const selfKeys = new Set([...selfIds, ...(focus.kind === "project" ? [`project:${focus.project.id}`] : [])]);
  const referrers =
    focus.kind === "lead"
      ? [index.referrerOfLead(focus.lead)].filter((r): r is Lead => !!r)
      : focus.kind === "project"
        ? [index.referrerOfProject(focus.project)].filter((r): r is Lead => !!r)
        : uniqueBy(selfIds.flatMap(index.referrersOf), (r) => r.id).filter((r) => !selfKeys.has(r.id));
  const siblings = referrers.length === 1 ? index.referredBy(referrers[0].id).filter((g) => !selfKeys.has(g.key)) : [];
  const referred = uniqueBy(selfIds.flatMap(index.referredBy), (g) => g.key).filter((g) => !selfKeys.has(g.key));
  if (!referrers.length && !referred.length) return null;

  const selfName = focus.kind === "project" ? "" : (focus.kind === "lead" ? index.row(selfIds[0])?.name : focus.name) || "";
  return (
    <div
      style={entityAccentStyle("clients")}
      className="p-5 rounded-lg border border-gray-200 border-t-2 border-t-entity-solid bg-white shadow-xs space-y-4"
      data-testid="referrals-card"
    >
      <div className="border-b border-gray-200 pb-3 flex items-center justify-between gap-2">
        <span className="text-ui font-semibold text-entity-text flex items-center gap-1.5">
          <Handshake className="h-4 w-4 shrink-0" />
          {tr("REFERRALS", "ODPORÚČANIA", "AJÁNLÁSOK")}
        </span>
      </div>
      {referrers.length > 0 && (
        <Section label={tr("Referred by", "Odporučil", "Ajánlotta")}>
          <div className="flex flex-wrap gap-1.5">
            {referrers.map((r) => (
              <PartyBadge key={r.id} party={r} size="md" />
            ))}
          </div>
        </Section>
      )}
      {siblings.length > 0 && (
        <Section label={tr(`Also referred by ${referrers[0].name}`, `${referrers[0].name} odporučil aj`, `${referrers[0].name} ajánlotta még`)}>
          <PartyList groups={siblings} />
        </Section>
      )}
      {referred.length > 0 && (
        <Section
          label={
            selfName
              ? tr(`Referred by ${selfName}`, `Odporučil ${selfName}`, `${selfName} ajánlásai`)
              : tr("Referred by this client", "Odporučil tento klient", "Ez az ügyfél ajánlotta")
          }
        >
          <PartyList groups={referred} />
        </Section>
      )}
    </div>
  );
}
