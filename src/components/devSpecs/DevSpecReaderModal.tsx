import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import { Download, FileCode2, FileText, History, Loader2, Paperclip, X } from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  devSpecAttachmentUrl,
  devSpecDownloadUrl,
  getDevSpec,
  getDevSpecVersions,
  markDevSpecRead,
  type DevSpec,
  type DevSpecVersion,
} from "../../utils/devSpecsApi";
import { formatBytes } from "../../utils/formatBytes";

interface DevSpecReaderModalProps {
  specId: string;
  systemLanguage: Language;
  onClose: () => void;
  onRead?: (specId: string, version: number) => void;
}

export const DevSpecReaderModal: React.FC<DevSpecReaderModalProps> = ({
  specId,
  systemLanguage,
  onClose,
  onRead,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [spec, setSpec] = useState<DevSpec | null>(null);
  const [versions, setVersions] = useState<DevSpecVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([
      getDevSpec(specId, selectedVersion),
      getDevSpecVersions(specId).catch(() => ({ versions: [] as DevSpecVersion[] })),
    ])
      .then(([specRes, verRes]) => {
        if (!alive) return;
        setSpec(specRes.spec);
        setVersions(verRes.versions || []);
        if (!selectedVersion && specRes.spec.current_version) {
          markDevSpecRead(specId, specRes.spec.current_version)
            .then(() => {
              onRead?.(specId, specRes.spec.current_version);
            })
            .catch(() => {});
        }
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message || t("Failed to load specification", "Nepodarilo sa načítať špecifikáciu", "A specifikáció betöltése sikertelen"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [specId, selectedVersion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const activeVer = spec?.viewed_version ?? spec?.current_version ?? 1;

  return createPortal(
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-ui font-semibold text-indigo-700">
                <FileCode2 className="size-3.5" />
                {spec?.code ?? "SPEC"}
              </span>
              {spec && (
                <span className="rounded-md bg-slate-200/70 px-2 py-0.5 text-ui font-medium text-slate-700">
                  v{activeVer}
                </span>
              )}
              {spec?.status && (
                <span
                  className={`rounded-md px-2 py-0.5 text-ui font-medium uppercase tracking-wide ${
                    spec.status === "active"
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      : spec.status === "archived"
                        ? "bg-slate-100 text-slate-500 ring-1 ring-slate-200"
                        : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                  }`}
                >
                  {spec.status}
                </span>
              )}
              {spec?.client_name && (
                <span className="rounded-md bg-white px-2 py-0.5 text-ui text-slate-600 ring-1 ring-slate-200">
                  {spec.client_name}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 truncate text-title font-bold text-slate-900">
              {spec?.title ?? t("Loading specification…", "Načítavam špecifikáciu…", "Specifikáció betöltése…")}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {versions.length > 1 && (
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-ui text-slate-600">
                <History className="size-3.5" />
                <select
                  className="bg-transparent font-medium text-slate-800 outline-none"
                  value={selectedVersion ?? spec?.current_version ?? 1}
                  onChange={(e) => setSelectedVersion(Number(e.target.value))}
                >
                  {versions.map((v) => (
                    <option key={v.id} value={v.version}>
                      v{v.version}
                      {v.version === spec?.current_version ? ` (${t("latest", "aktuálna", "legújabb")})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {spec && (
              <>
                <a
                  href={devSpecDownloadUrl(spec.id, "md", activeVer)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-ui font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="size-3.5" />
                  .md
                </a>
                <a
                  href={devSpecDownloadUrl(spec.id, "pdf", activeVer)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-ui font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Download className="size-3.5" />
                  .pdf
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close", "Zavrieť", "Bezárás")}
              className="grid size-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-body text-slate-500">
              <Loader2 className="size-4 animate-spin" />
              {t("Loading…", "Načítavam…", "Betöltés…")}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-body text-rose-700">
              {error}
            </div>
          ) : spec ? (
            <div className="space-y-6">
              <article className="prose prose-sm prose-slate max-w-none prose-headings:font-semibold prose-pre:bg-slate-900 prose-pre:text-slate-100">
                <ReactMarkdown>{spec.content || ""}</ReactMarkdown>
              </article>

              {spec.attachments && spec.attachments.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="mb-2.5 flex items-center gap-1.5 text-ui font-semibold uppercase tracking-wide text-slate-500">
                    <Paperclip className="size-3.5" />
                    {t("Attachments", "Prílohy", "Mellékletek")} ({spec.attachments.length})
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {spec.attachments.map((att) => (
                      <a
                        key={att.id}
                        href={devSpecAttachmentUrl(att.id)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-ui text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/30"
                      >
                        <span className="truncate font-medium">{att.file_name}</span>
                        <span className="shrink-0 tabular-nums text-slate-400">
                          {formatBytes(att.file_size)}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};
