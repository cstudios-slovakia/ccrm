import React, { useState } from "react";
import { ShieldCheck, FileText, FileCode, Plus, Download, FileArchive } from "lucide-react";
import type { AgentSkillPack } from "../../utils/companyMailboxes";
import { getSkillsetExportUrl } from "../../utils/companyMailboxes";

interface AgentSkillsetSidebarFilesProps {
  activeSkill: AgentSkillPack;
  selectedArtifactKey: string | null;
  onSelectFile: (key: string) => void;
  onAddSkillModule: (moduleId: string) => Promise<void>;
  onAddReferenceFile: (fileName: string) => Promise<void>;
  t: (en: string, sk: string, hu: string) => string;
}

export const AgentSkillsetSidebarFiles: React.FC<AgentSkillsetSidebarFilesProps> = ({
  activeSkill,
  selectedArtifactKey,
  onSelectFile,
  onAddSkillModule,
  onAddReferenceFile,
  t,
}) => {
  const [addingKind, setAddingKind] = useState<"skill" | "reference" | null>(null);
  const [draftName, setDraftName] = useState("");

  const handleCreate = async () => {
    const clean = draftName.trim();
    if (!clean || !addingKind) return;
    if (addingKind === "skill") {
      await onAddSkillModule(clean);
    } else {
      await onAddReferenceFile(clean);
    }
    setDraftName("");
    setAddingKind(null);
  };

  return (
    <div
      data-testid="sidebar-active-skillset-files"
      className="space-y-1.5 pt-2 border-t border-gray-100"
    >
      <div className="px-1 flex items-center justify-between gap-1">
        <span className="text-micro font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1 truncate">
          <ShieldCheck size={12} className="shrink-0" />
          <span className="truncate">{activeSkill.name}</span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <a
            href={getSkillsetExportUrl(activeSkill.id, "zip")}
            download
            title={t("Export .zip", "Exportovať .zip", ".zip export")}
            className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-micro font-bold inline-flex items-center gap-0.5"
          >
            <FileArchive size={10} /> .zip
          </a>
          <a
            href={getSkillsetExportUrl(activeSkill.id, "json")}
            download
            title={t("Export .json", "Exportovať .json", ".json export")}
            className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-micro font-bold inline-flex items-center gap-0.5"
          >
            <Download size={10} /> .json
          </a>
        </div>
      </div>

      {/* INSTRUCTIONS.md */}
      <button
        type="button"
        data-testid="sidebar-skillfile-instructions"
        onClick={() => onSelectFile("skillfile:instructions")}
        className={`w-full px-3 py-2 rounded-lg text-left flex items-center gap-2.5 transition-all cursor-pointer border ${
          selectedArtifactKey === "skillfile:instructions"
            ? "bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-2xs"
            : "bg-white hover:bg-gray-50 border-gray-100 text-gray-700"
        }`}
      >
        <span className="w-7 h-7 rounded-md bg-emerald-500/15 text-emerald-700 flex items-center justify-center shrink-0">
          <FileText size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-caption font-bold truncate">INSTRUCTIONS.md</div>
          <div className="text-micro text-gray-400 truncate">
            {t("Core persona & rules", "Základné pravidlá agenta", "Alapvető szabályok")}
          </div>
        </div>
      </button>

      {/* HARNESS.json */}
      <button
        type="button"
        data-testid="sidebar-skillfile-harness"
        onClick={() => onSelectFile("skillfile:harness")}
        className={`w-full px-3 py-2 rounded-lg text-left flex items-center gap-2.5 transition-all cursor-pointer border ${
          selectedArtifactKey === "skillfile:harness"
            ? "bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-2xs"
            : "bg-white hover:bg-gray-50 border-gray-100 text-gray-700"
        }`}
      >
        <span className="w-7 h-7 rounded-md bg-amber-500/15 text-amber-700 flex items-center justify-center shrink-0">
          <FileCode size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-caption font-bold truncate">HARNESS.json</div>
          <div className="text-micro text-gray-400 truncate">
            🔒 {activeSkill.harness.mode}
          </div>
        </div>
      </button>

      {/* Modular skills/*.md */}
      <div className="px-1 pt-1 flex items-center justify-between">
        <span className="text-micro font-semibold text-gray-400">
          skills/ ({(activeSkill.skills || []).length})
        </span>
        <button
          type="button"
          onClick={() => {
            setAddingKind((k) => (k === "skill" ? null : "skill"));
            setDraftName("");
          }}
          className="text-micro font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-0.5 cursor-pointer"
        >
          <Plus size={10} /> {t("Skill", "Skill", "Skill")}
        </button>
      </div>

      {addingKind === "skill" && (
        <div className="p-2 rounded-lg bg-emerald-50/60 border border-emerald-200 space-y-1.5">
          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreate();
              }
            }}
            placeholder="01-faq"
            className="w-full px-2 py-1 rounded bg-white border border-gray-200 text-caption"
          />
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setAddingKind(null)}
              className="px-2 py-0.5 rounded text-micro text-gray-500 cursor-pointer"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="px-2 py-0.5 rounded bg-emerald-600 text-white text-micro font-bold cursor-pointer"
            >
              {t("Add", "Pridať", "Hozzáadás")}
            </button>
          </div>
        </div>
      )}

      {(activeSkill.skills || []).map((mod) => {
        const key = `skillfile:skill:${mod.id}`;
        const active = selectedArtifactKey === key;
        return (
          <button
            key={mod.id}
            type="button"
            onClick={() => onSelectFile(key)}
            className={`w-full px-3 py-1.5 rounded-lg text-left flex items-center gap-2 transition-all cursor-pointer border ${
              active
                ? "bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-2xs"
                : "bg-white hover:bg-gray-50 border-gray-100 text-gray-700"
            }`}
          >
            <FileText size={13} className="text-emerald-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-caption font-semibold truncate">{mod.id}.md</div>
              <div className="text-micro text-gray-400 truncate">{mod.title}</div>
            </div>
          </button>
        );
      })}

      {/* References references/* */}
      <div className="px-1 pt-1 flex items-center justify-between">
        <span className="text-micro font-semibold text-gray-400">
          references/ ({(activeSkill.references || []).length})
        </span>
        <button
          type="button"
          onClick={() => {
            setAddingKind((k) => (k === "reference" ? null : "reference"));
            setDraftName("");
          }}
          className="text-micro font-bold text-indigo-700 hover:text-indigo-800 inline-flex items-center gap-0.5 cursor-pointer"
        >
          <Plus size={10} /> {t("Ref", "Ref", "Ref")}
        </button>
      </div>

      {addingKind === "reference" && (
        <div className="p-2 rounded-lg bg-indigo-50/60 border border-indigo-200 space-y-1.5">
          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreate();
              }
            }}
            placeholder="policy.md"
            className="w-full px-2 py-1 rounded bg-white border border-gray-200 text-caption"
          />
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setAddingKind(null)}
              className="px-2 py-0.5 rounded text-micro text-gray-500 cursor-pointer"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="px-2 py-0.5 rounded bg-indigo-600 text-white text-micro font-bold cursor-pointer"
            >
              {t("Add", "Pridať", "Hozzáadás")}
            </button>
          </div>
        </div>
      )}

      {(activeSkill.references || []).map((rf) => {
        const key = `skillfile:reference:${rf.name}`;
        const active = selectedArtifactKey === key;
        return (
          <button
            key={rf.name}
            type="button"
            onClick={() => onSelectFile(key)}
            className={`w-full px-3 py-1.5 rounded-lg text-left flex items-center gap-2 transition-all cursor-pointer border ${
              active
                ? "bg-indigo-50/90 border-indigo-300 text-indigo-950 shadow-2xs"
                : "bg-white hover:bg-gray-50 border-gray-100 text-gray-700"
            }`}
          >
            <FileText size={13} className="text-indigo-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-caption font-semibold truncate">{rf.name}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
};
