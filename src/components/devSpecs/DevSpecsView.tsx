import React, { useCallback, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Archive,
  ArrowLeft,
  Download,
  Eye,
  FileCode2,
  FilePlus2,
  FileText,
  History,
  Link2,
  Loader2,
  Paperclip,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
} from "lucide-react";
import type { Lead } from "../../types";
import type { Language } from "../../utils/translations";
import type { ModuleAccess } from "../../utils/permissions";
import { formatBytes } from "../../utils/formatBytes";
import {
  createDevSpec,
  deleteDevSpec,
  deleteDevSpecAttachment,
  devSpecAttachmentUrl,
  devSpecDownloadUrl,
  getDevSpec,
  getDevSpecTemplate,
  getDevSpecVersions,
  linkDevSpec,
  listDevSpecs,
  searchDevSpecEntities,
  unlinkDevSpec,
  updateDevSpec,
  uploadDevSpecAttachment,
  type DevSpec,
  type DevSpecEntityType,
  type DevSpecSearchEntity,
  type DevSpecStatus,
  type DevSpecSummary,
  type DevSpecVersion,
} from "../../utils/devSpecsApi";

interface DevSpecsViewProps {
  leads: Lead[];
  systemLanguage: Language;
  access: ModuleAccess;
  initialSpecId?: string | null;
}

/** Simple line-by-line diff between previous and current specification text. */
function computeLineDiff(beforeText: string, afterText: string): Array<{ type: "same" | "add" | "del"; text: string }> {
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);
  const max = Math.max(a.length, b.length);
  const out: Array<{ type: "same" | "add" | "del"; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || !a.slice(i, i + 4).includes(b[j]))) {
      out.push({ type: "add", text: b[j] });
      j++;
    } else if (i < a.length) {
      out.push({ type: "del", text: a[i] });
      i++;
    } else {
      break;
    }
    if (out.length > max * 2 + 200) break;
  }
  return out;
}

export const DevSpecsView: React.FC<DevSpecsViewProps> = ({
  leads,
  systemLanguage,
  access,
  initialSpecId = null,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const canEdit = access.edit;
  const canDelete = access.delete;

  const [items, setItems] = useState<DevSpecSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [clientFilter, setClientFilter] = useState<string>("");
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [editing, setEditing] = useState<DevSpec | null>(null);
  const [creating, setCreating] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<"editor" | "history" | "links">("editor");
  const [editorMode, setEditorMode] = useState<"split" | "write" | "preview">("split");

  // Form fields
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [clientId, setClientId] = useState<string>("");
  const [status, setStatus] = useState<DevSpecStatus>("active");
  const [changeNote, setChangeNote] = useState("");
  const [saving, setSaving] = useState(false);

  // History & diff
  const [versions, setVersions] = useState<DevSpecVersion[]>([]);
  const [diffIdx, setDiffIdx] = useState<number>(0);

  // Link search
  const [linkType, setLinkType] = useState<DevSpecEntityType>("task");
  const [linkQuery, setLinkQuery] = useState("");
  const [linkResults, setLinkResults] = useState<DevSpecSearchEntity[]>([]);
  const [uploading, setUploading] = useState(false);

  const flash = (kind: "ok" | "err", text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 4000);
  };

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await listDevSpecs({
        status: statusFilter || undefined,
        client_id: clientFilter || undefined,
        search: search.trim() || undefined,
      });
      setItems(res.items || []);
    } catch (e: any) {
      flash("err", e?.message || "Failed to load specifications");
    } finally {
      setLoadingList(false);
    }
  }, [statusFilter, clientFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadList(), 150);
    return () => window.clearTimeout(timer);
  }, [loadList]);

  const openSpec = useCallback(async (id: string) => {
    try {
      const [specRes, verRes] = await Promise.all([
        getDevSpec(id),
        getDevSpecVersions(id).catch(() => ({ versions: [] as DevSpecVersion[] })),
      ]);
      const s = specRes.spec;
      setCreating(false);
      setEditing(s);
      setTitle(s.title);
      setContent(s.content || "");
      setClientId(s.client_id || "");
      setStatus(s.status);
      setChangeNote("");
      setVersions(verRes.versions || []);
      setDiffIdx(0);
      setActiveSubTab("editor");
    } catch (e: any) {
      flash("err", e?.message || "Failed to open specification");
    }
  }, []);

  useEffect(() => {
    if (initialSpecId) {
      void openSpec(initialSpecId);
    }
  }, [initialSpecId, openSpec]);

  const startCreate = () => {
    setEditing(null);
    setCreating(true);
    setTitle("");
    setContent(getDevSpecTemplate(systemLanguage));
    setClientId("");
    setStatus("active");
    setChangeNote("");
    setVersions([]);
    setActiveSubTab("editor");
  };

  const handleSave = async () => {
    if (!title.trim()) {
      flash("err", t("Title is required", "Názov je povinný", "A cím megadása kötelező"));
      return;
    }
    setSaving(true);
    try {
      if (creating) {
        const res = await createDevSpec({
          title: title.trim(),
          content,
          client_id: clientId || null,
          status,
          change_note: changeNote.trim() || undefined,
        });
        flash("ok", `${res.spec.code} ${t("created", "vytvorená", "létrehozva")}`);
        await loadList();
        await openSpec(res.spec.id);
      } else if (editing) {
        const res = await updateDevSpec(editing.id, {
          title: title.trim(),
          content,
          client_id: clientId || null,
          status,
          change_note: changeNote.trim() || undefined,
        });
        flash("ok", `${res.spec.code} · v${res.spec.current_version} ${t("saved", "uložená", "mentve")}`);
        await loadList();
        await openSpec(res.spec.id);
      }
    } catch (e: any) {
      flash("err", e?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!editing) return;
    try {
      await deleteDevSpec(editing.id, false);
      flash("ok", t("Specification archived", "Špecifikácia archivovaná", "Specifikáció archiválva"));
      await loadList();
      await openSpec(editing.id);
    } catch (e: any) {
      flash("err", e?.message || "Archive failed");
    }
  };

  const handleHardDelete = async () => {
    if (!editing) return;
    const confirmed = window.confirm(
      t(
        `Permanently delete ${editing.code}? This moves it to the recycle bin for 30 days.`,
        `Natrvalo zmazať ${editing.code}? Záznam bude 30 dní v koši.`,
        `Véglegesen törli a(z) ${editing.code} elemet? 30 napig a lomtárban marad.`,
      ),
    );
    if (!confirmed) return;
    try {
      await deleteDevSpec(editing.id, true);
      flash("ok", t("Specification deleted", "Špecifikácia zmazaná", "Specifikáció törölve"));
      setEditing(null);
      setCreating(false);
      await loadList();
    } catch (e: any) {
      flash("err", e?.message || "Delete failed");
    }
  };

  const handleUpload = async (file: File | null) => {
    if (!file || !editing) return;
    setUploading(true);
    try {
      await uploadDevSpecAttachment(editing.id, file);
      await openSpec(editing.id);
      flash("ok", t("Attachment uploaded", "Príloha nahraná", "Melléklet feltöltve"));
    } catch (e: any) {
      flash("err", e?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (!editing) return;
    try {
      await deleteDevSpecAttachment(attId);
      await openSpec(editing.id);
    } catch (e: any) {
      flash("err", e?.message || "Failed to remove attachment");
    }
  };

  useEffect(() => {
    if (!editing || activeSubTab !== "links" || !canEdit) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      searchDevSpecEntities(linkType, linkQuery)
        .then((res) => {
          if (alive) setLinkResults(res.items || []);
        })
        .catch(() => {
          if (alive) setLinkResults([]);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [editing, activeSubTab, linkType, linkQuery, canEdit]);

  const handleAddLink = async (entityId: string) => {
    if (!editing) return;
    try {
      await linkDevSpec(editing.id, linkType, entityId);
      await openSpec(editing.id);
      await loadList();
    } catch (e: any) {
      flash("err", e?.message || "Link failed");
    }
  };

  const handleUnlink = async (entityType: DevSpecEntityType, entityId: string) => {
    if (!editing) return;
    try {
      await unlinkDevSpec(editing.id, entityType, entityId);
      await openSpec(editing.id);
      await loadList();
    } catch (e: any) {
      flash("err", e?.message || "Unlink failed");
    }
  };

  const clientOptions = useMemo(
    () =>
      [...leads]
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 300),
    [leads],
  );

  const linkCount = editing?.links?.length ?? 0;

  if (creating || editing) {
    const selectedVer = versions[diffIdx];
    const prevVer = versions[diffIdx + 1];
    const diffLines = selectedVer && prevVer ? computeLineDiff(prevVer.content, selectedVer.content) : [];

    return (
      <div className="space-y-4">
        {notice && (
          <div
            className={`rounded-xl border px-4 py-2.5 text-body font-medium ${
              notice.kind === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setCreating(false);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-body font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="size-4" />
              {t("Back", "Späť", "Vissza")}
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-ui font-semibold text-indigo-700 ring-1 ring-indigo-200">
                  <FileCode2 className="size-3.5" />
                  {editing ? editing.code : t("New spec", "Nová špecifikácia", "Új specifikáció")}
                </span>
                {editing && (
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-ui font-medium text-slate-600">
                    v{editing.current_version}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editing && (
              <>
                <a
                  href={devSpecDownloadUrl(editing.id, "md")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-ui font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="size-3.5" />
                  .md
                </a>
                <a
                  href={devSpecDownloadUrl(editing.id, "pdf")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-ui font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Download className="size-3.5" />
                  .pdf
                </a>
                {canEdit && editing.status !== "archived" && (
                  <button
                    type="button"
                    onClick={() => void handleArchive()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 text-ui font-medium text-amber-800 hover:bg-amber-100"
                  >
                    <Archive className="size-3.5" />
                    {t("Archive", "Archivovať", "Archiválás")}
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    disabled={linkCount > 0}
                    onClick={() => void handleHardDelete()}
                    title={
                      linkCount > 0
                        ? t(
                            `Unlink ${linkCount} item(s) before deleting`,
                            `Najprv odpojte ${linkCount} väzieb`,
                            `Törlés előtt válasszon le ${linkCount} kapcsolatot`,
                          )
                        : t("Delete permanently", "Trvalo zmazať", "Végleges törlés")
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-ui font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Trash2 className="size-3.5" />
                    {t("Delete", "Zmazať", "Törlés")}
                  </button>
                )}
              </>
            )}
            {canEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-body font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                {t("Save", "Uložiť", "Mentés")}
              </button>
            )}
          </div>
        </div>

        {/* Sub-tabs */}
        {editing && (
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
            {(
              [
                ["editor", t("Editor", "Editor", "Szerkesztő"), FileCode2],
                ["history", `${t("Version history", "História verzií", "Verzióelőzmények")} (${versions.length})`, History],
                ["links", `${t("Linked items", "Prepojené položky", "Kapcsolt elemek")} (${linkCount})`, Link2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-ui font-semibold transition ${
                  activeSubTab === id ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
        )}

        {activeSubTab === "editor" && (
          <div className="grid gap-4 lg:grid-cols-4">
            <div className="space-y-4 lg:col-span-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-ui font-semibold text-slate-600">
                      {t("Specification title", "Názov špecifikácie", "Specifikáció címe")}
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={t("e.g. Payment gateway webhook integration", "napr. Integrácia platobnej brány", "pl. Fizetési átjáró webhook integráció")}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-body font-medium outline-none focus:border-indigo-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-ui font-semibold text-slate-600">
                      {t("Status", "Stav", "Állapot")}
                    </label>
                    <select
                      disabled={!canEdit}
                      value={status}
                      onChange={(e) => setStatus(e.target.value as DevSpecStatus)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-body outline-none focus:border-indigo-400"
                    >
                      <option value="draft">{t("Draft", "Koncept", "Vázlat")}</option>
                      <option value="active">{t("Active", "Aktívna", "Aktív")}</option>
                      <option value="archived">{t("Archived", "Archivovaná", "Archivált")}</option>
                    </select>
                  </div>
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-ui font-semibold text-slate-600">
                      {t("Client (optional)", "Klient (voliteľné)", "Ügyfél (opcionális)")}
                    </label>
                    <select
                      disabled={!canEdit}
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-body outline-none focus:border-indigo-400"
                    >
                      <option value="">{t("— None —", "— Žiadny —", "— Nincs —")}</option>
                      {clientOptions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-ui font-semibold text-slate-600">
                      {t("Change note (saved with new version)", "Poznámka k zmene (pre novú verziu)", "Változásjegyzet (új verzióhoz)")}
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={changeNote}
                      onChange={(e) => setChangeNote(e.target.value)}
                      placeholder={t("What changed in this revision?", "Čo sa v tejto verzii zmenilo?", "Mi változott ebben a verzióban?")}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-body outline-none focus:border-indigo-400"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                  <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 text-ui font-medium">
                    {(["split", "write", "preview"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setEditorMode(m)}
                        className={`rounded-md px-2.5 py-1 capitalize ${
                          editorMode === m ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                        }`}
                      >
                        {m === "split" ? t("Split", "Vedľa seba", "Osztott") : m === "write" ? t("Markdown", "Markdown", "Markdown") : t("Preview", "Náhľad", "Előnézet")}
                      </button>
                    ))}
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        setContent((prev) =>
                          prev.trim() ? `${prev.trim()}\n\n${getDevSpecTemplate(systemLanguage)}` : getDevSpecTemplate(systemLanguage),
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-ui font-medium text-indigo-700 hover:bg-indigo-100"
                    >
                      <Sparkles className="size-3.5" />
                      {t("Insert template", "Vložiť šablónu", "Sablon beszúrása")}
                    </button>
                  )}
                </div>
                <div className={`grid min-h-96 ${editorMode === "split" ? "md:grid-cols-2" : "grid-cols-1"}`}>
                  {editorMode !== "preview" && (
                    <textarea
                      disabled={!canEdit}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      spellCheck={false}
                      className="min-h-96 w-full resize-y border-0 bg-white p-4 font-mono text-ui leading-relaxed text-slate-800 outline-none md:border-r md:border-slate-200"
                      placeholder="# Specification..."
                    />
                  )}
                  {editorMode !== "write" && (
                    <div className="prose prose-sm prose-slate max-w-none overflow-y-auto bg-slate-50/40 p-4 prose-pre:bg-slate-900 prose-pre:text-slate-100">
                      <ReactMarkdown>{content || "*Preview...*"}</ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right sidebar: Attachments */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="mb-3 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-ui font-semibold uppercase tracking-wide text-slate-600">
                    <Paperclip className="size-3.5" />
                    {t("Attachments", "Prílohy", "Mellékletek")}
                  </span>
                  {editing && canEdit && (
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-ui font-medium text-indigo-700 hover:bg-indigo-100">
                      {uploading ? <Loader2 className="size-3 animate-spin" /> : <Upload className="size-3" />}
                      {t("Upload", "Nahrať", "Feltöltés")}
                      <input
                        type="file"
                        className="hidden"
                        disabled={uploading}
                        onChange={(e) => {
                          void handleUpload(e.target.files?.[0] ?? null);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                </div>
                {!editing ? (
                  <p className="text-ui text-slate-400">
                    {t("Save the specification first to attach files.", "Najprv uložte špecifikáciu, potom môžete pridať prílohy.", "Először mentse a specifikációt a mellékletek feltöltéséhez.")}
                  </p>
                ) : !editing.attachments || editing.attachments.length === 0 ? (
                  <p className="text-ui text-slate-400">
                    {t("No attachments yet.", "Zatiaľ žiadne prílohy.", "Még nincs melléklet.")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {editing.attachments.map((att) => (
                      <div key={att.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-ui">
                        <a href={devSpecAttachmentUrl(att.id)} className="min-w-0 flex-1 truncate font-medium text-slate-700 hover:text-indigo-700">
                          {att.file_name}
                          <span className="ml-1.5 text-micro font-normal text-slate-400">
                            {formatBytes(att.file_size)}
                          </span>
                        </a>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteAttachment(att.id)}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeSubTab === "history" && editing && (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
              {versions.map((v, idx) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setDiffIdx(idx)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    diffIdx === idx
                      ? "border-indigo-300 bg-indigo-50/60"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between text-ui font-semibold text-slate-900">
                    <span>v{v.version}</span>
                    <span className="text-caption font-normal text-slate-500">{v.created_at.slice(0, 16)}</span>
                  </div>
                  <div className="mt-1 text-ui text-slate-600">{v.change_note || t("No change note", "Bez poznámky", "Nincs megjegyzés")}</div>
                  <div className="mt-0.5 text-caption text-slate-400">{v.changed_by}</div>
                </button>
              ))}
            </div>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-2">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-ui font-semibold text-slate-700">
                <span>
                  {selectedVer && prevVer
                    ? `v${prevVer.version} → v${selectedVer.version}`
                    : selectedVer
                      ? `v${selectedVer.version} (${t("initial", "úvodná", "kezdeti")})`
                      : ""}
                </span>
                {selectedVer && (
                  <a
                    href={devSpecDownloadUrl(editing.id, "pdf", selectedVer.version)}
                    className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-caption font-semibold text-indigo-700"
                  >
                    <Download className="size-3" /> PDF v{selectedVer.version}
                  </a>
                )}
              </div>
              <div className="max-h-96 overflow-auto p-4 font-mono text-ui">
                {prevVer ? (
                  diffLines.map((line, i) => (
                    <div
                      key={i}
                      className={`whitespace-pre-wrap px-2 py-0.5 ${
                        line.type === "add"
                          ? "bg-emerald-50 text-emerald-900"
                          : line.type === "del"
                            ? "bg-rose-50 text-rose-900 line-through"
                            : "text-slate-600"
                      }`}
                    >
                      {line.type === "add" ? "+ " : line.type === "del" ? "- " : "  "}
                      {line.text}
                    </div>
                  ))
                ) : (
                  <pre className="whitespace-pre-wrap text-slate-700">{selectedVer?.content || ""}</pre>
                )}
              </div>
            </div>
          </div>
        )}

        {activeSubTab === "links" && editing && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-ui font-semibold uppercase tracking-wide text-slate-500">
                {t("Currently linked", "Aktuálne prepojené", "Jelenleg kapcsolva")} ({linkCount})
              </h3>
              {!editing.links || editing.links.length === 0 ? (
                <p className="text-ui text-slate-400">
                  {t("Not linked to any project, ticket, or task yet.", "Zatiaľ neprepojená so žiadnym projektom, tiketom ani úlohou.", "Még nincs projekthez, jegyhez vagy feladathoz kapcsolva.")}
                </p>
              ) : (
                <div className="space-y-2">
                  {editing.links.map((lk) => (
                    <div key={lk.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-ui">
                      <a
                        href={`#${lk.entity_type}-${encodeURIComponent(lk.entity_id)}`}
                        className="flex min-w-0 flex-1 items-center gap-2 font-medium text-slate-800 hover:text-indigo-700"
                      >
                        <span className="rounded bg-white px-1.5 py-0.5 text-micro font-semibold uppercase text-slate-500 ring-1 ring-slate-200">
                          {lk.entity_type}
                        </span>
                        <span className="truncate">{lk.entity_title || lk.entity_id}</span>
                      </a>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void handleUnlink(lk.entity_type, lk.entity_id)}
                          className="text-slate-400 hover:text-rose-600"
                          title={t("Unlink", "Odpojiť", "Leválasztás")}
                        >
                          <Unlink className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canEdit && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="mb-3 text-ui font-semibold uppercase tracking-wide text-slate-500">
                  {t("Attach to item", "Pripojiť k položke", "Kapcsolás elemhez")}
                </h3>
                <div className="mb-3 flex gap-2">
                  <select
                    value={linkType}
                    onChange={(e) => setLinkType(e.target.value as DevSpecEntityType)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui font-medium outline-none"
                  >
                    <option value="project">{t("Project", "Projekt", "Projekt")}</option>
                    <option value="ticket">{t("Ticket", "Tiket", "Jegy")}</option>
                    <option value="task">{t("Task", "Úloha", "Feladat")}</option>
                  </select>
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={linkQuery}
                      onChange={(e) => setLinkQuery(e.target.value)}
                      placeholder={t("Search by name…", "Hľadať podľa názvu…", "Keresés név alapján…")}
                      className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2.5 text-ui outline-none focus:border-indigo-400"
                    />
                  </div>
                </div>
                <div className="max-h-72 space-y-1.5 overflow-y-auto">
                  {linkResults.map((er) => {
                    const already = editing.links?.some((l) => l.entity_type === linkType && l.entity_id === er.id);
                    return (
                      <div key={er.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-ui">
                        <span className="truncate text-slate-800">{er.title}</span>
                        <button
                          type="button"
                          disabled={already}
                          onClick={() => void handleAddLink(er.id)}
                          className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                        >
                          {already ? t("Linked", "Prepojené", "Kapcsolva") : t("Link", "Pripojiť", "Kapcsolás")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="dev-specs-view">
      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-body font-medium ${
            notice.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search code, title, or content…", "Hľadať kód, názov alebo obsah…", "Kód, cím vagy tartalom keresése…")}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-body outline-none focus:border-indigo-400"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-body outline-none"
          >
            <option value="">{t("All statuses", "Všetky stavy", "Minden állapot")}</option>
            <option value="active">{t("Active", "Aktívne", "Aktív")}</option>
            <option value="draft">{t("Draft", "Koncept", "Vázlat")}</option>
            <option value="archived">{t("Archived", "Archivované", "Archivált")}</option>
          </select>
          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-body outline-none"
          >
            <option value="">{t("All clients", "Všetci klienti", "Minden ügyfél")}</option>
            {clientOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={startCreate}
            data-testid="new-dev-spec-button"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-body font-semibold text-white shadow-xs hover:bg-indigo-700"
          >
            <Plus className="size-4" />
            {t("New specification", "Nová špecifikácia", "Új specifikáció")}
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        {loadingList ? (
          <div className="flex items-center justify-center gap-2 py-16 text-body text-slate-500">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading specifications…", "Načítavam špecifikácie…", "Specifikációk betöltése…")}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <FilePlus2 className="size-10 text-slate-300" />
            <p className="text-body font-semibold text-slate-700">
              {t("No developer specifications yet", "Zatiaľ žiadne vývojárske špecifikácie", "Még nincs fejlesztői specifikáció")}
            </p>
            {canEdit && (
              <button
                type="button"
                onClick={startCreate}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-ui font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                <Plus className="size-3.5" />
                {t("Create first specification", "Vytvoriť prvú špecifikáciu", "Első specifikáció létrehozása")}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body">
              <thead className="border-b border-slate-200 bg-slate-50 text-ui font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">{t("Code", "Kód", "Kód")}</th>
                  <th className="px-4 py-3">{t("Title", "Názov", "Cím")}</th>
                  <th className="px-4 py-3">{t("Client", "Klient", "Ügyfél")}</th>
                  <th className="px-4 py-3">{t("Ver.", "Ver.", "Ver.")}</th>
                  <th className="px-4 py-3">{t("Links", "Väzby", "Kapcsolatok")}</th>
                  <th className="px-4 py-3">{t("Status", "Stav", "Állapot")}</th>
                  <th className="px-4 py-3">{t("Updated", "Aktualizované", "Frissítve")}</th>
                  <th className="px-4 py-3 text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-ui font-semibold text-indigo-700">{item.code}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void openSpec(item.id)}
                        className="font-medium text-slate-900 hover:text-indigo-700"
                      >
                        {item.title}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-ui text-slate-600">{item.client_name || "—"}</td>
                    <td className="px-4 py-3 text-ui font-medium text-slate-700">v{item.current_version}</td>
                    <td className="px-4 py-3 text-ui text-slate-600 tabular-nums">
                      {item.link_counts
                        ? `${item.link_counts.projects}P · ${item.link_counts.tickets}T · ${item.link_counts.tasks}✓`
                        : "0"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-md px-2 py-0.5 text-caption font-semibold uppercase ${
                          item.status === "active"
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : item.status === "archived"
                              ? "bg-slate-100 text-slate-500"
                              : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ui text-slate-500 tabular-nums">
                      {(item.updated_at || "").slice(0, 16)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openSpec(item.id)}
                          className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                          title={t("Open", "Otvoriť", "Megnyitás")}
                        >
                          <Eye className="size-4" />
                        </button>
                        <a
                          href={devSpecDownloadUrl(item.id, "pdf")}
                          className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                          title="PDF"
                        >
                          <Download className="size-4" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
