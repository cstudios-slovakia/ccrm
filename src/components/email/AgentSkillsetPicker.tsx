import React, { useRef, useState } from "react";
import { ShieldCheck, Lock, Upload, Download, FileArchive, Loader2 } from "lucide-react";
import type { AgentConnectorState, AgentSkillPack } from "../../utils/companyMailboxes";
import { getSkillsetExportUrl, uploadSkillsetBundle } from "../../utils/companyMailboxes";

interface AgentSkillsetPickerProps {
  skillPackId: string;
  onChangeSkillPackId: (nextSkillId: string) => void;
  skills: AgentSkillPack[];
  starterTemplates?: AgentSkillPack[];
  /** Existing connector ID when attached live; omit or pass "" when creating an unsaved Agent draft. */
  connectorId?: string;
  /** Optional Subagent ID when picking an override for a Subagent. */
  subagentId?: string;
  /** Inherited Main Agent skillset when `isSubagent` is true and `skillPackId === ""`. */
  inheritedSkill?: AgentSkillPack | null;
  isSubagent?: boolean;
  /** If true, uploading a file only adds to library & calls `onChangeSkillPackId` without auto-mutating DB (for unsaved/modal drafts). */
  deferPersistence?: boolean;
  onUploaded?: (res: {
    skill: AgentSkillPack;
    skills: AgentSkillPack[];
    starterTemplates: AgentSkillPack[];
    state?: Partial<AgentConnectorState>;
  }) => void;
  onError?: (msg: string) => void;
  lang?: "en" | "sk" | "hu";
  compact?: boolean;
}

export const AgentSkillsetPicker: React.FC<AgentSkillsetPickerProps> = ({
  skillPackId,
  onChangeSkillPackId,
  skills,
  starterTemplates = [],
  connectorId = "",
  subagentId,
  inheritedSkill = null,
  isSubagent = false,
  deferPersistence = false,
  onUploaded,
  onError,
  lang = "en",
  compact = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const tr = (en: string, sk: string, hu: string) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;

  const installedIds = new Set(skills.map((s) => s.id.toLowerCase()));
  const extraTemplates = starterTemplates.filter((tp) => !installedIds.has(tp.id.toLowerCase()));
  const allKnown = [...skills, ...extraTemplates];

  const explicitPack = skillPackId
    ? allKnown.find((s) => s.id.toLowerCase() === skillPackId.toLowerCase()) ?? null
    : null;
  const activePack = explicitPack ?? (isSubagent && !skillPackId ? inheritedSkill : null);

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadSkillsetBundle({
        file,
        connectorId: connectorId || undefined,
        subagentId: subagentId || undefined,
        attach: Boolean(connectorId) && !deferPersistence,
      });
      onUploaded?.({
        skill: res.skill,
        skills: res.skills,
        starterTemplates: res.starterTemplates,
        state: res,
      });
      onChangeSkillPackId(res.skill.id);
    } catch (err: unknown) {
      onError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  return (
    <div
      data-testid="agent-skillset-picker"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const f = e.dataTransfer?.files?.[0];
        if (f) void handleFile(f);
      }}
      className={`${compact ? "p-3" : "p-3.5"} rounded-lg border transition-colors space-y-2.5 ${
        dragActive
          ? "bg-emerald-50/90 border-emerald-400"
          : "bg-white/90 border-gray-200"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-micro font-bold uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          {tr(
            "Agent Skillset & Security Harness (.zip / .json)",
            "Skillset a bezpečnostný harness agenta (.zip / .json)",
            "Ügynök Skillset és biztonsági harness (.zip / .json)",
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            data-testid="agent-skillset-file-input"
            accept=".zip,.json,.md,application/zip,application/json,text/markdown"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            data-testid="agent-skillset-upload-btn"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-micro font-bold inline-flex items-center gap-1 shadow-2xs cursor-pointer disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Upload className="w-3 h-3" />
            )}
            {tr("Upload .zip / .json", "Nahrať .zip / .json", "Feltöltés (.zip / .json)")}
          </button>

          {activePack && (
            <>
              <a
                href={getSkillsetExportUrl(activePack.id, "zip")}
                download
                data-testid="agent-skillset-export-zip"
                className="px-2 py-1 rounded-md bg-white hover:bg-gray-100 border border-gray-200 text-micro font-semibold text-gray-700 inline-flex items-center gap-1"
                title={tr("Download full .zip bundle", "Stiahnuť .zip balík", ".zip csomag letöltése")}
              >
                <FileArchive className="w-3 h-3 text-amber-600" />
                .zip
              </a>
              <a
                href={getSkillsetExportUrl(activePack.id, "json")}
                download
                data-testid="agent-skillset-export-json"
                className="px-2 py-1 rounded-md bg-white hover:bg-gray-100 border border-gray-200 text-micro font-semibold text-gray-700 inline-flex items-center gap-1"
                title={tr("Download single-file .json bundle", "Stiahnuť .json balík", ".json csomag letöltése")}
              >
                <Download className="w-3 h-3 text-indigo-600" />
                .json
              </a>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <select
          data-testid="agent-skillset-select"
          value={skillPackId}
          onChange={(e) => onChangeSkillPackId(e.target.value)}
          className="flex-1 px-3 py-1.5 rounded-md bg-white border border-gray-300 text-caption font-semibold text-gray-800"
        >
          {isSubagent ? (
            <option value="">
              ↳{" "}
              {inheritedSkill
                ? tr(
                    `Inherit Main Agent (${inheritedSkill.name})`,
                    `Zdediť z hlavného agenta (${inheritedSkill.name})`,
                    `Öröklés a fő ügynöktől (${inheritedSkill.name})`,
                  )
                : tr(
                    "Inherit Main Agent (No Skillset)",
                    "Zdediť z hlavného agenta (bez skillsetu)",
                    "Öröklés a fő ügynöktől (nincs skillset)",
                  )}
            </option>
          ) : (
            <option value="">
              🌐{" "}
              {tr(
                "None — Standard Internal CRM Agent (Full MCP)",
                "Žiadny — Štandardný interný CRM agent (Plné MCP)",
                "Nincs — Általános belső CRM ügynök (Teljes MCP)",
              )}
            </option>
          )}
          {skills.length > 0 && (
            <optgroup
              label={tr(
                "Workspace Skillset Library",
                "Knižnica skillsetov pracoviska",
                "Munkaterület Skillset könyvtár",
              )}
            >
              {skills.map((sk) => (
                <option key={sk.id} value={sk.id}>
                  🧩 {sk.name} (v{sk.version})
                </option>
              ))}
            </optgroup>
          )}
          {extraTemplates.length > 0 && (
            <optgroup
              label={tr(
                "Built-In Starter Templates",
                "Vstavané šablóny",
                "Beépített kezdősablonok",
              )}
            >
              {extraTemplates.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  ✦ {tp.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>

        <span className="text-micro text-gray-500 shrink-0">
          {tr(
            "or drag & drop a .zip / .json file here",
            "alebo sem presuňte .zip / .json súbor",
            "vagy húzza ide a .zip / .json fájlt",
          )}
        </span>
      </div>

      {activePack && (
        <div className="px-3 py-2 rounded-md bg-emerald-50/80 border border-emerald-200 text-micro text-emerald-950 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-bold flex items-center gap-1">
              <Lock className="w-3 h-3 text-emerald-700 shrink-0" />
              {activePack.name}{" "}
              <span className="font-mono text-emerald-700">v{activePack.version}</span>
              {isSubagent && !skillPackId && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-200/70 text-emerald-900">
                  {tr("inherited", "zdedené", "örökölt")}
                </span>
              )}
            </span>

            <div className="flex flex-wrap items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-white border border-emerald-300 font-bold text-emerald-900">
                {activePack.harness.mode === "caller_isolated"
                  ? tr("🔒 Caller-Isolated", "🔒 Izolovaný volajúci", "🔒 Hívóra izolált")
                  : tr("🌐 Full CRM", "🌐 Plné CRM", "🌐 Teljes CRM")}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800 font-semibold">
                1:1 {activePack.harness.defaultDirectMode.toUpperCase()} ·{" "}
                {tr("Group", "Skupiny", "Csoport")}{" "}
                {activePack.harness.defaultGroupMode.toUpperCase()}
              </span>
              {activePack.harness.zeroPiiOutChannels?.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-900 font-bold">
                  Zero-PII: {activePack.harness.zeroPiiOutChannels.join(", ").toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {activePack.description && (
            <div className="text-emerald-900/90">{activePack.description}</div>
          )}

          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {(activePack.skills || []).map((mod) => (
              <span
                key={mod.id}
                className="px-1.5 py-0.5 rounded bg-white/90 border border-emerald-200 text-emerald-900 font-mono"
              >
                skills/{mod.id}.md
              </span>
            ))}
            {(activePack.references || []).map((rf) => (
              <span
                key={rf.name}
                className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900 font-mono"
              >
                references/{rf.name}
              </span>
            ))}
            {(activePack.harness.allowedMcpTools || []).map((mt) => (
              <span
                key={mt}
                className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-mono"
              >
                mcp:{mt}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
