import React from "react";
import { ShieldCheck, X, Zap } from "lucide-react";
import {
  isEmailConnector,
  isMessagingConnector,
  type AgentConnectorState,
  type AgentSubagent,
  type CompanyMailbox,
  type ConnectorType,
  type WhatsAppConnectorState,
} from "../../utils/companyMailboxes";

interface EmailAgentTriggerModalProps {
  selectedAccount: {
    id: string;
    name: string;
    address: string;
    connectorType: ConnectorType;
    settings?: CompanyMailbox["settings"];
  };
  availableAccounts: {
    id: string;
    name: string;
    address: string;
    connectorType: ConnectorType;
  }[];
  subagents: AgentSubagent[];
  agentState?: AgentConnectorState;
  waState: WhatsAppConnectorState | null;
  triggerDraftId: string;
  triggerDraftName: string;
  setTriggerDraftName: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftSourceType: "whatsapp" | "email" | "crm_event";
  setTriggerDraftSourceType: React.Dispatch<React.SetStateAction<"whatsapp" | "email" | "crm_event">>;
  triggerDraftSourceConnectorId: string;
  setTriggerDraftSourceConnectorId: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftTargetSubagentId: string;
  setTriggerDraftTargetSubagentId: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftChatMatch: string;
  setTriggerDraftChatMatch: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftKeywordContains: string;
  setTriggerDraftKeywordContains: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftOnlyGroup: boolean;
  setTriggerDraftOnlyGroup: React.Dispatch<React.SetStateAction<boolean>>;
  triggerDraftOnlyDirect: boolean;
  setTriggerDraftOnlyDirect: React.Dispatch<React.SetStateAction<boolean>>;
  triggerDraftFromContains: string;
  setTriggerDraftFromContains: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftSubjectContains: string;
  setTriggerDraftSubjectContains: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftEventType: string;
  setTriggerDraftEventType: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftInstructions: string;
  setTriggerDraftInstructions: React.Dispatch<React.SetStateAction<string>>;
  triggerDraftAutoReply: boolean;
  setTriggerDraftAutoReply: React.Dispatch<React.SetStateAction<boolean>>;
  triggerDraftProactiveEnabled: boolean;
  setTriggerDraftProactiveEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  triggerDraftProactiveAfterMinutes: number;
  setTriggerDraftProactiveAfterMinutes: React.Dispatch<React.SetStateAction<number>>;
  triggerDraftProactiveMaxAttempts: number;
  setTriggerDraftProactiveMaxAttempts: React.Dispatch<React.SetStateAction<number>>;
  triggerDraftProactiveInstructions: string;
  setTriggerDraftProactiveInstructions: React.Dispatch<React.SetStateAction<string>>;
  onClose: () => void;
  onConfigureOnAgent: () => void;
  onSave: () => Promise<void>;
  t: (en: string, sk: string, hu: string) => string;
}

export const EmailAgentTriggerModal: React.FC<EmailAgentTriggerModalProps> = ({
  selectedAccount,
  availableAccounts,
  subagents,
  agentState,
  waState,
  triggerDraftId,
  triggerDraftName,
  setTriggerDraftName,
  triggerDraftSourceType,
  setTriggerDraftSourceType,
  triggerDraftSourceConnectorId,
  setTriggerDraftSourceConnectorId,
  triggerDraftTargetSubagentId,
  setTriggerDraftTargetSubagentId,
  triggerDraftChatMatch,
  setTriggerDraftChatMatch,
  triggerDraftKeywordContains,
  setTriggerDraftKeywordContains,
  triggerDraftOnlyGroup,
  setTriggerDraftOnlyGroup,
  triggerDraftOnlyDirect,
  setTriggerDraftOnlyDirect,
  triggerDraftFromContains,
  setTriggerDraftFromContains,
  triggerDraftSubjectContains,
  setTriggerDraftSubjectContains,
  triggerDraftEventType,
  setTriggerDraftEventType,
  triggerDraftInstructions,
  setTriggerDraftInstructions,
  triggerDraftAutoReply,
  setTriggerDraftAutoReply,
  triggerDraftProactiveEnabled,
  setTriggerDraftProactiveEnabled,
  triggerDraftProactiveAfterMinutes,
  setTriggerDraftProactiveAfterMinutes,
  triggerDraftProactiveMaxAttempts,
  setTriggerDraftProactiveMaxAttempts,
  triggerDraftProactiveInstructions,
  setTriggerDraftProactiveInstructions,
  onClose,
  onConfigureOnAgent,
  onSave,
  t,
}) => {
  const targetSub = triggerDraftTargetSubagentId
    ? subagents.find((s) => s.id === triggerDraftTargetSubagentId)
    : null;
  const skillsPool = [
    ...(agentState?.skills ?? []),
    ...(agentState?.starterTemplates ?? []),
  ];
  const effId =
    targetSub?.skillPackId ||
    agentState?.agentSkillPackId ||
    selectedAccount.settings?.skillPackId ||
    "";
  const effPack = effId ? skillsPool.find((s) => s.id === effId) : null;

  return (
    <div
      data-testid="agent-trigger-modal"
      className="fixed inset-0 z-50 bg-gray-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-lg bg-white border border-gray-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-gray-100 bg-gradient-to-r from-violet-50/80 via-indigo-50/50 to-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-lg bg-violet-600 text-white flex items-center justify-center shadow-xs">
              <Zap size={17} />
            </span>
            <div>
              <div className="text-title-sm font-heading font-bold text-gray-900">
                {triggerDraftId
                  ? t("Edit Reactive Event Trigger", "Upraviť reaktívny spúšťač", "Reaktív trigger szerkesztése")
                  : t("New Reactive Event Trigger", "Nový reaktívny spúšťač", "Új reaktív esemény trigger")}
              </div>
              <div className="text-micro text-gray-500">
                {t(
                  "Runs the agent immediately when an event matches ($0 idle cost)",
                  "Spustí agenta okamžite pri zhode udalosti ($0 pri nečinnosti)",
                  "Azonnal futtatja az ügynököt esemény egyezésekor ($0 üresjárati költség)",
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          <div>
            <label className="block text-micro font-bold uppercase tracking-wider text-gray-500 mb-1">
              {t("Trigger Name", "Názov spúšťača", "Trigger neve")}
            </label>
            <input
              type="text"
              data-testid="trigger-name-input"
              value={triggerDraftName}
              onChange={(e) => setTriggerDraftName(e.target.value)}
              placeholder={t(
                "e.g. Messaging Auto-Reply",
                "napr. Automatická odpoveď WhatsApp",
                "pl. Automatikus válaszoló",
              )}
              className="w-full px-3.5 py-2 rounded-md bg-gray-50 focus:bg-white border border-gray-200 text-body text-gray-800 focus:outline-none focus:border-violet-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-micro font-bold uppercase tracking-wider text-gray-500 mb-1">
                1. {t("Event Source Connection", "Zdrojové spojenie", "Esemény forráskapcsolata")}
              </label>
              <select
                data-testid="trigger-source-type-select"
                value={
                  triggerDraftSourceType !== "crm_event" &&
                  triggerDraftSourceConnectorId &&
                  availableAccounts.some((a) => a.id === triggerDraftSourceConnectorId)
                    ? `conn:${triggerDraftSourceConnectorId}`
                    : triggerDraftSourceType
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith("conn:")) {
                    const accId = val.slice(5);
                    const acc = availableAccounts.find((a) => a.id === accId);
                    setTriggerDraftSourceConnectorId(accId);
                    setTriggerDraftSourceType(
                      isMessagingConnector(acc?.connectorType) ? "whatsapp" : "email",
                    );
                  } else {
                    const nextType = val as "whatsapp" | "email" | "crm_event";
                    setTriggerDraftSourceType(nextType);
                    if (nextType === "whatsapp") {
                      const waAcc = availableAccounts.find((a) => isMessagingConnector(a.connectorType));
                      setTriggerDraftSourceConnectorId(waAcc?.id || "");
                    } else if (nextType === "email") {
                      const emAcc = availableAccounts.find((a) => isEmailConnector(a.connectorType));
                      setTriggerDraftSourceConnectorId(emAcc?.id || "");
                    } else {
                      setTriggerDraftSourceConnectorId("");
                    }
                  }
                }}
                className="w-full px-3 py-2 rounded-md bg-gray-50 border border-gray-200 text-body font-semibold text-gray-800"
              >
                <optgroup label={t("Messaging & BotMan Connections", "Messaging & BotMan spojenia", "Messaging és BotMan kapcsolatok")}>
                  {availableAccounts
                    .filter((a) => isMessagingConnector(a.connectorType))
                    .map((acc) => (
                      <option key={acc.id} value={`conn:${acc.id}`}>
                        💬 {acc.name} ({(acc.connectorType || "whatsapp").toUpperCase()}
                        {acc.address ? ` · ${acc.address}` : ""})
                      </option>
                    ))}
                  <option value="whatsapp">
                    💬 {t("Any Messaging / BotMan Channel", "Akýkoľvek Messaging / BotMan kanál", "Bármely Messaging / BotMan csatorna")}
                  </option>
                </optgroup>
                <optgroup label={t("Email Mailboxes", "E-mailové schránky", "E-mail postafiókok")}>
                  {availableAccounts
                    .filter((a) => isEmailConnector(a.connectorType))
                    .map((acc) => (
                      <option key={acc.id} value={`conn:${acc.id}`}>
                        ✉️ {acc.name} ({(acc.connectorType || "smtp").toUpperCase()}
                        {acc.address ? ` · ${acc.address}` : ""})
                      </option>
                    ))}
                  <option value="email">
                    ✉️ {t("Any Email Mailbox", "Akákoľvek e-mailová schránka", "Bármely e-mail postafiók")}
                  </option>
                </optgroup>
                <optgroup label={t("CRM System Events", "Systémové udalosti CRM", "CRM rendszeresemények")}>
                  <option value="crm_event">🔔 CRM Event (Lead / Project / Task)</option>
                </optgroup>
              </select>
            </div>

            <div>
              <label className="block text-micro font-bold uppercase tracking-wider text-gray-500 mb-1">
                2. {t("Target Agent", "Cieľový agent", "Cél ügynök")}
              </label>
              <select
                data-testid="trigger-target-agent-select"
                value={triggerDraftTargetSubagentId}
                onChange={(e) => setTriggerDraftTargetSubagentId(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-violet-50/70 border border-violet-200 text-body font-bold text-violet-950"
              >
                <option value="">✦ {selectedAccount?.name} (Main Agent)</option>
                {subagents.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    🤖 {sub.name} ({sub.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {triggerDraftSourceType === "whatsapp" && (
            <div className="p-3.5 rounded-lg bg-emerald-50/50 border border-emerald-200/80 space-y-3">
              {(() => {
                const draftSourceAcc = availableAccounts.find(
                  (a) => a.id === triggerDraftSourceConnectorId,
                );
                const isNativeWa =
                  !draftSourceAcc || (draftSourceAcc.connectorType || "whatsapp") === "whatsapp";
                const channelHeaderLabel = draftSourceAcc
                  ? `${draftSourceAcc.name} (${(draftSourceAcc.connectorType || "whatsapp").toUpperCase()})`
                  : "WhatsApp / BotMan";
                return (
                  <>
                    <div className="text-micro font-bold uppercase tracking-wider text-emerald-800">
                      💬 {channelHeaderLabel} —{" "}
                      {t("Conversation Filter", "Filter konverzácie", "Beszélgetés szűrő")}
                    </div>

                    {isNativeWa && waState?.chats && waState.chats.length > 0 && (
                      <div>
                        <label className="block text-micro font-semibold text-emerald-900 mb-1">
                          {t(
                            "Quick-pick synced WhatsApp chat / group:",
                            "Rýchly výber chatu / skupiny:",
                            "Szinkronizált csoport / chat gyorsválasztó:",
                          )}
                        </label>
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) setTriggerDraftChatMatch(e.target.value);
                          }}
                          className="w-full px-3 py-1.5 rounded-md bg-white border border-emerald-200 text-caption text-gray-800"
                        >
                          <option value="">
                            {t(
                              "— Select a WhatsApp chat or group —",
                              "— Vyberte chat alebo skupinu —",
                              "— Válassz WhatsApp chatet vagy csoportot —",
                            )}
                          </option>
                          {waState.chats.map((c) => (
                            <option key={c.id} value={c.name || c.id}>
                              {c.isGroup ? "👥 " : "👤 "}
                              {c.name} ({c.id})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-micro font-semibold text-emerald-900 mb-1">
                    {t("Chat / Group Name or JID contains", "Názov chatu / skupiny obsahuje", "Chat / Csoport neve vagy JID tartalmazza")}
                  </label>
                  <input
                    type="text"
                    data-testid="trigger-chat-match-input"
                    value={triggerDraftChatMatch}
                    onChange={(e) => setTriggerDraftChatMatch(e.target.value)}
                    placeholder={t("blank = all chats", "prázdne = všetky", "üres = mind")}
                    className="w-full px-3 py-1.5 rounded-md bg-white border border-emerald-200 text-caption text-gray-800"
                  />
                </div>
                <div>
                  <label className="block text-micro font-semibold text-emerald-900 mb-1">
                    {t("Message Keyword Filter (optional)", "Kľúčové slovo v správe", "Üzenet kulcsszó szűrő (opcionális)")}
                  </label>
                  <input
                    type="text"
                    value={triggerDraftKeywordContains}
                    onChange={(e) => setTriggerDraftKeywordContains(e.target.value)}
                    placeholder={t("Any message if blank", "Akákoľvek správa ak prázdne", "Üresen minden üzenet")}
                    className="w-full px-3 py-1.5 rounded-md bg-white border border-emerald-200 text-caption text-gray-800"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 text-micro font-semibold text-emerald-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={triggerDraftOnlyGroup}
                    onChange={(e) => {
                      setTriggerDraftOnlyGroup(e.target.checked);
                      if (e.target.checked) setTriggerDraftOnlyDirect(false);
                    }}
                  />
                  {t("Only Group Chats (@g.us)", "Iba skupinové chaty", "Csak csoportos chatek (@g.us)")}
                </label>
                <label className="inline-flex items-center gap-1.5 text-micro font-semibold text-emerald-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={triggerDraftOnlyDirect}
                    onChange={(e) => {
                      setTriggerDraftOnlyDirect(e.target.checked);
                      if (e.target.checked) setTriggerDraftOnlyGroup(false);
                    }}
                  />
                  {t("Only Direct 1-on-1 Chats", "Iba priame 1-na-1 správy", "Csak privát 1-1 beszélgetések")}
                </label>
              </div>
            </div>
          )}

          {triggerDraftSourceType === "email" && (
            <div className="p-3.5 rounded-lg bg-sky-50/60 border border-sky-200/80 space-y-2.5">
              <div className="text-micro font-bold uppercase tracking-wider text-sky-800">
                ✉️ {t("Incoming Email Filter", "Filter prichádzajúcich e-mailov", "Bejövő e-mail szűrő")}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-micro font-semibold text-sky-900 mb-1">
                    {t("Sender (From) contains", "Odosielateľ obsahuje", "Feladó tartalmazza")}
                  </label>
                  <input
                    type="text"
                    value={triggerDraftFromContains}
                    onChange={(e) => setTriggerDraftFromContains(e.target.value)}
                    placeholder={t("e.g. @client.com (blank = all)", "napr. @klient.sk", "pl. @ugyfel.hu (üres = mind)")}
                    className="w-full px-3 py-1.5 rounded-md bg-white border border-sky-200 text-caption text-gray-800"
                  />
                </div>
                <div>
                  <label className="block text-micro font-semibold text-sky-900 mb-1">
                    {t("Subject contains", "Predmet obsahuje", "Tárgy tartalmazza")}
                  </label>
                  <input
                    type="text"
                    value={triggerDraftSubjectContains}
                    onChange={(e) => setTriggerDraftSubjectContains(e.target.value)}
                    placeholder={t("e.g. Quote / Urgent (blank = all)", "napr. Dopyt", "pl. Árajánlat (üres = mind)")}
                    className="w-full px-3 py-1.5 rounded-md bg-white border border-sky-200 text-caption text-gray-800"
                  />
                </div>
              </div>
            </div>
          )}

          {triggerDraftSourceType === "crm_event" && (
            <div className="p-3.5 rounded-lg bg-amber-50/60 border border-amber-200/80 space-y-2">
              <label className="block text-micro font-bold uppercase tracking-wider text-amber-800">
                🔔 {t("CRM Event Type", "Typ CRM udalosti", "CRM esemény típusa")}
              </label>
              <select
                value={triggerDraftEventType}
                onChange={(e) => setTriggerDraftEventType(e.target.value)}
                className="w-full px-3 py-1.5 rounded-md bg-white border border-amber-200 text-caption font-semibold text-gray-800"
              >
                <option value="lead_created">✨ New Lead Created (lead_created)</option>
                <option value="project_created">🚀 New Project Created (project_created)</option>
                <option value="ticket_created">🎫 New Support Ticket Created (ticket_created)</option>
                <option value="task_created">✅ New Task Created (task_created)</option>
              </select>
            </div>
          )}

          <div className="px-3.5 py-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200/80 flex items-center justify-between gap-2 text-micro text-indigo-950">
            <span className="font-semibold">
              📚{" "}
              {t(
                "Full Conversation History: Agent automatically receives the last 50 messages AND at least the last 5 days of history (capped at 16,000 chars).",
                "Plná história konverzácie: Agent automaticky dostane posledných 50 správ A aspoň posledných 5 dní histórie (limit 16 000 znakov).",
                "Teljes beszélgetési előzmény: Az ügynök automatikusan megkapja az utolsó 50 üzenetet ÉS legalább az elmúlt 5 nap üzeneteit (16 000 karakteres limittel).",
              )}
            </span>
          </div>

          {/* Read-Only Inherited Agent Skillset & Security Harness Notice */}
          <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-micro text-emerald-950">
            <div className="flex items-center gap-2">
              <ShieldCheck size={14} className="text-emerald-700 shrink-0" />
              <span>
                <strong>
                  {t(
                    "Skillset & Harness inherited from Agent:",
                    "Skillset a Harness sa dedia z agenta:",
                    "Skillset és Harness az ügynöktől öröklődik:",
                  )}
                </strong>{" "}
                {effPack
                  ? `🧩 ${effPack.name} (v${effPack.version} · 🔒 ${effPack.harness.mode} · 1:1 ${effPack.harness.defaultDirectMode} / grp ${effPack.harness.defaultGroupMode})`
                  : t(
                      "Caller-Isolated Default (attach a .zip / .json Skillset on the Agent)",
                      "Predvolená izolácia volajúceho (pripojte .zip / .json Skillset priamo na agentovi)",
                      "Alapértelmezett hívó-izoláció (csatoljon .zip / .json Skillsetet az ügynökön)",
                    )}
              </span>
            </div>
            <button
              type="button"
              onClick={onConfigureOnAgent}
              className="px-2 py-1 rounded bg-white hover:bg-emerald-100 border border-emerald-300 font-bold text-emerald-900 cursor-pointer"
            >
              {t("Configure on Agent →", "Nastaviť na agentovi →", "Beállítás az ügynökön →")}
            </button>
          </div>

          <div>
            <label className="block text-micro font-bold uppercase tracking-wider text-gray-500 mb-1">
              3. {t("Extra Channel Notes (optional)", "Doplňujúce poznámky ku kanálu", "Csatorna megjegyzések (opcionális)")}
            </label>
            <textarea
              rows={2}
              data-testid="trigger-instructions-textarea"
              value={triggerDraftInstructions}
              onChange={(e) => setTriggerDraftInstructions(e.target.value)}
              placeholder={t(
                "Optional channel-specific note (core instructions come from the Agent's Skillset).",
                "Voliteľná poznámka ku kanálu (hlavné pokyny pochádzajú zo Skillsetu agenta).",
                "Opcionális csatorna-megjegyzés (a fő utasítások az ügynök Skillsetjéből származnak).",
              )}
              className="w-full p-3 rounded-lg bg-gray-50 focus:bg-white border border-gray-200 text-caption text-gray-800 focus:outline-none focus:border-violet-500"
            />
          </div>

          <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-violet-50/50 border border-violet-200/70 cursor-pointer">
            <div>
              <div className="text-caption font-bold text-gray-900">
                {t(
                  "Authorize Automatic Replies in Active Mode",
                  "Povoliť automatické odpovede v aktívnom režime",
                  "Automatikus válaszok engedélyezése aktív módban",
                )}
              </div>
              <div className="text-micro text-gray-500">
                {t(
                  "Includes loop-protection so the agent never replies to its own messages.",
                  "Zahŕňa ochranu proti slučkám, aby agent nikdy neodpovedal na vlastné správy.",
                  "Végtelen ciklus elleni védelemmel.",
                )}
              </div>
            </div>
            <input
              type="checkbox"
              checked={triggerDraftAutoReply}
              onChange={(e) => setTriggerDraftAutoReply(e.target.checked)}
              className="w-4 h-4 accent-violet-600"
            />
          </label>

          {triggerDraftSourceType !== "crm_event" && (
            <div className="p-3.5 rounded-lg bg-indigo-50/60 border border-indigo-200/80 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-caption font-bold text-indigo-950 flex items-center gap-1.5">
                    🔄{" "}
                    {t(
                      "Proactive Conversation Re-Initiation ($0 Idle Cost)",
                      "Proaktívne znovuotvorenie konverzácie ($0 v nečinnosti)",
                      "Proaktív beszélgetés-újraindítás ($0 üresjárati költség)",
                    )}
                  </div>
                  <div className="text-micro text-gray-600">
                    {t(
                      "Automatically re-initiate conversation if the contact stops replying after an agent message.",
                      "Automaticky nadviaže kontakt, ak klient prestane odpovedať.",
                      "Automatikusan újraindítja a beszélgetést, ha az ügyfél nem válaszol.",
                    )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="trigger-proactive-toggle"
                  checked={triggerDraftProactiveEnabled}
                  onChange={(e) => setTriggerDraftProactiveEnabled(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              {triggerDraftProactiveEnabled && (
                <div className="space-y-2.5 pt-2 border-t border-indigo-200/60">
                  <div className="grid grid-cols-1 ws-md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-micro font-bold uppercase tracking-wider text-indigo-900 mb-1">
                        {t("Follow up after silence (minutes)", "Ozvanie po tichu (minúty)", "Utánkövetés csend után (perc)")}
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={10080}
                        value={triggerDraftProactiveAfterMinutes}
                        onChange={(e) =>
                          setTriggerDraftProactiveAfterMinutes(
                            Math.max(5, Math.min(10080, Number(e.target.value) || 120)),
                          )
                        }
                        className="w-full px-3 py-1.5 rounded-md bg-white border border-indigo-200 text-caption font-semibold text-gray-800"
                      />
                    </div>
                    <div>
                      <label className="block text-micro font-bold uppercase tracking-wider text-indigo-900 mb-1">
                        {t("Max unprompted follow-ups", "Max. počet pripomenutí", "Max. proaktív üzenet")}
                      </label>
                      <select
                        value={triggerDraftProactiveMaxAttempts}
                        onChange={(e) => setTriggerDraftProactiveMaxAttempts(Number(e.target.value) || 1)}
                        className="w-full px-3 py-1.5 rounded-md bg-white border border-indigo-200 text-caption font-semibold text-gray-800"
                      >
                        <option value={1}>1 {t("attempt (Recommended)", "pokus (Odporúčané)", "alkalom (Ajánlott)")}</option>
                        <option value={2}>2 {t("attempts", "pokusy", "alkalom")}</option>
                        <option value={3}>3 {t("attempts", "pokusy", "alkalom")}</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-micro font-bold uppercase tracking-wider text-indigo-900 mb-1">
                      {t("Proactive Follow-Up Instructions", "Pokyny pre proaktívne oslovenie", "Proaktív utánkövetési utasítások")}
                    </label>
                    <textarea
                      rows={2}
                      value={triggerDraftProactiveInstructions}
                      onChange={(e) => setTriggerDraftProactiveInstructions(e.target.value)}
                      className="w-full p-2.5 rounded-md bg-white border border-indigo-200 text-caption text-gray-800 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-gray-100 bg-gray-50/80 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-md text-caption font-semibold text-gray-600 hover:bg-gray-200/60 cursor-pointer"
          >
            {t("Cancel", "Zrušiť", "Mégse")}
          </button>
          <button
            type="button"
            data-testid="save-agent-trigger-btn"
            onClick={() => void onSave()}
            className="px-5 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-caption font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Zap size={13} />
            {triggerDraftId
              ? t("Save Trigger", "Uložiť spúšťač", "Trigger mentése")
              : t("Connect Trigger", "Prepojiť spúšťač", "Trigger bekötése")}
          </button>
        </div>
      </div>
    </div>
  );
};
