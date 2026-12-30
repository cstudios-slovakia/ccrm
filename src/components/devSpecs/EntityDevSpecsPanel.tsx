import React, { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, FileCode2, Link2, Loader2, Plus, Search, Unlink } from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  devSpecDownloadUrl,
  linkDevSpec,
  listDevSpecs,
  listDevSpecsForEntity,
  unlinkDevSpec,
  type DevSpecEntityType,
  type DevSpecSummary,
} from "../../utils/devSpecsApi";
import { DevSpecReaderModal } from "./DevSpecReaderModal";

interface EntityDevSpecsPanelProps {
  entityType: DevSpecEntityType;
  entityId: string;
  systemLanguage: Language;
  /** True only for Admin/PM with files.dev_specs edit right. */
  canManage?: boolean;
  /** Optional callback when linked specs change (e.g. for propagation). */
  onChange?: (specs: DevSpecSummary[]) => void;
  /** Compact mode inside drawers / inspectors. */
  compact?: boolean;
}

export const TicketDevSpecsSection: React.FC<{
  entityType: DevSpecEntityType;
  entityId: string;
  systemLanguage: Language;
  canManage: boolean;
  inherit: boolean;
  onInheritChange: (next: boolean) => void;
  onChange: (specs: DevSpecSummary[]) => void;
}> = ({ entityType, entityId, systemLanguage, canManage, inherit, onInheritChange, onChange }) => {
  const [specs, setSpecs] = useState<DevSpecSummary[]>([]);
  const activeCount = specs.filter((s) => s.status === "active").length;
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
  return (
    <>
      <EntityDevSpecsPanel
        entityType={entityType}
        entityId={entityId}
        systemLanguage={systemLanguage}
        canManage={canManage}
        onChange={(next) => {
          setSpecs(next);
          onChange(next);
        }}
        compact
      />
      {activeCount > 0 && (
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-1.5 text-ui font-medium text-indigo-800">
          <input type="checkbox" checked={inherit} onChange={(e) => onInheritChange(e.target.checked)} />
          {t(
            `Inherit active spec(s) into new tasks (${activeCount})`,
            `Zdediť aktívne špecifikácie do nových úloh (${activeCount})`,
            `Aktív specifikációk öröklése új feladatokba (${activeCount})`,
          )}
        </label>
      )}
    </>
  );
};

export const EntityDevSpecsPanel: React.FC<EntityDevSpecsPanelProps> = ({
  entityType,
  entityId,
  systemLanguage,
  canManage = false,
  onChange,
  compact = false,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [specs, setSpecs] = useState<DevSpecSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<DevSpecSummary[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!entityId || entityId.startsWith("tmp-")) {
      setSpecs([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await listDevSpecsForEntity(entityType, entityId);
      setSpecs(res.items || []);
      onChange?.(res.items || []);
    } catch (e: any) {
      if (e?.status !== 403) {
        setError(e?.message || "Failed to load specs");
      }
      setSpecs([]);
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!pickerOpen || !canManage) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      listDevSpecs({ status: "active", search: search.trim() || undefined })
        .then((res) => {
          if (!alive) return;
          const attached = new Set(specs.map((s) => s.id));
          setCandidates((res.items || []).filter((i) => !attached.has(i.id)));
        })
        .catch(() => {
          if (alive) setCandidates([]);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [pickerOpen, search, canManage, specs]);

  const handleAttach = async (specId: string) => {
    setBusyId(specId);
    try {
      await linkDevSpec(specId, entityType, entityId);
      await load();
      setPickerOpen(false);
      setSearch("");
    } catch (e: any) {
      setError(e?.message || "Link failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDetach = async (specId: string) => {
    setBusyId(specId);
    try {
      await unlinkDevSpec(specId, entityType, entityId);
      await load();
    } catch (e: any) {
      setError(e?.message || "Unlink failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkedRead = (specId: string, version: number) => {
    setSpecs((prev) =>
      prev.map((s) => (s.id === specId ? { ...s, has_update: false, last_seen_version: version } : s)),
    );
  };

  if (!loading && specs.length === 0 && !canManage) {
    return null;
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white ${compact ? "p-3" : "p-4"}`}
      data-testid="entity-dev-specs-panel"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-ui font-semibold uppercase tracking-wide text-slate-600">
          <FileCode2 className="size-3.5 text-indigo-600" />
          <span>{t("Developer specifications", "Vývojárske špecifikácie", "Fejlesztői specifikációk")}</span>
          {specs.length > 0 && (
            <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-micro font-bold text-indigo-700">
              {specs.length}
            </span>
          )}
        </div>
        {canManage && entityId && !entityId.startsWith("tmp-") && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-ui font-medium text-indigo-700 hover:bg-indigo-100"
            >
              <Link2 className="size-3" />
              {t("Attach", "Pripojiť", "Csatolás")}
            </button>
            <a
              href="#files/specs"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-ui font-medium text-slate-600 hover:bg-slate-50"
              title={t("Manage specifications", "Spravovať špecifikácie", "Specifikációk kezelése")}
            >
              <Plus className="size-3" />
              {t("New", "Nová", "Új")}
            </a>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-ui text-rose-700">
          {error}
        </div>
      )}

      {pickerOpen && canManage && (
        <div className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2.5">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search active specifications…", "Hľadať aktívne špecifikácie…", "Aktív specifikációk keresése…")}
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-ui outline-none focus:border-indigo-400"
            />
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {candidates.length === 0 ? (
              <p className="py-2 text-center text-ui text-slate-500">
                {t("No matching unlinked specifications", "Žiadne vhodné neprepojené špecifikácie", "Nincs megfelelő csatolatlan specifikáció")}
              </p>
            ) : (
              candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => void handleAttach(c.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left text-ui hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  <span className="truncate">
                    <span className="font-semibold text-indigo-700">{c.code}</span>{" "}
                    <span className="text-slate-700">{c.title}</span>
                  </span>
                  <span className="shrink-0 text-micro text-slate-400">v{c.current_version}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-1.5 py-2 text-ui text-slate-400">
          <Loader2 className="size-3.5 animate-spin" />
          {t("Loading…", "Načítavam…", "Betöltés…")}
        </div>
      ) : specs.length === 0 ? (
        <p className="text-ui text-slate-400">
          {t("No specifications linked yet.", "Zatiaľ nie sú pripojené žiadne špecifikácie.", "Még nincs csatolt specifikáció.")}
        </p>
      ) : (
        <div className="space-y-2">
          {specs.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 transition hover:border-indigo-200 hover:bg-indigo-50/20"
            >
              <button
                type="button"
                onClick={() => setReadingId(s.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-caption font-semibold text-indigo-700">
                  {s.code}
                </span>
                <span className="truncate text-ui font-medium text-slate-800">{s.title}</span>
                <span className="shrink-0 text-caption text-slate-400">v{s.current_version}</span>
                {s.has_update && (
                  <span
                    data-testid="spec-updated-badge"
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-micro font-semibold text-amber-800 ring-1 ring-amber-300"
                  >
                    <span className="size-1.5 animate-pulse rounded-full bg-amber-500" />
                    {t("Spec updated", "Špecifikácia upravená", "Specifikáció frissítve")}
                  </span>
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setReadingId(s.id)}
                  className="grid size-7 place-items-center rounded-md text-slate-500 hover:bg-white hover:text-indigo-700"
                  title={t("Read specification", "Otvoriť špecifikáciu", "Specifikáció olvasása")}
                >
                  <ExternalLink className="size-3.5" />
                </button>
                <a
                  href={devSpecDownloadUrl(s.id, "pdf")}
                  className="grid size-7 place-items-center rounded-md text-slate-500 hover:bg-white hover:text-indigo-700"
                  title={t("Export PDF", "Export PDF", "PDF export")}
                >
                  <Download className="size-3.5" />
                </a>
                {canManage && (
                  <button
                    type="button"
                    disabled={busyId === s.id}
                    onClick={() => void handleDetach(s.id)}
                    className="grid size-7 place-items-center rounded-md text-slate-400 hover:bg-white hover:text-rose-600"
                    title={t("Unlink", "Odpojiť", "Leválasztás")}
                  >
                    <Unlink className="size-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {readingId && (
        <DevSpecReaderModal
          specId={readingId}
          systemLanguage={systemLanguage}
          onClose={() => setReadingId(null)}
          onRead={handleMarkedRead}
        />
      )}
    </div>
  );
};
