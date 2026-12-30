import React, { useState, useMemo, useEffect, useCallback } from "react";
import { SectionIcon } from "./icons/SectionIcon";
import { StickyHScrollbar } from "./ui/StickyHScrollbar";
import { collectTicketAttachments, mergeTicketAttachments } from "../utils/ticketAttachments";
import {
  Ticket as TicketIcon,
  Plus,
  Search,
  Mail,
  Settings,
  Rows3,
  LayoutGrid,
  Clock,
  AlertTriangle,
  CheckCircle2,
  User,
  Briefcase,
  Send,
  Lock,
  Trash2,
  Archive,
  ArchiveRestore,
  CheckSquare,
  Timer,
  ShieldCheck,
  Terminal,
  Image as ImageIcon,
  X,
  RefreshCw,
  Edit3,
  Phone,
  MapPin,
  Globe,
  Repeat,
  Unlink,
  ArrowLeft,
  MessageSquare,
  CloudCheck,
  Check,
  PencilLine,
  Calendar,
  FileText,
  ArrowDown,
  ArrowUp,
  Minus,
  Flame,
  Bug,
  HelpCircle,
  Sparkles,
  CreditCard,
  UserCheck,
} from "lucide-react";
import { AgencyWorkerSelect } from "./agency/AgencyWorkerSelect";
import { QuickTaskModal, type ComposerOrigin } from "./QuickTaskModal";
import { TaskComposerBar } from "./TaskComposerBar";
import { TicketDevSpecsSection } from "./devSpecs/EntityDevSpecsPanel";
import { linkDevSpec, type DevSpecSummary } from "../utils/devSpecsApi";
import { buildLinkedEmailHash, getTicketLinkedEmails, unlinkEmailFromTicket } from "../utils/ticketEmailLinks";
import { buildLeadFromTicket, ticketPatchForCreatedLead } from "../utils/ticketToLead";
import { TicketCreateLeadButton } from "./tickets/TicketCreateLeadButton";
import type {
  Ticket,
  TicketAttachment,
  TicketMessage,
  TicketTimelineEventType,
  TicketPriority,
  TicketType,
  TicketStatusDefinition,
  TicketSettings,
  SupportContract,
  Project,
  ProjectType,
  Lead,
  Task,
  UserProfile,
  Employee,
} from "../types";
import { getTranslation, type Language } from "../utils/translations";
import type { ModuleAccess } from "../utils/permissions";
import { FULL_MODULE_ACCESS } from "../utils/permissions";
import {
  DEFAULT_TICKET_STATUSES,
  DEFAULT_TICKET_SETTINGS,
  PRIORITY_COLORS,
  ticketStatusColor,
  ticketStatusLabel,
  ticketTypeColor,
  isClosedTicketStatus,
  evaluateTicketSla,
  computeSlaDueDates,
  findTicketSupportContract,
  generateTicketNumber,
  formatDurationMinutes,
  parseDurationColonInput,
  sanitizeColonTimeDraft,
  ticketLoggedTotalAdjustment,
  computeProjectRetainerUsage,
} from "../utils/tickets";
import { doneTaskState, isDoneTaskState } from "../utils/projectTasks";
import { buildTicketPerfIndex, getIndexedClientForTicket, getIndexedProjectName, getIndexedTicketType } from "../utils/ticketPerfIndex";
import { useProgressiveSlice } from "../hooks/useProgressiveSlice";
import {
  nowLocalStamp,
  todayLocal,
  formatDateLocalized,
  formatTimestampLocalized,
} from "../utils/localTime";
import { EntityHeader, PageHeader, Tabs } from "./layout";
import { CustomSelect } from "./ui/CustomSelect";
import { ClientSelect } from "./ui/ClientSelect";
import {
  TicketRichHtmlEditor,
  TicketHtmlContent,
  TicketAttachmentsList,
  isImageAttachment,
  isRichTextEmpty,
} from "./ui/TicketRichHtmlEditor";
import { useListFilter } from "../hooks/useListFilter";
import { FacetedMultiSelect } from "./ui/FacetedMultiSelect";
import { PinnedFilterChips } from "./ui/PinnedFilterChips";
import { useTicketFacets, type TicketKpiBucket } from "./tickets/useTicketFacets";
import { useTicketTimeEntries } from "../hooks/useTimeEntries";
import { useTimeTracking } from "../hooks/useTimeTracking";
import { createEntry, deleteEntry, listProjectUsage, updateEntry, type UsageEntry } from "../utils/timeTrackingApi";
import { PRODUCT_NAME } from "../utils/brand";
import { deleteListRecordNow } from "../utils/deleteListRecord";
import { asLang } from "../utils/undoMessages";
import { EntityBadge } from "./tremor/EntityBadge";
import { returnLabel, useReturnRoute, withReturn } from "../utils/returnRoute";
import { recordHref } from "../utils/clientRecord";
import { entityAccentStyle } from "../utils/entityAccent";
import { useQuickAddRequest } from "../utils/quickAdd";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";
import { foldSearch, includesFolded } from "../utils/searchText";

/** Single time input in H:MM format (e.g. 1:30 for 90 minutes) with a permanent preset ":" */
const ColonTimeInput: React.FC<{
  value: string;
  onChange: (next: string) => void;
  className?: string;
  title?: string;
  autoFocus?: boolean;
}> = ({ value, onChange, className = "", title, autoFocus }) => {
  const displayVal = value.includes(":") ? value : sanitizeColonTimeDraft(value);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const pos = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? pos;
    const colonIdx = displayVal.indexOf(":");

    if (e.key === ":" || e.key === ";" || e.key === "." || e.key === ",") {
      e.preventDefault();
      if (colonIdx >= 0) {
        requestAnimationFrame(() => {
          input.setSelectionRange(colonIdx + 1, displayVal.length);
        });
      }
      return;
    }

    if (e.key === "Backspace" && pos === end && colonIdx >= 0 && pos === colonIdx + 1) {
      e.preventDefault();
      if (colonIdx > 0) {
        const nextLeft = displayVal.slice(0, colonIdx - 1);
        const nextRight = displayVal.slice(colonIdx + 1);
        const nextVal = `${nextLeft}:${nextRight}`;
        onChange(nextVal);
        const newCursor = Math.max(0, colonIdx - 1);
        requestAnimationFrame(() => {
          input.setSelectionRange(newCursor, newCursor);
        });
      } else {
        requestAnimationFrame(() => {
          input.setSelectionRange(0, 0);
        });
      }
      return;
    }

    if (e.key === "Delete" && pos === end && colonIdx >= 0 && pos === colonIdx) {
      e.preventDefault();
      requestAnimationFrame(() => {
        input.setSelectionRange(colonIdx + 1, colonIdx + 1);
      });
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      autoFocus={autoFocus}
      value={displayVal}
      title={title}
      onChange={(e) => onChange(sanitizeColonTimeDraft(e.target.value))}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        const mins = parseDurationColonInput(displayVal);
        onChange(formatDurationMinutes(mins));
      }}
      placeholder="0:00"
      className={className}
    />
  );
};

interface TicketsViewProps {
  initialSelectedTicketId?: string;
  tickets: Ticket[];
  setTickets: React.Dispatch<React.SetStateAction<Ticket[]>>;
  supportContracts: SupportContract[];
  setSupportContracts: React.Dispatch<React.SetStateAction<SupportContract[]>>;
  ticketStatuses: TicketStatusDefinition[];
  ticketSettings: TicketSettings;
  projects: Project[];
  projectTypes?: ProjectType[];
  leads: Lead[];
  setLeads?: React.Dispatch<React.SetStateAction<Lead[]>>;
  leadStates?: string[];
  leadSources?: string[];
  canCreateLead?: boolean;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  taskStates: string[];
  users: UserProfile[];
  employees?: Employee[];
  currentUser?: UserProfile | null;
  userLanguage: Language;
  access?: ModuleAccess;
  settingsAccess?: ModuleAccess;
  onRefreshSync?: () => void;
  onNavigate?: (route: string) => void;
  /** `tickets.time`: the time list, the log form and the running timer on a ticket. */
  canSeeTicketTime?: boolean;
  /** May start a timer (`time_tracking` edit). */
  canTrackTime?: boolean;
  /** True when the opt-in Agency & Workforce Leasing module is active. */
  agencyEnabled?: boolean;
  canManageDevSpecs?: boolean;
}

export const TicketsView: React.FC<TicketsViewProps> = ({
  initialSelectedTicketId,
  tickets,
  setTickets,
  supportContracts,
  setSupportContracts,
  ticketStatuses = DEFAULT_TICKET_STATUSES,
  ticketSettings = DEFAULT_TICKET_SETTINGS,
  projects,
  projectTypes = [],
  leads,
  setLeads,
  leadStates,
  leadSources,
  canCreateLead = false,
  tasks,
  setTasks,
  taskStates,
  users,
  employees = [],
  currentUser,
  userLanguage,
  access = FULL_MODULE_ACCESS,
  settingsAccess = FULL_MODULE_ACCESS,
  onRefreshSync,
  onNavigate,
  canSeeTicketTime = false,
  canTrackTime = false,
  agencyEnabled = false,
  canManageDevSpecs = false,
}) => {
  // Opened from a related record (a project, a client…): "back" returns there, not to the list.
  const returnRoute = useReturnRoute();
  const t = (en: string, sk: string, hu: string) =>
    userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;

  const canEdit = access.edit;
  const canDelete = access.edit && access.delete;

  // Unified employee + user list for assigning tickets and linked tasks
  const assigneeOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; badge?: string }>();
    for (const emp of employees) {
      if (emp.isActive === false) continue;
      const name = (emp.name || "").trim();
      if (!name) continue;
      map.set(name.toLowerCase(), {
        value: name,
        label: emp.position ? `${name} (${emp.position})` : name,
        badge: emp.position || t("Employee", "Zamestnanec", "Alkalmazott"),
      });
    }
    for (const u of users) {
      const name = (u.name || "").trim();
      if (!name) continue;
      if (!map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), {
          value: name,
          label: name,
          badge: u.role || t("User", "Používateľ", "Felhasználó"),
        });
      }
    }
    return Array.from(map.values());
  }, [employees, users, userLanguage]);

  const orderedStatuses = useMemo(
    () =>
      [...ticketStatuses].sort(
        (a, b) => (a.sortOrder ?? a.order ?? 0) - (b.sortOrder ?? b.order ?? 0),
      ),
    [ticketStatuses],
  );

  const priorityOptions = useMemo(
    () => [
      {
        value: "low" as TicketPriority,
        label: t("Low", "Nízka", "Alacsony"),
        icon: <ArrowDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />,
      },
      {
        value: "normal" as TicketPriority,
        label: t("Normal", "Normálna", "Normál"),
        icon: <Minus className="h-3.5 w-3.5 text-sky-500 shrink-0" />,
      },
      {
        value: "high" as TicketPriority,
        label: t("High", "Vysoká", "Magas"),
        icon: <ArrowUp className="h-3.5 w-3.5 text-amber-500 shrink-0" />,
      },
      {
        value: "critical" as TicketPriority,
        label: t("Critical", "Kritická", "Kritikus"),
        icon: <Flame className="h-3.5 w-3.5 text-rose-600 shrink-0" />,
      },
    ],
    [userLanguage],
  );

  const priorityLabel = (p: string) => priorityOptions.find((o) => o.value === p)?.label ?? p;
  const sourceLabel = (src?: string) => {
    const k = String(src || "manual").toLowerCase();
    if (k === "manual") return t("Manual", "Ručne", "Kézi");
    if (k === "email") return t("E-mail", "E-mail", "E-mail");
    if (k === "whatsapp") return "WhatsApp";
    if (k === "phone") return t("Phone", "Telefón", "Telefon");
    if (k === "web" || k === "portal") return t("Web", "Web", "Web");
    return src || "";
  };

  const ticketTypeOptions = useMemo(
    () => [
      {
        value: "bug" as TicketType,
        label: t("Bug / Error", "Chyba / Bug", "Hiba / Bug"),
        icon: <Bug className="h-3.5 w-3.5 text-rose-500 shrink-0" />,
      },
      {
        value: "question" as TicketType,
        label: t("Question", "Otázka", "Kérdés"),
        icon: <HelpCircle className="h-3.5 w-3.5 text-sky-500 shrink-0" />,
      },
      {
        value: "feature_request" as TicketType,
        label: t("Feature Request", "Požiadavka", "Fejlesztési kérés"),
        icon: <Sparkles className="h-3.5 w-3.5 text-purple-500 shrink-0" />,
      },
      {
        value: "incident" as TicketType,
        label: t("Incident", "Výpadok", "Incidens"),
        icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />,
      },
      {
        value: "billing" as TicketType,
        label: t("Billing", "Fakturácia", "Számlázás"),
        icon: <CreditCard className="h-3.5 w-3.5 text-emerald-500 shrink-0" />,
      },
    ],
    [userLanguage],
  );

  // Filters & view state
  const [boardEl, setBoardEl] = useState<HTMLElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [kpiBucket, setKpiBucket] = useListFilter<TicketKpiBucket>("tickets.bucket", "all_open");
  const [archiveScope, setArchiveScope] = useListFilter<"active" | "archived">("tickets.archive", "active");
  const [viewMode, setViewMode] = useListFilter<"table" | "board">("tickets.viewMode", "table");

  // Selected Ticket for Full Detail View
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(
    initialSelectedTicketId || null,
  );

  useEffect(() => {
    setSelectedTicketId(initialSelectedTicketId || null);
  }, [initialSelectedTicketId]);

  const ticketTime = useTicketTimeEntries(canSeeTicketTime ? selectedTicketId : null, canSeeTicketTime);
  const timeTracker = useTimeTracking();
  const shownTimeEntries = useMemo(() => {
    if (!canSeeTicketTime) return [];
    return ticketTime.entries.map((entry) => ({
      id: entry.id,
      ticketId: entry.ticketId || undefined,
      userName: users.find((u) => u.id === entry.userId)?.name || "",
      minutes: Math.round((entry.durationSec || 0) / 60),
      billable: entry.billable,
      note: entry.legacyNote,
      description: entry.legacyNote,
      loggedAt: entry.startAt || `${entry.entryDate} 12:00:00`,
      createdAt: entry.createdAt,
    }));
  }, [canSeeTicketTime, ticketTime.entries, users]);

  const [projectUsage, setProjectUsage] = useState<UsageEntry[]>([]);
  useEffect(() => {
    const projectId = tickets.find((tk) => tk.id === selectedTicketId)?.projectId;
    if (!projectId || !canSeeTicketTime) {
      setProjectUsage([]);
      return;
    }
    let live = true;
    listProjectUsage(projectId)
      .then((rows) => { if (live) setProjectUsage(rows); })
      .catch(() => { if (live) setProjectUsage([]); });
    return () => { live = false; };
  }, [tickets, selectedTicketId, canSeeTicketTime, timeTracker.version]);

  const selectedTicket = useMemo(() => {
    if (!selectedTicketId) return null;
    const lower = selectedTicketId.toLowerCase();
    return (
      tickets.find(
        (tk) =>
          tk.id === selectedTicketId ||
          (tk.ticketNumber || "").toLowerCase() === lower,
      ) || null
    );
  }, [tickets, selectedTicketId]);

  // In-place subject editing in EntityHeader
  const [isEditingSubject, setIsEditingSubject] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState("");

  // In-place description editing in Ticket Card
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [descriptionAttachmentsDraft, setDescriptionAttachmentsDraft] = useState<
    TicketAttachment[]
  >([]);

  // Pairing pickers in Left Column
  const [pickingProject, setPickingProject] = useState(false);
  const [pickingClient, setPickingClient] = useState(false);

  // Right column active tab & timeline event logger state (matches Leads timeline)
  const [ticketSpecs, setTicketSpecs] = useState<DevSpecSummary[]>([]);
  const [inheritTicketSpecs, setInheritTicketSpecs] = useState(true);
  const [detailRightTab, setDetailRightTab] = useState<
    "timeline" | "tasks" | "time"
  >("timeline");
  const [timelineEventType, setTimelineEventType] =
    useState<TicketTimelineEventType | null>(null);
  const [timelineEventDate, setTimelineEventDate] = useState<string>(() =>
    todayLocal(),
  );
  const [timelineEventTime, setTimelineEventTime] = useState<string>(() =>
    nowLocalStamp().slice(11, 16),
  );
  const [replyBody, setReplyBody] = useState("");
  const [sendViaEmail, setSendViaEmail] = useState(true);
  const [replyAttachments, setReplyAttachments] = useState<TicketAttachment[]>([]);
  const [isSendingReply, setIsSendingReply] = useState(false);

  // Inline timeline event editing state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgBody, setEditingMsgBody] = useState<string>("");
  const [editingMsgAttachments, setEditingMsgAttachments] = useState<
    TicketAttachment[]
  >([]);

  // Reset detail-local edit modes when switching tickets
  useEffect(() => {
    setIsEditingSubject(false);
    setIsEditingDescription(false);
    setPickingProject(false);
    setPickingClient(false);
    setEditingMsgId(null);
    setTimelineEventType(null);
    setTimelineEventDate(todayLocal());
    setTimelineEventTime(nowLocalStamp().slice(11, 16));
  }, [selectedTicketId]);

  // Create Ticket Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSubject, setNewSubject] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newTicketAttachments, setNewTicketAttachments] = useState<TicketAttachment[]>([]);
  const [newPriority, setNewPriority] = useState<TicketPriority>("normal");
  const [newType, setNewType] = useState<TicketType>("bug");
  const [newProjectId, setNewProjectId] = useState<string>("");
  const [newLeadId, setNewLeadId] = useState<string>("");
  const [newAgencyWorkerId, setNewAgencyWorkerId] = useState<string>("");
  const [newContractId] = useState<string>("");
  const [newReporterName, setNewReporterName] = useState("");
  const [newReporterEmail, setNewReporterEmail] = useState("");
  const [newAssignee, setNewAssignee] = useState<string>(currentUser?.name || "");
  // Header "Add new" → Support ticket.
  useQuickAddRequest(["ticket"], () => { if (canEdit) setShowCreateModal(true); });

  // Support Contracts Modal state
  const [showContractsModal, setShowContractsModal] = useState(false);
  const [contractName, setContractName] = useState("");
  const [contractProjectId, setContractProjectId] = useState("");
  const [contractLeadId] = useState("");
  const [contractHours, setContractHours] = useState<number>(10);
  const [contractRate] = useState<number>(65);
  const [contractTier] = useState<"standard" | "priority" | "enterprise">("standard");

  // Task creation from ticket state (inline composer in Tasks tab, floating modal from sidebar)
  const [taskComposerOpen, setTaskComposerOpen] = useState(false);
  const [taskComposerInline, setTaskComposerInline] = useState(true);
  const [taskComposerOrigin, setTaskComposerOrigin] = useState<ComposerOrigin | undefined>(undefined);
  const [taskComposerDictate, setTaskComposerDictate] = useState(false);
  const [taskComposerReturned, setTaskComposerReturned] = useState(false);
  const [quickTaskAssignee, setQuickTaskAssignee] = useState<string>(
    () => currentUser?.name || "",
  );
  useEffect(() => {
    setQuickTaskAssignee(
      selectedTicket?.assignedUsers?.[0] ||
        currentUser?.name ||
        assigneeOptions[0]?.value ||
        "",
    );
  }, [selectedTicket?.id]);

  // Time entry form & admin edit state
  const [logMinutes, setLogMinutes] = useState<string>("0:30");
  const [logDesc, setLogDesc] = useState<string>("");
  const [logBillable] = useState<boolean>(true);
  const [isEditingTotalTime, setIsEditingTotalTime] = useState<boolean>(false);
  const [editingTotalTimeDraft, setEditingTotalTimeDraft] = useState<string>("0:00");
  const [editingTimeEntryId, setEditingTimeEntryId] = useState<string | null>(null);
  const [editingTimeEntryDuration, setEditingTimeEntryDuration] = useState<string>("0:30");
  const [editingTimeEntryNote, setEditingTimeEntryNote] = useState<string>("");
  const [msgLimit, setMsgLimit] = useState({ id: "", count: 40 });
  const isAdminUser =
    (currentUser?.role || "").toLowerCase() === "admin" || canEdit;

  // Email polling state
  const [isPollingImap, setIsPollingImap] = useState(false);

  // O(1) lookup index for Project, Client, and Ticket Type resolution
  const untitledProjectLabel = t("Untitled Project", "Projekt bez názvu", "Névtelen projekt");
  const ticketPerfIndex = useMemo(
    () => buildTicketPerfIndex(ticketTypeOptions, projects, leads, untitledProjectLabel),
    [ticketTypeOptions, projects, leads, untitledProjectLabel],
  );
  const getProjectName = (projectId?: string | null) => getIndexedProjectName(ticketPerfIndex, projectId);
  const getClientForTicket = (tk: Ticket): Lead | null => getIndexedClientForTicket(ticketPerfIndex, tk);

  // KPI Counts
  const kpiCounts = useMemo(() => {
    const active = tickets.filter((tk) => !tk.archived && !tk.isArchived);
    let allOpen = 0;
    let unassigned = 0;
    let waitingClient = 0;
    let slaRisk = 0;
    let resolved = 0;

    for (const tk of active) {
      const closed = isClosedTicketStatus(tk.status, ticketStatuses);
      if (closed) {
        resolved++;
      } else {
        allOpen++;
        if (!tk.assignedUsers || tk.assignedUsers.length === 0) {
          unassigned++;
        }
        if (tk.status === "waiting_client") {
          waitingClient++;
        }
        const sla = evaluateTicketSla(tk, ticketStatuses);
        if (sla.state === "warning" || sla.state === "breached") {
          slaRisk++;
        }
      }
    }
    return {
      allOpen,
      unassigned,
      waitingClient,
      slaRisk,
      resolved,
      total: active.length,
    };
  }, [tickets, ticketStatuses]);

  // Filtered Tickets: faceted status / priority / project / assignee (see useTicketFacets).
  const matchesSearch = useCallback(
    (tk: Ticket) => {
      if (!searchQuery.trim()) return true;
      const q = foldSearch(searchQuery);
      return includesFolded(q, tk.ticketNumber, tk.subject, tk.reporterEmail, tk.reporterName, getIndexedProjectName(ticketPerfIndex, tk.projectId), getIndexedClientForTicket(ticketPerfIndex, tk)?.name);
    },
    [searchQuery, ticketPerfIndex],
  );
  const facets = useTicketFacets({
    tickets,
    ticketStatuses,
    statusOptions: orderedStatuses.map((s) => {
      const sKey = s.key || s.id;
      return {
        value: sKey,
        label: ticketStatusLabel(sKey, userLanguage, ticketStatuses),
        color: s.color || ticketStatusColor(sKey, ticketStatuses),
      };
    }),
    priorityOptions: [...priorityOptions].reverse().map((o) => ({ value: o.value, label: o.label })),
    typeOptions: ticketTypeOptions.map((o) => ({ value: o.value, label: o.label, color: ticketTypeColor(o.value) })),
    projectOptions: projects.map((p) => ({ value: p.id, label: getProjectName(p.id) || p.id })),
    agentOptions: users.map((u) => ({ value: u.name, label: u.name })),
    unassignedLabel: t("Unassigned", "Nepriradené", "Nincs felelős"),
    archiveScope,
    kpiBucket,
    viewMode,
    matchesSearch,
  });
  const filteredTickets = facets.filteredTickets;
  const ticketSliceKey = `${searchQuery}|${archiveScope}|${kpiBucket}|${viewMode}|${JSON.stringify(facets.selection)}`;
  const ticketSlice = useProgressiveSlice(filteredTickets, { initial: 80, step: 80, resetKey: ticketSliceKey });

  // Kanban drag-and-drop state
  const [draggedTicketId, setDraggedTicketId] = useState<string | null>(null);
  const [dragOverStatusKey, setDragOverStatusKey] = useState<string | null>(
    null,
  );

  const createStatusChangeMessage = (
    tk: Ticket,
    oldStatus: string,
    nextStatus: string,
    createdAt: string,
  ): TicketMessage => {
    const oldLabel = ticketStatusLabel(oldStatus, userLanguage, ticketStatuses);
    const newLabel = ticketStatusLabel(
      nextStatus,
      userLanguage,
      ticketStatuses,
    );
    return {
      id: `tmsg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ticketId: tk.id,
      authorType: "system",
      authorUserId: currentUser?.id || null,
      authorName: currentUser?.name || "Support",
      authorEmail: currentUser?.email || "",
      body: `${oldLabel} → ${newLabel}`,
      isInternal: false,
      eventType: "status_changed",
      attachments: [],
      createdAt,
    };
  };

  const handleMoveTicketStatus = (ticketId: string, nextStatus: string) => {
    if (!canEdit) return;
    const target = tickets.find((tk) => tk.id === ticketId);
    if (!target || target.status === nextStatus) return;
    const now = nowLocalStamp();
    setTickets((prev) =>
      prev.map((tk) => {
        if (tk.id !== ticketId) return tk;
        const becomingClosed =
          !isClosedTicketStatus(tk.status, ticketStatuses) &&
          isClosedTicketStatus(nextStatus, ticketStatuses);
        const statusMsg = createStatusChangeMessage(
          tk,
          tk.status,
          nextStatus,
          now,
        );
        return {
          ...tk,
          status: nextStatus,
          resolvedAt: becomingClosed ? tk.resolvedAt || now : tk.resolvedAt,
          updatedAt: now,
          messages: [...(tk.messages || []), statusMsg],
        };
      }),
    );
    (window as any).showToast?.(
      `${target.ticketNumber} → ${ticketStatusLabel(nextStatus, userLanguage, ticketStatuses)}`,
    );
  };

  // Handlers
  const handleSelectTicket = (tkId: string | null) => {
    setSelectedTicketId(tkId);
    if (tkId) {
      window.location.hash = `tickets/${tkId}`;
    } else {
      window.location.hash = "tickets";
    }
  };

  const updateSelectedTicket = (patch: Partial<Ticket>) => {
    if (!selectedTicket || !canEdit) return;
    const now = nowLocalStamp();
    setTickets((prev) =>
      prev.map((tk) => {
        if (tk.id !== selectedTicket.id) return tk;
        const nextStatus = patch.status ?? tk.status;
        const statusChanged =
          Boolean(patch.status) && patch.status !== tk.status;
        const becomingClosed =
          !isClosedTicketStatus(tk.status, ticketStatuses) &&
          isClosedTicketStatus(nextStatus, ticketStatuses);
        const nextMessages =
          statusChanged && !patch.messages
            ? [
                ...(tk.messages || []),
                createStatusChangeMessage(tk, tk.status, nextStatus, now),
              ]
            : patch.messages ?? tk.messages;
        return {
          ...tk,
          ...patch,
          messages: nextMessages,
          resolvedAt: becomingClosed ? tk.resolvedAt || now : tk.resolvedAt,
          updatedAt: now,
        };
      }),
    );
  };

  const handleCreateTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newSubject.trim()) return;
    const now = nowLocalStamp();

    // If a project is chosen and has a paired client, automatically attach that client
    let resolvedLeadId = newLeadId || null;
    if (newProjectId && !resolvedLeadId) {
      const proj = projects.find((p) => p.id === newProjectId);
      if (proj?.leadId) resolvedLeadId = proj.leadId;
      else if (proj?.clientId) resolvedLeadId = proj.clientId;
    }

    // Same contract choice as the widget and e-mail paths on the server, so a
    // ticket's SLA does not depend on where it was created.
    const slaContract = findTicketSupportContract(supportContracts, {
      contractId: newContractId || null,
      projectId: newProjectId || null,
      leadId: resolvedLeadId,
    });
    const { firstResponseDueAt, resolutionDueAt } = computeSlaDueDates(
      now,
      newPriority,
      ticketSettings,
      slaContract,
    );

    const ticketId = `tkt-${Date.now()}`;
    const firstImg = newTicketAttachments.find(isImageAttachment);
    const hasDescContent =
      !isRichTextEmpty(newDescription) || newTicketAttachments.length > 0;

    const newTicket: Ticket = {
      id: ticketId,
      ticketNumber: generateTicketNumber(tickets),
      subject: newSubject.trim(),
      description: newDescription.trim(),
      status: orderedStatuses[0]?.key || orderedStatuses[0]?.id || "open",
      priority: newPriority,
      type: newType,
      source: "manual",
      channel: "manual",
      projectId: newProjectId || null,
      leadId: resolvedLeadId,
      clientId: resolvedLeadId,
      agencyWorkerId: newAgencyWorkerId || null,
      contractId: newContractId || null,
      reporterName: newReporterName.trim() || currentUser?.name || "Client",
      reporterEmail: newReporterEmail.trim(),
      assignedUsers: newAssignee ? [newAssignee] : [],
      // sync.php stores `slaFirstResponseDueAt` / `slaResolutionDueAt`; send the
      // canonical keys as well as the short ones the UI reads.
      slaFirstResponseDueAt: firstResponseDueAt,
      firstResponseDueAt,
      slaResolutionDueAt: resolutionDueAt,
      resolutionDueAt,
      screenshotPath: firstImg
        ? firstImg.path || firstImg.url || firstImg.dataUrl || null
        : null,
      attachments: newTicketAttachments,
      createdAt: now,
      updatedAt: now,
      archived: false,
      messages: hasDescContent
        ? [
            {
              id: `tmsg-${Date.now()}`,
              ticketId,
              authorType: "agent",
              authorName: currentUser?.name || "Support",
              authorEmail: currentUser?.email || "",
              body: newDescription.trim() || newSubject.trim(),
              isInternal: false,
              eventType: "ticket_created",
              attachments: newTicketAttachments,
              createdAt: now,
            },
          ]
        : [],
      taskLinks: [],
      timeEntries: [],
    };

    setTickets((prev) => [newTicket, ...prev]);
    setShowCreateModal(false);
    setNewSubject("");
    setNewDescription("");
    setNewTicketAttachments([]);
    setNewReporterName("");
    setNewReporterEmail("");
    setNewAgencyWorkerId("");
    handleSelectTicket(newTicket.id);
    (window as any).showToast?.(
      t(
        "Support ticket created.",
        "Podporný tiket bol vytvorený.",
        "Támogatási jegy létrehozva.",
      ),
    );
  };

  const applyTemplatePlaceholders = (rawBody: string, tk: Ticket): string => {
    const client = getClientForTicket(tk);
    const clientName =
      tk.reporterName || client?.name || t("Client", "Klient", "Ügyfél");
    const agentName = currentUser?.name || "Support";
    const replaced = rawBody
      .replace(/\{\{\s*client_name\s*\}\}/gi, clientName)
      .replace(/\{\{\s*ticket_number\s*\}\}/gi, tk.ticketNumber)
      .replace(/\{\{\s*ticket_title\s*\}\}/gi, tk.subject || tk.title || "")
      .replace(/\{\{\s*agent_name\s*\}\}/gi, agentName);
    return /<[a-z][\s\S]*>/i.test(replaced)
      ? replaced
      : replaced.replace(/\n/g, "<br/>");
  };

  const handleSendReply = async (nextStatusOverride?: string) => {
    if (
      !selectedTicket ||
      !canEdit ||
      (isRichTextEmpty(replyBody) && replyAttachments.length === 0)
    )
      return;
    setIsSendingReply(true);
    const now = nowLocalStamp();
    const activeEventType: TicketTimelineEventType =
      timelineEventType || "public_reply";
    const isPublicReply = activeEventType === "public_reply";
    const isInternal = !isPublicReply;

    const currentDatePart = now.slice(0, 10);
    const currentTimePart = now.slice(11, 16);
    const eventCreatedAt =
      !timelineEventDate ||
      (timelineEventDate === currentDatePart &&
        (!timelineEventTime || timelineEventTime === currentTimePart))
        ? now
        : `${timelineEventDate} ${timelineEventTime || "12:00"}:${now.slice(17, 19) || "00"}`;

    const newMsg: TicketMessage = {
      id: `tmsg-${Date.now()}`,
      ticketId: selectedTicket.id,
      authorType: "agent",
      authorUserId: currentUser?.id || null,
      authorName: currentUser?.name || "Support Agent",
      authorEmail: currentUser?.email || "",
      body: replyBody.trim(),
      isInternal,
      eventType: activeEventType,
      attachments: replyAttachments,
      createdAt: eventCreatedAt,
    };

    const nextStatus = nextStatusOverride || selectedTicket.status;
    const isFirstAgentPublicReply =
      isPublicReply && !selectedTicket.firstRespondedAt;

    // Optional outbound email dispatch when posting a public reply
    if (isPublicReply && sendViaEmail && selectedTicket.reporterEmail) {
      try {
        await fetch("./api/tickets.php?action=send_email_reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            to: selectedTicket.reporterEmail,
            ticketNumber: selectedTicket.ticketNumber,
            subject: selectedTicket.subject,
            body: replyBody.trim(),
          }),
        });
      } catch (err) {
        console.error("Failed to send ticket email reply", err);
      }
    }

    setTickets((prev) =>
      prev.map((tk) => {
        if (tk.id !== selectedTicket.id) return tk;
        const becomingClosed =
          !isClosedTicketStatus(tk.status, ticketStatuses) &&
          isClosedTicketStatus(nextStatus, ticketStatuses);
        const statusChanged = nextStatus && nextStatus !== tk.status;
        const appendedMessages = statusChanged
          ? [
              newMsg,
              createStatusChangeMessage(tk, tk.status, nextStatus, now),
            ]
          : [newMsg];
        return {
          ...tk,
          status: nextStatus,
          firstRespondedAt: isFirstAgentPublicReply
            ? now
            : tk.firstRespondedAt,
          resolvedAt: becomingClosed ? tk.resolvedAt || now : tk.resolvedAt,
          updatedAt: now,
          attachments: mergeTicketAttachments(tk.attachments, replyAttachments),
          messages: [...(tk.messages || []), ...appendedMessages],
        };
      }),
    );

    setReplyBody("");
    setReplyAttachments([]);
    setTimelineEventType(null);
    setTimelineEventDate(todayLocal());
    setTimelineEventTime(nowLocalStamp().slice(11, 16));
    setIsSendingReply(false);
    (window as any).showToast?.(
      isPublicReply
        ? t(
            "Public reply logged to timeline.",
            "Verejná odpoveď zaznamenaná na časovú os.",
            "Nyilvános válasz rögzítve az idővonalon.",
          )
        : t(
            "Timeline event logged.",
            "Udalosť bola zaznamenaná na časovú os.",
            "Esemény rögzítve az idővonalon.",
          ),
    );
  };

  const handleUpdateTimelineMessage = (msgId: string) => {
    if (!selectedTicket || !canEdit) return;
    const now = nowLocalStamp();
    updateSelectedTicket({
      attachments: mergeTicketAttachments(
        selectedTicket.attachments,
        editingMsgAttachments,
      ),
      messages: (selectedTicket.messages || []).map((m) =>
        m.id === msgId
          ? {
              ...m,
              body: editingMsgBody.trim(),
              attachments: editingMsgAttachments,
            }
          : m,
      ),
      updatedAt: now,
    });
    setEditingMsgId(null);
    (window as any).showToast?.(
      t(
        "Timeline event updated.",
        "Záznam časovej osi upravený.",
        "Idővonal bejegyzés frissítve.",
      ),
    );
  };

  const handleDeleteTimelineMessage = (msgId: string) => {
    if (!selectedTicket || !canEdit) return;
    updateSelectedTicket({
      messages: (selectedTicket.messages || []).filter((m) => m.id !== msgId), removedMessageIds: [...(selectedTicket.removedMessageIds || []), msgId],
    });
    if (editingMsgId === msgId) setEditingMsgId(null);
    (window as any).showToast?.(
      t(
        "Timeline event removed.",
        "Záznam bol odstránený z časovej osi.",
        "Idővonal bejegyzés eltávolítva.",
      ),
    );
  };

  const handleAssignTaskEmployee = (taskId: string, assigneeName: string) => {
    if (!canEdit) return;
    setTasks((prev) =>
      prev.map((tsk) =>
        tsk.id === taskId
          ? {
              ...tsk,
              owner: assigneeName,
              assignedUsers: assigneeName ? [assigneeName] : [],
            }
          : tsk,
      ),
    );
    (window as any).showToast?.(
      assigneeName
        ? `${t("Assigned to", "Priradené:", "Felelős:")} ${assigneeName}`
        : t("Task unassigned.", "Priradenie zrušené.", "Felelős eltávolítva."),
    );
  };

  const handleToggleTaskDone = (tsk: Task) => {
    if (!canEdit) return;
    const done = isDoneTaskState(tsk.status, taskStates);
    const doneState = doneTaskState(taskStates);
    const openState =
      taskStates.find((s) => !isDoneTaskState(s, taskStates)) ||
      taskStates[0] ||
      "New";
    const nextTaskStatus = done ? openState : doneState;
    setTasks((prev) =>
      prev.map((item) =>
        item.id === tsk.id ? { ...item, status: nextTaskStatus } : item,
      ),
    );
  };

  const openTicketTaskComposer = (
    inline: boolean,
    origin?: ComposerOrigin,
    dictate = false,
  ) => {
    setTaskComposerInline(inline);
    setTaskComposerOrigin(origin);
    setTaskComposerDictate(dictate);
    setTaskComposerReturned(false);
    setTaskComposerOpen(true);
  };

  const closeTicketTaskComposer = () => {
    setTaskComposerOpen(false);
    setTaskComposerDictate(false);
    setTaskComposerReturned(true);
  };

  const handleCreateLeadFromTicket = () => {
    if (!selectedTicket || !setLeads || !canCreateLead) return;
    const project = selectedTicket.projectId
      ? projects.find((p) => p.id === selectedTicket.projectId) || null
      : null;
    const pairedRecord = getClientForTicket(selectedTicket);
    const newLead = buildLeadFromTicket({
      ticket: selectedTicket,
      pairedRecord,
      project,
      leadStates,
      leadSources,
      currentUserName: currentUser?.name || "",
      language: userLanguage,
    });
    setLeads((prev) => [newLead, ...prev]);
    updateSelectedTicket(
      ticketPatchForCreatedLead(selectedTicket, newLead, pairedRecord),
    );
    (window as any).showToast?.(
      t(
        `Lead "${newLead.name}" created from ticket ${selectedTicket.ticketNumber}.`,
        `Lead „${newLead.name}“ bol vytvorený z tiketu ${selectedTicket.ticketNumber}.`,
        `A(z) „${newLead.name}” lead létrehozva a(z) ${selectedTicket.ticketNumber} jegyből.`,
      ),
      "success",
    );
    const target = withReturn(`leads/${encodeURIComponent(newLead.id)}`);
    if (onNavigate) onNavigate(target);
    else window.location.hash = target;
  };

  const handleCreateTasksFromTicket = (createdTasks: Task[]) => {
    if (!selectedTicket || !canEdit || createdTasks.length === 0) return;
    const now = nowLocalStamp();
    const prefix = `[${selectedTicket.ticketNumber}]`;
    const linkedTasks: Task[] = createdTasks.map((tsk) => ({
      ...tsk,
      title: tsk.title.trim().startsWith(prefix)
        ? tsk.title.trim()
        : `${prefix} ${tsk.title.trim()}`,
      relatedTicketId: selectedTicket.id,
    }));

    setTasks((prev) => [...linkedTasks, ...prev]);

    if (inheritTicketSpecs && ticketSpecs.length > 0) {
      const activeSpecIds = ticketSpecs.filter((s) => s.status === "active").map((s) => s.id);
      for (const tsk of linkedTasks) {
        for (const sid of activeSpecIds) {
          void linkDevSpec(sid, "task", tsk.id).catch(() => {});
        }
      }
    }

    const newLinks = linkedTasks.map((tsk) => ({
      id: `${selectedTicket.id}:${tsk.id}`,
      ticketId: selectedTicket.id,
      taskId: tsk.id,
      syncMode: "auto_resolve" as const,
      createdAt: now,
    }));

    updateSelectedTicket({
      taskLinks: [...(selectedTicket.taskLinks || []), ...newLinks],
    });
  };

  const handleQuickCreateTaskFromTicket = (descriptionHtml: string) => {
    if (!selectedTicket || !canEdit) return;
    const plainDesc = (descriptionHtml || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]*>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const chosenAssignee =
      quickTaskAssignee ||
      selectedTicket.assignedUsers?.[0] ||
      currentUser?.name ||
      "";
    const newTask: Task = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: (
        selectedTicket.subject ||
        selectedTicket.ticketNumber ||
        t("Ticket task", "Úloha z tiketu", "Jegy feladat")
      ).trim(),
      description: plainDesc,
      status: taskStates[0] || "New",
      priority:
        selectedTicket.priority === "critical" ||
        selectedTicket.priority === "high"
          ? "high"
          : selectedTicket.priority === "low"
            ? "low"
            : "medium",
      deadline: todayLocal(),
      owner: chosenAssignee,
      createdBy: currentUser?.name || "",
      assignedUsers: chosenAssignee ? [chosenAssignee] : [],
      relatedProjectId: selectedTicket.projectId || undefined,
      relatedLeadId:
        selectedTicket.leadId || selectedTicket.clientId || undefined,
      relatedAgencyWorkerId: selectedTicket.agencyWorkerId || undefined,
      relatedTicketId: selectedTicket.id,
    };
    handleCreateTasksFromTicket([newTask]);
    (window as any).showToast?.(
      t(
        `Task created & linked to ${selectedTicket.ticketNumber}.`,
        `Úloha vytvorená a prepojená s ${selectedTicket.ticketNumber}.`,
        `Feladat létrehozva és összekapcsolva: ${selectedTicket.ticketNumber}.`,
      ),
      "success",
    );
  };

  const handleLogTime = (
    e?: React.FormEvent,
    useTimelineTimestamp = false,
  ) => {
    if (e) e.preventDefault();
    if (!selectedTicket || !canEdit || !canSeeTicketTime) return;
    const mins = parseDurationColonInput(logMinutes);
    if (!mins || mins <= 0) return;
    const now = nowLocalStamp();
    const currentDatePart = now.slice(0, 10);
    const currentTimePart = now.slice(11, 16);
    const entryDate =
      useTimelineTimestamp &&
      timelineEventDate &&
      !(
        timelineEventDate === currentDatePart &&
        (!timelineEventTime || timelineEventTime === currentTimePart)
      )
        ? timelineEventDate
        : currentDatePart;
    void createEntry({
      ticketId: selectedTicket.id,
      projectId: selectedTicket.projectId || null,
      entryDate,
      durationSec: mins * 60,
      billable: logBillable,
      source: "manual",
      originType: "ticket",
      originId: selectedTicket.id,
    })
      .then(() => {
        timeTracker.bump();
        ticketTime.reload();
        setLogDesc("");
        setLogMinutes("0:30");
        if (timelineEventType === "time_logged") setTimelineEventType(null);
        (window as any).showToast?.(
          t("Time entry logged.", "Čas bol zaznamenaný.", "Időbejegyzés rögzítve."),
        );
      })
      .catch(() => {
        (window as any).showToast?.(
          t("Time could not be logged.", "Čas sa nepodarilo zaznamenať.", "Az időt nem sikerült rögzíteni."),
          "error",
        );
      });
  };

  const handleSaveTotalLoggedTime = () => {
    if (!selectedTicket || !isAdminUser || !canSeeTicketTime) return;
    const targetMins = Math.max(0, parseDurationColonInput(editingTotalTimeDraft));
    const current = shownTimeEntries.reduce((acc, item) => acc + (item.minutes || 0), 0);
    const decision = ticketLoggedTotalAdjustment(current, targetMins);
    setEditingTotalTimeDraft(formatDurationMinutes(current));
    setIsEditingTotalTime(false);
    if (!decision.write) {
      if (decision.reason === "lower") {
        (window as any).showToast?.(
          t(
            "The total can only be raised here. Shorten or delete an entry to lower it.",
            "Súčet sa tu dá len zvýšiť. Znížite ho skrátením alebo odstránením záznamu.",
            "Az összeget itt csak növelni lehet. Csökkentéshez rövidítsen vagy töröljön egy bejegyzést.",
          ),
          "warning",
        );
      }
      return;
    }
    void createEntry({
      ticketId: selectedTicket.id,
      projectId: selectedTicket.projectId || null,
      entryDate: todayLocal(),
      durationSec: decision.durationSec,
      billable: true,
      source: "manual",
      originType: "ticket",
      originId: selectedTicket.id,
    }).then(() => {
      timeTracker.bump();
      ticketTime.reload();
      (window as any).showToast?.(
        t(
          "Time logged updated.",
          "Zaznamenaný čas bol upravený.",
          "Rögzített idő frissítve.",
        ),
      );
    });
  };

  const handleSaveTimeEntry = (entryId: string) => {
    if (!selectedTicket || !isAdminUser || !canSeeTicketTime) return;
    const mins = Math.max(1, parseDurationColonInput(editingTimeEntryDuration));
    void updateEntry(entryId, { durationSec: mins * 60 }).then(() => {
      timeTracker.bump();
      ticketTime.reload();
      setEditingTimeEntryId(null);
      (window as any).showToast?.(
        t(
          "Time entry updated.",
          "Časový záznam bol upravený.",
          "Időbejegyzés frissítve.",
        ),
      );
    });
  };

  const handleDeleteTimeEntry = (entryId: string) => {
    if (!selectedTicket || !isAdminUser || !canSeeTicketTime) return;
    void deleteEntry(entryId).then(() => {
      timeTracker.bump();
      ticketTime.reload();
      if (editingTimeEntryId === entryId) setEditingTimeEntryId(null);
      (window as any).showToast?.(
        t(
          "Time entry removed.",
          "Časový záznam bol odstránený.",
          "Időbejegyzés törölve.",
        ),
      );
    });
  };

  const handlePollImap = async () => {
    setIsPollingImap(true);
    try {
      const res = await fetch("./api/tickets.php?action=poll_imap", {
        method: "POST",
      });
      const data = await res.json();
      if (data.success) {
        (window as any).showToast?.(
          t(
            `Email poll complete (${data.imported || 0} new, ${data.updated || 0} replies).`,
            `Kontrola e-mailov dokončená (${data.imported || 0} nových, ${data.updated || 0} odpovedí).`,
            `E-mail lekérdezés kész (${data.imported || 0} új, ${data.updated || 0} válasz).`,
          ),
        );
        if ((data.imported || 0) > 0 || (data.updated || 0) > 0) {
          onRefreshSync?.();
        }
      } else {
        (window as any).showToast?.(data.error || "IMAP poll failed", "error");
      }
    } catch (e: any) {
      (window as any).showToast?.(e?.message || "Network error", "error");
    } finally {
      setIsPollingImap(false);
    }
  };

  const handleCreateContract = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !contractName.trim()) return;
    const next: SupportContract = {
      id: `sc-${Date.now()}`,
      name: contractName.trim(),
      projectId: contractProjectId || null,
      leadId: contractLeadId || null,
      // sync.php stores `monthlyHours` and `hourlyRate`; the other spellings are
      // what the retainer readers look at.
      monthlyHours: Number(contractHours) || 10,
      monthlyHoursIncluded: Number(contractHours) || 10,
      hoursUsedThisMonth: 0,
      hourlyRate: Number(contractRate) || 65,
      hourlyOverageRate: Number(contractRate) || 65,
      overageRate: Number(contractRate) || 65,
      currency: "EUR",
      slaTier: contractTier,
      active: true,
    };
    setSupportContracts((prev) => [next, ...prev]);
    setContractName("");
    (window as any).showToast?.(
      t(
        "Support contract created.",
        "Servisná zmluva vytvorená.",
        "Támogatási szerződés létrehozva.",
      ),
    );
  };

  /* ═══════════════════════════════════════════════════════════════════════════
     FULL-PAGE TICKET DETAIL VIEW (matches ProjectDetailsView & rest of views)
     Left column: 1. Ticket Card (top), 2. Project Card (with View all tickets),
                  3. Client Relationship Card (bottom)
     Right column: Ticket Timeline (Composer + Chronological Feed), Tasks, Time Logged
     ═══════════════════════════════════════════════════════════════════════════ */
  if (selectedTicket) {
    const sla = evaluateTicketSla(selectedTicket, ticketStatuses);
    const stColor = ticketStatusColor(selectedTicket.status, ticketStatuses);
    const pairedProject = selectedTicket.projectId
      ? projects.find((p) => p.id === selectedTicket.projectId) || null
      : null;
    const pairedProjectType = pairedProject
      ? projectTypes.find((pt) => pt.id === pairedProject.projectTypeId) || null
      : null;
    const pairedLead = getClientForTicket(selectedTicket);
    const cannedTemplates =
      ticketSettings.cannedResponses || ticketSettings.replyTemplates || [];
    const widgetMeta =
      selectedTicket.widgetMetadata || selectedTicket.metadata || null;

    const effectiveDescription =
      selectedTicket.description ||
      selectedTicket.messages?.find((m) => m.eventType === "ticket_created")
        ?.body ||
      selectedTicket.messages?.[0]?.body ||
      "";

    const mergedTicketTaskLinks = (() => {
      const base = [...(selectedTicket.taskLinks || [])];
      const seenTaskIds = new Set(base.map((l) => String(l.taskId)));
      const tckNumPrefix = selectedTicket.ticketNumber
        ? `[${selectedTicket.ticketNumber.toLowerCase()}]`
        : "";
      for (const tsk of tasks) {
        if (seenTaskIds.has(String(tsk.id))) continue;
        const matchesById =
          tsk.relatedTicketId &&
          (String(tsk.relatedTicketId) === String(selectedTicket.id) ||
            (selectedTicket.ticketNumber &&
              String(tsk.relatedTicketId).toLowerCase() ===
                selectedTicket.ticketNumber.toLowerCase()));
        const matchesByTitle =
          tckNumPrefix && (tsk.title || "").toLowerCase().includes(tckNumPrefix);
        if (matchesById || matchesByTitle) {
          seenTaskIds.add(String(tsk.id));
          base.push({
            id: `${selectedTicket.id}:${tsk.id}`,
            ticketId: selectedTicket.id,
            taskId: tsk.id,
            syncMode: "auto_resolve",
            createdAt: tsk.createdAt || selectedTicket.createdAt,
          });
        }
      }
      return base;
    })();

    const commitSubject = () => {
      if (subjectDraft.trim() && subjectDraft.trim() !== selectedTicket.subject) {
        updateSelectedTicket({ subject: subjectDraft.trim() });
      }
      setIsEditingSubject(false);
    };

    const commitDescription = () => {
      const firstImg = descriptionAttachmentsDraft.find(isImageAttachment);
      updateSelectedTicket({
        description: descriptionDraft,
        attachments: descriptionAttachmentsDraft,
        screenshotPath: firstImg
          ? firstImg.path || firstImg.url || firstImg.dataUrl || selectedTicket.screenshotPath
          : selectedTicket.screenshotPath,
      });
      setIsEditingDescription(false);
    };

    const selTypeColor = ticketTypeColor(selectedTicket.type);
    const selTypeOpt = getIndexedTicketType(ticketPerfIndex, selectedTicket.type);

    return (
      <div className="w-full flex flex-col h-auto ws-lg:h-[calc(100vh-11rem)] animate-fade-in text-left">
        {/* Top EntityHeader */}
        <EntityHeader
          className="shrink-0 select-none"
          onBack={() => { if (returnRoute) window.location.hash = returnRoute; else handleSelectTicket(null); }}
          backLabel={returnLabel(returnRoute, t) ?? t("Back to list", "Späť na zoznam", "Vissza a listához")}
          backText={returnLabel(returnRoute, t) ?? undefined}
          title={
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="shrink-0" style={{ color: selTypeColor }}>
                <TicketIcon className="h-7 w-7" />
              </span>
              <span
                className="font-mono text-ui font-extrabold px-2.5 py-0.5 rounded-xl border shrink-0"
                style={{
                  backgroundColor: `${selTypeColor}15`,
                  color: selTypeColor,
                  borderColor: `${selTypeColor}40`,
                }}
              >
                {selectedTicket.ticketNumber}
              </span>
              {isEditingSubject ? (
                <input
                  value={subjectDraft}
                  onChange={(e) => setSubjectDraft(e.target.value)}
                  onBlur={commitSubject}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitSubject();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setIsEditingSubject(false);
                    }
                  }}
                  autoFocus
                  maxLength={220}
                  className="select-text min-w-0 flex-1 max-w-xl px-2.5 py-0.5 -my-1 rounded-md border border-entity-border bg-white type-entity-title text-gray-900 focus:outline-none focus:border-entity-solid"
                />
              ) : (
                <>
                  <span className="line-clamp-2 min-w-0 break-words" title={selectedTicket.subject}>{selectedTicket.subject}</span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubjectDraft(selectedTicket.subject);
                        setIsEditingSubject(true);
                      }}
                      className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-all active:scale-95 cursor-pointer"
                      title={t(
                        "Rename ticket subject",
                        "Premenovať predmet tiketu",
                        "Jegy tárgyának átnevezése",
                      )}
                    >
                      <Edit3 className="h-5 w-5" />
                    </button>
                  )}
                </>
              )}
            </span>
          }
          meta={
            <span className="inline-flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-micro font-bold uppercase"
                style={{
                  backgroundColor: `${selTypeColor}18`,
                  color: selTypeColor,
                }}
              >
                {selTypeOpt?.icon}
                <span>{selTypeOpt?.label}</span>
              </span>
              <span>•</span>
              <span className="uppercase font-bold text-slate-600">
                {sourceLabel(selectedTicket.source || selectedTicket.channel)}
              </span>
              <span>•</span>
              <span>
                {t("Reporter:", "Hlásateľ:", "Bejelentő:")}{" "}
                <strong className="text-slate-700">
                  {selectedTicket.reporterName || "Client"}
                </strong>
                {selectedTicket.reporterEmail
                  ? ` <${selectedTicket.reporterEmail}>`
                  : ""}
              </span>
              {sla.state === "met" && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-micro font-bold">
                    <CheckCircle2 className="w-3 h-3" />
                    {t("SLA Met", "SLA splnené", "SLA teljesítve")}
                  </span>
                </>
              )}
              {sla.state === "breached" && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-micro font-bold">
                    <AlertTriangle className="w-3 h-3" />
                    {t("SLA Breached", "SLA porušené", "SLA lejárt")} (
                    {formatDurationMinutes(Math.abs(sla.minutesRemaining || 0))}{" "}
                    overdue)
                  </span>
                </>
              )}
              {sla.state === "warning" && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-micro font-bold">
                    <Clock className="w-3 h-3" />
                    {t("SLA Due in", "SLA vyprší o", "SLA lejár")}{" "}
                    {formatDurationMinutes(sla.minutesRemaining || 0)}
                  </span>
                </>
              )}
            </span>
          }
          actions={
            <>
              {canCreateLead && setLeads && (
                <TicketCreateLeadButton
                  language={userLanguage}
                  variant="header"
                  onClick={handleCreateLeadFromTicket}
                />
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    const nextArch = !selectedTicket.archived;
                    updateSelectedTicket({
                      archived: nextArch,
                      isArchived: nextArch,
                    });
                    (window as any).showToast?.(
                      nextArch
                        ? t(
                            "Ticket archived.",
                            "Tiket bol archivovaný.",
                            "Jegy archiválva.",
                          )
                        : t(
                            "Ticket restored.",
                            "Tiket bol obnovený.",
                            "Jegy visszaállítva.",
                          ),
                    );
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md text-amber-600 font-heading font-semibold text-ui hover:bg-amber-50 hover:text-amber-800 transition-all active:scale-95 cursor-pointer"
                  title={
                    selectedTicket.archived
                      ? t(
                          "Restore Ticket",
                          "Obnoviť tiket",
                          "Jegy visszaállítása",
                        )
                      : t("Archive Ticket", "Archivovať tiket", "Jegy archiválása")
                  }
                >
                  {selectedTicket.archived ? (
                    <ArchiveRestore className="h-4 w-4 shrink-0" />
                  ) : (
                    <Archive className="h-4 w-4 shrink-0" />
                  )}
                  <span className="hidden ws-sm:inline">
                    {selectedTicket.archived
                      ? t("Restore", "Obnoviť", "Visszaállítás")
                      : t("Archive", "Archivovať", "Archiválás")}
                  </span>
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        t(
                          "Delete this ticket permanently?",
                          "Natrvalo vymazať tento tiket?",
                          "Véglegesen törli ezt a jegyet?",
                        ),
                      )
                    ) {
                      deleteListRecordNow({ collection: "tickets", all: tickets, target: selectedTicket, setRecords: setTickets, lang: asLang(userLanguage), onApplied: () => handleSelectTicket(null) });
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md text-rose-500 font-heading font-semibold text-ui hover:bg-rose-50 hover:text-rose-700 transition-all active:scale-95 cursor-pointer"
                  title={t("Delete Ticket", "Vymazať tiket", "Jegy törlése")}
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span className="hidden ws-sm:inline">
                    {t("Delete", "Vymazať", "Törlés")}
                  </span>
                </button>
              )}

              {canEdit ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 type-overline text-emerald-600 whitespace-nowrap">
                  <CloudCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t(
                      "All changes saved",
                      "Všetko uložené",
                      "Minden mentve",
                    )}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-200 bg-amber-50 type-overline text-amber-700 whitespace-nowrap">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>
                    {t(
                      "Read-only access",
                      "Iba na čítanie",
                      "Csak olvasható",
                    )}
                  </span>
                </span>
              )}
            </>
          }
        />

        {/* Workspace Body: 12-column grid matching ProjectDetailsView */}
        <div className="flex-1 ws-lg:overflow-hidden grid grid-cols-1 ws-lg:grid-cols-12 gap-6 pt-6 min-h-0">
          {/* LEFT COLUMN (4 cols):
              1. Ticket Card Details (top)
              2. Attached Project Card with "View all tickets" (middle)
              3. Client Relationship Card (bottom) */}
          <div className="ws-lg:col-span-4 flex flex-col h-auto ws-lg:h-full min-h-0 ws-lg:overflow-y-auto gap-4 ws-lg:pr-1 scrollbar-thin text-left">
            {/* 1. TICKET CARD DETAILS (TOP) */}
            <div className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-xs">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-200 mb-4">
                <h4 className="text-ui font-heading font-semibold text-gray-900">
                  {t(
                    "Ticket Card Details",
                    "Detaily karty tiketu",
                    "Jegy részletei",
                  )}
                </h4>
                <div className="w-40">
                  <CustomSelect
                    value={selectedTicket.status}
                    disabled={!canEdit}
                    onChange={(v) => updateSelectedTicket({ status: v })}
                    size="sm"
                    className="!font-black"
                    style={{
                      backgroundColor: `${stColor}15`,
                      color: stColor,
                      borderColor: `${stColor}45`,
                    }}
                    icon={
                      <span
                        className="h-2 w-2 rounded-full shrink-0 inline-block"
                        style={{ backgroundColor: stColor }}
                      />
                    }
                    options={orderedStatuses.map((s) => {
                      const sKey = s.key || s.id;
                      const dotColor =
                        s.color || ticketStatusColor(sKey, ticketStatuses);
                      return {
                        value: sKey,
                        label: ticketStatusLabel(
                          sKey,
                          userLanguage,
                          ticketStatuses,
                        ),
                        color: dotColor,
                      };
                    })}
                  />
                </div>
              </div>

              <div className="space-y-4">
                {/* 1. Ticket Creation Date */}
                <div>
                  <label className="type-overline text-gray-400 mb-1 flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-entity-text" />
                    <span>
                      {t(
                        "Ticket Creation Date",
                        "Dátum vytvorenia tiketu",
                        "Jegy létrehozásának dátuma",
                      )}
                    </span>
                  </label>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-gray-50 border border-gray-200">
                    <span className="text-caption font-semibold text-gray-800 font-mono">
                      {formatTimestampLocalized(
                        selectedTicket.createdAt,
                        userLanguage,
                      ) ||
                        String(selectedTicket.createdAt || "").replace(
                          "T",
                          " ",
                        ).slice(0, 16) ||
                        "—"}
                    </span>
                    {canEdit && (
                      <input
                        type="date"
                        value={String(selectedTicket.createdAt || "").slice(
                          0,
                          10,
                        )}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const timePart =
                            String(selectedTicket.createdAt || "")
                              .replace("T", " ")
                              .slice(11, 19) || "09:00:00";
                          updateSelectedTicket({
                            createdAt: `${e.target.value} ${timePart}`,
                          });
                        }}
                        title={t(
                          "Change ticket creation date",
                          "Zmeniť dátum vytvorenia tiketu",
                          "Jegy létrehozási dátumának módosítása",
                        )}
                        className="px-2 py-0.5 rounded-md border border-gray-200 bg-white text-micro font-semibold text-gray-700 cursor-pointer"
                      />
                    )}
                  </div>
                </div>

                {/* 2. Description & Files (HTML Formatted + Editable + Addable) */}
                <div className="pt-3 border-t border-gray-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="type-overline text-gray-400">
                      {t(
                        "Description & Files",
                        "Popis a súbory",
                        "Leírás és fájlok",
                      )}
                    </span>
                    {canEdit && !isEditingDescription && (
                      <button
                        type="button"
                        onClick={() => {
                          setDescriptionDraft(effectiveDescription);
                          setDescriptionAttachmentsDraft(
                            selectedTicket.attachments || [],
                          );
                          setIsEditingDescription(true);
                        }}
                        className="text-micro font-semibold text-entity-text hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        {effectiveDescription ? (
                          <>
                            <Edit3 className="w-3 h-3" />
                            <span>
                              {t(
                                "Edit Description / Files",
                                "Upraviť popis / súbory",
                                "Leírás / fájlok szerkesztése",
                              )}
                            </span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            <span>
                              {t(
                                "+ Add Description",
                                "+ Pridať popis",
                                "+ Leírás hozzáadása",
                              )}
                            </span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {isEditingDescription ? (
                    <div className="space-y-2">
                      {effectiveDescription && (
                        <div className="p-2.5 rounded-md bg-gray-50 border border-gray-200 space-y-1">
                          <span className="block type-overline text-gray-400">
                            {t(
                              "Current Description",
                              "Pôvodný popis",
                              "Jelenlegi leírás",
                            )}
                          </span>
                          <TicketHtmlContent
                            content={effectiveDescription}
                            className="text-gray-600"
                          />
                        </div>
                      )}
                      <TicketRichHtmlEditor
                        value={descriptionDraft}
                        onChange={setDescriptionDraft}
                        attachments={descriptionAttachmentsDraft}
                        onAttachmentsChange={setDescriptionAttachmentsDraft}
                        userLanguage={userLanguage}
                        placeholder={t(
                          "Format description with HTML, paste images, or attach files...",
                          "Naformátujte popis, prilepte obrázky alebo priložte súbory...",
                          "Formázza a leírást, illesszen be képeket vagy csatoljon fájlokat...",
                        )}
                        minRows={4}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditingDescription(false)}
                          className="px-3 py-1.5 rounded-md border border-gray-200 text-micro font-semibold text-gray-600 cursor-pointer"
                        >
                          {t("Cancel", "Zrušiť", "Mégse")}
                        </button>
                        <button
                          type="button"
                          onClick={commitDescription}
                          className="px-3.5 py-1.5 rounded-md bg-entity-solid hover:opacity-90 text-white text-micro font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t("Save", "Uložiť", "Mentés")}</span>
                        </button>
                      </div>
                    </div>
                  ) : effectiveDescription ||
                    collectTicketAttachments(selectedTicket).length > 0 ? (
                    <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 space-y-2">
                      {effectiveDescription && (
                        <TicketHtmlContent
                          content={effectiveDescription}
                          className="text-gray-700"
                        />
                      )}
                      <TicketAttachmentsList
                        attachments={collectTicketAttachments(selectedTicket)}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        if (!canEdit) return;
                        setDescriptionDraft("");
                        setDescriptionAttachmentsDraft(
                          selectedTicket.attachments || [],
                        );
                        setIsEditingDescription(true);
                      }}
                      className="w-full p-3 rounded-lg border border-dashed border-gray-300 bg-gray-50 hover:bg-entity-subtle hover:border-entity-border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:cursor-default"
                    >
                      <span className="text-micro italic text-gray-400">
                        {t(
                          "No description provided. Click to add description...",
                          "Bez popisu. Kliknutím pridáte popis...",
                          "Nincs megadva leírás. Kattintson a leírás hozzáadásához...",
                        )}
                      </span>
                      {canEdit && (
                        <span className="inline-flex items-center gap-1 text-micro font-semibold text-entity-text shrink-0">
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {t("Add", "Pridať", "Hozzáadás")}
                          </span>
                        </span>
                      )}
                    </button>
                  )}
                  {canEdit && !isEditingDescription && (
                    <div
                      style={entityAccentStyle("tasks")}
                      className="pt-2 flex items-center gap-2"
                    >
                      <div className="flex-1 min-w-0">
                        <CustomSelect
                          size="sm"
                          value={quickTaskAssignee}
                          onChange={setQuickTaskAssignee}
                          options={[
                            {
                              value: "",
                              label: t("Unassigned", "Nepriradené", "Nincs felelős"),
                            },
                            ...assigneeOptions.map((opt) => ({
                              value: opt.value,
                              label: opt.label,
                            })),
                          ]}
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="ticket-quick-create-task"
                        onClick={() => handleQuickCreateTaskFromTicket(effectiveDescription)}
                        className="h-8 px-3 rounded-md bg-entity-solid hover:opacity-90 text-white text-micro font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs transition-opacity"
                        title={t(
                          "Quickly create a linked task from this ticket",
                          "Rýchlo vytvoriť prepojenú úlohu z tohto tiketu",
                          "Gyors kapcsolt feladat létrehozása ebből a jegyből",
                        )}
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {t("Quick Task", "Rýchla úloha", "Gyors feladat")}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* 3. Priority & 4. Ticket Type */}
                <div className="pt-3 border-t border-gray-200 grid grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <label className="block type-overline text-slate-400 mb-1">
                      {t("Priority", "Priorita", "Prioritás")}
                    </label>
                    <CustomSelect
                      value={selectedTicket.priority}
                      disabled={!canEdit}
                      onChange={(v) =>
                        updateSelectedTicket({ priority: v as TicketPriority })
                      }
                      options={priorityOptions}
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block type-overline text-slate-400 mb-1">
                      {t("Ticket Type", "Typ tiketu", "Jegy típusa")}
                    </label>
                    <CustomSelect
                      value={selectedTicket.type || "bug"}
                      disabled={!canEdit}
                      onChange={(v) =>
                        updateSelectedTicket({ type: v as TicketType })
                      }
                      options={ticketTypeOptions}
                    />
                  </div>
                </div>

                {/* 5. Assignee */}
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Assignee", "Priradený riešiteľ", "Felelős")}
                  </label>
                  <CustomSelect
                    value={selectedTicket.assignedUsers?.[0] || ""}
                    disabled={!canEdit}
                    onChange={(uName) =>
                      updateSelectedTicket({
                        assignedUser: uName || null,
                        assignedUsers: uName ? [uName] : [],
                      })
                    }
                    options={[
                      {
                        value: "",
                        label: t("Unassigned", "Nepriradené", "Nincs felelős"),
                      },
                      ...assigneeOptions.map((opt) => ({
                        value: opt.value,
                        label: opt.label,
                      })),
                    ]}
                  />
                </div>

                {/* 6. Linked CRM Tasks */}
                <div style={entityAccentStyle("tasks")} className="pt-3 border-t border-gray-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="type-overline text-gray-500 flex items-center gap-1">
                      <CheckSquare className="w-3.5 h-3.5 text-entity-text" />
                      {t(
                        `Linked ${PRODUCT_NAME} Tasks`,
                        "Prepojené úlohy",
                        "Kapcsolt feladatok",
                      )}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openTicketTaskComposer(false)}
                        className="text-micro font-semibold text-entity-text hover:underline cursor-pointer"
                      >
                        {t(
                          "+ Create Task",
                          "+ Vytvoriť úlohu",
                          "+ Feladat létrehozása",
                        )}
                      </button>
                    )}
                  </div>

                  {taskComposerOpen && !taskComposerInline && (
                    <QuickTaskModal
                      tasks={tasks}
                      leads={leads}
                      projects={projects}
                      users={users}
                      taskStates={taskStates}
                      systemLanguage={userLanguage}
                      currentUserName={currentUser?.name || ""}
                      agencyEnabled={agencyEnabled}
                      initialRelatedTicketId={selectedTicket.id}
                      initialRelatedLeadId={selectedTicket.leadId || selectedTicket.clientId || undefined}
                      initialRelatedProjectId={selectedTicket.projectId || undefined}
                      initialRelatedAgencyWorkerId={selectedTicket.agencyWorkerId || undefined}
                      initialPriority={
                        selectedTicket.priority === "critical" || selectedTicket.priority === "high"
                          ? "high"
                          : selectedTicket.priority === "low"
                            ? "low"
                            : "medium"
                      }
                      origin={taskComposerOrigin}
                      startDictation={taskComposerDictate}
                      onCreate={handleCreateTasksFromTicket}
                      onClose={closeTicketTaskComposer}
                    />
                  )}

                  {mergedTicketTaskLinks.length === 0 ? (
                    <div className="text-micro text-gray-400">
                      {t(
                        "No linked tasks yet.",
                        "Zatiaľ žiadne prepojené úlohy.",
                        "Még nincs kapcsolt feladat.",
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {mergedTicketTaskLinks.map((link) => {
                        const tsk = tasks.find(
                          (tItem) => tItem.id === link.taskId,
                        );
                        const done = tsk
                          ? isDoneTaskState(tsk.status, taskStates)
                          : false;
                        const currentAssignee = tsk
                          ? tsk.assignedUsers?.[0] || tsk.owner || ""
                          : "";
                        return (
                          <div
                            key={link.id || `${link.ticketId}:${link.taskId}`}
                            className="p-2.5 rounded-lg bg-gray-50 border border-gray-200 space-y-1.5 text-micro hover:border-entity-border transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  window.location.hash = "tasks";
                                }}
                                className={`font-semibold truncate text-left cursor-pointer hover:underline ${
                                  done
                                    ? "line-through text-gray-400"
                                    : "text-gray-800 hover:text-entity-text"
                                }`}
                              >
                                {tsk ? tsk.title : link.taskId}
                              </button>
                              <span
                                className={`px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                  done
                                    ? "bg-emerald-100 text-emerald-700"
                                    : "bg-entity-subtle text-entity-text border border-entity-border"
                                }`}
                              >
                                {tsk ? tsk.status : "Linked"}
                              </span>
                            </div>
                            {tsk && (
                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-200">
                                <span className="text-gray-500 font-medium flex items-center gap-1 shrink-0">
                                  <User className="w-3 h-3 text-entity-text" />
                                  {t("Employee:", "Riešiteľ:", "Felelős:")}
                                </span>
                                <select
                                  value={currentAssignee}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    handleAssignTaskEmployee(
                                      tsk.id,
                                      e.target.value,
                                    )
                                  }
                                  className="flex-1 max-w-44 px-2 py-1 rounded-lg border border-slate-200 bg-white text-micro font-bold text-slate-700 cursor-pointer"
                                >
                                  <option value="">
                                    {t(
                                      "Unassigned",
                                      "Nepriradené",
                                      "Nincs felelős",
                                    )}
                                  </option>
                                  {assigneeOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 7. Linked Emails */}
                {(() => {
                  const linkedEmails = getTicketLinkedEmails(selectedTicket);
                  if (linkedEmails.length === 0) return null;
                  return (
                    <div className="pt-3 border-t border-gray-200 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="type-overline text-gray-500 flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5 text-pink-600" />
                          {t("Linked Emails", "Prepojené e-maily", "Kapcsolt e-mailek")}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {linkedEmails.map((em) => (
                          <div
                            key={em.id}
                            className="p-2.5 rounded-lg bg-gray-50 border border-gray-200 hover:border-pink-300 transition-colors flex items-start gap-2 text-micro"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const hash = buildLinkedEmailHash(em);
                                if (onNavigate) onNavigate(hash);
                                else window.location.hash = hash;
                              }}
                              className="flex-1 min-w-0 text-left cursor-pointer group"
                              title={em.subject}
                            >
                              <div className="font-semibold text-gray-800 group-hover:text-pink-700 group-hover:underline truncate">
                                {em.subject || t("(No Subject)", "(Bez predmetu)", "(Nincs tárgy)")}
                              </div>
                              <div className="text-gray-500 truncate mt-0.5">
                                {[em.fromName || em.fromAddress, em.date ? formatTimestampLocalized(em.date, userLanguage) : ""].filter(Boolean).join(" · ")}
                              </div>
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = unlinkEmailFromTicket(selectedTicket, { linkId: em.id });
                                  updateSelectedTicket({ metadata: updated.metadata });
                                }}
                                className="h-5 w-5 rounded flex items-center justify-center text-gray-400 hover:bg-gray-200 hover:text-gray-700 cursor-pointer shrink-0"
                                title={t("Unlink email", "Odpojiť e-mail", "E-mail leválasztása")}
                                aria-label={t("Unlink email", "Odpojiť e-mail", "E-mail leválasztása")}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* 2. ATTACHED PROJECT CARD (MIDDLE) — with "View all tickets" */}
            {(() => {
              const pairWithProject = (projId: string) => {
                const proj = projects.find((p) => p.id === projId);
                const autoLeadId =
                  proj?.leadId ||
                  proj?.clientId ||
                  selectedTicket.leadId ||
                  null;
                updateSelectedTicket({
                  projectId: projId || null,
                  leadId: autoLeadId,
                  clientId: autoLeadId,
                });
                setPickingProject(false);
              };

              if (!pairedProject || pickingProject) {
                if (!canEdit || !pickingProject) {
                  return (
                    <div style={entityAccentStyle("projects")} className="shrink-0 bg-white border border-dashed border-gray-300 rounded-lg p-5 shadow-2xs text-center">
                      <Briefcase className="h-5 w-5 text-gray-300 mx-auto mb-2" />
                      <p className="text-caption font-semibold text-gray-500 leading-snug">
                        {t(
                          "This ticket is not linked to any project.",
                          "Tento tiket nie je priradený k žiadnemu projektu.",
                          "Ez a jegy nincs projekthez kapcsolva.",
                        )}
                      </p>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setPickingProject(true)}
                          className="mt-2.5 px-3 py-1.5 rounded-md type-overline text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                        >
                          {t(
                            "Link Project",
                            "Priradiť projekt",
                            "Projekt csatolása",
                          )}
                        </button>
                      )}
                    </div>
                  );
                }

                return (
                  <div style={entityAccentStyle("projects")} className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-2xs space-y-2">
                    <label className="block type-overline text-gray-400">
                      {t(
                        "Attached Project",
                        "Priradený projekt",
                        "Kapcsolt projekt",
                      )}
                    </label>
                    <CustomSelect
                      value={selectedTicket.projectId || ""}
                      onChange={pairWithProject}
                      options={[
                        {
                          value: "",
                          label: t(
                            "— No Project —",
                            "— Žiadny projekt —",
                            "— Nincs projekt —",
                          ),
                        },
                        ...projects.map((p) => ({
                          value: p.id,
                          label: getProjectName(p.id) || p.id,
                        })),
                      ]}
                    />
                    {pairedProject && (
                      <button
                        type="button"
                        onClick={() => setPickingProject(false)}
                        className="type-overline text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                      >
                        {t(
                          "Keep current project",
                          "Ponechať súčasný projekt",
                          "Jelenlegi projekt megtartása",
                        )}
                      </button>
                    )}
                  </div>
                );
              }

              const projDisplayName =
                getProjectName(pairedProject.id) || pairedProject.id;
              const allProjectTickets = tickets.filter(
                (tk) =>
                  tk.projectId === pairedProject.id &&
                  !tk.archived &&
                  !tk.isArchived,
              );
              const openProjectTickets = allProjectTickets.filter(
                (tk) => !isClosedTicketStatus(tk.status, ticketStatuses),
              );

              return (
                <div style={entityAccentStyle("projects")} className="shrink-0 rounded-lg border border-entity-border border-t-2 border-t-entity-solid bg-white shadow-xs p-4 space-y-3">
                  <div className="border-b border-gray-200 pb-2 flex items-center justify-between gap-2 flex-wrap">
                    <span className="type-overline text-entity-text flex items-center gap-1.5 min-w-0">
                      <Briefcase className="h-4 w-4 text-entity-text shrink-0" />
                      <span>
                        {t(
                          "Project Card",
                          "Karta projektu",
                          "Projekt kártya",
                        )}
                      </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md type-overline bg-entity-subtle text-entity-text border border-entity-border shrink-0">
                      {pairedProject.status}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div
                      className="h-10 w-10 rounded-md text-white flex items-center justify-center font-heading font-bold text-body shadow-2xs shrink-0"
                      style={{
                        backgroundColor:
                          pairedProjectType?.color || "var(--entity-accent-solid)",
                      }}
                    >
                      <Briefcase className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-body font-bold text-gray-900 line-clamp-1">
                        {projDisplayName}
                      </h4>
                      <span className="type-overline text-entity-text">
                        {pairedProjectType?.name ||
                          t("Project", "Projekt", "Projekt")}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-caption bg-gray-50 p-3 rounded-md border border-gray-200">
                    <div>
                      <span className="type-overline text-gray-500 block">
                        {t(
                          "Open Tickets",
                          "Otvorené tikety",
                          "Nyitott jegyek",
                        )}
                      </span>
                      <span className="font-bold text-gray-900 tabular-nums">
                        {openProjectTickets.length} / {allProjectTickets.length}
                      </span>
                    </div>
                    <div>
                      <span className="type-overline text-gray-500 block">
                        {t(
                          "Project Owner",
                          "Zodpovedný",
                          "Projekt felelős",
                        )}
                      </span>
                      <span className="font-semibold text-gray-900 truncate block">
                        {(pairedProject.managers || []).join(", ") || "—"}
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const projRetainer = computeProjectRetainerUsage(
                      pairedProject,
                      tickets,
                      supportContracts,
                      new Date(),
                      canSeeTicketTime ? projectUsage : undefined,
                    );
                    if (!projRetainer.enabled) return null;
                    return (
                      <div className="bg-gray-50 p-3 rounded-md border border-gray-200 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-micro">
                          <span className="font-semibold text-gray-900 flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>
                              {projRetainer.name ||
                                t(
                                  "Monthly Retainer",
                                  "Mesačný paušál",
                                  "Havi átalány",
                                )}
                            </span>
                          </span>
                          <span className="font-mono font-bold text-gray-900">
                            {formatDurationMinutes(projRetainer.usedMinutes)} /{" "}
                            {formatDurationMinutes(projRetainer.monthlyMinutes)} h (
                            {projRetainer.rawPercent}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-gray-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              projRetainer.rawPercent >= 90
                                ? "bg-rose-500"
                                : projRetainer.rawPercent >= 75
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                            }`}
                            style={{ width: `${projRetainer.percent}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-micro text-gray-500">
                          <span>
                            {t(
                              `Reset day: ${projRetainer.resetDay}.`,
                              `Deň resetu: ${projRetainer.resetDay}.`,
                              `Nullázás: ${projRetainer.resetDay}.`,
                            )}
                          </span>
                          <span className="font-mono">
                            {formatDateLocalized(projRetainer.periodStart, userLanguage)} →{" "}
                            {formatDateLocalized(projRetainer.nextResetDate, userLanguage)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    {canEdit && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPickingProject(true)}
                          className="px-2.5 py-1.5 rounded-md type-overline text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Repeat className="h-3 w-3" />
                          {t("Change", "Zmeniť", "Módosítás")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateSelectedTicket({ projectId: null });
                            setPickingProject(false);
                          }}
                          className="px-2.5 py-1.5 rounded-md type-overline text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Unlink className="h-3 w-3" />
                          {t("Unpair", "Odpojiť", "Leválasztás")}
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 ml-auto">
                      <button
                        type="button"
                        onClick={() => {
                          facets.setSelection("project", [pairedProject.id]);
                          facets.setSelection("status", []);
                          setKpiBucket("all");
                          handleSelectTicket(null);
                        }}
                        className="px-3 py-1.5 rounded-md bg-white hover:bg-entity-subtle text-entity-text type-overline border border-entity-border shadow-2xs transition-all cursor-pointer flex items-center gap-1"
                      >
                        <TicketIcon className="h-3.5 w-3.5" />
                        <span>
                          {t(
                            "View all tickets",
                            "Zobraziť všetky tikety",
                            "Összes jegy megtekintése",
                          )}{" "}
                          ({allProjectTickets.length})
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          window.location.hash = withReturn(`projects/${pairedProject.id}?tab=tickets`);
                        }}
                        className="px-3 py-1.5 rounded-md bg-entity-solid hover:opacity-90 text-white type-overline shadow-2xs transition-all active:scale-95 flex items-center gap-1 cursor-pointer"
                      >
                        <span>
                          {t("Open Project", "Otvoriť projekt", "Projekt")}
                        </span>
                        <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {(agencyEnabled || Boolean(selectedTicket.agencyWorkerId)) && (
              <div style={entityAccentStyle("agency_workers")} className="shrink-0 bg-white border border-gray-200 rounded-lg p-4 shadow-2xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-overline text-entity-text flex items-center gap-1.5">
                    <UserCheck className="h-3.5 w-3.5 text-entity-text" />
                    {t("Rented Employee / Agency Worker", "Agentúrny pracovník", "Kölcsönzött dolgozó")}
                  </span>
                  {selectedTicket.agencyWorkerId && agencyEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = `agency/worker/${encodeURIComponent(selectedTicket.agencyWorkerId!)}`;
                        if (onNavigate) onNavigate(target);
                        else window.location.hash = target;
                      }}
                      className="type-overline text-teal-600 hover:text-teal-800 cursor-pointer"
                    >
                      {t("Open worker", "Otvoriť", "Megnyitás")} →
                    </button>
                  )}
                </div>
                <AgencyWorkerSelect
                  value={selectedTicket.agencyWorkerId || ""}
                  onChange={(val) => updateSelectedTicket({ agencyWorkerId: val || null })}
                  lang={userLanguage}
                  disabled={!canEdit}
                  emptyLabel={t("— Not attached —", "— Nepriradený —", "— Nincs hozzárendelve —")}
                  testId="ticket-detail-agency-worker"
                />
              </div>
            )}

            {/* 3. CLIENT RELATIONSHIP CARD (BOTTOM) — matching ProjectDetailsView */}
            {(() => {
              const pairWithClient = (id: string) => {
                updateSelectedTicket({
                  leadId: id || null,
                  clientId: id || null,
                });
                setPickingClient(false);
              };

              if (!pairedLead || pickingClient) {
                if (!canEdit || !pickingClient) {
                  return (
                    <div style={entityAccentStyle("clients")} className="shrink-0 bg-white border border-dashed border-gray-300 rounded-lg p-5 shadow-2xs text-center">
                      <Unlink className="h-5 w-5 text-gray-300 mx-auto mb-2" />
                      <p className="text-caption font-semibold text-gray-500 leading-snug">
                        {t(
                          "This ticket is not paired with any lead or client.",
                          "Tento tiket nie je spárovaný so žiadnym leadom ani klientom.",
                          "Ez a jegy nincs leaddel vagy ügyféllel párosítva.",
                        )}
                      </p>
                      {(canEdit || (canCreateLead && setLeads)) && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setPickingClient(true)}
                              className="px-3 py-1.5 rounded-md type-overline text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                            >
                              {t("Pair now", "Spárovať", "Párosítás")}
                            </button>
                          )}
                          {canCreateLead && setLeads && (
                            <TicketCreateLeadButton
                              language={userLanguage}
                              variant="card"
                              onClick={handleCreateLeadFromTicket}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div style={entityAccentStyle("clients")} className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-2xs">
                    <label className="block type-overline text-gray-400 mb-1">
                      {t(
                        "Paired Lead / Client",
                        "Spárovaný lead / klient",
                        "Párosított lead / ügyfél",
                      )}
                    </label>
                    <ClientSelect
                      leads={leads}
                      value={selectedTicket.leadId || pairedLead?.id || ""}
                      onChange={pairWithClient}
                      noneLabel={t(
                        "No associated client",
                        "Žiadny klient",
                        "Nincs ügyfél",
                      )}
                      placeholder={t(
                        "Select Client...",
                        "Vybrať klienta...",
                        "Ügyfél választása...",
                      )}
                    />
                    {pairedLead && (
                      <button
                        type="button"
                        onClick={() => setPickingClient(false)}
                        className="mt-1.5 type-overline text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                      >
                        {t(
                          "Keep current pairing",
                          "Ponechať súčasné spárovanie",
                          "Jelenlegi párosítás megtartása",
                        )}
                      </button>
                    )}
                  </div>
                );
              }

              const initials =
                pairedLead.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase() || "")
                  .join("") || "?";
              const clientTypeLabel =
                pairedLead.clientType === "business"
                  ? `🏢 ${t("Company / Business", "Firma / Podnikanie", "Cég / Vállalkozás")}`
                  : pairedLead.clientType === "partner"
                    ? `🤝 ${t("Dealer Partner", "Obchodný partner", "Kereskedő partner")}`
                    : `👤 ${t("Private Person", "Súkromná osoba", "Magánszemély")}`;
              const addr = pairedLead.address;
              const city = addr?.city || pairedLead.city || "";
              const addressText =
                [addr?.street, city].filter(Boolean).join(", ") +
                (addr?.postalCode ? ` (${addr.postalCode})` : "");
              const noneAdded = (
                <span className="text-gray-300 italic">
                  {getTranslation(userLanguage, "profile.none_added")}
                </span>
              );

              return (
                <div style={entityAccentStyle("clients")} className="shrink-0 rounded-lg border border-entity-border border-t-2 border-t-entity-solid bg-white shadow-xs p-4 space-y-3">
                  <div className="border-b border-gray-200 pb-2 flex items-center justify-between gap-2 flex-wrap">
                    <span className="type-overline text-entity-text flex items-center gap-1.5 min-w-0">
                      <Briefcase className="h-4 w-4 text-entity-text shrink-0" />
                      <span>
                        {getTranslation(
                          userLanguage,
                          "common.client_relationship_card",
                        )}
                      </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md type-overline bg-entity-subtle text-entity-text border border-entity-border shrink-0">
                      {getTranslation(userLanguage, "common.synced_profile")}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-md bg-entity-solid text-white flex items-center justify-center font-heading font-bold text-body shadow-2xs shrink-0">
                      {initials}
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-body font-bold text-gray-900 line-clamp-1">
                        {pairedLead.name}
                      </h4>
                      <span className="type-overline text-entity-text">
                        {clientTypeLabel}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-caption bg-gray-50 p-3 rounded-md border border-gray-200">
                    <div className="space-y-0.5 min-w-0">
                      <span className="type-overline text-gray-500 block">
                        {getTranslation(userLanguage, "profile.phone_number")}
                      </span>
                      <span className="font-semibold text-gray-800 block truncate">
                        {pairedLead.phone ? (
                          <span className="flex items-center gap-1">
                            <Phone className="h-3 w-3 text-entity-text shrink-0" />
                            {pairedLead.phone}
                          </span>
                        ) : (
                          noneAdded
                        )}
                      </span>
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <span className="type-overline text-gray-500 block">
                        {getTranslation(userLanguage, "profile.email_address")}
                      </span>
                      <span className="font-semibold text-gray-800 block truncate">
                        {pairedLead.email ? (
                          <span className="flex items-center gap-1">
                            <Mail className="h-3 w-3 text-entity-text shrink-0" />
                            <span className="truncate">{pairedLead.email}</span>
                          </span>
                        ) : (
                          noneAdded
                        )}
                      </span>
                    </div>
                    <div className="space-y-0.5 col-span-2 border-t border-gray-200 pt-2 mt-1">
                      <span className="type-overline text-gray-500 block">
                        {getTranslation(
                          userLanguage,
                          "profile.location_address",
                        )}
                      </span>
                      <span className="font-semibold text-gray-800 block">
                        {addressText ? (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-entity-text shrink-0" />
                            <span className="line-clamp-1">{addressText}</span>
                          </span>
                        ) : (
                          noneAdded
                        )}
                      </span>
                    </div>
                    {pairedLead.website && (
                      <div className="space-y-0.5 col-span-2 border-t border-gray-200 pt-2 mt-1">
                        <span className="type-overline text-gray-500 block">
                          {getTranslation(userLanguage, "profile.website_link")}
                        </span>
                        <a
                          href={`https://${pairedLead.website.replace(/^https?:\/\//, "")}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-entity-text hover:underline flex items-center gap-1"
                        >
                          <Globe className="h-3.5 w-3.5 text-entity-text shrink-0" />
                          <span className="truncate">{pairedLead.website}</span>
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    {canEdit && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPickingClient(true)}
                          className="px-2.5 py-1.5 rounded-md type-overline text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Repeat className="h-3 w-3" />
                          {t("Change", "Zmeniť", "Módosítás")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateSelectedTicket({
                              leadId: null,
                              clientId: null,
                            });
                            setPickingClient(false);
                          }}
                          className="px-2.5 py-1.5 rounded-md type-overline text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Unlink className="h-3 w-3" />
                          {t("Unpair", "Odpojiť", "Leválasztás")}
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        window.location.hash = withReturn(recordHref(pairedLead));
                      }}
                      className="px-3.5 py-2 rounded-md bg-entity-solid hover:opacity-90 text-white type-overline shadow-2xs transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer ml-auto"
                    >
                      {getTranslation(userLanguage, "common.view_full_profile")}
                      <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* RIGHT COLUMN (8 cols): Leads-Style History & Timeline + Tasks + Time Logged */}
          <div className="ws-lg:col-span-8 flex flex-col h-auto ws-lg:h-full ws-lg:overflow-hidden bg-white border border-gray-200 rounded-lg p-4 ws-sm:p-6 shadow-xs text-left">
            {/* Top Tabs (matches Leads Right Panel + Time Logged tab) */}
            <div className="mb-4 shrink-0">
              <Tabs
                value={detailRightTab}
                onChange={setDetailRightTab}
                items={[
                  {
                    key: "timeline",
                    label: t(
                      "History & Timeline",
                      "História a časová os",
                      "Előzmények és idővonal",
                    ),
                    count:
                      (selectedTicket.messages || []).length +
                      (canSeeTicketTime ? shownTimeEntries.length : 0),
                    icon: <Clock className="h-3.5 w-3.5" />,
                  },
                  {
                    key: "tasks",
                    label: t("Tasks", "Úlohy", "Feladatok"),
                    count: mergedTicketTaskLinks.length,
                    icon: <CheckSquare className="h-3.5 w-3.5" />,
                  },
                  {
                    key: "time",
                    label: t(
                      "Time Logged",
                      "Zaznamenaný čas",
                      "Rögzített idő",
                    ),
                    count: shownTimeEntries.length,
                    hidden: !canSeeTicketTime,
                    icon: <Timer className="h-3.5 w-3.5" />,
                  },
                ]}
              />
            </div>

            {detailRightTab === "timeline" ? (
              <div className="flex-1 flex flex-col min-h-0 ws-lg:overflow-hidden">
                {/* ACTIONS / EVENT LOGGER OVER THE TIMELINE (matches Leads Event Logger — closable) */}
                {canEdit && (
                  <div className="bg-gray-50 p-4 rounded-lg border border-gray-200 mb-5 shrink-0">
                    {/* Header Row: Title + Close button when expanded */}
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="type-overline text-gray-600 flex items-center gap-1.5">
                        <PencilLine className="h-3.5 w-3.5 text-entity-text" />
                        {t(
                          "Log Event to Timeline",
                          "Zaznamenať udalosť na časovú os",
                          "Esemény rögzítése az idővonalra",
                        )}
                      </span>

                      {timelineEventType && (
                        <button
                          type="button"
                          onClick={() => setTimelineEventType(null)}
                          title={t("Close", "Zavrieť", "Bezárás")}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-micro font-semibold text-gray-500 hover:text-gray-900 hover:bg-gray-200/70 transition-colors cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>{t("Close", "Zavrieť", "Bezárás")}</span>
                        </button>
                      )}
                    </div>

                    {/* Event Type Segmented Bar (Public Reply + Internal Note + Call + Email + Appointment + Time Logged) */}
                    <div>
                      <span className="block type-overline text-gray-400 mb-1">
                        {t("Event Type", "Typ udalosti", "Esemény típusa")}
                      </span>
                      <div className="flex flex-wrap items-center gap-1 bg-gray-200/80 p-1 rounded-md border border-gray-200">
                        {(
                          [
                            {
                              id: "public_reply" as const,
                              label: t(
                                "Public Reply",
                                "Verejná odpoveď",
                                "Nyilvános válasz",
                              ),
                              icon: Send,
                              activeIconClass: "text-entity-text",
                            },
                            {
                              id: "internal_note" as const,
                              label: t(
                                "Internal Note",
                                "Interná poznámka",
                                "Belső jegyzet",
                              ),
                              icon: Lock,
                              activeIconClass: "text-amber-600",
                            },
                            {
                              id: "call" as const,
                              label: t(
                                "Phone Call",
                                "Telefonát",
                                "Telefonhívás",
                              ),
                              icon: Phone,
                              activeIconClass: "text-emerald-600",
                            },
                            {
                              id: "email" as const,
                              label: t("Email", "E-mail", "E-mail"),
                              icon: Mail,
                              activeIconClass: "text-blue-600",
                            },
                            {
                              id: "appointment" as const,
                              label: t(
                                "Appointment",
                                "Stretnutie",
                                "Találkozó",
                              ),
                              icon: Calendar,
                              activeIconClass: "text-purple-600",
                            },
                            {
                              id: "time_logged" as const,
                              label: t(
                                "Time Logged",
                                "Zaznamenaný čas",
                                "Rögzített idő",
                              ),
                              icon: Timer,
                              activeIconClass: "text-emerald-600",
                            },
                          ] as const
                        ).map((item) => {
                          const Icon = item.icon;
                          const isActive = timelineEventType === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                if (isActive) {
                                  setTimelineEventType(null);
                                } else {
                                  setTimelineEventType(item.id);
                                  setTimelineEventDate(todayLocal());
                                  setTimelineEventTime(
                                    nowLocalStamp().slice(11, 16),
                                  );
                                }
                              }}
                              className={`flex-1 min-w-28 whitespace-nowrap flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-micro font-bold transition-all cursor-pointer select-none ${
                                isActive
                                  ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-900/5"
                                  : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                              }`}
                            >
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isActive
                                    ? item.activeIconClass
                                    : "text-slate-400"
                                }`}
                              />
                              <span className="whitespace-nowrap">{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Collapsible Editor & Action Area (expands when an Event Type is selected) */}
                    <div
                      className={`grid transition-all duration-300 ease-in-out ${
                        timelineEventType
                          ? "grid-rows-[1fr] opacity-100 mt-3.5 border-t border-slate-200/80 pt-3.5"
                          : "grid-rows-[0fr] opacity-0 overflow-hidden"
                      }`}
                    >
                      <div className="overflow-hidden space-y-3">
                        {/* Event Date, Time & Canned Template Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="type-overline text-slate-400">
                                {t("Date", "Dátum", "Dátum")}
                              </span>
                              <input
                                type="date"
                                value={timelineEventDate}
                                onChange={(e) =>
                                  setTimelineEventDate(e.target.value)
                                }
                                className="h-8 px-2.5 text-micro font-bold rounded-xl border border-slate-200/80 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="type-overline text-slate-400">
                                {t("Time", "Čas", "Idő")}
                              </span>
                              <input
                                type="time"
                                value={timelineEventTime}
                                onChange={(e) =>
                                  setTimelineEventTime(e.target.value)
                                }
                                className="h-8 w-24 px-2 text-micro font-bold rounded-xl border border-slate-200/80 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                              />
                            </div>
                          </div>

                          {timelineEventType !== "time_logged" &&
                            cannedTemplates.length > 0 && (
                              <select
                                value=""
                                onChange={(e) => {
                                  const tpl = cannedTemplates.find(
                                    (c) => c.id === e.target.value,
                                  );
                                  if (tpl) {
                                    const rendered = applyTemplatePlaceholders(
                                      tpl.body,
                                      selectedTicket,
                                    );
                                    setReplyBody((prev) =>
                                      prev && !isRichTextEmpty(prev)
                                        ? `${prev}<br/><br/>${rendered}`
                                        : rendered,
                                    );
                                  }
                                }}
                                className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white text-micro font-bold text-slate-700 cursor-pointer hover:border-indigo-300"
                              >
                                <option value="">
                                  {t(
                                    "+ Template...",
                                    "+ Šablóna...",
                                    "+ Sablon...",
                                  )}
                                </option>
                                {cannedTemplates.map((tpl) => (
                                  <option key={tpl.id} value={tpl.id}>
                                    {tpl.title ||
                                      tpl.name ||
                                      tpl.shortcut ||
                                      tpl.id}
                                  </option>
                                ))}
                              </select>
                            )}
                        </div>

                        {timelineEventType === "time_logged" ? (
                          <form
                            onSubmit={(e) => handleLogTime(e, true)}
                            className="space-y-3"
                          >
                            <div className="grid grid-cols-1 ws-sm:grid-cols-12 gap-2.5">
                              <div className="ws-sm:col-span-3">
                                <label className="block type-overline text-slate-400 mb-1">
                                  {t(
                                    "Duration (H:MM)",
                                    "Trvanie (H:MM)",
                                    "Időtartam (Ó:PP)",
                                  )}
                                </label>
                                <ColonTimeInput
                                  value={logMinutes}
                                  onChange={setLogMinutes}
                                  title={t(
                                    "Hours:Minutes (e.g. 1:30 for 90 minutes)",
                                    "Hodiny:Minúty (napr. 1:30 pre 90 minút)",
                                    "Óra:Perc (pl. 1:30 = 90 perc)",
                                  )}
                                  className="w-full h-10 px-3 rounded-xl border border-emerald-300 bg-white text-caption font-mono font-bold text-slate-800 text-center focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                />
                              </div>
                              <div className="ws-sm:col-span-9">
                                <label className="block type-overline text-slate-400 mb-1">
                                  {t(
                                    "Work Description / Note",
                                    "Popis práce / Poznámka",
                                    "Munka leírása / Megjegyzés",
                                  )}
                                </label>
                                <input
                                  type="text"
                                  value={logDesc}
                                  onChange={(e) => setLogDesc(e.target.value)}
                                  placeholder={t(
                                    "Describe the work performed...",
                                    "Popíšte vykonanú prácu...",
                                    "Írja le az elvégzett munkát...",
                                  )}
                                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-caption font-semibold text-slate-800"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setTimelineEventType(null)}
                                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-micro font-bold cursor-pointer transition-colors"
                              >
                                {t("Close", "Zavrieť", "Bezárás")}
                              </button>
                              <button
                                type="submit"
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-caption font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all active:scale-95"
                              >
                                <Timer className="w-3.5 h-3.5" />
                                <span>
                                  {t(
                                    "+ Log Time",
                                    "+ Zaznamenať čas",
                                    "+ Idő rögzítése",
                                  )}
                                </span>
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            {/* Rich HTML Editor + Image & File Upload */}
                            <TicketRichHtmlEditor
                              value={replyBody}
                              onChange={setReplyBody}
                              attachments={replyAttachments}
                              onAttachmentsChange={setReplyAttachments}
                              userLanguage={userLanguage}
                              mentionUsers={users}
                              tone={
                                timelineEventType === "internal_note"
                                  ? "internal"
                                  : "default"
                              }
                              minRows={3}
                              placeholder={
                                timelineEventType === "public_reply"
                                  ? t(
                                      "Write a public reply to the client (paste screenshots or attach files)...",
                                      "Napíšte verejnú odpoveď klientovi (prilepte obrázky alebo priložte súbory)...",
                                      "Írjon nyilvános választ az ügyfélnek (képek és fájlok csatolhatók)...",
                                    )
                                  : timelineEventType === "internal_note"
                                    ? t(
                                        "Write an internal note visible only to your team...",
                                        "Napíšte internú poznámku viditeľnú iba pre tím...",
                                        "Írjon csak a csapat számára látható belső jegyzetet...",
                                      )
                                    : t(
                                        "Enter event summary, call notes, or meeting details...",
                                        "Zadajte zhrnutie telefonátu, e-mailu alebo stretnutia...",
                                        "Adja meg a hívás, e-mail vagy találkozó részleteit...",
                                      )
                              }
                            />

                            {/* Bottom Action Row */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div>
                                {timelineEventType === "public_reply" &&
                                  selectedTicket.reporterEmail && (
                                    <label className="inline-flex items-center gap-1.5 text-micro font-semibold text-slate-600 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={sendViaEmail}
                                        onChange={(e) =>
                                          setSendViaEmail(e.target.checked)
                                        }
                                        className="rounded border-slate-300 text-indigo-600"
                                      />
                                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                                      <span>
                                        {t(
                                          "Send via email to reporter",
                                          "Odoslať aj e-mailom hlásateľovi",
                                          "Küldés e-mailben a bejelentőnek",
                                        )}{" "}
                                        ({selectedTicket.reporterEmail})
                                      </span>
                                    </label>
                                  )}
                              </div>

                              <div className="flex items-center gap-2 ml-auto">
                                <button
                                  type="button"
                                  onClick={() => setTimelineEventType(null)}
                                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-micro font-bold cursor-pointer transition-colors"
                                >
                                  {t("Close", "Zavrieť", "Bezárás")}
                                </button>
                                {timelineEventType === "public_reply" && (
                                  <button
                                    type="button"
                                    disabled={
                                      isSendingReply ||
                                      (isRichTextEmpty(replyBody) &&
                                        replyAttachments.length === 0)
                                    }
                                    onClick={() => handleSendReply("resolved")}
                                    className="px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-micro font-bold cursor-pointer disabled:opacity-40 transition-colors"
                                  >
                                    {t(
                                      "Send & Resolve",
                                      "Odoslať a vyriešiť",
                                      "Küldés és megoldás",
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={
                                    isSendingReply ||
                                    (isRichTextEmpty(replyBody) &&
                                      replyAttachments.length === 0)
                                  }
                                  onClick={() => handleSendReply()}
                                  className={`px-4 py-2 rounded-md text-white text-caption font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all active:scale-95 disabled:opacity-40 ${
                                    timelineEventType === "internal_note"
                                      ? "bg-amber-600 hover:bg-amber-700"
                                      : timelineEventType === "public_reply"
                                        ? "bg-entity-solid hover:opacity-90"
                                        : "bg-gray-900 hover:bg-gray-800"
                                  }`}
                                >
                                  {timelineEventType === "public_reply" ? (
                                    <Send className="w-3.5 h-3.5" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {timelineEventType === "public_reply"
                                      ? t(
                                          "Send Public Reply",
                                          "Odoslať verejnú odpoveď",
                                          "Nyilvános válasz küldése",
                                        )
                                      : timelineEventType === "internal_note"
                                        ? t(
                                            "+ Log Internal Note",
                                            "+ Zaznamenať poznámku",
                                            "+ Belső jegyzet rögzítése",
                                          )
                                        : t(
                                            "+ Log Event",
                                            "+ Zaznamenať udalosť",
                                            "+ Esemény rögzítése",
                                          )}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* CHRONOLOGICAL TIMELINE BELOW (LATEST ON TOP — matches Leads Timeline) */}
                <div className="flex-1 ws-lg:overflow-y-auto ws-lg:pr-2 space-y-0 scrollbar-thin">
                  {/* Widget Diagnostics & Screenshot Card */}
                  {(widgetMeta || selectedTicket.screenshotPath) && (
                    <div className="p-3.5 mb-4 rounded-2xl bg-slate-900 text-slate-100 space-y-2.5 text-micro">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                          <Terminal className="w-3.5 h-3.5" />
                          {t(
                            "Captured Widget Diagnostics",
                            "Diagnostika zachytená widgetom",
                            "Widget által rögzített diagnosztika",
                          )}
                        </span>
                        {widgetMeta?.viewport && (
                          <span className="font-mono text-slate-400">
                            {widgetMeta.viewport}
                          </span>
                        )}
                      </div>
                      {widgetMeta?.url && (
                        <div className="font-mono text-slate-300 truncate">
                          URL:{" "}
                          <a
                            href={widgetMeta.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-indigo-300 underline"
                          >
                            {widgetMeta.url}
                          </a>
                        </div>
                      )}
                      {widgetMeta?.consoleErrors &&
                        widgetMeta.consoleErrors.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-rose-400 font-bold">
                              {t(
                                "Console / Runtime Errors:",
                                "Chyby v konzole:",
                                "Konzol / futási hibák:",
                              )}{" "}
                              ({widgetMeta.consoleErrors.length})
                            </span>
                            <pre className="p-2 rounded-lg bg-black/50 text-rose-200 font-mono text-micro overflow-x-auto max-h-32">
                              {widgetMeta.consoleErrors.join("\n")}
                            </pre>
                          </div>
                        )}
                      {selectedTicket.screenshotPath && (
                        <div className="pt-1">
                          <a
                            href={selectedTicket.screenshotPath}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-indigo-300 hover:text-indigo-200 font-bold"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>
                              {t(
                                "Open Attached Screenshot",
                                "Otvoriť priložený screenshot",
                                "Csatolt képernyőkép megnyitása",
                              )}
                            </span>
                          </a>
                          <img
                            src={selectedTicket.screenshotPath}
                            alt={t("Ticket screenshot", "Snímka obrazovky tiketu", "A jegy képernyőképe")}
                            className="mt-1.5 rounded-xl border border-slate-700 max-h-44 object-contain bg-black/40"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {(() => {
                    type EnrichedTimelineItem = TicketMessage & {
                      timeEntryId?: string;
                      loggedMinutes?: number;
                    };
                    const rawMsgs = selectedTicket.messages || [];
                    const hasExplicitCreatedMsg = rawMsgs.some(
                      (m) => m.eventType === "ticket_created",
                    );
                    const syntheticCreatedMsg: EnrichedTimelineItem | null =
                      !hasExplicitCreatedMsg
                        ? {
                            id: `__created_${selectedTicket.id}`,
                            ticketId: selectedTicket.id,
                            authorType: "system",
                            authorName:
                              selectedTicket.reporterName ||
                              currentUser?.name ||
                              "Client",
                            body:
                              effectiveDescription || selectedTicket.subject,
                            isInternal: false,
                            eventType: "ticket_created",
                            attachments: selectedTicket.attachments || [],
                            createdAt: selectedTicket.createdAt,
                          }
                        : null;

                    const timeTimelineItems: EnrichedTimelineItem[] = (
                      canSeeTicketTime ? shownTimeEntries : []
                    ).map((te) => {
                      const durFormatted = formatDurationMinutes(
                        te.minutes || 0,
                      );
                      const noteText = te.description || te.note || "";
                      return {
                        id: `__time_${te.id}`,
                        ticketId: selectedTicket.id,
                        authorType: "agent",
                        authorName: te.userName || "Agent",
                        title: `${t("Time Logged", "Zaznamenaný čas", "Rögzített idő")}: ${durFormatted}`,
                        body: noteText,
                        isInternal: true,
                        eventType: "time_logged",
                        createdAt:
                          te.loggedAt ||
                          te.createdAt ||
                          selectedTicket.createdAt,
                        timeEntryId: te.id,
                        loggedMinutes: te.minutes || 0,
                      };
                    });

                    const allEvents: EnrichedTimelineItem[] = [
                      ...rawMsgs,
                      ...timeTimelineItems,
                      ...(syntheticCreatedMsg ? [syntheticCreatedMsg] : []),
                    ].sort((a, b) => {
                      const cmp = String(b.createdAt || "").localeCompare(
                        String(a.createdAt || ""),
                      );
                      if (cmp !== 0) return cmp;
                      if (a.eventType === "ticket_created") return 1;
                      if (b.eventType === "ticket_created") return -1;
                      return String(b.id || "").localeCompare(
                        String(a.id || ""),
                      );
                    });

                    const curMsgLimit = msgLimit.id === selectedTicket.id ? msgLimit.count : 40;
                    const visibleEvents = allEvents.length > curMsgLimit ? allEvents.slice(0, curMsgLimit) : allEvents;
                    const hiddenOlderCount = allEvents.length - visibleEvents.length;

                    return (<>{visibleEvents.map((msg, idx) => {
                      const isSynthetic = msg.id.startsWith("__created_");
                      const isTimeEntry =
                        msg.eventType === "time_logged" ||
                        Boolean(msg.timeEntryId);
                      const isClient = msg.authorType === "client";
                      const evType = (
                        msg.eventType ||
                        (msg.isInternal
                          ? "internal_note"
                          : isClient
                            ? "client_reply"
                            : "public_reply")
                      ) as TicketTimelineEventType;

                      const stamp = String(msg.createdAt || "").replace(
                        "T",
                        " ",
                      );
                      const datePart = formatDateLocalized(stamp.slice(0, 10), userLanguage) || "—";
                      const timePart = stamp.slice(11, 16) || "";

                      let iconNode = <Send className="h-4 w-4" />;
                      let iconBadgeClass =
                        "border-entity-border text-entity-text bg-entity-subtle";
                      let cardToneClass =
                        "bg-white border-gray-200 hover:border-entity-border";
                      let badgeLabel = t(
                        "Public Reply",
                        "Verejná odpoveď",
                        "Nyilvános válasz",
                      );
                      let badgePillClass =
                        "bg-entity-subtle text-entity-text border-entity-border";
                      let eventTitle = t(
                        "Public Reply to Client",
                        "Verejná odpoveď klientovi",
                        "Nyilvános válasz az ügyfélnek",
                      );

                      if (isTimeEntry) {
                        const durLabel = formatDurationMinutes(
                          msg.loggedMinutes || 0,
                        );
                        iconNode = <Timer className="h-4 w-4" />;
                        iconBadgeClass =
                          "border-emerald-300 text-emerald-600 bg-emerald-50";
                        cardToneClass =
                          "bg-emerald-50/35 border-emerald-200/90 hover:border-emerald-300";
                        badgeLabel = `${t("Time Logged", "Zaznamenaný čas", "Rögzített idő")} • ${durLabel}`;
                        badgePillClass =
                          "bg-emerald-100 text-emerald-800 border-emerald-300 font-mono";
                        eventTitle = `${t("Time Logged", "Zaznamenaný čas", "Rögzített idő")} (${durLabel})`;
                      } else if (evType === "ticket_created" || isSynthetic) {
                        iconNode = <FileText className="h-4 w-4" />;
                        iconBadgeClass =
                          "border-slate-300 text-slate-600 bg-slate-50";
                        badgeLabel = t(
                          "Ticket Created",
                          "Tiket vytvorený",
                          "Jegy létrehozva",
                        );
                        badgePillClass =
                          "bg-slate-100 text-slate-700 border-slate-200";
                        eventTitle = t(
                          "Ticket Created",
                          "Tiket vytvorený",
                          "Jegy létrehozva",
                        );
                      } else if (evType === "internal_note" || msg.isInternal) {
                        if (evType === "call") {
                          iconNode = <Phone className="h-4 w-4" />;
                          iconBadgeClass =
                            "border-emerald-200 text-emerald-600 bg-emerald-50/40";
                          badgeLabel = t(
                            "Phone Call",
                            "Telefonát",
                            "Telefonhívás",
                          );
                          badgePillClass =
                            "bg-emerald-50 text-emerald-700 border-emerald-200";
                          eventTitle = t(
                            "Phone Call Logged",
                            "Zaznamenaný telefonát",
                            "Rögzített telefonhívás",
                          );
                        } else if (evType === "email") {
                          iconNode = <Mail className="h-4 w-4" />;
                          iconBadgeClass =
                            "border-blue-200 text-blue-600 bg-blue-50/40";
                          badgeLabel = t("Email", "E-mail", "E-mail");
                          badgePillClass =
                            "bg-blue-50 text-blue-700 border-blue-200";
                          eventTitle = t(
                            "Email Communication",
                            "E-mailová komunikácia",
                            "E-mail kommunikáció",
                          );
                        } else if (evType === "appointment") {
                          iconNode = <Calendar className="h-4 w-4" />;
                          iconBadgeClass =
                            "border-purple-200 text-purple-600 bg-purple-50/40";
                          badgeLabel = t(
                            "Appointment",
                            "Stretnutie",
                            "Találkozó",
                          );
                          badgePillClass =
                            "bg-purple-50 text-purple-700 border-purple-200";
                          eventTitle = t(
                            "Meeting / Appointment",
                            "Stretnutie / Termín",
                            "Találkozó / Időpont",
                          );
                        } else {
                          iconNode = <Lock className="h-4 w-4" />;
                          iconBadgeClass =
                            "border-amber-300 text-amber-600 bg-amber-50";
                          cardToneClass =
                            "bg-amber-50/40 border-amber-200/90 hover:border-amber-300";
                          badgeLabel = t(
                            "Internal Note",
                            "Interná poznámka",
                            "Belső jegyzet",
                          );
                          badgePillClass =
                            "bg-amber-100 text-amber-800 border-amber-300";
                          eventTitle = t(
                            "Internal Team Note",
                            "Interná tímová poznámka",
                            "Belső csapatjegyzet",
                          );
                        }
                      } else if ((evType as string) === "status_changed") {
                        iconNode = <RefreshCw className="h-4 w-4" />;
                        iconBadgeClass =
                          "border-purple-200 text-purple-600 bg-purple-50/40";
                        cardToneClass =
                          "bg-purple-50/30 border-purple-200/80 hover:border-purple-300";
                        badgeLabel = t(
                          "Status Update",
                          "Zmena stavu",
                          "Státuszváltozás",
                        );
                        badgePillClass =
                          "bg-purple-100 text-purple-800 border-purple-300";
                        eventTitle = t(
                          "Ticket Status Updated",
                          "Stav tiketu bol zmenený",
                          "Jegy státusza frissítve",
                        );
                      } else if (isClient || evType === "client_reply") {
                        iconNode = <MessageSquare className="h-4 w-4" />;
                        iconBadgeClass =
                          "border-teal-200 text-teal-600 bg-teal-50/40";
                        badgeLabel = t(
                          "Client Message",
                          "Správa klienta",
                          "Ügyfél üzenete",
                        );
                        badgePillClass =
                          "bg-teal-50 text-teal-700 border-teal-200";
                        eventTitle = t(
                          "Inbound Client Message",
                          "Príchodzia správa od klienta",
                          "Beérkező ügyfélüzenet",
                        );
                      }

                      const isEditingThis = isTimeEntry
                        ? editingTimeEntryId === msg.timeEntryId
                        : editingMsgId === msg.id;

                      return (
                        <div
                          key={msg.id}
                          className="relative flex items-stretch gap-3 ws-sm:gap-4 group"
                        >
                          {/* 1. Left Column: Date & Time (Matches Leads Timeline) */}
                          <div className="hidden ws-sm:flex flex-col items-end w-28 shrink-0 pt-2.5 text-right select-none">
                            <span className="text-micro font-black text-slate-800 tracking-tight">
                              {datePart}
                            </span>
                            {timePart && (
                              <span className="text-micro font-bold text-slate-400 mt-0.5">
                                {timePart}
                              </span>
                            )}
                          </div>

                          {/* 2. Middle Column: Vertical Line & Event Icon Node */}
                          <div className="relative flex flex-col items-center shrink-0">
                            <div
                              className={`w-0.5 bg-slate-200 ${
                                idx === 0 ? "h-3 opacity-0" : "h-3"
                              }`}
                            />
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-2xs border-2 z-10 transition-transform group-hover:scale-105 ${iconBadgeClass}`}
                            >
                              {iconNode}
                            </div>
                            <div
                              className={`w-0.5 bg-slate-200 flex-1 ${
                                idx === visibleEvents.length - 1 ? "opacity-0" : ""
                              }`}
                            />
                          </div>

                          {/* 3. Right Column: Event Card */}
                          <div className="flex-1 min-w-0 pb-4 pt-1">
                            <div
                              className={`rounded-lg border p-4 shadow-2xs transition-all space-y-2.5 ${cardToneClass}`}
                            >
                              <div className="flex items-start justify-between gap-2 flex-wrap border-b border-gray-200 pb-2">
                                <div className="flex items-center gap-2 flex-wrap min-w-0">
                                  <span className="font-heading font-semibold text-caption text-gray-900">
                                    {msg.title || eventTitle}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border type-overline ${badgePillClass}`}
                                  >
                                    {badgeLabel}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 ml-auto">
                                  <span className="ws-sm:hidden text-micro font-semibold text-gray-400">
                                    {formatTimestampLocalized(
                                      msg.createdAt,
                                      userLanguage,
                                    )}
                                  </span>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 border border-gray-200 text-micro font-semibold">
                                    <User className="h-3 w-3 text-gray-500" />
                                    {msg.authorName ||
                                      (isClient ? "Client" : "Support")}
                                  </span>
                                  {isTimeEntry &&
                                  msg.timeEntryId &&
                                  isAdminUser &&
                                  !isEditingThis ? (
                                    <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingTimeEntryId(
                                            msg.timeEntryId!,
                                          );
                                          setEditingTimeEntryDuration(
                                            formatDurationMinutes(
                                              msg.loggedMinutes || 0,
                                            ),
                                          );
                                          setEditingTimeEntryNote(
                                            msg.body || "",
                                          );
                                        }}
                                        className="p-1 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                                        title={t(
                                          "Edit time entry",
                                          "Upraviť časový záznam",
                                          "Időbejegyzés szerkesztése",
                                        )}
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleDeleteTimeEntry(
                                            msg.timeEntryId!,
                                          )
                                        }
                                        className="p-1 rounded-md text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                        title={t(
                                          "Delete time entry",
                                          "Odstrániť časový záznam",
                                          "Időbejegyzés törlése",
                                        )}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    canEdit &&
                                    !isSynthetic &&
                                    !isTimeEntry &&
                                    !isEditingThis && (
                                      <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingMsgId(msg.id);
                                            setEditingMsgBody(msg.body || "");
                                            setEditingMsgAttachments(
                                              msg.attachments || [],
                                            );
                                          }}
                                          className="p-1 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                                          title={t(
                                            "Edit event",
                                            "Upraviť záznam",
                                            "Bejegyzés szerkesztése",
                                          )}
                                        >
                                          <Edit3 className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDeleteTimelineMessage(msg.id)
                                          }
                                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                          title={t(
                                            "Delete event",
                                            "Odstrániť záznam",
                                            "Bejegyzés törlése",
                                          )}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    )
                                  )}
                                </div>
                              </div>

                              {isEditingThis &&
                              isTimeEntry &&
                              msg.timeEntryId ? (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <ColonTimeInput
                                    autoFocus
                                    value={editingTimeEntryDuration}
                                    onChange={setEditingTimeEntryDuration}
                                    className="w-20 px-2.5 py-1.5 rounded-xl border border-emerald-400 bg-white text-caption font-mono font-bold text-center"
                                  />
                                  <input
                                    type="text"
                                    value={editingTimeEntryNote}
                                    onChange={(e) =>
                                      setEditingTimeEntryNote(e.target.value)
                                    }
                                    placeholder={t(
                                      "Work note...",
                                      "Poznámka...",
                                      "Megjegyzés...",
                                    )}
                                    className="flex-1 min-w-44 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-caption"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingTimeEntryId(null)
                                    }
                                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-micro font-bold text-slate-600 cursor-pointer"
                                  >
                                    {t("Cancel", "Zrušiť", "Mégse")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveTimeEntry(msg.timeEntryId!)
                                    }
                                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-micro font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>
                                      {t("Save", "Uložiť", "Mentés")}
                                    </span>
                                  </button>
                                </div>
                              ) : isEditingThis ? (
                                <div className="space-y-2 pt-1">
                                  <TicketRichHtmlEditor
                                    value={editingMsgBody}
                                    onChange={setEditingMsgBody}
                                    attachments={editingMsgAttachments}
                                    onAttachmentsChange={
                                      setEditingMsgAttachments
                                    }
                                    userLanguage={userLanguage}
                                    minRows={3}
                                  />
                                  <div className="flex justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEditingMsgId(null)}
                                      className="px-3 py-1.5 rounded-md border border-gray-200 text-micro font-semibold text-gray-600 cursor-pointer"
                                    >
                                      {t("Cancel", "Zrušiť", "Mégse")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateTimelineMessage(msg.id)
                                      }
                                      className="px-3.5 py-1.5 rounded-md bg-entity-solid hover:opacity-90 text-white text-micro font-semibold flex items-center gap-1 cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>
                                        {t("Save", "Uložiť", "Mentés")}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  {msg.body ? (
                                    <TicketHtmlContent
                                      content={msg.body}
                                      className="text-slate-700"
                                    />
                                  ) : (
                                    <p className="text-caption text-slate-400 italic">
                                      {t(
                                        "No message text.",
                                        "Bez textu správy.",
                                        "Nincs üzenetszöveg.",
                                      )}
                                    </p>
                                  )}
                                  <TicketAttachmentsList
                                    attachments={msg.attachments}
                                  />
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}{hiddenOlderCount > 0 && (
                      <div className="pt-2 text-center">
                        <button type="button" onClick={() => setMsgLimit({ id: selectedTicket.id, count: curMsgLimit + 40 })} className="px-3.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-semibold text-gray-700 cursor-pointer transition-colors">
                          {t(`Show older (${hiddenOlderCount})`, `Zobraziť staršie (${hiddenOlderCount})`, `Régebbiek mutatása (${hiddenOlderCount})`)}
                        </button>
                      </div>
                    )}</>);
                  })()}
                </div>
              </div>
            ) : detailRightTab === "tasks" ? (
              /* TASKS TAB (Create & Assign Employee to Ticket Tasks) */
              <div style={entityAccentStyle("tasks")} className="flex-1 flex flex-col min-h-0 ws-lg:overflow-y-auto space-y-4">
                <TicketDevSpecsSection entityType="ticket" entityId={selectedTicket.id} systemLanguage={userLanguage} canManage={canManageDevSpecs} inherit={inheritTicketSpecs} onInheritChange={setInheritTicketSpecs} onChange={setTicketSpecs} />
                {canEdit && (
                  <div className="shrink-0">
                    {taskComposerOpen && taskComposerInline ? (
                      <QuickTaskModal
                        inline
                        compact
                        tasks={tasks}
                        leads={leads}
                        projects={projects}
                        users={users}
                        taskStates={taskStates}
                        systemLanguage={userLanguage}
                        currentUserName={currentUser?.name || ""}
                        agencyEnabled={agencyEnabled}
                        initialRelatedTicketId={selectedTicket.id}
                        initialRelatedLeadId={selectedTicket.leadId || selectedTicket.clientId || undefined}
                        initialRelatedProjectId={selectedTicket.projectId || undefined}
                        initialRelatedAgencyWorkerId={selectedTicket.agencyWorkerId || undefined}
                        initialPriority={
                          selectedTicket.priority === "critical" || selectedTicket.priority === "high"
                            ? "high"
                            : selectedTicket.priority === "low"
                              ? "low"
                              : "medium"
                        }
                        origin={taskComposerOrigin}
                        startDictation={taskComposerDictate}
                        onCreate={handleCreateTasksFromTicket}
                        onClose={closeTicketTaskComposer}
                      />
                    ) : (
                      <TaskComposerBar
                        compact
                        canCreate={canEdit}
                        systemLanguage={userLanguage}
                        returned={taskComposerReturned}
                        onCreate={(origin) => openTicketTaskComposer(true, origin, false)}
                        onDictate={(origin) => openTicketTaskComposer(true, origin, true)}
                      />
                    )}
                  </div>
                )}

                {mergedTicketTaskLinks.length === 0 ? (
                  <div className="p-8 rounded-lg border border-dashed border-gray-200 text-center space-y-2">
                    <CheckSquare className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-caption font-bold text-slate-500">
                      {t(
                        `No ${PRODUCT_NAME} tasks linked to this ticket yet.`,
                        "K tomuto tiketu zatiaľ nie sú priradené žiadne úlohy.",
                        "Ehhez a jegyhez még nincs kapcsolt feladat.",
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {mergedTicketTaskLinks.map((link) => {
                      const tsk = tasks.find(
                        (tItem) => tItem.id === link.taskId,
                      );
                      const done = tsk
                        ? isDoneTaskState(tsk.status, taskStates)
                        : false;
                      const currentAssignee = tsk
                        ? tsk.assignedUsers?.[0] || tsk.owner || ""
                        : "";
                      return (
                        <div
                          key={link.id || `${link.ticketId}:${link.taskId}`}
                          style={entityAccentStyle("tasks")}
                          className="p-4 rounded-lg bg-white border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 hover:border-entity-border transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            {tsk && canEdit && (
                              <input
                                type="checkbox"
                                checked={done}
                                onChange={() => handleToggleTaskDone(tsk)}
                                className="h-4 w-4 rounded border-gray-300 text-entity-text accent-entity-solid cursor-pointer shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  window.location.hash = "tasks";
                                }}
                                className={`font-heading font-semibold text-caption text-left hover:underline cursor-pointer block truncate ${
                                  done
                                    ? "line-through text-gray-400"
                                    : "text-gray-900 hover:text-entity-text"
                                }`}
                              >
                                {tsk ? tsk.title : link.taskId}
                              </button>
                              {tsk?.deadline && (
                                <span className="text-micro text-gray-400 font-semibold">
                                  {t("Due:", "Termín:", "Határidő:")}{" "}
                                  {formatDateLocalized(tsk.deadline, userLanguage)}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 flex-wrap">
                            {tsk && (
                              <div className="flex items-center gap-1.5">
                                <User className="w-3.5 h-3.5 text-entity-text shrink-0" />
                                <select
                                  value={currentAssignee}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    handleAssignTaskEmployee(
                                      tsk.id,
                                      e.target.value,
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-md border border-gray-200 bg-gray-50 hover:bg-white text-micro font-semibold text-gray-700 cursor-pointer"
                                >
                                  <option value="">
                                    {t(
                                      "Unassigned",
                                      "Nepriradené",
                                      "Nincs felelős",
                                    )}
                                  </option>
                                  {assigneeOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            <span
                              className={`px-2.5 py-1 rounded-md text-micro font-semibold ${
                                done
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-entity-subtle text-entity-text border border-entity-border"
                              }`}
                            >
                              {tsk ? tsk.status : "Linked"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* TIME LOGGED TAB (Total Time + Log Time Form + Chronological Time Entries) */
              <div style={entityAccentStyle("time_tracking")} className="flex-1 flex flex-col min-h-0 ws-lg:overflow-y-auto space-y-4">
                {(() => {
                  const totalLoggedMins = shownTimeEntries.reduce((acc, e) => acc + (e.minutes || 0), 0);
                  const formattedTotal = formatDurationMinutes(totalLoggedMins);

                  return (
                    <div className="bg-entity-subtle p-4 rounded-lg border border-entity-border flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-md bg-white text-entity-text flex items-center justify-center border border-entity-border">
                          <Timer className="h-5 w-5" />
                        </div>
                        <div>
                          <span className="block type-overline text-entity-text">
                            {t(
                              "Total Time Logged",
                              "Celkový zaznamenaný čas",
                              "Összes rögzített idő",
                            )}
                          </span>
                          <span className="text-micro text-gray-500">
                            {t(
                              "Hours:Minutes format (e.g. 1:30 = 90 min)",
                              "Formát Hodiny:Minúty (napr. 1:30 = 90 min)",
                              "Óra:Perc formátum (pl. 1:30 = 90 perc)",
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {isEditingTotalTime && isAdminUser ? (
                          <div className="flex items-center gap-1.5">
                            <ColonTimeInput
                              autoFocus
                              value={editingTotalTimeDraft}
                              onChange={setEditingTotalTimeDraft}
                              title={t(
                                "Total time in H:MM format (e.g. 1:30 for 90 min)",
                                "Celkový čas vo formáte H:MM (napr. 1:30 pre 90 min)",
                                "Összes idő Ó:PP formátumban (pl. 1:30 = 90 perc)",
                              )}
                              className="w-20 px-2.5 py-1.5 rounded-md border border-entity-solid bg-white text-body font-mono font-bold text-gray-900 text-center"
                            />
                            <button
                              type="button"
                              onClick={handleSaveTotalLoggedTime}
                              className="p-2 rounded-md bg-entity-solid hover:opacity-90 text-white cursor-pointer"
                              title={t("Save", "Uložiť", "Mentés")}
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsEditingTotalTime(false)}
                              className="p-2 rounded-md border border-gray-200 bg-white text-gray-500 hover:text-gray-700 cursor-pointer"
                              title={t("Cancel", "Zrušiť", "Mégse")}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : isAdminUser ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTotalTimeDraft(formattedTotal);
                              setIsEditingTotalTime(true);
                            }}
                            title={t(
                              "Click to edit total time logged (H:MM)",
                              "Kliknutím upravíte celkový zaznamenaný čas (H:MM)",
                              "Kattintson az összes rögzített idő szerkesztéséhez (Ó:PP)",
                            )}
                            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md bg-white hover:bg-gray-50 border border-entity-border text-body font-mono font-bold text-entity-text transition-colors cursor-pointer shadow-2xs"
                          >
                            <span>{formattedTotal}</span>
                            <Edit3 className="w-3.5 h-3.5 text-entity-text" />
                          </button>
                        ) : (
                          <span className="px-3.5 py-1.5 rounded-md bg-white border border-entity-border text-body font-mono font-bold text-entity-text">
                            {formattedTotal}
                          </span>
                        )}
                        {canTrackTime && timeTracker.enabled && (
                          <button
                            type="button"
                            data-testid="ticket-start-timer"
                            onClick={(ev) => {
                              const onThis = timeTracker.running.find((e) => e.ticketId === selectedTicket.id && !e.taskId);
                              if (onThis) void timeTracker.stop(onThis.id);
                              else void timeTracker.start({ ticketId: selectedTicket.id, projectId: selectedTicket.projectId || null, description: null, originType: "ticket", originId: selectedTicket.id }, { anchor: ev.currentTarget });
                            }}
                            className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-ui font-semibold text-white transition-all active:scale-95 cursor-pointer ${
                              timeTracker.running.some((e) => e.ticketId === selectedTicket.id) ? "bg-rose-600" : "bg-entity-solid hover:opacity-90"
                            }`}
                          >
                            <Timer className="h-4 w-4" />
                            {timeTracker.running.some((e) => e.ticketId === selectedTicket.id)
                              ? t("Stop", "Zastaviť", "Leállítás")
                              : t("Start timer", "Spustiť časovač", "Időzítő indítása")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {canEdit && (
                  <form
                    onSubmit={(e) => handleLogTime(e, false)}
                    className="bg-gray-50 p-4 rounded-lg border border-gray-200 space-y-3 shrink-0"
                  >
                    <div className="flex items-center justify-between">
                      <span className="type-overline text-gray-600 flex items-center gap-1.5">
                        <Timer className="h-3.5 w-3.5 text-entity-text" />
                        {t(
                          "Log Time Entry",
                          "Zaznamenať čas",
                          "Időbejegyzés rögzítése",
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 ws-sm:grid-cols-12 gap-2.5">
                      <div className="ws-sm:col-span-3">
                        <label className="block type-overline text-slate-400 mb-1">
                          {t(
                            "Duration (H:MM)",
                            "Trvanie (H:MM)",
                            "Időtartam (Ó:PP)",
                          )}
                        </label>
                        <ColonTimeInput
                          value={logMinutes}
                          onChange={setLogMinutes}
                          title={t(
                            "Hours:Minutes (e.g. 1:30 for 90 minutes)",
                            "Hodiny:Minúty (napr. 1:30 pre 90 minút)",
                            "Óra:Perc (pl. 1:30 = 90 perc)",
                          )}
                          className="w-full h-9 px-3 rounded-md border border-gray-200 bg-white text-caption font-mono font-bold text-gray-800 text-center"
                        />
                      </div>

                      <div className="ws-sm:col-span-6">
                        <label className="block type-overline text-gray-400 mb-1">
                          {t(
                            "Work Description / Note",
                            "Popis práce / Poznámka",
                            "Munka leírása / Megjegyzés",
                          )}
                        </label>
                        <input
                          type="text"
                          value={logDesc}
                          onChange={(e) => setLogDesc(e.target.value)}
                          placeholder={t(
                            "Describe the work performed...",
                            "Popíšte vykonanú prácu...",
                            "Írja le az elvégzett munkát...",
                          )}
                          className="w-full h-9 px-3 rounded-md border border-gray-200 bg-white text-caption font-medium text-gray-800"
                        />
                      </div>

                      <div className="ws-sm:col-span-3 flex items-end">
                        <button
                          type="submit"
                          className="w-full h-9 px-4 rounded-md bg-entity-solid hover:opacity-90 text-white text-caption font-semibold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <Plus className="w-4 h-4" />
                          <span>
                            {t("Log Time", "Zaznamenať", "Rögzítés")}
                          </span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {shownTimeEntries.length === 0 ? (
                  <div className="p-8 rounded-lg border border-dashed border-gray-200 text-center space-y-2">
                    <Timer className="w-8 h-8 text-gray-300 mx-auto" />
                    <p className="text-caption font-semibold text-gray-500">
                      {t(
                        "No time entries logged on this ticket yet.",
                        "K tomuto tiketu zatiaľ nie je zaznamenaný žiadny čas.",
                        "Ehhez a jegyhez még nincs rögzített idő.",
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {[...shownTimeEntries]
                      .sort((a, b) =>
                        String(b.loggedAt || b.createdAt || "").localeCompare(
                          String(a.loggedAt || a.createdAt || ""),
                        ),
                      )
                      .map((te) => {
                        const isEditingTe = editingTimeEntryId === te.id;
                        const entryNote = te.description || te.note || "";
                        const stamp = String(
                          te.loggedAt || te.createdAt || "",
                        ).replace("T", " ");

                        return (
                          <div
                            key={te.id}
                            className="p-4 rounded-lg bg-white border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 hover:border-entity-border transition-colors"
                          >
                            {isEditingTe && isAdminUser ? (
                              <div className="flex flex-wrap items-center gap-2 w-full">
                                <ColonTimeInput
                                  autoFocus
                                  value={editingTimeEntryDuration}
                                  onChange={setEditingTimeEntryDuration}
                                  className="w-20 px-2.5 py-1.5 rounded-md border border-entity-solid bg-white text-caption font-mono font-bold text-center"
                                />
                                <input
                                  type="text"
                                  value={editingTimeEntryNote}
                                  onChange={(e) =>
                                    setEditingTimeEntryNote(e.target.value)
                                  }
                                  placeholder={t(
                                    "Work note...",
                                    "Poznámka...",
                                    "Megjegyzés...",
                                  )}
                                  className="flex-1 min-w-44 px-3 py-1.5 rounded-md border border-gray-200 bg-white text-caption"
                                />
                                <button
                                  type="button"
                                  onClick={() => setEditingTimeEntryId(null)}
                                  className="px-3 py-1.5 rounded-md border border-gray-200 text-micro font-semibold text-gray-600 cursor-pointer"
                                >
                                  {t("Cancel", "Zrušiť", "Mégse")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveTimeEntry(te.id)}
                                  className="px-3.5 py-1.5 rounded-md bg-entity-solid hover:opacity-90 text-white text-micro font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{t("Save", "Uložiť", "Mentés")}</span>
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <span className="px-2.5 py-1 rounded-md bg-entity-subtle border border-entity-border text-entity-text font-mono text-caption font-bold shrink-0">
                                    {formatDurationMinutes(te.minutes)}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-caption font-semibold text-gray-800 truncate">
                                      {entryNote ||
                                        t(
                                          "Support work",
                                          "Podpora",
                                          "Támogatási munka",
                                        )}
                                    </p>
                                    <span className="text-micro text-gray-400 font-semibold">
                                      {te.userName || "Agent"} •{" "}
                                      {formatTimestampLocalized(stamp, userLanguage) || "—"}
                                    </span>
                                  </div>
                                </div>

                                {isAdminUser && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingTimeEntryId(te.id);
                                        setEditingTimeEntryDuration(
                                          formatDurationMinutes(te.minutes),
                                        );
                                        setEditingTimeEntryNote(entryNote);
                                      }}
                                      className="p-1.5 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                                      title={t(
                                        "Edit time entry",
                                        "Upraviť časový záznam",
                                        "Időbejegyzés szerkesztése",
                                      )}
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteTimeEntry(te.id)
                                      }
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                      title={t(
                                        "Delete time entry",
                                        "Odstrániť časový záznam",
                                        "Időbejegyzés törlése",
                                      )}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════════════════════════════════════
     TICKETS LIST / KANBAN BOARD VIEW
     ═══════════════════════════════════════════════════════════════════════════ */
  return (
    <div className="space-y-5 text-left">
      <PageHeader
        icon={<SectionIcon id="tickets" />}
        title={t(
          "Support Tickets & SLA",
          "Podporné tikety a SLA",
          "Támogatási jegyek és SLA",
        )}
        subtitle={t(
          "Project-linked issue tracker, floating HTML widget reports, inbound support email & SLA timers",
          "Sledovanie požiadaviek k projektom, hlásenia z HTML widgetu, podpora cez e-mail a SLA",
          "Projektekhez kapcsolt hibajegyek, lebegő HTML widget bejelentések, e-mail támogatás és SLA",
        )}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-entity-solid hover:opacity-90 text-white font-heading font-semibold text-ui shadow-2xs transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t("New Ticket", "Nový tiket", "Új jegy")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handlePollImap}
              disabled={isPollingImap}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 font-heading font-semibold text-ui shadow-2xs transition-all cursor-pointer disabled:opacity-50"
              title={t(
                "Poll Support IMAP Mailbox Now",
                "Skontrolovať e-mailovú schránku podpory",
                "Támogatási e-mail fiók lekérdezése",
              )}
            >
              <RefreshCw
                className={`w-4 h-4 text-entity-text ${
                  isPollingImap ? "animate-spin" : ""
                }`}
              />
              <span className="hidden ws-sm:inline">
                {t("Poll Email", "Načítať e-maily", "E-mail lekérdezés")}
              </span>
            </button>
            {settingsAccess.view && (
              <button
                type="button"
                onClick={() => {
                  window.location.hash = "settings/tickets";
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900 font-heading font-semibold text-ui transition-all cursor-pointer"
                title={t(
                  "Ticket Settings",
                  "Nastavenia tiketov",
                  "Jegy beállítások",
                )}
              >
                <Settings className="w-4 h-4" />
                <span className="hidden ws-md:inline">
                  {t("Settings", "Nastavenia", "Beállítások")}
                </span>
              </button>
            )}
          </div>
        }
      />

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 ws-sm:grid-cols-5 gap-3">
        {(
          [
            {
              key: "all_open",
              label: t("All Open", "Všetky otvorené", "Összes nyitott"),
              count: kpiCounts.allOpen,
              tone: "border-entity-border bg-entity-subtle text-entity-text",
            },
            {
              key: "unassigned",
              label: t("Unassigned", "Nepriradené", "Nincs felelős"),
              count: kpiCounts.unassigned,
              tone: "border-amber-200 bg-amber-50/70 text-amber-700",
            },
            {
              key: "waiting_client",
              label: t(
                "Waiting on Client",
                "Čaká na klienta",
                "Ügyfélre vár",
              ),
              count: kpiCounts.waitingClient,
              tone: "border-purple-200 bg-purple-50/70 text-purple-700",
            },
            {
              key: "sla_risk",
              label: t(
                "SLA Warning / Breached",
                "SLA riziko / porušené",
                "SLA kockázat / lejárt",
              ),
              count: kpiCounts.slaRisk,
              tone: "border-rose-200 bg-rose-50/70 text-rose-700",
            },
            {
              key: "resolved",
              label: t(
                "Resolved / Closed",
                "Vyriešené / Uzavreté",
                "Megoldva / Lezárva",
              ),
              count: kpiCounts.resolved,
              tone: "border-emerald-200 bg-emerald-50/70 text-emerald-700",
            },
          ] as const
        ).map((card) => {
          const active = facets.selection.status.length === 0 && kpiBucket === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                facets.setSelection("status", []);
                setKpiBucket(card.key);
              }}
              className={`p-3.5 rounded-lg border text-left transition-all cursor-pointer ${
                active
                  ? `${card.tone} ring-2 ring-entity-ring shadow-xs`
                  : "bg-white border-gray-200 hover:border-gray-300 text-gray-800"
              }`}
            >
              <div className="font-heading font-bold text-title-md tabular-nums">
                {card.count}
              </div>
              <div className="type-overline text-gray-500 mt-0.5">
                {card.label}
              </div>
            </button>
          );
        })}
      </div>

      <PinnedFilterChips
        options={facets.options.status}
        pinned={facets.pinnedStatuses}
        selected={facets.selection.status}
        onChange={(next) => facets.setSelection("status", next)}
      />

      {/* Filter Bar */}
      <div className="flex flex-col ws-sm:flex-row ws-sm:flex-wrap items-stretch ws-sm:items-center gap-2.5 p-3 rounded-lg border border-gray-200 bg-white shadow-xs">
        <div className="relative flex-1 min-w-50">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={searchQuery} {...NO_AUTOCORRECT}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t(
              "Search tickets...",
              "Hľadať tikety...",
              "Jegyek keresése...",
            )}
            className="w-full h-9 pl-9 pr-3 rounded-md border border-gray-200 text-ui font-medium bg-white focus:outline-none focus:border-entity-solid"
          />
        </div>

        {(
          [
            ["status", t("All Statuses", "Všetky stavy", "Minden állapot")],
            ["priority", t("All Priorities", "Všetky priority", "Minden prioritás")],
            ["type", t("All Types", "Všetky typy", "Minden típus")],
            ["project", t("All Projects", "Všetky projekty", "Minden projekt")],
            ["assignee", t("All Agents", "Všetci agenti", "Minden felelős")],
          ] as const
        ).map(([id, allLabel]) => (
          <FacetedMultiSelect
            key={id}
            className="h-9 !py-1"
            options={facets.options[id]}
            selected={facets.selection[id]}
            onChange={(next) => facets.setSelection(id, next)}
            allLabel={allLabel}
            pinned={id === "status" ? facets.pinnedStatuses : undefined}
            onTogglePin={id === "status" ? facets.togglePinnedStatus : undefined}
          />
        ))}

        <div className="flex items-center gap-1.5 ml-auto">
          <button
            type="button"
            onClick={() =>
              setArchiveScope((s) => (s === "active" ? "archived" : "active"))
            }
            className={`px-3 h-9 rounded-md border text-caption font-semibold flex items-center gap-1.5 cursor-pointer ${
              archiveScope === "archived"
                ? "bg-amber-50 border-amber-300 text-amber-700"
                : "bg-white border-gray-200 text-gray-600 hover:text-gray-900"
            }`}
          >
            <Archive className="w-4 h-4" />
            <span>
              {archiveScope === "archived"
                ? t("Archived", "Archív", "Archivált")
                : t("Active", "Aktívne", "Aktív")}
            </span>
          </button>

          <div className="flex items-center gap-1 p-1 rounded-md bg-gray-100 border border-gray-200">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-md cursor-pointer ${
                viewMode === "table"
                  ? "bg-white text-entity-text shadow-2xs"
                  : "text-gray-400 hover:text-gray-700"
              }`}
              title={t("Table view", "Tabuľka", "Táblázat")}
            >
              <Rows3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("board")}
              className={`p-1.5 rounded-md cursor-pointer ${
                viewMode === "board"
                  ? "bg-white text-entity-text shadow-2xs"
                  : "text-gray-400 hover:text-gray-700"
              }`}
              title={t("Kanban board", "Kanban tabuľa", "Kanban tábla")}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: Full-Width Table or Kanban Board */}
      <div>
        {viewMode === "table" ? (
          <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-clip">
            {filteredTickets.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-ui font-semibold">
                {t(
                  "No support tickets match the current filters.",
                  "Žiadne podporné tikety nezodpovedajú filtrom.",
                  "Nincs a szűrőknek megfelelő támogatási jegy.",
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {ticketSlice.visibleItems.map((tk) => {
                  const stColor = ticketStatusColor(tk.status, ticketStatuses);
                  const stLabel = ticketStatusLabel(
                    tk.status,
                    userLanguage,
                    ticketStatuses,
                  );
                  const typeColor = ticketTypeColor(tk.type);
                  const typeOpt = getIndexedTicketType(ticketPerfIndex, tk.type);
                  const sla = evaluateTicketSla(tk, ticketStatuses);
                  const projName = getProjectName(tk.projectId);
                  const client = getClientForTicket(tk);

                  return (
                    <div
                      key={tk.id}
                      data-testid={`ticket-row-${tk.id}`}
                      data-priority={tk.priority}
                      onClick={() => handleSelectTicket(tk.id)}
                      className={`perf-cv-row p-4 transition-colors cursor-pointer flex flex-col gap-2 ${
                        tk.priority === "critical"
                          ? "bg-rose-50/90 hover:bg-rose-100/80"
                          : tk.priority === "high"
                            ? "bg-amber-50/85 hover:bg-amber-100/75"
                            : "hover:bg-slate-50/90"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <span
                            className="font-mono text-micro font-bold px-2 py-0.5 rounded-md border"
                            style={{
                              backgroundColor: `${typeColor}15`,
                              color: typeColor,
                              borderColor: `${typeColor}40`,
                            }}
                          >
                            {tk.ticketNumber}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-full text-micro font-bold uppercase"
                            style={{
                              backgroundColor: `${PRIORITY_COLORS[tk.priority] || "#3b82f6"}18`,
                              color:
                                PRIORITY_COLORS[tk.priority] || "#3b82f6",
                            }}
                          >
                            {priorityLabel(tk.priority)}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-micro font-bold uppercase"
                            style={{
                              backgroundColor: `${typeColor}18`,
                              color: typeColor,
                            }}
                          >
                            {typeOpt?.icon}
                            <span>{typeOpt?.label}</span>
                          </span>
                          <span className="text-micro font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                            {sourceLabel(tk.source || tk.channel)}
                          </span>
                          {sla.state === "breached" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-micro font-bold">
                              <AlertTriangle className="w-3 h-3" />
                              {t(
                                "SLA Breached",
                                "SLA porušené",
                                "SLA lejárt",
                              )}
                            </span>
                          )}
                          {sla.state === "warning" && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-micro font-bold">
                              <Clock className="w-3 h-3" />
                              {sla.minutesRemaining}m
                            </span>
                          )}
                        </div>
                        <span
                          className="px-2.5 py-0.5 rounded-full text-micro font-bold border shrink-0"
                          style={{
                            backgroundColor: `${stColor}15`,
                            color: stColor,
                            borderColor: `${stColor}40`,
                          }}
                        >
                          {stLabel}
                        </span>
                      </div>

                      <div className="font-heading font-bold text-ui text-slate-800 line-clamp-1">
                        {tk.subject}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-gray-500">
                        <div className="flex items-center gap-2 flex-wrap">
                          {projName && (
                            <EntityBadge
                              entity="projects"
                              label={projName}
                              showIcon
                            />
                          )}
                          {client && (
                            <EntityBadge
                              entity="clients"
                              label={client.name}
                              showIcon
                            />
                          )}
                          <span>{tk.reporterEmail || tk.reporterName}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {(tk.assignedUsers || []).length > 0 ? (
                            <span className="font-bold text-slate-700">
                              {(tk.assignedUsers || []).join(", ")}
                            </span>
                          ) : (
                            <span className="text-amber-600 font-bold">
                              {t("Unassigned", "Nepriradené", "Nincs felelős")}
                            </span>
                          )}
                          <span>•</span>
                          <span>
                            {formatTimestampLocalized(String(tk.updatedAt || tk.createdAt || ""), userLanguage)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {ticketSlice.hasMore && (
                  <div ref={ticketSlice.sentinelRef} className="py-3 text-center">
                    <button type="button" onClick={ticketSlice.showMore} className="px-3.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-semibold text-gray-700 cursor-pointer transition-colors">
                      {t(`Show more (${ticketSlice.totalCount - ticketSlice.visibleCount})`, `Zobraziť ďalšie (${ticketSlice.totalCount - ticketSlice.visibleCount})`, `Több mutatása (${ticketSlice.totalCount - ticketSlice.visibleCount})`)}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Kanban Board View (Drag & Drop + Quick Status Move) */
          <div>
          <div ref={setBoardEl} className="flex gap-4 overflow-x-auto pb-4 scrollbar-thin">
            {orderedStatuses.map((st) => {
              const stKey = st.key || st.id;
              const colTickets = filteredTickets.filter(
                (tk) => tk.status === stKey,
              );
              const isDropTarget = dragOverStatusKey === stKey;

              return (
                <div
                  key={stKey}
                  onDragOver={(e) => {
                    if (!canEdit || !draggedTicketId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverStatusKey !== stKey) {
                      setDragOverStatusKey(stKey);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverStatusKey((prev) =>
                        prev === stKey ? null : prev,
                      );
                    }
                  }}
                  onDrop={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    const tkId =
                      e.dataTransfer.getData("text/plain") || draggedTicketId;
                    setDraggedTicketId(null);
                    setDragOverStatusKey(null);
                    if (tkId) {
                      handleMoveTicketStatus(tkId, stKey);
                    }
                  }}
                  className={`w-72 shrink-0 rounded-lg border p-3 space-y-2.5 transition-all ${
                    isDropTarget
                      ? "bg-entity-subtle border-entity-solid ring-2 ring-entity-ring"
                      : "bg-gray-50 border-gray-200"
                  }`}
                >
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: st.color }}
                      />
                      <span className="font-heading font-bold text-caption text-slate-800">
                        {ticketStatusLabel(
                          stKey,
                          userLanguage,
                          ticketStatuses,
                        )}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-micro font-bold text-slate-600">
                      {colTickets.length}
                    </span>
                  </div>

                  <div className="space-y-2 min-h-32 max-h-[65vh] overflow-y-auto pr-1">
                    {colTickets.length === 0 && (
                      <div className="py-8 px-3 rounded-xl border border-dashed border-slate-200 text-center text-micro text-slate-400">
                        {t(
                          "Drop ticket here",
                          "Presuňte tiket sem",
                          "Húzza ide a jegyet",
                        )}
                      </div>
                    )}
                    {colTickets.map((tk) => {
                      const projName = getProjectName(tk.projectId);
                      const isDragging = draggedTicketId === tk.id;
                      const typeColor = ticketTypeColor(tk.type);
                      const typeOpt = getIndexedTicketType(ticketPerfIndex, tk.type);
                      return (
                        <div
                          key={tk.id}
                          data-testid={`ticket-card-${tk.id}`}
                          data-priority={tk.priority}
                          draggable={canEdit}
                          onDragStart={(e) => {
                            if (!canEdit) return;
                            setDraggedTicketId(tk.id);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", tk.id);
                          }}
                          onDragEnd={() => {
                            setDraggedTicketId(null);
                            setDragOverStatusKey(null);
                          }}
                          onClick={() => handleSelectTicket(tk.id)}
                          className={`p-3 rounded-md border shadow-2xs transition-all space-y-1.5 ${
                            canEdit
                              ? "cursor-grab active:cursor-grabbing"
                              : "cursor-pointer"
                          } ${
                            isDragging
                              ? "opacity-50 border-entity-solid ring-2 ring-entity-ring"
                              : tk.priority === "critical"
                                ? "bg-rose-50/90 border-rose-200 hover:border-rose-300"
                                : tk.priority === "high"
                                  ? "bg-amber-50/85 border-amber-200 hover:border-amber-300"
                                  : "bg-white border-gray-200 hover:border-entity-border"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 flex-wrap">
                            <span
                              className="font-mono text-micro font-bold px-1.5 py-0.5 rounded border"
                              style={{
                                backgroundColor: `${typeColor}15`,
                                color: typeColor,
                                borderColor: `${typeColor}40`,
                              }}
                            >
                              {tk.ticketNumber}
                            </span>
                            <div className="flex items-center gap-1">
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-micro font-bold uppercase"
                                style={{
                                  backgroundColor: `${typeColor}18`,
                                  color: typeColor,
                                }}
                              >
                                {typeOpt?.icon}
                                <span>{typeOpt?.label}</span>
                              </span>
                              <span
                                className="px-1.5 py-0.5 rounded text-micro font-bold uppercase"
                                style={{
                                  backgroundColor: `${PRIORITY_COLORS[tk.priority] || "#3b82f6"}18`,
                                  color:
                                    PRIORITY_COLORS[tk.priority] || "#3b82f6",
                                }}
                              >
                                {priorityLabel(tk.priority)}
                              </span>
                            </div>
                          </div>
                          <div className="font-semibold text-caption text-gray-900 line-clamp-2">
                            {tk.subject}
                          </div>
                          {projName && (
                            <div>
                              <EntityBadge
                                entity="projects"
                                label={projName}
                                showIcon
                              />
                            </div>
                          )}
                          {canEdit && (
                            <div
                              className="pt-1 border-t border-slate-100 flex items-center justify-between gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-micro text-slate-400 truncate">
                                {(tk.assignedUsers || [])[0] ||
                                  t("Unassigned", "Nepriradené", "Nincs felelős")}
                              </span>
                              <select
                                value={tk.status}
                                onChange={(e) =>
                                  handleMoveTicketStatus(tk.id, e.target.value)
                                }
                                className="px-1.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-white text-micro font-bold text-slate-600 cursor-pointer"
                                title={t(
                                  "Move status",
                                  "Zmeniť stav",
                                  "Állapot módosítása",
                                )}
                              >
                                {orderedStatuses.map((opt) => {
                                  const optKey = opt.key || opt.id;
                                  return (
                                    <option key={optKey} value={optKey}>
                                      {ticketStatusLabel(
                                        optKey,
                                        userLanguage,
                                        ticketStatuses,
                                      )}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <StickyHScrollbar target={boardEl} />
          </div>
        )}
      </div>

      {/* Create Ticket Modal (with Rich HTML Formatting + Image & File Upload) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-lg max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-heading font-semibold text-title-sm text-gray-900">
                {t(
                  "Create Support Ticket",
                  "Vytvoriť podporný tiket",
                  "Támogatási jegy létrehozása",
                )}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="space-y-3.5">
              <div>
                <label className="block type-overline text-slate-400 mb-1">
                  {t("Subject *", "Predmet *", "Tárgy *")}
                </label>
                <input
                  type="text"
                  required
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-ui font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Project", "Projekt", "Projekt")}
                  </label>
                  <select
                    value={newProjectId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setNewProjectId(pid);
                      const proj = projects.find((p) => p.id === pid);
                      if (proj?.leadId) setNewLeadId(proj.leadId);
                      else if (proj?.clientId) setNewLeadId(proj.clientId);
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-caption font-semibold bg-white"
                  >
                    <option value="">
                      {t(
                        "— Select Project —",
                        "— Vybrať projekt —",
                        "— Projekt választása —",
                      )}
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {getProjectName(p.id) || p.id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Client", "Klient", "Ügyfél")}
                  </label>
                  <select
                    value={newLeadId}
                    onChange={(e) => setNewLeadId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-caption font-semibold bg-white"
                  >
                    <option value="">
                      {t(
                        "— Auto / Select Client —",
                        "— Automaticky / Klient —",
                        "— Automatikus / Ügyfél —",
                      )}
                    </option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {agencyEnabled && (
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Agency Worker / Rented Employee", "Agentúrny pracovník", "Kölcsönzött dolgozó")}
                  </label>
                  <AgencyWorkerSelect
                    value={newAgencyWorkerId}
                    onChange={setNewAgencyWorkerId}
                    lang={userLanguage}
                    emptyLabel={t("— Optional worker —", "— Voliteľný pracovník —", "— Választható dolgozó —")}
                    testId="ticket-modal-agency-worker"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Priority", "Priorita", "Prioritás")}
                  </label>
                  <CustomSelect
                    value={newPriority}
                    onChange={(v) => setNewPriority(v as TicketPriority)}
                    options={priorityOptions}
                  />
                </div>
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Type", "Typ", "Típus")}
                  </label>
                  <CustomSelect
                    value={newType}
                    onChange={(v) => setNewType(v as TicketType)}
                    options={ticketTypeOptions}
                  />
                </div>
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Assignee", "Riešiteľ", "Felelős")}
                  </label>
                  <select
                    value={newAssignee}
                    onChange={(e) => setNewAssignee(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-caption font-semibold bg-white"
                  >
                    <option value="">
                      {t("Unassigned", "Nepriradené", "Nincs felelős")}
                    </option>
                    {assigneeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Reporter Name", "Meno hlásateľa", "Bejelentő neve")}
                  </label>
                  <input
                    type="text"
                    value={newReporterName}
                    onChange={(e) => setNewReporterName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-caption font-semibold"
                  />
                </div>
                <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t(
                      "Reporter Email",
                      "E-mail hlásateľa",
                      "Bejelentő e-mail",
                    )}
                  </label>
                  <input
                    type="email"
                    value={newReporterEmail}
                    onChange={(e) => setNewReporterEmail(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-caption font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="block type-overline text-slate-400 mb-1">
                  {t(
                    "Description (HTML Formatting, Images & Files)",
                    "Popis (HTML formátovanie, obrázky a súbory)",
                    "Leírás (HTML formázás, képek és fájlok)",
                  )}
                </label>
                <TicketRichHtmlEditor
                  value={newDescription}
                  onChange={setNewDescription}
                  attachments={newTicketAttachments}
                  onAttachmentsChange={setNewTicketAttachments}
                  userLanguage={userLanguage}
                  minRows={4}
                  placeholder={t(
                    "Describe the issue with rich formatting, paste screenshots, or attach files...",
                    "Popíšte požiadavku s formátovaním, prilepte screenshoty alebo priložte súbory...",
                    "Írja le a problémát formázással, illesszen be képernyőképeket vagy csatoljon fájlokat...",
                  )}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-md border border-gray-200 text-caption font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
                >
                  {t("Cancel", "Zrušiť", "Mégse")}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-md bg-entity-solid hover:opacity-90 text-white text-caption font-semibold cursor-pointer"
                >
                  {t("Create Ticket", "Vytvoriť tiket", "Jegy létrehozása")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Support Contracts (Retainers) Modal */}
      {showContractsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-lg max-w-2xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-heading font-semibold text-title-sm text-gray-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>
                  {t(
                    "Support Contracts & Monthly Retainers",
                    "Servisné zmluvy a mesačné paušály",
                    "Támogatási szerződések és havi átalányok",
                  )}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setShowContractsModal(false)}
                className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {canEdit && (
              <form
                onSubmit={handleCreateContract}
                className="p-4 rounded-lg bg-gray-50 border border-gray-200 grid grid-cols-1 ws-sm:grid-cols-4 gap-2.5"
              >
                <input
                  type="text"
                  required
                  value={contractName}
                  onChange={(e) => setContractName(e.target.value)}
                  placeholder={t(
                    "Contract name...",
                    "Názov paušálu...",
                    "Szerződés neve...",
                  )}
                  className="ws-sm:col-span-2 h-9 px-3 rounded-md border border-gray-200 bg-white text-caption font-medium"
                />
                <select
                  value={contractProjectId}
                  onChange={(e) => setContractProjectId(e.target.value)}
                  className="h-9 px-2.5 rounded-md border border-gray-200 bg-white text-caption font-semibold"
                >
                  <option value="">
                    {t(
                      "Any Project",
                      "Ľubovoľný projekt",
                      "Bármely projekt",
                    )}
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getProjectName(p.id) || p.id}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={contractHours}
                    onChange={(e) =>
                      setContractHours(Number(e.target.value) || 10)
                    }
                    className="w-20 h-9 px-2.5 rounded-md border border-gray-200 bg-white text-caption font-semibold"
                    title={t(
                      "Monthly hours",
                      "Hodiny mesačne",
                      "Havi óraszám",
                    )}
                  />
                  <button
                    type="submit"
                    className="flex-1 h-9 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-caption font-semibold cursor-pointer"
                  >
                    {t("Add", "Pridať", "Hozzáadás")}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2.5">
              {supportContracts.length === 0 ? (
                <div className="p-8 text-center text-gray-400 text-caption">
                  {t(
                    "No support contracts configured yet.",
                    "Zatiaľ žiadne servisné zmluvy.",
                    "Még nincsenek támogatási szerződések.",
                  )}
                </div>
              ) : (
                supportContracts.map((c) => {
                  const inc =
                    c.monthlyHoursIncluded || c.monthlyHours || 0;
                  const used = c.hoursUsedThisMonth || 0;
                  const pct =
                    inc > 0
                      ? Math.min(100, Math.round((used / inc) * 100))
                      : 0;
                  return (
                    <div
                      key={c.id}
                      className="p-4 rounded-lg border border-gray-200 bg-white space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-bold text-ui text-slate-800">
                            {c.name}
                          </div>
                          <div className="text-micro text-slate-500">
                            {getProjectName(c.projectId) ||
                              t(
                                "General Retainer",
                                "Všeobecný paušál",
                                "Általános átalány",
                              )}{" "}
                            • {used} / {inc} h ({pct}%)
                          </div>
                        </div>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => deleteListRecordNow({ collection: "supportContracts", all: supportContracts, target: c, setRecords: setSupportContracts, lang: asLang(userLanguage) })}
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 90
                              ? "bg-rose-500"
                              : pct >= 75
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
