import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Copy,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  ListChecks,
  Loader2,
  Paperclip,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Project, TaskAcceptanceCriterion, TaskFile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { DevSpecSummary } from "../../../utils/devSpecsApi";
import { listDevSpecsForEntity } from "../../../utils/devSpecsApi";
import { liveCriteria } from "../../../utils/acceptanceCriteria";
import { projectDisplayName } from "../../../utils/projects";
import {
  copyFileToTask,
  deleteTaskFile,
  fetchTaskFiles,
  formatFileSize,
  isBlockedUploadExtension,
  MAX_TASK_FILE_BYTES,
  uploadTaskFile,
  type TaskFileCopySource,
} from "../../../utils/taskFilesApi";
import { TaskAcceptanceCriteriaSection } from "../TaskAcceptanceCriteriaSection";

export interface WorkspaceFileOption {
  id: string;
  fileName: string;
  fileSize?: string;
  filePath: string;
  projectId?: string | null;
  projectName?: string;
  clientName?: string;
  sourceLabel: string;
}

export interface StagedTaskUpload {
  localId: string;
  file: File;
}

export interface StagedTaskCopy {
  localId: string;
  source: TaskFileCopySource;
}

interface TaskSpecsAndCriteriaBoxProps {
  nodeId: string;
  relatedProjectId?: string | null;
  selectedSpecIds: string[];
  acceptanceCriteria: TaskAcceptanceCriterion[];
  canManageSpecs: boolean;
  availableSpecs: DevSpecSummary[];
  projects: Project[];
  workspaceFiles: WorkspaceFileOption[];
  stagedUploads: StagedTaskUpload[];
  stagedCopies: StagedTaskCopy[];
  fileRefreshTick: number;
  systemLanguage: Language;
  onChangeSpecIds: (next: string[]) => void;
  onChangeCriteria: (next: TaskAcceptanceCriterion[]) => void;
  onStageUpload: (nodeId: string, file: File) => void;
  onRemoveStagedUpload: (nodeId: string, localId: string) => void;
  onStageCopySource: (nodeId: string, source: TaskFileCopySource) => void;
  onRemoveStagedCopy: (nodeId: string, localId: string) => void;
}

const makeCriterionId = () =>
  `ac-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const TaskSpecsAndCriteriaBox: React.FC<TaskSpecsAndCriteriaBoxProps> = ({
  nodeId,
  relatedProjectId,
  selectedSpecIds,
  acceptanceCriteria,
  canManageSpecs,
  availableSpecs,
  projects,
  workspaceFiles,
  stagedUploads,
  stagedCopies,
  fileRefreshTick,
  systemLanguage,
  onChangeSpecIds,
  onChangeCriteria,
  onStageUpload,
  onRemoveStagedUpload,
  onStageCopySource,
  onRemoveStagedCopy,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const isSaved = Boolean(nodeId && !nodeId.startsWith("tmp-"));
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [panel, setPanel] = useState<null | "select" | "project">(null);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [selectTab, setSelectTab] = useState<"files" | "specs">("files");
  const [search, setSearch] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Saved task files
  const [savedFiles, setSavedFiles] = useState<TaskFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  // Copy-from-project state
  const [chosenProjectId, setChosenProjectId] = useState(relatedProjectId || projects[0]?.id || "");
  const [projectSpecs, setProjectSpecs] = useState<DevSpecSummary[]>([]);
  const [loadingProjectSpecs, setLoadingProjectSpecs] = useState(false);
  const [checkedCritIds, setCheckedCritIds] = useState<Set<string>>(() => new Set());
  const [checkedFileIds, setCheckedFileIds] = useState<Set<string>>(() => new Set());
  const [checkedSpecIds, setCheckedSpecIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (relatedProjectId) setChosenProjectId(relatedProjectId);
  }, [relatedProjectId]);

  const loadFiles = useCallback(async () => {
    if (!isSaved) {
      setSavedFiles([]);
      return;
    }
    setLoadingFiles(true);
    try {
      const res = await fetchTaskFiles(nodeId);
      setSavedFiles(res.files || []);
    } catch {
      setSavedFiles([]);
    } finally {
      setLoadingFiles(false);
    }
  }, [isSaved, nodeId]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, fileRefreshTick]);

  // Load project specs when Copy-from-Project panel is open
  useEffect(() => {
    if (panel !== "project" || !chosenProjectId || !canManageSpecs) {
      setProjectSpecs([]);
      return;
    }
    let alive = true;
    setLoadingProjectSpecs(true);
    listDevSpecsForEntity("project", chosenProjectId)
      .then((res) => {
        if (alive) setProjectSpecs(res.items || []);
      })
      .catch(() => {
        if (alive) setProjectSpecs([]);
      })
      .finally(() => {
        if (alive) setLoadingProjectSpecs(false);
      });
    return () => {
      alive = false;
    };
  }, [panel, chosenProjectId, canManageSpecs]);

  // Reset selections when switching project in Copy-from-Project panel
  const chosenProject = useMemo(
    () => projects.find((p) => p.id === chosenProjectId) || null,
    [projects, chosenProjectId],
  );
  const projectCriteria = useMemo(
    () => liveCriteria(chosenProject?.acceptanceCriteria),
    [chosenProject],
  );
  const projectFiles = useMemo(
    () => workspaceFiles.filter((f) => f.projectId && f.projectId === chosenProjectId),
    [workspaceFiles, chosenProjectId],
  );

  useEffect(() => {
    if (panel !== "project") return;
    setCheckedCritIds(new Set(projectCriteria.map((c) => c.id)));
    setCheckedFileIds(new Set(projectFiles.map((f) => f.id)));
  }, [panel, chosenProjectId, projectCriteria.length, projectFiles.length]);

  useEffect(() => {
    if (panel !== "project") return;
    setCheckedSpecIds(new Set(projectSpecs.map((s) => s.id)));
  }, [panel, projectSpecs]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3200);
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError(null);
    for (const file of incoming) {
      if (isBlockedUploadExtension(file.name)) {
        setError(t(`Blocked file type: ${file.name}`, `Nepovolený typ súboru: ${file.name}`, `Tiltott fájltípus: ${file.name}`));
        continue;
      }
      if (file.size <= 0 || file.size > MAX_TASK_FILE_BYTES) {
        setError(t("File size must be between 1 byte and 25 MB.", "Veľkosť súboru musí byť do 25 MB.", "A fájl mérete legfeljebb 25 MB lehet."));
        continue;
      }
      if (isSaved) {
        setBusy(true);
        try {
          const res = await uploadTaskFile(nodeId, file);
          setSavedFiles((prev) => [res.file, ...prev.filter((f) => f.id !== res.file.id)]);
          showNotice(t(`Uploaded ${file.name}`, `Nahrané: ${file.name}`, `Feltöltve: ${file.name}`));
        } catch (err) {
          setError(err instanceof Error ? err.message : t("Upload failed.", "Nahrávanie zlyhalo.", "Feltöltés sikertelen."));
        } finally {
          setBusy(false);
        }
      } else {
        onStageUpload(nodeId, file);
        showNotice(t(`Staged ${file.name} (uploads on save)`, `Pripravené: ${file.name} (nahrá sa pri uložení)`, `Előkészítve: ${file.name} (mentéskor töltődik fel)`));
      }
    }
  };

  const attachWorkspaceFile = async (wf: WorkspaceFileOption) => {
    if (!wf.filePath) return;
    const source: TaskFileCopySource = {
      sourceType: "upload",
      filePath: wf.filePath,
      fileName: wf.fileName,
      sourceLabel: wf.sourceLabel,
    };
    if (isSaved) {
      setBusy(true);
      setError(null);
      try {
        const res = await copyFileToTask(nodeId, source);
        setSavedFiles((prev) => [res.file, ...prev.filter((f) => f.id !== res.file.id)]);
        showNotice(t(`Attached ${wf.fileName}`, `Pripojené: ${wf.fileName}`, `Csatolva: ${wf.fileName}`));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Failed to attach file.", "Nepodarilo sa pripojiť súbor.", "A fájl csatolása sikertelen."));
      } finally {
        setBusy(false);
      }
    } else {
      onStageCopySource(nodeId, source);
      showNotice(t(`Queued ${wf.fileName} (attaches on save)`, `Zaradené: ${wf.fileName}`, `Sorba téve: ${wf.fileName}`));
    }
  };

  const handleDeleteSavedFile = async (fileId: string) => {
    if (!isSaved) return;
    setBusy(true);
    try {
      await deleteTaskFile(nodeId, fileId);
      setSavedFiles((prev) => prev.filter((f) => f.id !== fileId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Delete failed.", "Zmazanie zlyhalo.", "Törlés sikertelen."));
    } finally {
      setBusy(false);
    }
  };

  const toggleSpec = (specId: string) => {
    const next = selectedSpecIds.includes(specId)
      ? selectedSpecIds.filter((id) => id !== specId)
      : [...selectedSpecIds, specId];
    onChangeSpecIds(next);
  };

  const handleCopyFromProject = async () => {
    if (!chosenProject) return;
    let addedCrit = 0;
    let addedSpecs = 0;
    let addedFiles = 0;

    // 1. Copy selected acceptance criteria (dedupe by lowercased title)
    const existingTitles = new Set(acceptanceCriteria.map((c) => c.title.trim().toLowerCase()));
    const nextCriteria = [...acceptanceCriteria];
    for (const c of projectCriteria) {
      if (!checkedCritIds.has(c.id)) continue;
      const key = c.title.trim().toLowerCase();
      if (!key || existingTitles.has(key)) continue;
      existingTitles.add(key);
      nextCriteria.push({ id: makeCriterionId(), title: c.title.trim().slice(0, 300), done: false });
      addedCrit++;
    }
    if (addedCrit > 0) {
      onChangeCriteria(nextCriteria);
      setChecklistOpen(true);
    }

    // 2. Link selected project developer specs
    if (canManageSpecs && checkedSpecIds.size > 0) {
      const merged = Array.from(new Set([...selectedSpecIds, ...Array.from(checkedSpecIds)]));
      addedSpecs = merged.length - selectedSpecIds.length;
      if (addedSpecs > 0) onChangeSpecIds(merged);
    }

    // 3. Attach/stage selected project files
    const selectedFiles = projectFiles.filter((f) => checkedFileIds.has(f.id) && f.filePath);
    if (selectedFiles.length > 0) {
      setBusy(true);
      setError(null);
      try {
        for (const f of selectedFiles) {
          if (isSaved) {
            const res = await copyFileToTask(nodeId, {
              sourceType: "upload",
              filePath: f.filePath,
              fileName: f.fileName,
              sourceLabel: f.sourceLabel,
            });
            setSavedFiles((prev) => [res.file, ...prev.filter((sf) => sf.id !== res.file.id)]);
          } else {
            onStageCopySource(nodeId, {
              sourceType: "upload",
              filePath: f.filePath,
              fileName: f.fileName,
              sourceLabel: f.sourceLabel,
            });
          }
          addedFiles++;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Some files could not be copied.", "Niektoré súbory sa nepodarilo skopírovať.", "Néhány fájlt nem sikerült átmásolni."));
      } finally {
        setBusy(false);
      }
    }

    setPanel(null);
    showNotice(
      t(
        `Copied: ${addedCrit} criteria, ${addedFiles} file(s), ${addedSpecs} spec(s)`,
        `Skopírované: ${addedCrit} kritérií, ${addedFiles} súbor(ov), ${addedSpecs} špec.`,
        `Átmásolva: ${addedCrit} kritérium, ${addedFiles} fájl, ${addedSpecs} spec.`,
      ),
    );
  };

  const filteredWorkspaceFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? workspaceFiles.filter((f) =>
          `${f.fileName} ${f.projectName || ""} ${f.clientName || ""} ${f.sourceLabel}`.toLowerCase().includes(q),
        )
      : workspaceFiles;
    return list.slice(0, 60);
  }, [workspaceFiles, search]);

  const filteredSpecs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? availableSpecs.filter((sp) => `${sp.code} ${sp.title}`.toLowerCase().includes(q))
      : availableSpecs;
  }, [availableSpecs, search]);

  const selectedSpecObjects = useMemo(
    () =>
      selectedSpecIds.map(
        (id) => availableSpecs.find((s) => s.id === id) || { id, code: id, title: id },
      ),
    [selectedSpecIds, availableSpecs],
  );

  const toggleChecked = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const showChecklist = checklistOpen || acceptanceCriteria.length > 0;
  const totalFiles = savedFiles.length + stagedUploads.length + stagedCopies.length;

  return (
    <div
      data-testid="task-specs-criteria-box"
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        if (e.dataTransfer.files?.length) void handleUploadFiles(e.dataTransfer.files);
      }}
      className={`space-y-2.5 rounded-lg border p-3 transition-colors ${
        dragOver ? "border-indigo-400 bg-indigo-50/70" : "border-indigo-100 bg-indigo-50/30"
      }`}
    >
      {/* Header + 4 action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-caption font-bold uppercase text-indigo-700">
          <FileCode2 className="size-3.5" />
          <span>{t("Specs, files & criteria", "Špecifikácie, súbory a kritériá", "Specifikációk, fájlok és kritériumok")}</span>
          {busy && <Loader2 className="size-3 animate-spin text-indigo-600" />}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            data-testid="task-attach-upload-input"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void handleUploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            data-testid="task-attach-upload-btn"
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-caption font-semibold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
          >
            <Upload className="size-3 text-indigo-600" />
            {t("Upload file", "Nahrať súbor", "Fájl feltöltése")}
          </button>

          <button
            type="button"
            data-testid="task-attach-select-btn"
            onClick={() => setPanel((p) => (p === "select" ? null : "select"))}
            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-caption font-semibold transition-colors ${
              panel === "select"
                ? "border-indigo-400 bg-indigo-100 text-indigo-800"
                : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
            }`}
          >
            <FolderOpen className="size-3 text-indigo-600" />
            {t("Select file", "Vybrať súbor", "Fájl kiválasztása")}
          </button>

          <button
            type="button"
            data-testid="task-attach-copy-project-btn"
            onClick={() => setPanel((p) => (p === "project" ? null : "project"))}
            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-caption font-semibold transition-colors ${
              panel === "project"
                ? "border-indigo-400 bg-indigo-100 text-indigo-800"
                : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
            }`}
          >
            <Copy className="size-3 text-indigo-600" />
            {t("Copy from project", "Kopírovať z projektu", "Másolás projektből")}
          </button>

          <button
            type="button"
            data-testid="task-attach-checklist-btn"
            onClick={() => setChecklistOpen(true)}
            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-caption font-semibold transition-colors ${
              showChecklist
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50"
            }`}
          >
            <ListChecks className="size-3 text-emerald-600" />
            {t("Checklist", "Checklist", "Checklist")}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-caption font-medium text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-caption font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Select existing file / dev spec panel */}
      {panel === "select" && (
        <div className="space-y-2 rounded-md border border-indigo-200 bg-white p-2.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectTab("files")}
                className={`cursor-pointer rounded px-2 py-1 text-caption font-semibold ${
                  selectTab === "files" ? "bg-indigo-100 text-indigo-800" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {t("Workspace files", "Súbory", "Fájlok")} ({workspaceFiles.length})
              </button>
              {canManageSpecs && (
                <button
                  type="button"
                  onClick={() => setSelectTab("specs")}
                  className={`cursor-pointer rounded px-2 py-1 text-caption font-semibold ${
                    selectTab === "specs" ? "bg-indigo-100 text-indigo-800" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {t("Developer specs", "Špecifikácie", "Specifikációk")} ({availableSpecs.length})
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="grid size-6 cursor-pointer place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search files or specs…", "Hľadať súbory alebo špecifikácie…", "Fájlok vagy specifikációk keresése…")}
              className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 pl-7 pr-2.5 text-ui focus:border-indigo-400 focus:bg-white focus:outline-none"
            />
          </div>

          {selectTab === "files" ? (
            filteredWorkspaceFiles.length === 0 ? (
              <p className="m-0 py-2 text-center text-caption text-slate-500">
                {t("No matching workspace files.", "Žiadne súbory.", "Nincs találat.")}
              </p>
            ) : (
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {filteredWorkspaceFiles.map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => void attachWorkspaceFile(wf)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50/50 px-2 py-1.5 text-left text-ui hover:border-indigo-300 hover:bg-indigo-50/60"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <FileText className="size-3.5 shrink-0 text-indigo-600" />
                      <span className="truncate font-medium text-slate-800">{wf.fileName}</span>
                    </span>
                    <span className="shrink-0 text-micro text-slate-500">
                      {wf.projectName || wf.clientName || wf.sourceLabel}
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : filteredSpecs.length === 0 ? (
            <p className="m-0 py-2 text-center text-caption text-slate-500">
              {t("No active specs available.", "Žiadne aktívne špecifikácie.", "Nincs aktív specifikáció.")}
            </p>
          ) : (
            <div className="max-h-40 space-y-1 overflow-y-auto">
              {filteredSpecs.map((sp) => (
                <label
                  key={sp.id}
                  className="flex cursor-pointer items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-ui hover:bg-indigo-50/40"
                >
                  <input
                    type="checkbox"
                    checked={selectedSpecIds.includes(sp.id)}
                    onChange={() => toggleSpec(sp.id)}
                  />
                  <span className="shrink-0 font-mono text-caption font-semibold text-indigo-700">
                    {sp.code}
                  </span>
                  <span className="truncate text-slate-800">{sp.title}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Copy from project panel */}
      {panel === "project" && (
        <div className="space-y-2 rounded-md border border-indigo-200 bg-white p-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-800">
              <Briefcase className="size-3.5 text-indigo-600" />
              {t("Copy from project", "Kopírovať z projektu", "Másolás projektből")}
            </span>
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="grid size-6 cursor-pointer place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <select
            value={chosenProjectId}
            onChange={(e) => setChosenProjectId(e.target.value)}
            data-testid="task-copy-project-select"
            className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-ui text-slate-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
          >
            {projects.length === 0 && (
              <option value="">{t("No projects available", "Žiadne projekty", "Nincs projekt")}</option>
            )}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {projectDisplayName(p, [], t("Untitled project", "Projekt bez názvu", "Névtelen projekt"))}
              </option>
            ))}
          </select>

          {chosenProject && (
            <div className="max-h-48 space-y-2 overflow-y-auto pt-1">
              {/* Project acceptance criteria */}
              <div>
                <div className="mb-1 text-micro font-bold uppercase text-slate-500">
                  {t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok")} ({projectCriteria.length})
                </div>
                {projectCriteria.length === 0 ? (
                  <p className="m-0 text-caption text-slate-400">{t("None on this project.", "Žiadne na projekte.", "Nincs a projekten.")}</p>
                ) : (
                  <div className="space-y-1">
                    {projectCriteria.map((c) => (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-caption">
                        <input
                          type="checkbox"
                          checked={checkedCritIds.has(c.id)}
                          onChange={() => toggleChecked(setCheckedCritIds, c.id)}
                        />
                        <span className="truncate text-slate-800">{c.title}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Project files */}
              <div>
                <div className="mb-1 text-micro font-bold uppercase text-slate-500">
                  {t("Project files", "Súbory projektu", "Projekt fájljai")} ({projectFiles.length})
                </div>
                {projectFiles.length === 0 ? (
                  <p className="m-0 text-caption text-slate-400">{t("No files on this project.", "Žiadne súbory na projekte.", "Nincs fájl a projekten.")}</p>
                ) : (
                  <div className="space-y-1">
                    {projectFiles.map((f) => (
                      <label key={f.id} className="flex cursor-pointer items-center gap-2 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-caption">
                        <input
                          type="checkbox"
                          checked={checkedFileIds.has(f.id)}
                          onChange={() => toggleChecked(setCheckedFileIds, f.id)}
                        />
                        <span className="truncate text-slate-800">{f.fileName}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Project specs */}
              {canManageSpecs && (
                <div>
                  <div className="mb-1 text-micro font-bold uppercase text-slate-500">
                    {t("Developer specs", "Špecifikácie", "Specifikációk")} ({projectSpecs.length})
                  </div>
                  {loadingProjectSpecs ? (
                    <Loader2 className="size-3.5 animate-spin text-indigo-500" />
                  ) : projectSpecs.length === 0 ? (
                    <p className="m-0 text-caption text-slate-400">{t("No specs linked to project.", "Žiadne špecifikácie na projekte.", "Nincs kapcsolt specifikáció.")}</p>
                  ) : (
                    <div className="space-y-1">
                      {projectSpecs.map((s) => (
                        <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-caption">
                          <input
                            type="checkbox"
                            checked={checkedSpecIds.has(s.id)}
                            onChange={() => toggleChecked(setCheckedSpecIds, s.id)}
                          />
                          <span className="font-mono font-semibold text-indigo-700">{s.code}</span>
                          <span className="truncate text-slate-800">{s.title}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-1.5 border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="h-7 cursor-pointer rounded-md border border-slate-200 px-2.5 text-caption font-semibold text-slate-600 hover:bg-slate-50"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="button"
              data-testid="task-copy-project-confirm-btn"
              disabled={!chosenProject || (checkedCritIds.size === 0 && checkedFileIds.size === 0 && checkedSpecIds.size === 0)}
              onClick={() => void handleCopyFromProject()}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-indigo-600 px-3 text-caption font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Copy className="size-3" />
              {t("Copy selected", "Kopírovať vybrané", "Kijelöltek másolása")}
            </button>
          </div>
        </div>
      )}

      {/* Linked developer spec pills */}
      {selectedSpecObjects.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedSpecObjects.map((sp) => (
            <span
              key={sp.id}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-caption text-indigo-800"
            >
              <FileCode2 className="size-3 shrink-0 text-indigo-600" />
              <span className="font-mono font-semibold">{sp.code}</span>
              <span className="max-w-44 truncate">{sp.title}</span>
              <button
                type="button"
                onClick={() => onChangeSpecIds(selectedSpecIds.filter((id) => id !== sp.id))}
                className="cursor-pointer rounded p-0.5 text-indigo-400 hover:bg-indigo-50 hover:text-indigo-700"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Attached & staged files */}
      {(loadingFiles || totalFiles > 0) && (
        <div className="space-y-1">
          {loadingFiles && totalFiles === 0 && (
            <div className="flex items-center gap-1.5 text-caption text-slate-500">
              <Loader2 className="size-3 animate-spin" />
              {t("Loading files…", "Načítavam súbory…", "Fájlok betöltése…")}
            </div>
          )}
          {savedFiles.map((f) => (
            <div
              key={f.id}
              className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-caption"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Paperclip className="size-3 shrink-0 text-slate-400" />
                <span className="truncate font-medium text-slate-800">{f.fileName}</span>
                <span className="shrink-0 text-micro text-slate-400">{formatFileSize(f.sizeBytes)}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <a
                  href={f.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="grid size-6 place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <Download className="size-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleDeleteSavedFile(f.id)}
                  className="grid size-6 cursor-pointer place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
          {stagedUploads.map((u) => (
            <div
              key={u.localId}
              className="flex items-center justify-between gap-2 rounded-md border border-dashed border-indigo-300 bg-white px-2.5 py-1 text-caption"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Upload className="size-3 shrink-0 text-indigo-500" />
                <span className="truncate font-medium text-slate-800">{u.file.name}</span>
                <span className="shrink-0 text-micro text-indigo-600">{formatFileSize(u.file.size)} · {t("on save", "pri uložení", "mentéskor")}</span>
              </div>
              <button
                type="button"
                onClick={() => onRemoveStagedUpload(nodeId, u.localId)}
                className="grid size-6 cursor-pointer place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          {stagedCopies.map((c) => (
            <div
              key={c.localId}
              className="flex items-center justify-between gap-2 rounded-md border border-dashed border-indigo-300 bg-white px-2.5 py-1 text-caption"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Paperclip className="size-3 shrink-0 text-indigo-500" />
                <span className="truncate font-medium text-slate-800">{c.source.fileName}</span>
                <span className="shrink-0 text-micro text-indigo-600">{t("copy on save", "kopírovať pri uložení", "másolás mentéskor")}</span>
              </div>
              <button
                type="button"
                onClick={() => onRemoveStagedCopy(nodeId, c.localId)}
                className="grid size-6 cursor-pointer place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Inline acceptance criteria checklist */}
      {showChecklist && (
        <div className="border-t border-indigo-100 pt-2">
          <TaskAcceptanceCriteriaSection
            items={acceptanceCriteria}
            onChange={onChangeCriteria}
            canEdit
            systemLanguage={systemLanguage}
            compact
            autoFocusInput={checklistOpen && acceptanceCriteria.length === 0}
          />
        </div>
      )}
    </div>
  );
};
