import React from "react";
import { ArchiveRestore, ChevronDown, ChevronLeft, ChevronRight, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { SectionCard } from "./SectionCard";
import { ScrollFade } from "./ScrollFade";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import type { Language } from "../../utils/translations";
import {
  EMPTY_FILTERS,
  batchTitle,
  canRestoreItem,
  caveatLines,
  codeMessage,
  entityBreakdown,
  entityLabel,
  errorMessage,
  fetchDeletedBatch,
  fetchDeletedList,
  formatChildren,
  formatWhen,
  incompleteCopyLabel,
  incompleteCopyNote,
  isBatchGroup,
  itemTitle,
  personName,
  progressText,
  reasonHint,
  reasonLabel,
  recordsCount,
  restoreBatch,
  restoreCaveats,
  restoreRecord,
  restoreSuccessText,
  skippedHeading,
  type DeletedFilters,
  type DeletedGroup,
  type DeletedItem,
  type DeletedListResponse,
  type RestoreResult,
} from "../../utils/deletedRecords";

const PER_PAGE = 30;

interface Props {
  language: Language;
}

interface BatchState {
  items: DeletedItem[];
  loading: boolean;
  error: string;
}

type Feedback = { tone: "ok" | "warn" | "error"; lines: string[] } | null;

/**
 * Settings → Deleted records.
 *
 * The recycle bin: every record a sync request hard-deleted is kept whole for 30 days and can be
 * restored alone or together with everything the same action deleted. The server decides who may
 * look (403 shows a friendly message), so this section is visible to anyone who manages users.
 */
export const DeletedRecordsSettings: React.FC<Props> = ({ language }) => {
  const t = (en: string, sk: string, hu: string) => (language === "sk" ? sk : language === "hu" ? hu : en);
  const [confirm, confirmNode] = useConfirmDialog();

  const [filters, setFilters] = React.useState<DeletedFilters>(EMPTY_FILTERS);
  const [qDraft, setQDraft] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState<DeletedListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [open, setOpen] = React.useState<Record<string, BatchState>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<Feedback>(null);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const reqRef = React.useRef(0);

  // The search box waits for a pause in typing before it asks the server.
  React.useEffect(() => {
    const id = window.setTimeout(() => setFilters((f) => (f.q === qDraft ? f : { ...f, q: qDraft })), 350);
    return () => window.clearTimeout(id);
  }, [qDraft]);

  const load = React.useCallback(async () => {
    const mine = ++reqRef.current;
    setLoading(true);
    setError("");
    try {
      const res = await fetchDeletedList(filters, page, PER_PAGE);
      if (mine !== reqRef.current) return;
      setData(res);
      setOpen({});
    } catch (e) {
      if (mine !== reqRef.current) return;
      setData(null);
      setError(errorMessage(e, language));
    } finally {
      if (mine === reqRef.current) setLoading(false);
    }
  }, [filters, page, language]);

  React.useEffect(() => {
    load();
  }, [load]);

  const patchFilters = (patch: Partial<DeletedFilters>) => {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  };

  const toggleBatch = async (g: DeletedGroup) => {
    const key = g.batch_id as string;
    if (open[key]) {
      setOpen((o) => {
        const { [key]: _drop, ...rest } = o;
        return rest;
      });
      return;
    }
    setOpen((o) => ({ ...o, [key]: { items: g.items, loading: true, error: "" } }));
    try {
      const res = await fetchDeletedBatch(key, filters.includeRestored);
      setOpen((o) => (o[key] ? { ...o, [key]: { items: res.items, loading: false, error: "" } } : o));
    } catch (e) {
      setOpen((o) => (o[key] ? { ...o, [key]: { items: g.items, loading: false, error: errorMessage(e, language) } } : o));
    }
  };

  const showResult = (r: RestoreResult) => {
    const lines: string[] = [];
    if (r.restored.length > 0) lines.push(restoreSuccessText(r.restored.length, language));
    if (r.skipped.length > 0) {
      lines.push(skippedHeading(r.skipped.length, language));
      for (const s of r.skipped.slice(0, 10)) {
        lines.push(`${itemTitle(s, language)} (${entityLabel(s.entity, language)}): ${codeMessage(s.code, language)}`);
      }
      if (r.skipped.length > 10) lines.push(`+${r.skipped.length - 10}`);
    }
    // Everything that came back incomplete is said plainly: a restore that looks whole but is not is worse than a refusal.
    const caveats = caveatLines(restoreCaveats(r), language);
    lines.push(...caveats);
    if (lines.length === 0) lines.push(codeMessage("generic", language));
    const partial = r.skipped.length > 0 || caveats.length > 0;
    setFeedback({ tone: partial ? (r.restored.length > 0 ? "warn" : "error") : "ok", lines });
  };

  const run = async (busyKey: string, action: () => Promise<RestoreResult>) => {
    setBusy(busyKey);
    setFeedback(null);
    setProgress(null);
    try {
      showResult(await action());
    } catch (e) {
      setFeedback({ tone: "error", lines: [errorMessage(e, language)] });
    } finally {
      setBusy(null);
      setProgress(null);
      load();
    }
  };

  const onRestoreItem = async (item: DeletedItem) => {
    const ok = await confirm({
      title: t("Restore this record?", "Obnoviť tento záznam?", "Visszaállítja ezt a rekordot?"),
      message: `${entityLabel(item.entity, language)}: ${itemTitle(item, language)}${
        formatChildren(item.children, language) ? `\n${formatChildren(item.children, language)}` : ""
      }${item.children_omitted ? `\n\n${incompleteCopyNote(1, language)}` : ""}`,
      confirmLabel: t("Restore", "Obnoviť", "Visszaállítás"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
    });
    if (ok) run(`i${item.id}`, () => restoreRecord(item.id));
  };

  const onRestoreBatch = async (g: DeletedGroup) => {
    const ok = await confirm({
      title: t("Restore all records of this action?", "Obnoviť všetky záznamy tejto akcie?", "Visszaállítja a művelet összes rekordját?"),
      message:
        t(
          `Up to ${g.restorable_count} records are restored. Records that cannot be restored are skipped and left as they are.`,
          `Obnoví sa najviac ${g.restorable_count} záznamov. Záznamy, ktoré sa obnoviť nedajú, sa preskočia a ostanú tak, ako sú.`,
          `Legfeljebb ${g.restorable_count} rekord áll vissza. A nem visszaállítható rekordok kimaradnak, és változatlanok maradnak.`,
        ) + (g.omitted_count ? `\n\n${incompleteCopyNote(g.omitted_count, language)}` : ""),
      confirmLabel: t("Restore all", "Obnoviť všetko", "Összes visszaállítása"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
    });
    if (ok) run(`b${g.batch_id}`, () => restoreBatch(g.batch_id as string, (done, total) => setProgress({ done, total })));
  };

  const totalPages = Math.max(1, Math.ceil((data?.total_groups || 0) / PER_PAGE));
  const inputClass =
    "w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-ui font-medium text-gray-800 outline-none focus:border-entity-border focus:ring-2 focus:ring-entity-solid/25 transition-all";
  const btnClass =
    "px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-md type-overline inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

  const renderItem = (item: DeletedItem) => {
    const children = formatChildren(item.children, language);
    const restorable = canRestoreItem(item);
    return (
      <div key={item.id} className="flex flex-col gap-2 ws-md:flex-row ws-md:items-center ws-md:justify-between py-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-gray-50 text-gray-700 type-overline">{entityLabel(item.entity, language)}</span>
            <span className="text-ui font-bold text-gray-800 break-words">{itemTitle(item, language)}</span>
            {item.restored_at && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 type-overline">{reasonLabel("restored", language)}</span>
            )}
            {item.children_omitted && !item.restored_at && (
              <span
                title={incompleteCopyNote(1, language)}
                className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 type-overline"
              >
                {incompleteCopyLabel(language)}
              </span>
            )}
            {!item.restorable && !item.restored_at && item.reason && (
              <span
                title={reasonHint(item.reason, language)}
                className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 type-overline"
              >
                {reasonLabel(item.reason, language)}
              </span>
            )}
          </div>
          <div className="text-micro text-gray-500 font-medium break-words">
            {personName(item.by, language)} · {formatWhen(item.deleted_at, language)}
            {item.restored_at &&
              ` · ${t("restored by", "obnovené používateľom", "visszaállította")}: ${personName(item.restored_by, language)}, ${formatWhen(item.restored_at, language)}`}
            {children && ` · ${children}`}
          </div>
        </div>
        {restorable && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => onRestoreItem(item)}
            className={`${btnClass} shrink-0 self-start ws-md:self-auto`}
          >
            {busy === `i${item.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
            {t("Restore", "Obnoviť", "Visszaállítás")}
          </button>
        )}
      </div>
    );
  };

  const renderGroup = (g: DeletedGroup, idx: number) => {
    if (!isBatchGroup(g)) {
      return (
        <div key={`s${g.batch_id || idx}-${g.items[0]?.id ?? idx}`} className="rounded-md border border-gray-200 bg-white px-4">
          {g.items.map(renderItem)}
        </div>
      );
    }
    const key = g.batch_id as string;
    const state = open[key];
    const items = state?.items || [];
    return (
      <div key={`b${key}`} className="rounded-md border border-gray-200 bg-white">
        <div className="flex flex-col gap-3 p-4 ws-md:flex-row ws-md:items-center ws-md:justify-between">
          <button
            type="button"
            onClick={() => toggleBatch(g)}
            aria-expanded={!!state}
            className="min-w-0 flex-1 flex items-start gap-2 text-left cursor-pointer"
          >
            <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-gray-400 transition-transform ${state ? "rotate-180" : ""}`} />
            <span className="min-w-0 space-y-1.5">
              <span className="block text-ui font-bold text-gray-800">{batchTitle(g.count, language)}</span>
              <span className="block text-micro text-gray-500 font-medium">
                {personName(g.by, language)} · {formatWhen(g.deleted_at, language)}
                {g.restored_count > 0 && ` · ${t("restored", "obnovených", "visszaállítva")}: ${g.restored_count}`}
              </span>
              <span className="flex flex-wrap gap-1.5">
                {entityBreakdown(g.entities).map(([table, n]) => (
                  <span key={table} className="px-2 py-0.5 rounded-md bg-gray-50 text-gray-700 type-overline">
                    {entityLabel(table, language)} · {n}
                  </span>
                ))}
              </span>
            </span>
          </button>
          {g.restorable_count > 0 && (
            <button type="button" disabled={busy !== null} onClick={() => onRestoreBatch(g)} className={`${btnClass} shrink-0 self-start ws-md:self-auto`}>
              {busy === `b${key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
              {t("Restore all", "Obnoviť všetko", "Összes visszaállítása")}
            </button>
          )}
        </div>
        {state && (
          <div className="border-t border-gray-100 px-4">
            {state.loading && items.length === 0 ? (
              <div className="flex justify-center py-6">
                <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
              </div>
            ) : (
              <>
                {state.error && <div className="py-3 text-ui font-bold text-rose-600">{state.error}</div>}
                <ScrollFade axis="y" className="max-h-96 divide-y divide-gray-100">
                  {items.map(renderItem)}
                </ScrollFade>
                {items.length < g.count && !state.loading && (
                  <div className="py-3 text-micro text-gray-500 font-medium">
                    {t("Showing", "Zobrazených", "Megjelenítve")}: {items.length} / {recordsCount(g.count, language)}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const groups = data?.groups || [];
  const filtered =
    !!filters.q || !!filters.entity || !!filters.by || !!filters.from || !!filters.to || filters.includeRestored;

  return (
    <div className="ws-lg:col-span-12 space-y-6">
      <SectionCard
        title={t("Deleted records", "Zmazané záznamy", "Törölt rekordok")}
        description={t(
          "Everything a sync deleted is kept whole for 30 days. Restore one record, or everything that one action deleted. Dependent rows come back with the record.",
          "Všetko, čo zmazala synchronizácia, sa uchová celé 30 dní. Obnovte jeden záznam alebo všetko, čo zmazala jedna akcia. Závislé riadky sa vrátia spolu so záznamom.",
          "Amit egy szinkronizálás törölt, azt 30 napig egészben megőrizzük. Visszaállíthat egy rekordot vagy mindent, amit egyetlen művelet törölt. A függő sorok a rekorddal együtt térnek vissza.",
        )}
        action={
          <button type="button" onClick={load} disabled={loading} className={btnClass}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> {t("Refresh", "Obnoviť zoznam", "Frissítés")}
          </button>
        }
      >
        <div className="grid grid-cols-1 ws-md:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="type-overline text-gray-400 block">{t("Name", "Názov", "Név")}</span>
            <input
              value={qDraft}
              onChange={(e) => setQDraft(e.target.value)}
              className={inputClass}
              placeholder={t("Search by name", "Hľadať podľa názvu", "Keresés név szerint")}
            />
          </label>
          <label className="space-y-1">
            <span className="type-overline text-gray-400 block">{t("Type", "Typ", "Típus")}</span>
            <select value={filters.entity} onChange={(e) => patchFilters({ entity: e.target.value })} className={inputClass}>
              <option value="">{t("All types", "Všetky typy", "Minden típus")}</option>
              {(data?.entities || []).map((en) => (
                <option key={en} value={en}>
                  {entityLabel(en, language)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="type-overline text-gray-400 block">{t("Deleted by", "Zmazal/a", "Törölte")}</span>
            <select value={filters.by} onChange={(e) => patchFilters({ by: e.target.value })} className={inputClass}>
              <option value="">{t("Everyone", "Všetci", "Mindenki")}</option>
              {(data?.people || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="type-overline text-gray-400 block">{t("From", "Od", "Ettől")}</span>
            <input type="date" value={filters.from} onChange={(e) => patchFilters({ from: e.target.value })} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="type-overline text-gray-400 block">{t("To", "Do", "Eddig")}</span>
            <input type="date" value={filters.to} onChange={(e) => patchFilters({ to: e.target.value })} className={inputClass} />
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-ui font-medium text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={filters.includeRestored}
              onChange={(e) => patchFilters({ includeRestored: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300"
            />
            {t("Show restored", "Zobraziť obnovené", "Visszaállítottak mutatása")}
          </label>
        </div>

        {progress && (
          <div role="status" className="rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-ui font-bold text-gray-700 flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {progressText(progress.done, progress.total, language)}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-md border px-4 py-3 text-ui font-medium space-y-1 ${
              feedback.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : feedback.tone === "warn"
                  ? "border-amber-200 bg-amber-50 text-amber-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {feedback.lines.map((l, i) => (
              <div key={i} className={i === 0 ? "font-bold" : ""}>
                {l}
              </div>
            ))}
          </div>
        )}

        {loading && !data ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        ) : error ? (
          <div className="text-center py-12 text-rose-600 font-bold text-ui">{error}</div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-gray-500 font-bold text-ui">
            <Trash2 className="h-6 w-6 text-gray-300" />
            {filtered
              ? t("No deleted records match.", "Žiadne zmazané záznamy nezodpovedajú filtru.", "Nincs a szűrőnek megfelelő törölt rekord.")
              : t("Nothing has been deleted.", "Nič nebolo zmazané.", "Nincs törölt rekord.")}
          </div>
        ) : (
          <div className={`space-y-3 transition-opacity ${loading ? "opacity-60" : ""}`}>{groups.map(renderGroup)}</div>
        )}

        {data && data.total_groups > 0 && (
          <div className="flex items-center justify-between text-ui text-gray-500 font-bold">
            <span>{data.total_groups}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-md bg-gray-100 hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                aria-label={t("Previous page", "Predchádzajúca strana", "Előző oldal")}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="p-1.5 rounded-md bg-gray-100 hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                aria-label={t("Next page", "Ďalšia strana", "Következő oldal")}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </SectionCard>
      {confirmNode}
    </div>
  );
};
