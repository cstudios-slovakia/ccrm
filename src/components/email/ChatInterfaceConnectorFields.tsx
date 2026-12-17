import React, { useState } from "react";
import { Bot, Check, Copy, ExternalLink, Link2, RefreshCw } from "lucide-react";
import {
  getChatInterfacePublicUrl,
  isAgentConnector,
  type CompanyMailbox,
  type ConnectorType,
  type MailboxDraft,
} from "../../utils/companyMailboxes";

interface ChatInterfaceConnectorFieldsProps {
  editing: MailboxDraft;
  setSetting: <K extends keyof MailboxDraft["settings"]>(
    k: K,
    v: MailboxDraft["settings"][K],
  ) => void;
  connectors: (CompanyMailbox & { connectorType: ConnectorType })[];
  lang: "en" | "sk" | "hu";
  lbl: string;
  inp: string;
}

export const ChatInterfaceConnectorFields: React.FC<ChatInterfaceConnectorFieldsProps> = ({
  editing,
  setSetting,
  connectors,
  lang,
  lbl,
  inp,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const t = (en: string, sk: string, hu: string) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;

  const aiAgents = connectors.filter((c) => isAgentConnector(c.connectorType));
  const selectedAgent = aiAgents.find((a) => a.id === (editing.settings.linkedAgentId || ""));
  const subagents = selectedAgent?.subagents ?? [];
  const publicUrl = getChatInterfacePublicUrl(editing.settings.chatPublicToken);

  const regenerateToken = () => {
    const bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    setSetting("chatPublicToken", hex);
  };

  return (
    <div
      data-testid="chat-interface-connector-fields"
      className="p-4 rounded-lg bg-indigo-500/[0.05] border border-indigo-500/25 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="type-label text-indigo-800 flex items-center gap-1.5">
            <Bot className="w-4 h-4" />
            {t(
              "Chat Interface & Optional AI Agent Binding",
              "Chat rozhranie a voliteľné prepojenie na AI agenta",
              "Chat felület és opcionális AI ügynök összekapcsolás",
            )}
          </div>
          <p className="text-micro text-gray-600 mt-0.5">
            {t(
              "Works directly inside Communications and via a shareable external link. Connect an AI Agent in Active or Sentry mode, or leave unlinked for human-only live chat.",
              "Funguje priamo v Komunikácii aj cez zdieľateľný externý odkaz. Pripojte AI agenta v režime Active alebo Sentry, alebo nechajte bez agenta pre čisto ľudský chat.",
              "Közvetlenül a Kommunikáció nézetben és megosztható külső linken is működik. Csatoljon AI ügynököt Aktív vagy Sentry módban, vagy hagyja üresen emberi élő chathez.",
            )}
          </p>
        </div>
      </div>

      {/* Linked AI Agent + Subagent + Default Mode */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>
            {t(
              "Linked AI Agent (Optional)",
              "Prepojený AI Agent (voliteľné)",
              "Csatolt AI Ügynök (opcionális)",
            )}
            <select
              data-testid="chat-interface-agent-select"
              className={inp}
              value={editing.settings.linkedAgentId || ""}
              onChange={(e) => {
                const nextId = e.target.value;
                setSetting("linkedAgentId", nextId);
                setSetting("linkedSubagentId", "");
                if (!nextId) {
                  setSetting("chatDefaultMode", "off");
                } else if (!editing.settings.linkedAgentId && editing.settings.chatDefaultMode === "off") {
                  setSetting("chatDefaultMode", "active");
                }
              }}
            >
              <option value="">
                {t(
                  "— No AI Agent (Human-Only Live Chat) —",
                  "— Bez AI Agenta (len ľudská obsluha) —",
                  "— Nincs AI Ügynök (csak emberi ügyfélszolgálat) —",
                )}
              </option>
              {aiAgents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.name} ({ag.settings?.agentModel || ag.connectorType})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <label className={lbl}>
            {t("Default AI Mode", "Predvolený režim AI", "Alapértelmezett AI mód")}
            <select
              data-testid="chat-interface-mode-select"
              className={inp}
              disabled={!editing.settings.linkedAgentId}
              value={
                !editing.settings.linkedAgentId
                  ? "off"
                  : editing.settings.chatDefaultMode || "active"
              }
              onChange={(e) =>
                setSetting(
                  "chatDefaultMode",
                  e.target.value as "active" | "sentry" | "off",
                )
              }
            >
              <option value="active">
                {t(
                  "Active — AI Auto-Replies & Runs Skillset",
                  "Active — AI automaticky odpovedá a spúšťa Skillset",
                  "Aktív — AI automatikusan válaszol és futtatja a Skillsetet",
                )}
              </option>
              <option value="sentry">
                {t(
                  "Sentry — Silent Watchdog (Tasks Only, Human Replies)",
                  "Sentry — Tichý strážca (len úlohy, odpovedá človek)",
                  "Sentry — Csendes figyelő (csak feladatok, ember válaszol)",
                )}
              </option>
              <option value="off">
                {t(
                  "Off — Paused (Human Coordinator Replies)",
                  "Off — Pozastavené (odpovedá koordinátor)",
                  "Ki — Szüneteltetve (koordinátor válaszol)",
                )}
              </option>
            </select>
          </label>
        </div>

        {selectedAgent && subagents.length > 0 && (
          <div>
            <label className={lbl}>
              {t("Target Subagent", "Cieľový Subagent", "Cél Alügynök")}
              <select
                className={inp}
                value={editing.settings.linkedSubagentId || ""}
                onChange={(e) => setSetting("linkedSubagentId", e.target.value)}
              >
                <option value="">
                  {t("Main Agent (Default)", "Hlavný agent (predvolený)", "Fő ügynök (alapértelmezett)")}
                </option>
                {subagents.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div>
          <label className={lbl}>
            {t(
              "Default Simulator Harness (+ Test Chat)",
              "Predvolený profil simulátora (+ Testovací chat)",
              "Alapértelmezett szimulátor profil (+ Teszt chat)",
            )}
            <select
              className={inp}
              value={editing.settings.chatDefaultProfile || "whatsapp"}
              onChange={(e) =>
                setSetting(
                  "chatDefaultProfile",
                  e.target.value as
                    | "whatsapp"
                    | "messenger"
                    | "whatsapp_group_sentry"
                    | "admin_full_crm",
                )
              }
            >
              <option value="whatsapp">
                {t(
                  "WhatsApp 1:1 (Caller-Isolated)",
                  "WhatsApp 1:1 (Izolácia volajúceho)",
                  "WhatsApp 1:1 (Hívó izoláció)",
                )}
              </option>
              <option value="messenger">
                {t(
                  "Messenger (Zero-PII Out)",
                  "Messenger (Zero-PII režim)",
                  "Messenger (Zero-PII mód)",
                )}
              </option>
              <option value="whatsapp_group_sentry">
                {t(
                  "Group Chat (Silent Sentry)",
                  "Skupinový chat (Tichý Sentry)",
                  "Csoportos chat (Csendes Sentry)",
                )}
              </option>
              <option value="admin_full_crm">
                {t(
                  "Admin Direct (Full CRM Access)",
                  "Admin priamo (plný prístup CRM)",
                  "Admin közvetlen (teljes CRM hozzáférés)",
                )}
              </option>
            </select>
          </label>
        </div>
      </div>

      {/* Welcome Message */}
      <div>
        <label className={lbl}>
          {t(
            "Visitor Welcome Message (Optional)",
            "Uvítacia správa pre návštevníka (voliteľné)",
            "Üdvözlő üzenet látogatóknak (opcionális)",
          )}
          <input
            className={inp}
            value={editing.settings.chatWelcomeMessage || ""}
            onChange={(e) => setSetting("chatWelcomeMessage", e.target.value)}
            placeholder={t(
              "Hi! Enter your name to start chatting with us.",
              "Dobrý deň! Zadajte svoje meno a začnite konverzáciu.",
              "Üdvözöljük! Adja meg a nevét a beszélgetés indításához.",
            )}
          />
        </label>
      </div>

      {/* Shareable External Chat Link */}
      <div className="p-3 rounded-md bg-white border border-indigo-200/80 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-caption font-semibold text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              data-testid="chat-interface-public-enabled"
              checked={editing.settings.chatPublicEnabled !== false}
              onChange={(e) => setSetting("chatPublicEnabled", e.target.checked)}
            />
            <Link2 className="w-4 h-4 text-indigo-600" />
            <span>
              {t(
                "Enable Shareable External Chat Link (visitors enter their name & chat without CRM login)",
                "Povoliť zdieľateľný externý odkaz (návštevníci zadajú meno a píšu bez prihlásenia do CRM)",
                "Megosztható külső chat link engedélyezése (látogatók név megadásával, CRM belépés nélkül írhatnak)",
              )}
            </span>
          </label>
        </div>

        {editing.settings.chatPublicEnabled !== false && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {publicUrl ? (
              <>
                <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-gray-100 border border-gray-200 font-mono text-micro text-gray-800 truncate">
                  {publicUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(publicUrl);
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-micro font-semibold"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? t("Copied", "Skopírované", "Másolva") : t("Copy Link", "Kopírovať odkaz", "Link másolása")}</span>
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 text-micro font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{t("Open", "Otvoriť", "Megnyitás")}</span>
                </a>
                <button
                  type="button"
                  onClick={regenerateToken}
                  title={t("Regenerate link token (revokes previous link)", "Vygenerovať nový token (zneplatní starý odkaz)", "Új link token generálása (régi érvénytelenítése)")}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-white hover:bg-gray-50 text-gray-600 border border-gray-200 text-micro font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <p className="text-micro text-gray-500">
                {t(
                  "A unique shareable URL (/chat.html?token=…) will be generated automatically when you save this connector.",
                  "Jedinečný zdieľateľný odkaz (/chat.html?token=…) sa automaticky vygeneruje po uložení konektora.",
                  "Egyedi megosztható URL (/chat.html?token=…) automatikusan létrejön a mentéskor.",
                )}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
