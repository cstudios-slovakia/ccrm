import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  createChatInterfaceThread,
  deleteChatInterfaceThread,
  getChatInterfaceState,
  resetChatInterfaceThread,
  sendChatInterfaceMessage,
  setChatInterfaceThreadMode,
  uploadChatInterfaceAttachment,
  type ChatInterfaceAttachment,
  type ChatInterfaceState,
  type ChatInterfaceThread,
  type CompanyMailbox,
  type ConnectorType,
} from "../../utils/companyMailboxes";
import { ProviderLogo } from "../CompanyMailboxSettings";
import { formatMessengerText } from "../../utils/formatChatText";

interface EmailChatInterfaceLayoutProps {
  selectedAccount: {
    id: string;
    name: string;
    address: string;
    connectorType: ConnectorType;
    settings?: CompanyMailbox["settings"];
  };
  currentUser: { id?: string; name?: string } | null;
  canEdit: boolean;
  t: (en: string, sk: string, hu: string) => string;
}

export const EmailChatInterfaceLayout: React.FC<EmailChatInterfaceLayoutProps> = ({
  selectedAccount,
  currentUser,
  canEdit,
  t,
}) => {
  const [state, setState] = useState<ChatInterfaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const [filterKind, setFilterKind] = useState<"all" | "visitor" | "simulator">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [draftText, setDraftText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatInterfaceAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showTools, setShowTools] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // New Simulator Test Chat inline drawer
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newProfile, setNewProfile] = useState<
    "whatsapp" | "messenger" | "whatsapp_group_sentry" | "admin_full_crm"
  >("whatsapp");
  const [creatingThread, setCreatingThread] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadState = useCallback(async () => {
    try {
      const res = await getChatInterfaceState(selectedAccount.id);
      setState(res);
      setActionError(null);
      setSelectedThreadId((prev) =>
        prev && res.threads.some((th) => th.id === prev)
          ? prev
          : res.threads[0]?.id ?? "",
      );
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [selectedAccount.id]);

  useEffect(() => {
    setLoading(true);
    setSelectedThreadId("");
    setPendingAttachments([]);
    void loadState();
    const timer = setInterval(() => {
      if (!sending) void loadState();
    }, 3000);
    return () => clearInterval(timer);
  }, [loadState, sending]);

  const filteredThreads = useMemo(() => {
    const all = state?.threads ?? [];
    return all.filter((th) => {
      if (filterKind !== "all" && th.kind !== filterKind) return false;
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        th.name.toLowerCase().includes(q) ||
        (th.phone || "").toLowerCase().includes(q) ||
        (th.lastMessageText || "").toLowerCase().includes(q)
      );
    });
  }, [state?.threads, filterKind, searchQuery]);

  const activeThread: ChatInterfaceThread | null = useMemo(
    () =>
      filteredThreads.find((th) => th.id === selectedThreadId) ??
      state?.threads.find((th) => th.id === selectedThreadId) ??
      filteredThreads[0] ??
      null,
    [filteredThreads, state?.threads, selectedThreadId],
  );

  const activeMessages = activeThread
    ? state?.messages[activeThread.id] ?? []
    : [];

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeThread?.id, activeMessages.length, sending]);

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingThread) return;
    setCreatingThread(true);
    setActionError(null);
    try {
      const res = await createChatInterfaceThread({
        id: selectedAccount.id,
        name: newName.trim() || "Test Caller",
        phone: newPhone.trim(),
        channelProfile: newProfile,
      });
      setState(res);
      setSelectedThreadId(res.threadId);
      setNewName("");
      setNewPhone("");
      setNewChatOpen(false);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingThread(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeThread || uploading) return;
    setUploading(true);
    setActionError(null);
    try {
      const att = await uploadChatInterfaceAttachment(
        selectedAccount.id,
        activeThread.id,
        file,
      );
      setPendingAttachments((prev) => [...prev, att]);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSend = async () => {
    if (!activeThread || sending) return;
    const txt = draftText.trim();
    if (!txt && pendingAttachments.length === 0) return;
    setSending(true);
    setActionError(null);
    const prevDraft = draftText;
    const prevAtts = pendingAttachments;
    setDraftText("");
    setPendingAttachments([]);
    try {
      const res = await sendChatInterfaceMessage({
        id: selectedAccount.id,
        threadId: activeThread.id,
        text: txt,
        attachments: prevAtts,
      });
      setState(res);
    } catch (err: unknown) {
      setDraftText(prevDraft);
      setPendingAttachments(prevAtts);
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleModeChange = async (nextMode: "active" | "sentry" | "off") => {
    if (!activeThread) return;
    try {
      const res = await setChatInterfaceThreadMode({
        id: selectedAccount.id,
        threadId: activeThread.id,
        mode: nextMode,
      });
      setState(res);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResetThread = async (threadId: string) => {
    try {
      const res = await resetChatInterfaceThread(selectedAccount.id, threadId);
      setState(res);
      setPendingAttachments([]);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    try {
      const res = await deleteChatInterfaceThread(selectedAccount.id, threadId);
      setState(res);
      if (selectedThreadId === threadId) {
        setSelectedThreadId(res.threads[0]?.id ?? "");
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const profileBadgeLabel = (profile: ChatInterfaceThread["channelProfile"]) => {
    switch (profile) {
      case "messenger":
        return "Messenger Zero-PII";
      case "whatsapp_group_sentry":
        return "Group Sentry";
      case "admin_full_crm":
        return "Admin Full CRM";
      case "chat_interface":
        return "External Visitor";
      default:
        return "WhatsApp 1:1";
    }
  };

  return (
    <div
      data-testid="communication-chat-interface-layout"
      className="flex-1 min-w-0 grid grid-cols-1 ws-lg:grid-cols-12 gap-4 h-full max-h-full overflow-hidden"
    >
      {/* Left Column: Channel Info, Shareable Link & Thread List */}
      <div className="ws-lg:col-span-4 rounded-lg border border-indigo-500/30 bg-white shadow-xs flex flex-col h-full overflow-hidden text-left">
        <div className="p-4 border-b border-indigo-500/20 bg-gradient-to-r from-indigo-500/10 to-transparent space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-md bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 flex items-center justify-center shrink-0">
                <ProviderLogo type="chat_interface" className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-ui font-bold text-gray-900 truncate">
                  {selectedAccount.name}
                </div>
                <div className="text-micro text-indigo-700 truncate flex items-center gap-1">
                  <Bot className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {state?.linkedAgent
                      ? `${state.linkedAgent.name}${state.linkedAgent.model ? ` · ${state.linkedAgent.model}` : ""}`
                      : t("Human Live Chat", "Ľudský živý chat", "Emberi élő chat")}
                  </span>
                </div>
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                data-testid="ci-new-test-chat-btn"
                onClick={() => setNewChatOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-micro font-bold shadow-2xs shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("Test Chat", "Testovací chat", "Teszt chat")}</span>
              </button>
            )}
          </div>

          {/* Shareable External Link Bar */}
          {state?.publicEnabled && state.publicUrl && (
            <div className="flex items-center gap-1.5 p-2 rounded-md bg-white/90 border border-indigo-200/80">
              <span className="text-micro font-mono text-gray-600 truncate flex-1">
                {state.publicUrl}
              </span>
              <button
                type="button"
                data-testid="ci-copy-public-link"
                onClick={() => {
                  void navigator.clipboard?.writeText(state.publicUrl);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 1800);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-micro font-semibold shrink-0"
              >
                {copiedLink ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedLink ? t("Copied", "Skopírované", "Másolva") : t("Copy", "Kopírovať", "Másolás")}</span>
              </button>
              <a
                href={state.publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t("Open external chat link", "Otvoriť externý chat odkaz", "Külső chat link megnyitása")}
                className="p-1 rounded bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Inline New Simulator Thread Form */}
          {newChatOpen && (
            <form
              onSubmit={handleCreateThread}
              className="p-3 rounded-md bg-white border border-indigo-200 space-y-2 shadow-2xs"
            >
              <div className="flex items-center justify-between">
                <span className="type-overline text-indigo-700">
                  {t("New Test Conversation", "Nová testovacia konverzácia", "Új teszt beszélgetés")}
                </span>
                <button
                  type="button"
                  onClick={() => setNewChatOpen(false)}
                  className="text-gray-400 hover:text-gray-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                type="text"
                data-testid="ci-new-name-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t("Caller Name (e.g. Maria Test)", "Meno volajúceho", "Hívó neve")}
                className="w-full px-2.5 py-1.5 rounded border border-gray-200 text-caption"
              />
              <input
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder={t("Phone (optional, for WA match)", "Telefón (voliteľné)", "Telefon (opcionális)")}
                className="w-full px-2.5 py-1.5 rounded border border-gray-200 text-caption"
              />
              <select
                value={newProfile}
                onChange={(e) =>
                  setNewProfile(
                    e.target.value as
                      | "whatsapp"
                      | "messenger"
                      | "whatsapp_group_sentry"
                      | "admin_full_crm",
                  )
                }
                className="w-full px-2.5 py-1.5 rounded border border-gray-200 text-caption bg-white"
              >
                <option value="whatsapp">WhatsApp 1:1 (Caller-Isolated)</option>
                <option value="messenger">Messenger (Zero-PII Out)</option>
                <option value="whatsapp_group_sentry">Group Chat (Silent Sentry)</option>
                <option value="admin_full_crm">Admin Direct (Full CRM)</option>
              </select>
              <button
                type="submit"
                disabled={creatingThread}
                className="w-full py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-micro font-bold disabled:opacity-50"
              >
                {creatingThread ? t("Creating…", "Vytváram…", "Létrehozás…") : t("Start Test Chat", "Spustiť testovací chat", "Teszt indítása")}
              </button>
            </form>
          )}

          {/* Filter & Search */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: "all", label: t("All", "Všetko", "Összes") },
                { id: "visitor", label: t("Visitors", "Návštevníci", "Látogatók") },
                { id: "simulator", label: t("Test Chats", "Testy", "Tesztek") },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 rounded-full text-micro font-semibold transition-colors ${
                  filterKind === tab.id
                    ? "bg-indigo-600 text-white"
                    : "bg-white text-gray-600 border border-gray-200 hover:bg-indigo-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Search chats…", "Hľadať chaty…", "Beszélgetések keresése…")}
              className="w-full pl-8 pr-3 py-1.5 rounded-md border border-gray-200 bg-white text-caption focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        {/* Thread List */}
        <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
          {loading && !state ? (
            <div className="p-6 text-center text-caption text-gray-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t("Loading chats…", "Načítavam chaty…", "Betöltés…")}</span>
            </div>
          ) : filteredThreads.length === 0 ? (
            <div className="p-6 text-center text-caption text-gray-500 space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto text-indigo-300" />
              <p>
                {t(
                  "No conversations yet. Click \"+ Test Chat\" to test the agent, or share the public chat link.",
                  "Zatiaľ žiadne konverzácie. Kliknite na „+ Testovací chat“ alebo zdieľajte externý odkaz.",
                  "Még nincs beszélgetés. Kattintson a „+ Teszt chat” gombra, vagy ossza meg a nyilvános linket.",
                )}
              </p>
            </div>
          ) : (
            filteredThreads.map((th) => {
              const isSelected = activeThread?.id === th.id;
              return (
                <div
                  key={th.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedThreadId(th.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setSelectedThreadId(th.id);
                  }}
                  className={`group p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                    isSelected ? "bg-indigo-50/85" : "hover:bg-gray-50"
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 font-bold text-caption ${
                      th.kind === "visitor"
                        ? "bg-emerald-500/15 text-emerald-700"
                        : "bg-indigo-500/15 text-indigo-700"
                    }`}
                  >
                    {th.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-caption font-bold text-gray-900 truncate">
                        {th.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-micro font-bold uppercase shrink-0 ${
                          th.mode === "active"
                            ? "bg-emerald-100 text-emerald-800"
                            : th.mode === "sentry"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {th.mode}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-micro text-gray-500 mt-0.5">
                      <span className="px-1 py-0.2 rounded bg-white border border-gray-200 font-semibold">
                        {th.kind === "visitor" ? "VISITOR" : "TEST"}
                      </span>
                      <span className="truncate">{profileBadgeLabel(th.channelProfile)}</span>
                    </div>
                    {th.lastMessageText && (
                      <div className="text-micro text-gray-500 truncate mt-1">
                        {th.lastMessageText}
                      </div>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        title={t("Reset thread", "Resetovať chat", "Chat alaphelyzetbe állítása")}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleResetThread(th.id);
                        }}
                        className="p-1 rounded hover:bg-indigo-100 text-gray-500 hover:text-indigo-700"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={t("Delete thread", "Odstrániť chat", "Chat törlése")}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteThread(th.id);
                        }}
                        className="p-1 rounded hover:bg-rose-100 text-gray-500 hover:text-rose-700"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Active Conversation */}
      <div className="ws-lg:col-span-8 rounded-lg border border-gray-200 bg-white shadow-xs flex flex-col h-full overflow-hidden text-left">
        {!activeThread ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-gray-500 space-y-3">
            <MessageSquare className="w-10 h-10 text-indigo-300" />
            <div className="text-ui font-bold text-gray-800">
              {t("Select or start a conversation", "Vyberte alebo začnite konverzáciu", "Válasszon vagy indítson beszélgetést")}
            </div>
            <p className="text-caption max-w-md">
              {t(
                "Use \"+ Test Chat\" on the left to chat directly with the linked AI Agent, or copy your shareable external link to receive visitor chats here.",
                "Kliknite na „+ Testovací chat“ vľavo pre priame testovanie agenta, alebo zdieľajte verejný odkaz.",
                "Kattintson a bal oldali „+ Teszt chat” gombra az ügynök teszteléséhez, vagy ossza meg a nyilvános linket.",
              )}
            </p>
            {canEdit && (
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-caption font-bold"
              >
                <Plus className="w-4 h-4" />
                <span>{t("New Test Chat", "Nový testovací chat", "Új teszt chat")}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-gray-50/70">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-ui font-bold text-gray-900 truncate">
                    {activeThread.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-micro font-semibold">
                    {profileBadgeLabel(activeThread.channelProfile)}
                  </span>
                </div>
                <div className="text-micro text-gray-500 font-mono truncate">
                  {[activeThread.phone, activeThread.email, activeThread.chatId]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {state?.linkedAgent && (
                  <div className="inline-flex rounded-md border border-gray-200 bg-white p-0.5">
                    {(["active", "sentry", "off"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => void handleModeChange(m)}
                        className={`px-2 py-1 rounded text-micro font-bold uppercase transition-colors ${
                          activeThread.mode === m
                            ? m === "active"
                              ? "bg-emerald-600 text-white"
                              : m === "sentry"
                                ? "bg-amber-500 text-white"
                                : "bg-gray-700 text-white"
                            : "text-gray-600 hover:bg-gray-100"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowTools((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-semibold text-gray-700"
                >
                  {showTools ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{t("Tools", "Nástroje", "Eszközök")}</span>
                </button>

                {canEdit && (
                  <button
                    type="button"
                    data-testid="ci-reset-thread-btn"
                    onClick={() => void handleResetThread(activeThread.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-gray-200 bg-white hover:bg-rose-50 text-micro font-semibold text-gray-700 hover:text-rose-700"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t("Reset Chat", "Resetovať", "Újraindítás")}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Role Banner */}
            <div
              className={`px-4 py-1.5 border-b text-micro font-medium flex items-center justify-between gap-2 shrink-0 ${
                activeThread.kind === "visitor"
                  ? "bg-emerald-50/70 border-emerald-200/70 text-emerald-800"
                  : "bg-indigo-50/70 border-indigo-200/70 text-indigo-800"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 shrink-0" />
                {activeThread.kind === "visitor"
                  ? t(
                      `Replying as Coordinator (${currentUser?.name || "Staff"}) — sending a message switches Active visitors to Sentry handover.`,
                      `Odpovedáte ako koordinátor (${currentUser?.name || "Tím"}) — odpoveď prepne aktívneho návštevníka do Sentry režimu.`,
                      `Koordinátorként válaszol (${currentUser?.name || "Csapat"}) — válaszadáskor az Aktív látogató Sentry módba vált.`,
                    )
                  : t(
                      "Testing as Visitor → messages trigger the linked AI Agent through the selected harness.",
                      "Testujete ako návštevník → správy spúšťajú prepojeného AI agenta cez zvolený harness.",
                      "Látogatóként tesztel → az üzenetek a kiválasztott harness-en keresztül futtatják a csatolt AI ügynököt.",
                    )}
              </span>
              {state?.linkedAgent?.skillName && (
                <span className="font-mono truncate">
                  {state.linkedAgent.skillName}
                </span>
              )}
            </div>

            {actionError && (
              <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-700 text-caption flex items-center justify-between gap-2">
                <span>{actionError}</span>
                <button type="button" onClick={() => setActionError(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Message Stream */}
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto p-4 space-y-3 bg-indigo-500/[0.02]"
            >
              {activeMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-caption text-gray-400">
                  {t(
                    "Type a message below to start this conversation.",
                    "Napíšte správu nižšie a začnite konverzáciu.",
                    "Írjon üzenetet alul a beszélgetés indításához.",
                  )}
                </div>
              ) : (
                activeMessages.map((msg) => {
                  const isRight =
                    activeThread.kind === "simulator"
                      ? msg.role === "visitor"
                      : msg.role === "coordinator" || msg.role === "assistant";
                  const isSystem = msg.role === "system";

                  if (isSystem) {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <div className="px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-micro font-medium flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          <span>{msg.text}</span>
                          {showTools && msg.steps && msg.steps.length > 0 && (
                            <span className="font-mono opacity-80">
                              ({msg.steps.map((s) => s.label).join(", ")})
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isRight ? "items-end" : "items-start"}`}
                    >
                      <div className="text-micro text-gray-400 px-1 mb-0.5 flex items-center gap-1.5">
                        <span className="font-semibold text-gray-600">{msg.author}</span>
                        <span>· {msg.timestamp}</span>
                        {showTools && msg.model && (
                          <span className="font-mono text-gray-400">({msg.model})</span>
                        )}
                      </div>
                      <div
                        className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-caption whitespace-pre-wrap break-words shadow-2xs ${
                          msg.role === "visitor"
                            ? isRight
                              ? "bg-indigo-600 text-white"
                              : "bg-white border border-gray-200 text-gray-900"
                            : msg.role === "coordinator"
                              ? "bg-emerald-600 text-white"
                              : "bg-white border border-indigo-200/80 text-gray-900"
                        }`}
                      >
                        {formatMessengerText(msg.text)}

                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {msg.attachments.map((att) =>
                              att.mimeType?.startsWith("image/") && att.url ? (
                                <a
                                  key={att.id}
                                  href={att.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block"
                                >
                                  <img
                                    src={att.url}
                                    alt={att.fileName}
                                    className="max-w-48 max-h-40 rounded-md border border-gray-200/80"
                                  />
                                </a>
                              ) : (
                                <a
                                  key={att.id}
                                  href={att.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/90 text-gray-800 border border-gray-200 text-micro font-semibold"
                                >
                                  <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <span className="truncate max-w-44">{att.fileName}</span>
                                </a>
                              ),
                            )}
                          </div>
                        )}
                      </div>

                      {showTools && msg.steps && msg.steps.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1 max-w-[78%]">
                          {msg.steps.map((st) => (
                            <span
                              key={st.id}
                              title={st.detail || st.tool}
                              className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/70 text-indigo-700 text-micro font-medium"
                            >
                              {st.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
              {sending && (
                <div className="flex flex-col items-start">
                  <div
                    aria-label={t("Typing", "Píše", "Gépel")}
                    className="rounded-xl px-3.5 py-2.5 bg-white border border-indigo-200/80 shadow-2xs inline-flex items-center gap-1"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "0ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "150ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "300ms" }} />
                  </div>
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="p-3 border-t border-gray-200 bg-white space-y-2 shrink-0">
              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingAttachments.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-micro font-semibold"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span className="truncate max-w-44">{att.fileName}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))
                        }
                        className="hover:text-rose-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.txt"
                  className="hidden"
                  onChange={handleUploadFile}
                />
                <button
                  type="button"
                  disabled={!canEdit || uploading}
                  onClick={() => fileInputRef.current?.click()}
                  title={t("Attach file (PDF, image, DOCX)", "Priložiť súbor (PDF, obrázok, DOCX)", "Fájl csatolása (PDF, kép, DOCX)")}
                  className="p-2.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-600 disabled:opacity-40 shrink-0"
                >
                  {uploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Paperclip className="w-4 h-4" />
                  )}
                </button>
                <textarea
                  data-testid="ci-message-input"
                  rows={1}
                  disabled={!canEdit || sending}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    activeThread.kind === "visitor"
                      ? t(
                          `Reply as ${currentUser?.name || "Coordinator"} to ${activeThread.name}…`,
                          `Odpovedať pre ${activeThread.name}…`,
                          `Válasz küldése (${activeThread.name})…`,
                        )
                      : t(
                          `Message ${state?.linkedAgent?.name || "Agent"} as ${activeThread.name}…`,
                          `Napísať správy agentovi ako ${activeThread.name}…`,
                          `Üzenet küldése az ügynöknek (${activeThread.name})…`,
                        )
                  }
                  className="flex-1 resize-none px-3 py-2 rounded-lg border border-gray-200 text-ui focus:outline-none focus:border-indigo-500 max-h-32"
                />
                <button
                  type="button"
                  data-testid="ci-send-btn"
                  disabled={
                    !canEdit ||
                    sending ||
                    (!draftText.trim() && pendingAttachments.length === 0)
                  }
                  onClick={() => void handleSend()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-caption font-bold disabled:opacity-40 shrink-0"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>{t("Send", "Odoslať", "Küldés")}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
