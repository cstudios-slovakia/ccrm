import React, { useState } from "react";
import { ShieldCheck, Lock, Plus, Upload, Download, Trash2, Check, X } from "lucide-react";
import type {
  AgentSkillCapability,
  AgentSkillPack,
} from "../../utils/companyMailboxes";
import {
  deleteAgentSkill,
  importAgentSkill,
  saveAgentSkill,
} from "../../utils/companyMailboxes";
import type { UserProfile } from "../../types";

interface EmailAgentSkillHarnessFieldsProps {
  connectorId: string;
  skills: AgentSkillPack[];
  starterTemplates: AgentSkillPack[];
  users: UserProfile[];
  skillId: string;
  setSkillId: (val: string) => void;
  harnessMode: "caller_isolated" | "full_crm";
  setHarnessMode: (val: "caller_isolated" | "full_crm") => void;
  defaultDirectMode: "active" | "sentry" | "off";
  setDefaultDirectMode: (val: "active" | "sentry" | "off") => void;
  defaultGroupMode: "sentry" | "off" | "active";
  setDefaultGroupMode: (val: "sentry" | "off" | "active") => void;
  escalationAssignee: string;
  setEscalationAssignee: (val: string) => void;
  onSkillsUpdated: (state: any) => void;
  notify: (msg: string, type?: "success" | "error") => void;
  t: (en: string, sk: string, hu: string) => string;
}

const ALL_CAPABILITIES: Array<{ id: AgentSkillCapability; label: string }> = [
  { id: "reply", label: "Reply in Active Chat" },
  { id: "caller_agency_worker", label: "Agency Worker Intake (Bound)" },
  { id: "caller_lead", label: "CRM Lead Intake (Bound)" },
  { id: "caller_task", label: "Create Escalation Task" },
  { id: "caller_ticket", label: "Create Support Ticket" },
];

export const EmailAgentSkillHarnessFields: React.FC<EmailAgentSkillHarnessFieldsProps> = ({
  connectorId,
  skills,
  starterTemplates,
  users,
  skillId,
  setSkillId,
  harnessMode,
  setHarnessMode,
  defaultDirectMode,
  setDefaultDirectMode,
  defaultGroupMode,
  setDefaultGroupMode,
  escalationAssignee,
  setEscalationAssignee,
  onSkillsUpdated,
  notify,
  t,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedSkill = skills.find((s) => s.id === skillId) ?? null;
  const isSkillEnforcingHarness = selectedSkill?.harness.mode === "caller_isolated";

  const [draft, setDraft] = useState<AgentSkillPack>(() =>
    selectedSkill ??
    starterTemplates[0] ?? {
      id: "custom-skill",
      name: "Custom Messaging Skill",
      description: "",
      version: "1.0.0",
      harness: {
        mode: "caller_isolated",
        defaultDirectMode: "active",
        defaultGroupMode: "sentry",
        capabilities: ["reply", "caller_lead", "caller_task"],
        zeroPiiOutChannels: ["messenger"],
        autoVaultAttachments: "none",
        autoSentryOnEscalation: true,
        autoSentryOnHumanReply: true,
        taskDedupeHours: 6,
        allowedTaskCategories: ["urgent_issue", "inquiry"],
      },
      skillMd: "# Skill Instructions\n",
    },
  );
  const [categoriesText, setCategoriesText] = useState<string>(() =>
    draft.harness.allowedTaskCategories.join(", "),
  );

  const openEditorFor = (pack: AgentSkillPack) => {
    setDraft(JSON.parse(JSON.stringify(pack)));
    setCategoriesText((pack.harness.allowedTaskCategories || []).join(", "));
    setImportOpen(false);
    setEditorOpen(true);
  };

  const handleSelectSkill = (nextId: string) => {
    setSkillId(nextId);
    const found = skills.find((s) => s.id === nextId);
    if (found) {
      setHarnessMode(found.harness.mode);
      setDefaultDirectMode(found.harness.defaultDirectMode);
      setDefaultGroupMode(found.harness.defaultGroupMode);
    }
  };

  const toggleCapability = (cap: AgentSkillCapability) => {
    setDraft((prev) => {
      const has = prev.harness.capabilities.includes(cap);
      const nextCaps = has
        ? prev.harness.capabilities.filter((c) => c !== cap)
        : [...prev.harness.capabilities, cap];
      return { ...prev, harness: { ...prev.harness, capabilities: nextCaps } };
    });
  };

  const toggleZeroPiiChannel = (ch: string) => {
    setDraft((prev) => {
      const list = prev.harness.zeroPiiOutChannels || [];
      const has = list.includes(ch);
      return {
        ...prev,
        harness: {
          ...prev.harness,
          zeroPiiOutChannels: has ? list.filter((x) => x !== ch) : [...list, ch],
        },
      };
    });
  };

  const handleSaveSkillPack = async () => {
    if (!connectorId) return;
    setBusy(true);
    try {
      const cats = categoriesText
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const payload: AgentSkillPack = {
        ...draft,
        harness: {
          ...draft.harness,
          allowedTaskCategories: cats,
        },
      };
      const st = await saveAgentSkill(connectorId, payload);
      onSkillsUpdated(st);
      if (st.skill?.id) {
        handleSelectSkill(st.skill.id);
        setSkillId(st.skill.id);
        setHarnessMode(st.skill.harness.mode);
        setDefaultDirectMode(st.skill.harness.defaultDirectMode);
        setDefaultGroupMode(st.skill.harness.defaultGroupMode);
      }
      setEditorOpen(false);
      notify(t("Skill pack saved!", "Skill balík uložený!", "Skill csomag mentve!"));
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImportSkillPack = async () => {
    if (!connectorId || !importText.trim()) return;
    setBusy(true);
    try {
      const st = await importAgentSkill(connectorId, importText);
      onSkillsUpdated(st);
      if (st.skill?.id) {
        setSkillId(st.skill.id);
        setHarnessMode(st.skill.harness.mode);
        setDefaultDirectMode(st.skill.harness.defaultDirectMode);
        setDefaultGroupMode(st.skill.harness.defaultGroupMode);
      }
      setImportOpen(false);
      setImportText("");
      notify(t("Skill pack imported!", "Skill balík importovaný!", "Skill csomag importálva!"));
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSkillPack = async (idToDelete: string) => {
    if (!connectorId || !idToDelete) return;
    setBusy(true);
    try {
      const st = await deleteAgentSkill(connectorId, idToDelete);
      onSkillsUpdated(st);
      if (skillId === idToDelete) {
        setSkillId("");
      }
      setEditorOpen(false);
      notify(t("Skill pack removed.", "Skill balík odstránený.", "Skill csomag eltávolítva."));
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExportSkill = (pack: AgentSkillPack) => {
    const json = JSON.stringify(pack, null, 2);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(json);
      notify(t("Skill pack JSON copied to clipboard.", "JSON skill balíka skopírovaný.", "Skill JSON vágólapra másolva."));
    }
  };

  return (
    <div className="p-3.5 rounded-lg bg-slate-50/90 border border-slate-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-micro font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
          <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
          {t(
            "Skill Pack & Caller-Isolated Security Harness",
            "Skill balík a izolovaný bezpečnostný harness",
            "Skill csomag és elkülönített biztonsági harness",
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openEditorFor(selectedSkill ?? starterTemplates[0] ?? draft)}
            className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-micro font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus size={11} />
            {selectedSkill
              ? t("Edit Skill", "Upraviť Skill", "Skill szerkesztése")
              : t("New Skill", "Nový Skill", "Új Skill")}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditorOpen(false);
              setImportOpen((v) => !v);
            }}
            className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-micro font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
          >
            <Upload size={11} />
            {t("Import JSON / SKILL.md", "Importovať", "Importálás")}
          </button>
        </div>
      </div>

      {/* Skill Selector & Harness Mode */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-micro font-semibold text-slate-700 mb-1">
            {t("Attached Skill Pack", "Pripojený Skill balík", "Csatolt Skill csomag")}
          </label>
          <select
            data-testid="trigger-skill-select"
            value={skillId}
            onChange={(e) => handleSelectSkill(e.target.value)}
            className="w-full px-3 py-1.5 rounded-md bg-white border border-slate-200 text-caption font-semibold text-gray-800"
          >
            <option value="">{t("None (Custom Prompt Only)", "Žiadny (iba vlastný prompt)", "Nincs (csak egyéni prompt)")}</option>
            {skills.map((sk) => (
              <option key={sk.id} value={sk.id}>
                {sk.name} ({sk.id})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-micro font-semibold text-slate-700 mb-1">
            {t("Security Harness", "Bezpečnostný Harness", "Biztonsági Harness")}
          </label>
          <select
            data-testid="trigger-harness-select"
            value={isSkillEnforcingHarness ? "caller_isolated" : harnessMode}
            disabled={isSkillEnforcingHarness}
            onChange={(e) => setHarnessMode(e.target.value as "caller_isolated" | "full_crm")}
            className="w-full px-3 py-1.5 rounded-md bg-white border border-slate-200 text-caption font-semibold text-gray-800 disabled:bg-emerald-50/70 disabled:text-emerald-900"
          >
            <option value="caller_isolated">
              🔒 {t("Caller-Isolated (Zero Cross-User Access)", "Izolovaný podľa volajúceho", "Hívóra korlátozott (Nincs kereszt-hozzáférés)")}
            </option>
            <option value="full_crm">
              🌐 {t("Full CRM MCP (Internal Ops Only)", "Plný CRM MCP prístup", "Teljes CRM MCP hozzáférés")}
            </option>
          </select>
        </div>
      </div>

      {harnessMode === "caller_isolated" && (
        <div className="px-3 py-2 rounded-md bg-emerald-50/80 border border-emerald-200 text-micro text-emerald-950 flex items-start gap-2">
          <Lock size={13} className="text-emerald-700 shrink-0 mt-0.5" />
          <span>
            {t(
              "PHP Harness Enforced: Global CRM snapshot, memory.md, other chats, and ~180 global MCP tools are blocked. Agent can only interact with the active sender's bound record.",
              "PHP Harness aktívny: Globálny CRM prehľad, ostatné chaty a globálne MCP nástroje sú blokované.",
              "PHP Harness aktív: A globális CRM pillanatkép, más csevegések és a globális MCP eszközök blokkolva vannak.",
            )}
            {selectedSkill?.harness.zeroPiiOutChannels?.length ? (
              <span className="font-bold">
                {" "}
                · Zero-PII-Out: {selectedSkill.harness.zeroPiiOutChannels.join(", ").toUpperCase()}
              </span>
            ) : null}
          </span>
        </div>
      )}

      {/* Default Direct / Group Chat Modes & Escalation Assignee */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="block text-micro font-semibold text-slate-700 mb-1">
            {t("Default 1-on-1 Mode", "Predvolený 1-na-1 režim", "Alapértelmezett 1-1 mód")}
          </label>
          <select
            data-testid="trigger-default-direct-mode"
            value={defaultDirectMode}
            onChange={(e) => setDefaultDirectMode(e.target.value as "active" | "sentry" | "off")}
            className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-caption font-semibold text-gray-800"
          >
            <option value="active">🤖 Active</option>
            <option value="sentry">🛡️ Sentry</option>
            <option value="off">🚫 Off</option>
          </select>
        </div>
        <div>
          <label className="block text-micro font-semibold text-slate-700 mb-1">
            {t("Default Group Mode", "Predvolený režim skupín", "Alapértelmezett csoport mód")}
          </label>
          <select
            data-testid="trigger-default-group-mode"
            value={defaultGroupMode}
            onChange={(e) => setDefaultGroupMode(e.target.value as "sentry" | "off" | "active")}
            className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-caption font-semibold text-gray-800"
          >
            <option value="sentry">🛡️ Sentry (Silent Watchdog)</option>
            <option value="off">🚫 Off</option>
            <option value="active">🤖 Active</option>
          </select>
        </div>
        <div>
          <label className="block text-micro font-semibold text-slate-700 mb-1">
            {t("Escalation Task Assignee", "Zodpovedný za úlohu", "Felelős személy")}
          </label>
          <select
            data-testid="trigger-escalation-assignee"
            value={escalationAssignee}
            onChange={(e) => setEscalationAssignee(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-caption font-semibold text-gray-800"
          >
            <option value="">{t("Trigger Owner (Default)", "Vlastník spúšťača", "Indító tulajdonosa")}</option>
            {users.map((u) => (
              <option key={u.id} value={u.name}>
                {u.name} ({u.role})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Inline Import Panel */}
      {importOpen && (
        <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-micro font-bold text-slate-700">
              {t("Paste Skill Pack JSON or SKILL.md (with YAML frontmatter)", "Vložte JSON alebo SKILL.md", "Illesszen be Skill JSON vagy SKILL.md fájlt")}
            </span>
            <button type="button" onClick={() => setImportOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
              <X size={14} />
            </button>
          </div>
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='{"id":"my-skill","name":"...","harness":{"mode":"caller_isolated",...},"skillMd":"..."}'
            className="w-full p-2.5 rounded-md bg-slate-50 border border-slate-200 font-mono text-micro text-slate-800"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy || !importText.trim()}
              onClick={() => void handleImportSkillPack()}
              className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-micro font-bold disabled:opacity-50 cursor-pointer"
            >
              {t("Import & Save Skill", "Importovať a uložiť", "Importálás és mentés")}
            </button>
          </div>
        </div>
      )}

      {/* Inline Skill Pack Builder / Editor */}
      {editorOpen && (
        <div className="p-3.5 rounded-lg bg-white border border-slate-300 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="text-caption font-bold text-slate-900">
              {t("Skill Pack Editor", "Editor Skill balíka", "Skill csomag szerkesztő")}
            </div>
            <div className="flex items-center gap-1.5">
              {starterTemplates.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = starterTemplates.find((s) => s.id === e.target.value);
                    if (tpl) openEditorFor({ ...tpl, id: `${tpl.id}-${Date.now().toString(36)}` });
                  }}
                  className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-micro font-semibold text-slate-700"
                >
                  <option value="">{t("Load starter template…", "Načítať šablónu…", "Sablon betöltése…")}</option>
                  {starterTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => handleExportSkill(draft)}
                className="px-2 py-1 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 text-micro font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Download size={11} /> JSON
              </button>
              {skills.some((s) => s.id === draft.id) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeleteSkillPack(draft.id)}
                  className="px-2 py-1 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-micro font-bold text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 size={11} />
                </button>
              )}
              <button type="button" onClick={() => setEditorOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-micro font-semibold text-slate-600 mb-0.5">Skill ID (slug)</label>
              <input
                type="text"
                value={draft.id}
                onChange={(e) => setDraft((p) => ({ ...p, id: e.target.value }))}
                className="w-full px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono text-micro text-slate-800"
              />
            </div>
            <div>
              <label className="block text-micro font-semibold text-slate-600 mb-0.5">Display Name</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-micro text-slate-800"
              />
            </div>
          </div>

          <div>
            <div className="text-micro font-semibold text-slate-600 mb-1">
              {t("Harness Capabilities (Tools Allowed for Caller)", "Povolené nástroje harnessu", "Engedélyezett harness eszközök")}
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_CAPABILITIES.map((cap) => (
                <label
                  key={cap.id}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-micro text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={draft.harness.capabilities.includes(cap.id)}
                    onChange={() => toggleCapability(cap.id)}
                  />
                  {cap.label}
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-micro text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.harness.zeroPiiOutChannels.includes("messenger")}
                onChange={() => toggleZeroPiiChannel("messenger")}
              />
              Zero-PII-Out on Messenger
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.harness.autoVaultAttachments === "agency_worker"}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    harness: { ...p.harness, autoVaultAttachments: e.target.checked ? "agency_worker" : "none" },
                  }))
                }
              />
              Auto-Vault Attachments
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.harness.autoSentryOnEscalation}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    harness: { ...p.harness, autoSentryOnEscalation: e.target.checked },
                  }))
                }
              />
              Auto-Sentry on Task
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.harness.autoSentryOnHumanReply}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    harness: { ...p.harness, autoSentryOnHumanReply: e.target.checked },
                  }))
                }
              />
              Auto-Sentry on Human Reply
            </label>
          </div>

          <div>
            <label className="block text-micro font-semibold text-slate-600 mb-0.5">
              {t("Allowed Task Categories (comma-separated)", "Povolené kategórie úloh", "Engedélyezett feladatkategóriák")}
            </label>
            <input
              type="text"
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
              placeholder="medical_emergency, legal_police_trc, attendance_accommodation_pay, b2b_or_employer"
              className="w-full px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono text-micro text-slate-800"
            />
          </div>

          <div>
            <label className="block text-micro font-semibold text-slate-600 mb-0.5">
              SKILL.md {t("(Instructions & Policy)", "(Inštrukcie a pravidlá)", "(Utasítások és szabályzat)")}
            </label>
            <textarea
              rows={7}
              value={draft.skillMd}
              onChange={(e) => setDraft((p) => ({ ...p, skillMd: e.target.value }))}
              className="w-full p-2.5 rounded-md bg-slate-50 border border-slate-200 font-mono text-micro text-slate-800"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-micro font-bold text-slate-700 cursor-pointer"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="button"
              disabled={busy || !draft.id.trim()}
              onClick={() => void handleSaveSkillPack()}
              className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-micro font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              <Check size={12} />
              {t("Save Skill Pack", "Uložiť Skill balík", "Skill csomag mentése")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
