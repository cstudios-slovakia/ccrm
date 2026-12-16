import React, { useEffect, useState, useMemo } from "react";
import {
  Ticket as TicketIcon,
  CheckCircle2,
  Clock,
  Search,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { TicketHtmlContent } from "./ui/TicketRichHtmlEditor";
import { ticketTypeColor, ticketTypeLabel } from "../utils/tickets";
import type { Language } from "../utils/translations";
import { formatTimestampLocalized } from "../utils/localTime";
import { EntityScope } from "./tremor/EntityScope";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";
import { foldSearch } from "../utils/searchText";

interface PublicTicketMessage {
  id: string;
  authorType: string;
  authorName: string;
  eventType?: string;
  body: string;
  createdAt: string;
}

interface PublicTicketItem {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  priority: string;
  type: string;
  reporterName: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  messages: PublicTicketMessage[];
}

interface PublicStatusDef {
  id?: string;
  key: string;
  labelEn: string;
  labelSk: string;
  labelHu: string;
  color: string;
  isClosed?: boolean;
  isTerminal?: boolean;
  sortOrder: number;
}

const asLanguage = (value?: string): Language =>
  value === "sk" || value === "hu" ? value : "en";

export const PublicProjectTicketsView: React.FC<{ hash: string; language?: string }> = ({
  hash,
  language,
}) => {
  const lang = asLanguage(language);
  const t = (en: string, sk: string, hu: string) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>("");
  const [clientName, setClientName] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<PublicStatusDef[]>([]);
  const [tickets, setTickets] = useState<PublicTicketItem[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `./api/tickets.php?action=public_status&hash=${encodeURIComponent(hash)}`,
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(
          data.message ||
            data.error ||
            t(
              "Invalid or expired public ticket status link.",
              "Odkaz na verejný prehľad tiketov je neplatný alebo expiroval.",
              "A nyilvános jegystátusz-hivatkozás érvénytelen vagy lejárt.",
            ),
        );
      } else {
        setProjectName(data.project?.name || t("Project", "Projekt", "Projekt"));
        setClientName(data.project?.clientName || null);
        setStatuses(Array.isArray(data.statuses) ? data.statuses : []);
        setTickets(Array.isArray(data.tickets) ? data.tickets : []);
      }
    } catch (e: any) {
      setError(
        e?.message ||
          t(
            "Failed to load ticket status board.",
            "Prehľad stavov tiketov sa nepodarilo načítať.",
            "A jegystátusz-tábla betöltése sikertelen.",
          ),
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [hash]);

  const statusMap = useMemo(() => {
    const m = new Map<string, PublicStatusDef>();
    statuses.forEach((s) => {
      if (s.key) m.set(s.key, s);
      if (s.id) m.set(s.id, s);
    });
    return m;
  }, [statuses]);

  const counts = useMemo(() => {
    let open = 0;
    let resolved = 0;
    tickets.forEach((tk) => {
      const st = statusMap.get(tk.status);
      if (st?.isClosed || st?.isTerminal || tk.status === "resolved" || tk.status === "closed") {
        resolved++;
      } else {
        open++;
      }
    });
    return { total: tickets.length, open, resolved };
  }, [tickets, statusMap]);

  const filtered = useMemo(() => {
    return tickets.filter((tk) => {
      if (statusFilter !== "all" && tk.status !== statusFilter) return false;
      if (search.trim()) {
        const q = foldSearch(search);
        return (
          foldSearch(tk.ticketNumber).includes(q) ||
          foldSearch(tk.subject).includes(q) ||
          foldSearch(tk.reporterName).includes(q)
        );
      }
      return true;
    });
  }, [tickets, statusFilter, search]);

  const statusText = (st?: PublicStatusDef | null, fallback?: string) => {
    if (!st) return fallback || "";
    if (lang === "hu") return st.labelHu || st.labelEn || st.labelSk || fallback || st.key;
    if (lang === "sk") return st.labelSk || st.labelEn || st.labelHu || fallback || st.key;
    return st.labelEn || st.labelSk || st.labelHu || fallback || st.key;
  };

  const priorityLabel = (priority: string) => {
    const key = (priority || "").toLowerCase();
    if (key === "low") return t("Low", "Nízka", "Alacsony");
    if (key === "high") return t("High", "Vysoká", "Magas");
    if (key === "critical") return t("Critical", "Kritická", "Kritikus");
    if (key === "normal") return t("Normal", "Normálna", "Normál");
    return priority;
  };

  if (loading) {
    return (
      <EntityScope entity="tickets" className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-gray-600 font-heading font-semibold">
          <RefreshCw className="w-5 h-5 animate-spin text-entity-text" />
          <span>
            {t(
              "Loading project ticket statuses...",
              "Načítavam stavy tiketov projektu...",
              "A projekt jegyeinek állapotai töltődnek...",
            )}
          </span>
        </div>
      </EntityScope>
    );
  }

  if (error) {
    return (
      <EntityScope entity="tickets" className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-lg border border-gray-200 p-8 text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 rounded-md bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="font-heading font-bold text-title-sm text-gray-900">
            {t("Status board unavailable", "Prehľad stavov nie je dostupný", "A státusztábla nem érhető el")}
          </h1>
          <p className="text-caption text-gray-500">{error}</p>
        </div>
      </EntityScope>
    );
  }

  return (
    <EntityScope entity="tickets" className="min-h-screen bg-gray-50 text-gray-800 py-10 px-4 sm:px-8">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white rounded-lg border border-gray-200 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-md bg-entity-solid text-white flex items-center justify-center shadow-2xs">
              <TicketIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="text-micro font-bold uppercase tracking-wider text-entity-text">
                {t("Live support status board", "Živý prehľad stavov podpory", "Élő támogatási státusztábla")}
              </div>
              <h1 className="font-heading font-bold text-title-md text-gray-900">
                {projectName}
              </h1>
              {clientName && (
                <div className="text-caption font-medium text-gray-500">{clientName}</div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-semibold text-gray-700 shadow-2xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t("Refresh", "Obnoviť", "Frissítés")}</span>
          </button>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-2xs">
            <div className="text-title-md font-heading font-bold text-gray-900 tabular-nums">
              {counts.total}
            </div>
            <div className="text-micro font-semibold uppercase tracking-wider text-gray-400">
              {t("Total tickets", "Tikety spolu", "Összes jegy")}
            </div>
          </div>
          <div className="bg-white rounded-lg border border-entity-border p-4 shadow-2xs">
            <div className="text-title-md font-heading font-bold text-entity-text flex items-center gap-1.5 tabular-nums">
              <Clock className="w-4 h-4" />
              <span>{counts.open}</span>
            </div>
            <div className="text-micro font-semibold uppercase tracking-wider text-gray-400">
              {t("Open / in progress", "Otvorené / v riešení", "Nyitott / folyamatban")}
            </div>
          </div>
          <div className="bg-white rounded-lg border border-emerald-200 p-4 shadow-2xs">
            <div className="text-title-md font-heading font-bold text-emerald-600 flex items-center gap-1.5 tabular-nums">
              <CheckCircle2 className="w-4 h-4" />
              <span>{counts.resolved}</span>
            </div>
            <div className="text-micro font-semibold uppercase tracking-wider text-gray-400">
              {t("Resolved", "Vyriešené", "Megoldva")}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-lg border border-gray-200 p-3 flex flex-col sm:flex-row gap-2.5 shadow-2xs">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              value={search} {...NO_AUTOCORRECT}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(
                "Search by ticket number or subject...",
                "Hľadať podľa čísla alebo predmetu tiketu...",
                "Keresés jegyszám vagy tárgy szerint...",
              )}
              className="w-full h-9 pl-9 pr-3 rounded-md border border-gray-200 text-caption font-medium focus:outline-none focus:border-entity-solid"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 rounded-md border border-gray-200 bg-white text-caption font-semibold text-gray-700 focus:outline-none focus:border-entity-solid"
          >
            <option value="all">{t("All statuses", "Všetky stavy", "Minden állapot")}</option>
            {statuses.map((s) => (
              <option key={s.key} value={s.key}>
                {statusText(s, s.key)}
              </option>
            ))}
          </select>
        </div>

        {/* Tickets List */}
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-xs">
          {filtered.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-caption font-semibold">
              {t(
                "No tickets found for this project.",
                "Pre tento projekt sa nenašli žiadne tikety.",
                "Ehhez a projekthez nem található jegy.",
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((tk) => {
                const st = statusMap.get(tk.status);
                const color = st?.color || "#6366f1";
                const label = statusText(st, tk.status);
                const tColor = ticketTypeColor(tk.type);
                const tLabel = ticketTypeLabel(tk.type, lang);
                const isExpanded = expandedId === tk.id;

                return (
                  <div key={tk.id} className="p-4 sm:p-5 space-y-3">
                    <div
                      onClick={() => setExpandedId(isExpanded ? null : tk.id)}
                      className="flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="font-mono text-micro font-extrabold px-2 py-0.5 rounded-md border"
                            style={{
                              backgroundColor: `${tColor}15`,
                              color: tColor,
                              borderColor: `${tColor}40`,
                            }}
                          >
                            {tk.ticketNumber}
                          </span>
                          <span
                            className="text-micro font-bold uppercase px-2 py-0.5 rounded border"
                            style={{
                              backgroundColor: `${tColor}12`,
                              color: tColor,
                              borderColor: `${tColor}35`,
                            }}
                          >
                            {tLabel}
                          </span>
                          <span className="text-micro font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                            {priorityLabel(tk.priority)}
                          </span>
                          <span className="text-micro text-slate-400">
                            {t("Reported by", "Nahlásil(a)", "Bejelentő:")}{" "}
                            <strong>{tk.reporterName || t("Client", "Klient", "Ügyfél")}</strong>
                            {" · "}
                            {formatTimestampLocalized(String(tk.createdAt || ""), lang)}
                          </span>
                        </div>
                        <h3 className="font-heading font-bold text-ui text-slate-900">
                          {tk.subject}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="px-3 py-1 rounded-full text-micro font-bold border"
                          style={{
                            backgroundColor: `${color}15`,
                            color,
                            borderColor: `${color}40`,
                          }}
                        >
                          {label}
                        </span>
                        <span className="text-slate-400">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </span>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pt-3 border-t border-slate-100 space-y-2.5">
                        <div className="text-micro font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>
                            {t("Updates & conversation", "Aktualizácie a konverzácia", "Frissítések és beszélgetés")}{" "}
                            ({(tk.messages || []).length})
                          </span>
                        </div>
                        {(tk.messages || []).length === 0 ? (
                          <div className="text-caption text-slate-400 italic">
                            {t(
                              "No public messages recorded yet.",
                              "Zatiaľ nie sú žiadne verejné správy.",
                              "Még nincs nyilvános üzenet.",
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {tk.messages.map((m) => {
                              const isStatusUpdate =
                                m.eventType === "status_changed" || m.authorType === "system";
                              const isAgent = !isStatusUpdate && m.authorType === "agent";
                              return (
                                <div
                                  key={m.id}
                                  className={`p-3 rounded-lg border text-caption ${
                                    isStatusUpdate
                                      ? "bg-entity-subtle/60 border-entity-border"
                                      : isAgent
                                        ? "bg-sky-50/50 border-sky-200"
                                        : "bg-gray-50 border-gray-200"
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-micro text-gray-500 mb-1">
                                    <div className="flex items-center gap-2">
                                      <strong className="text-gray-900">
                                        {m.authorName ||
                                          (isAgent
                                            ? t("Support", "Podpora", "Támogatás")
                                            : t("Client", "Klient", "Ügyfél"))}
                                      </strong>
                                      {isStatusUpdate && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-micro font-semibold uppercase bg-entity-subtle text-entity-text border border-entity-border">
                                          <RefreshCw className="w-2.5 h-2.5" />
                                          {t("Status update", "Zmena stavu", "Állapotváltozás")}
                                        </span>
                                      )}
                                      {isAgent && (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-micro font-semibold uppercase bg-sky-100 text-sky-700 border border-sky-200">
                                          {t("Support reply", "Odpoveď podpory", "Támogatási válasz")}
                                        </span>
                                      )}
                                    </div>
                                    <span>{formatTimestampLocalized(String(m.createdAt || ""), lang)}</span>
                                  </div>
                                  {isStatusUpdate ? (
                                    <div className="font-semibold text-entity-text">{m.body}</div>
                                  ) : (
                                    <TicketHtmlContent
                                      content={m.body}
                                      className="text-gray-700"
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </EntityScope>
  );
};

