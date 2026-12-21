import { useCallback, useEffect, useMemo } from "react";
import type { Lead, ProjectAttribute, UserProfile } from "../../types";
import { userPickerNames } from "../../utils/projectEmployees";
import { useListMultiFilter, usePinnedFilterOptions } from "../../hooks/useListFilter";
import { applyFacets, withCounts, type FacetOption } from "../../utils/facetedFilters";
import { leadMatchesSearch } from "../../utils/leadSearch";
import { UNCATEGORIZED_COLOR, UNCATEGORIZED_STATE, configuredStageSet, isUncategorizedLead, uncategorizedLabel } from "../../utils/leadUncategorized";
import { parseAppHash } from "../../utils/hash";
import { ratingFacetValues, ratingFilterOptions } from "../../utils/rating";
import { getTranslation } from "../../utils/translations";
import { referrerLabel, type ReferralIndex } from "../../utils/referrals";
import { leadDateInRange, type LeadDateBasis } from "./leadDateBasis";

export type LeadFacetId = "state" | "owner" | "employees" | "source" | "division" | "type" | "city" | "rating" | "referral";
const FACET_IDS: LeadFacetId[] = ["state", "owner", "employees", "source", "division", "type", "city", "rating", "referral"];

type Translate = (en: string, sk: string, hu: string) => string;

interface Input {
  /** The pipeline leads the grid shows (client-register rows already left out). */
  leads: Lead[];
  leadStates: string[];
  leadStateParents: Record<string, string>;
  stateColor: (state: string) => string;
  leadSources: string[];
  divisions: string[];
  /** Users: the manager filter offers the Project Managers, the employees filter everyone else (plus names already on leads). */
  users: UserProfile[];
  leadAttributes: ProjectAttribute[];
  /** Folds a referral onto the client who made it, so the filter offers each referrer once. */
  referralIndex: ReferralIndex;
  resolveContactName: (id: string) => string | null | undefined;
  searchQuery: string;
  favoritesOnly: boolean;
  isFavorite: (id: string) => boolean;
  archive: "active" | "archived" | "all";
  /** The date filter: which date of a lead it looks at, the chosen preset ("All Time" = off) and the range. */
  dateBasis: LeadDateBasis;
  datePreset: string;
  dateStart: Date | null;
  dateEnd: Date | null;
  t: Translate;
  systemLanguage: Parameters<typeof getTranslation>[0];
}

/** Pipeline stage from `#leads?status=`, or "" on any other route. */
function leadStatusFromHash(): string {
  if (typeof window === "undefined") return "";
  const { route, params } = parseAppHash(window.location.hash);
  if (route !== "leads") return "";
  return (params.get("status") || "").trim().toLowerCase();
}

const lower = (v: string | undefined | null) => (v || "").trim().toLowerCase();

/**
 * The referral filter's options: "No referral", then every client (or lead) who referred one of these
 * rows, by name. Values are the referrer's party id (see utils/referrals.ts); the projects list uses it too.
 */
export function referralOptions(
  rows: { referralLeadId?: string | null }[],
  index: ReferralIndex,
  t: Translate,
): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const id = index.partyIdOf(r.referralLeadId);
    const party = id && !seen.has(id) ? index.row(id) : null;
    if (id && party) seen.set(id, referrerLabel(party));
  }
  const named = Array.from(seen, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: "none", label: t("No referral", "Bez odporúčania", "Nincs ajánlás") }, ...named];
}

/**
 * The leads list's faceted filters: stage, manager, type, division, source, city and
 * rating are multi-select, and each one's option counts come from the leads the OTHER
 * filters (and the search, favourites, archive and offer-date range) leave. Also owns the
 * `#leads?status=` link between the stage filter and the address bar.
 */
export function useLeadFacets(input: Input) {
  const { leads, leadStates, leadStateParents, t, systemLanguage } = input;
  const [state, setState] = useListMultiFilter("leads.state");
  const [owner, setOwner] = useListMultiFilter("leads.owner");
  const [employees, setEmployees] = useListMultiFilter("leads.employees");
  const [source, setSource] = useListMultiFilter("leads.source");
  const [division, setDivision] = useListMultiFilter("leads.division");
  const [type, setType] = useListMultiFilter("leads.type");
  const [city, setCity] = useListMultiFilter("leads.city");
  const [rating, setRating] = useListMultiFilter("leads.rating");
  const [referral, setReferral] = useListMultiFilter("leads.referral");
  const [pinnedStates, togglePinnedState] = usePinnedFilterOptions("leads.state");
  const selection = { state, owner, employees, source, division, type, city, rating, referral };
  const setters: Record<LeadFacetId, (v: string[]) => void> = {
    state: setState, owner: setOwner, employees: setEmployees, source: setSource, division: setDivision, type: setType, city: setCity, rating: setRating, referral: setReferral,
  };

  // A link from the dashboard (`#leads?status=new`) wins over the remembered stage; a
  // hash with no status says nothing about the stage (closing a lead lands on plain
  // `#leads`), so it leaves the filter alone.
  useEffect(() => {
    const fromHash = leadStatusFromHash();
    if (fromHash) setState([fromHash]);
    const apply = () => {
      const status = leadStatusFromHash();
      if (status) setState([status]);
    };
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const { route, params } = parseAppHash(window.location.hash);
    if (route !== "leads") return;
    const current = (params.get("status") || "").trim().toLowerCase();
    // The address bar carries one stage; with several selected it carries none.
    const next = state.length === 1 ? state[0].trim().toLowerCase() : "";
    if (current === next) return;
    if (next) params.set("status", next);
    else params.delete("status");
    const qs = params.toString();
    // replaceState: the filter is not a navigation, so it adds no Back entry.
    window.history.replaceState(null, "", `#${qs ? `leads?${qs}` : "leads"}`);
  }, [state]);

  // Leads whose stage matches no configured stage get a filter option and a list group of their own.
  const configured = useMemo(() => configuredStageSet(leadStates), [leadStates]);
  const hasUncategorized = useMemo(() => leads.some((l) => isUncategorizedLead(l, configured)), [leads, configured]);

  const base = useCallback(
    (lead: Lead) => {
      if (input.favoritesOnly && !input.isFavorite(lead.id)) return false;
      if (input.archive === "archived" ? !lead.archived : input.archive === "active" ? !!lead.archived : false) return false;
      if (input.datePreset !== "All Time" && (input.dateStart || input.dateEnd) && !leadDateInRange(lead, input.dateBasis, input.dateStart, input.dateEnd)) return false;
      return leadMatchesSearch(lead, input.searchQuery, { leadAttributes: input.leadAttributes, resolveContactName: input.resolveContactName });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input.favoritesOnly, input.isFavorite, input.archive, input.dateBasis, input.datePreset, input.dateStart, input.dateEnd, input.searchQuery, input.leadAttributes, input.resolveContactName],
  );

  const result = useMemo(() => {
    const one = (id: LeadFacetId, valuesOf: (l: Lead) => string[]) => ({ id, valuesOf, selected: selection[id] });
    return applyFacets(
      leads,
      [
        one("state", (l) => {
          if (isUncategorizedLead(l, configured)) return [UNCATEGORIZED_STATE];
          const s = lower(l.status);
          const parent = leadStateParents[s];
          return parent ? [s, lower(parent)] : [s];
        }),
        one("owner", (l) => [lower(l.owner)].filter(Boolean)),
        one("employees", (l) => (l.assignedEmployees || []).map(lower).filter(Boolean)),
        one("source", (l) => [lower(l.source)].filter(Boolean)),
        one("division", (l) => [lower(l.division) || "none"]),
        one("type", (l) => [lower(l.clientType)].filter(Boolean)),
        one("city", (l) => [lower(l.city)].filter(Boolean)),
        one("rating", (l) => ratingFacetValues(l.rating)),
        one("referral", (l) => [input.referralIndex.partyIdOf(l.referralLeadId) || "none"]),
      ],
      base,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, leadStateParents, configured, base, state, owner, employees, source, division, type, city, rating, referral, input.referralIndex]);

  const options = useMemo(() => {
    const counts = result.counts;
    const named = (values: string[]) => {
      const seen = new Map<string, string>();
      values.forEach((v) => {
        const key = lower(v);
        if (key && !seen.has(key)) seen.set(key, v.trim());
      });
      return Array.from(seen, ([value, label]) => ({ value, label }));
    };
    // Stages with their sub-stages nested under them, in the order they are configured.
    const stateRows: { value: string; label: string; color: string; indent: number }[] = [];
    const placed = new Set<string>();
    const place = (s: string, indent: number) => {
      stateRows.push({ value: s.toLowerCase(), label: s, color: input.stateColor(s), indent });
      placed.add(s);
    };
    leadStates
      .filter((s) => !leadStateParents[s.toLowerCase()])
      .forEach((main) => {
        place(main, 0);
        leadStates.filter((s) => leadStateParents[s.toLowerCase()] === main.toLowerCase()).forEach((sub) => place(sub, 1));
      });
    leadStates.filter((s) => !placed.has(s)).forEach((s) => place(s, 1));
    // Not a stage: where the leads with no configured stage are found. Offered only while there are such leads.
    if (hasUncategorized || state.includes(UNCATEGORIZED_STATE)) {
      stateRows.push({ value: UNCATEGORIZED_STATE, label: uncategorizedLabel(t), color: UNCATEGORIZED_COLOR, indent: 0 });
    }
    const out: Record<LeadFacetId, FacetOption[]> = {
      state: withCounts(stateRows, counts.state),
      owner: withCounts(named([...userPickerNames(input.users), ...leads.map((l) => l.owner || "")]), counts.owner),
      employees: withCounts(named([...userPickerNames(input.users), ...leads.flatMap((l) => l.assignedEmployees || [])]), counts.employees),
      source: withCounts(named(input.leadSources), counts.source),
      division: withCounts(
        [{ value: "none", label: getTranslation(systemLanguage, "filters.no_division") }, ...named(input.divisions)],
        counts.division,
      ),
      type: withCounts(
        [
          { value: "person", label: t("Private Person", "Súkromná osoba", "Magánszemély") },
          { value: "business", label: t("Company / Business", "Firma / Podnikanie", "Cég / Vállalkozás") },
          { value: "partner", label: t("Dealer Partner", "Obchodný partner", "Kereskedő partner") },
        ],
        counts.type,
      ),
      city: withCounts(named(leads.map((l) => l.city || "")), counts.city),
      rating: withCounts(ratingFilterOptions(t).filter((o) => o.value !== "all"), counts.rating),
      referral: withCounts(referralOptions(leads, input.referralIndex, t), counts.referral),
    };
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, leads, leadStates, leadStateParents, hasUncategorized, state, input.users, input.leadSources, input.divisions, input.stateColor, input.referralIndex, systemLanguage]);

  /** Stages the kanban columns / list groups show: the selected ones (with their parent), else every main stage. */
  const resolvedVisibleStates = useMemo(() => {
    if (state.length > 0) {
      return Array.from(new Set(state.flatMap((s) => (leadStateParents[s] ? [leadStateParents[s].toLowerCase(), s] : [s]))));
    }
    // With no stage chosen the bucket for leads with no configured stage is shown too (only when it has leads).
    return [...leadStates.filter((s) => !leadStateParents[s.toLowerCase()]).map((s) => s.toLowerCase()), UNCATEGORIZED_STATE];
  }, [state, leadStates, leadStateParents]);

  const processedLeads = useMemo(
    () => [...result.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [result.items],
  );
  const isActive = (id: LeadFacetId) => selection[id].length > 0;
  const clearFacets = () => FACET_IDS.forEach((id) => setters[id]([]));

  return {
    selection,
    setSelection: (id: LeadFacetId, values: string[]) => setters[id](values),
    options,
    processedLeads,
    resolvedVisibleStates,
    pinnedStates,
    togglePinnedState,
    isActive,
    anyActive: FACET_IDS.some(isActive),
    clearFacets,
    allLabels: {
      state: t("All Stages", "Všetky fázy", "Minden fázis"),
      owner: getTranslation(systemLanguage, "leads.filter.manager"),
      employees: t("All employees", "Všetci zamestnanci", "Minden munkatárs"),
      source: getTranslation(systemLanguage, "leads.filter.source"),
      division: getTranslation(systemLanguage, "filters.all_divisions"),
      type: getTranslation(systemLanguage, "leads.filter.type"),
      city: getTranslation(systemLanguage, "clients.filter.city"),
      rating: t("All ratings", "Všetky hodnotenia", "Minden értékelés"),
      referral: t("All referrals", "Všetky odporúčania", "Minden ajánlás"),
    } as Record<LeadFacetId, string>,
  };
}
