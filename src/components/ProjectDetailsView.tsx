import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { EntityHeader, Tabs } from "./layout";
import { EntityBadge } from "./tremor/EntityBadge";
import { entityAccentStyle } from "../utils/entityAccent";
import { returnLabel, useReturnRoute, withReturn } from "../utils/returnRoute";
import { recordHref } from "../utils/clientRecord";
import * as Icons from "lucide-react";
import {
  Plus, Trash2, Upload, FileText, ArrowLeft, Mail, Phone,
  Coins, TrendingUp, TrendingDown, DollarSign, Receipt,
  PieChart, X, Edit3, Wallet, Check, Paperclip, CircleCheck, CircleAlert,
  Archive, ArchiveRestore, PanelRightOpen, Maximize2, ChevronDown, ChevronUp
} from "lucide-react";
import type {
  Project, ProjectType, Lead, UserProfile,
  ProjectTimelineEvent, ProjectGanttRow, ProjectCustomFileField, ProjectUploadedFile,
  FinancialRecord, FinancialCategory, FinancialStatus, FinancialType, CompanyBillingSettings,
  ClickUpProjectList
} from "../types";
import { getDefaultVatRate } from "../utils/vat";
import { getTranslation, type Language } from "../utils/translations";
import { nowLocalStamp, formatTimestampLocalized, formatDateLocalized, todayLocal } from "../utils/localTime";
import {
  CURRENCY_OPTIONS,
  formatMoney,
  isMoneyValueEmpty,
  parseMoneyValue,
} from "../utils/currency";
import { projectBilling, resolveProjectValueWithSource } from "../utils/projectBilling";
import { mergeFinancialRecord, derivePaidDate } from "../utils/financialRecordMerge";
import { ProjectFinancialModal } from "./projects/ProjectFinancialModal";
import { isRealMovement, movementAmounts, recurringOwnRowCharge } from "../utils/financialOverviewTable";
import { categoryBreadcrumbs } from "../utils/financialCategoryTree";
import { evaluateProjectDeadline, finishedAtForStatus, projectDisplayName, projectMissedDeadline, projectPipelineSegments, projectStartDate, projectStatusBadgeStyle, projectStatusDotStyle, projectStatusOptions, projectTypeHasInvoiceDate } from "../utils/projects";
import { useProjectStatuses } from "../hooks/useProjectStatuses";
import { useTimeTracking } from "../hooks/useTimeTracking";
import { ProjectTimeTab } from "./timeTracking/ProjectTimeTab";
import { formatDuration } from "../utils/timeTracking.ts";
import { LabourHiddenNote, ProjectTimeCostRows, ProjectTimeFinanceLines, useProjectTimeCosts } from "./timeTracking/ProjectTimeFinanceLines";
import { isLabourCostWithheld } from "../utils/performance/profitability";
import { CustomSelect } from "./ui/CustomSelect";
import { ClientSelect } from "./ui/ClientSelect";
import { PipelineStrip } from "./ui/PipelineStrip";
import { StarRating } from "./ui/StarRating";
import { FavoriteHeartButton } from "./ui/FavoriteHeartButton";
import { ratingValue } from "../utils/rating";
import { missingChecklistItems, readChecklistValue, writeChecklistValue } from "../utils/projectColumns";
import { ProjectTasksPanel } from "./ProjectTasksPanel";
import { ProjectTicketsPanel } from "./ProjectTicketsPanel";
import { ProjectAcceptanceCriteria } from "./projects/ProjectAcceptanceCriteria";
import { ProjectGithubFields } from "./projects/ProjectGithubFields";
import { ProjectPushTimelineItem, ProjectPushesFailedNote } from "./projects/ProjectPushTimelineItem";
import { useProjectPushes } from "../hooks/useProjectPushes";
import { isPushItem, mergePushesIntoTimeline } from "../utils/projectPushTimeline";
import { displayEmployeeName } from "../utils/nameOrder";
import { projectManagerPickerNames } from "../utils/projectEmployees";
import type { Task, Ticket, TicketStatusDefinition, TicketSettings, SupportContract } from "../types";
import { DEFAULT_TICKET_STATUSES, DEFAULT_TICKET_SETTINGS } from "../utils/tickets";
import { isDoneTaskState } from "../utils/projectTasks";
import { isOnPersonalDashboard, type TaskAccess } from "../utils/taskSelectors";
import { FULL_MODULE_ACCESS, type ModuleAccess } from "../utils/permissions";
import { registerPendingSave } from "../utils/pendingSaves";
import { useViewSize } from "../utils/viewSize";
import { useUserPref } from "../utils/userPrefs";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { runUndoable } from "../utils/undoable";
import { reinsertAt, removeByIds } from "../utils/undoableList";
import { singleMessage, undoLabel } from "../utils/undoMessages";
import { WhatsAppChip } from "./WhatsAppChip";
import { findTimelineEventIssue, resolveTimelineEventTitle, timelineEventTypeOptions, type TimelineEventIssue } from "../utils/timelineEventForm";
import { ProjectContactEmail } from "./projects/ProjectContactEmail";
import { ProjectEmployeesField } from "./projects/ProjectEmployeesField";
import { ProjectLeftColumn } from "./projects/ProjectLeftColumn";
import { ProjectOrdersTab, type ProjectOrderLinks } from "./projects/ProjectOrdersTab";
import { ordersOfProject } from "../utils/projectOrders";
import { fillEmptyFromLead } from "../utils/leadToProject";
import { ProjectNotesSection } from "./notes/ProjectNotesSection";
import { isNoteActivity } from "../utils/noteActivity";
import { NoteActivityRow } from "./notes/NoteActivityRow";
import { AttachmentDeletedRow } from "./timeline/AttachmentDeleted";
import { isAttachmentDeletedTrace } from "../utils/timelineFiles";
import { useEntityNotes } from "../utils/useEntityNotes";
import { projectTimelineWithNotes } from "../utils/noteTimeline";
import { TimelineNoteCard, TimelineNoteComposer } from "./notes/TimelineNote";
import { isLeadHistoryItem, leadHistoryItems, mergeLeadHistory } from "../utils/leadHistoryTimeline";
import { LeadHistoryTimelineItem, LeadHistoryToggle } from "./projects/LeadHistoryTimeline";
import { ProjectClickUpListsBar } from "./projects/ProjectClickUpListsBar";
import { ReferralChip, ReferralsCard, useReferralIndex } from "./referrals/ReferralsCard";
import { ReferralField } from "./referrals/ReferralField";

/** The tabs of the right-hand column, as they also appear in the URL's `tab` parameter. */
type RightTab = "timeline" | "notes" | "criteria" | "tasks" | "time" | "gantt" | "finances" | "files" | "tickets" | "orders";
const isRightTab = (value: string | null): value is RightTab =>
  value === "timeline" || value === "notes" || value === "criteria" || value === "tasks" || value === "time" || value === "gantt" || value === "finances" || value === "files" || value === "tickets" || value === "orders";

interface ProjectDetailsViewProps {
  project: Project | null;
  projectType: ProjectType | null;
  leads: Lead[];
  setLeads?: (updater: Lead[] | ((prev: Lead[]) => Lead[])) => void;
  users: UserProfile[];
  userLanguage: Language;
  financialRecords?: FinancialRecord[];
  setFinancialRecords?: React.Dispatch<React.SetStateAction<FinancialRecord[]>>;
  financialCategories?: FinancialCategory[];
  setFinancialCategories?: React.Dispatch<React.SetStateAction<FinancialCategory[]>>;
  currencyCode?: string | null;
  /** Settings → Billing: the default VAT rate a finance record added here starts with. */
  companyBillingSettings?: CompanyBillingSettings | null;
  onClose: () => void;
  /** Called with `close: false` on every change — the view has no Save
      button and saves itself in place, leaving the card open. */
  onSave: (updatedProject: Project, options?: { close?: boolean }) => void;
  /**
   * Removes the project and closes the card. Without it the header's delete
   * button is not offered — the same way the list hides its own without
   * `canDelete`.
   */
  onDelete?: (projectId: string) => void;
  /** A project that has never been saved: opens with the header's name input ready, so it can be named. */
  isNew?: boolean;
  /**
   * Whether the user may change the project at all — the card, its attributes
   * and uploads, the timeline, the Gantt rows, the budget and the finance rows.
   * Off, the view is read-only. Defaults to true.
   */
  canEdit?: boolean;
  canManageDevSpecs?: boolean;
  /**
   * Whether the user may remove things — attachments, timeline events, Gantt
   * rows and finance rows. Never wider than `canEdit`. Defaults to true.
   */
  canDelete?: boolean;
  /**
   * What the server actually enforces on `financialRecords` (the `financial`
   * module) — separate from `canEdit`/`canDelete`, which are the *projects*
   * module's answer. The finance tab writes into a collection this view's own
   * permission does not cover, so it needs its own gate. Defaults to full
   * access so a caller that has not wired it yet loses nothing.
   */
  financeAccess?: ModuleAccess;
  /**
   * Every task in the workspace; the Tasks tab lists the ones carrying this
   * project's id. Without `setTasks` the tab is not offered.
   */
  tasks?: Task[];
  setTasks?: React.Dispatch<React.SetStateAction<Task[]>>;
  /** For the task drawer's "Project" field. */
  projects?: Project[];
  taskStates?: string[];
  taskStateColors?: Record<string, string>;
  /** Task permissions — separate from the project ones in `canEdit`/`canDelete`. */
  taskAccess?: TaskAccess;
  currentUser?: UserProfile;
  /** False when no outgoing mail server is set up; task e-mail reminders then warn. */
  mailConfigured?: boolean;
  /** The orders of the workspace, when the user may see them (Orders tab). Absent: no Orders tab. */
  orderLinks?: ProjectOrderLinks;
  divisions?: string[];
  divisionColors?: Record<string, string>;
  /**
   * "full": Full-page view with grid layout and right tab switcher (default).
   * "sidebar": Compact slide-over sidebar with stacked cards and sections.
   */
  layoutMode?: "full" | "sidebar";
  /** Callback to switch from sidebar mode to full page view. */
  onOpenFullView?: () => void;
  tickets?: Ticket[];
  setTickets?: React.Dispatch<React.SetStateAction<Ticket[]>>;
  ticketStatuses?: TicketStatusDefinition[];
  ticketSettings?: TicketSettings;
  supportContracts?: SupportContract[];
  setSupportContracts?: React.Dispatch<React.SetStateAction<SupportContract[]>>;
  clickupConnected?: boolean;
}
const DEFAULT_TASK_STATES = ["New", "In progress", "Blocked", "Done"];
const FULL_TASK_ACCESS: TaskAccess = { view: true, create: true, edit: true, delete: true, viewAll: true };

export const ProjectDetailsView: React.FC<ProjectDetailsViewProps> = ({
  project,
  projectType,
  leads,
  setLeads,
  users,
  userLanguage,
  financialRecords = [],
  setFinancialRecords,
  financialCategories = [],
  currencyCode,
  companyBillingSettings,
  onClose,
  onSave,
  onDelete,
  isNew = false,
  canEdit = true,
  canManageDevSpecs = false,
  canDelete: canDeleteProp = true,
  financeAccess = FULL_MODULE_ACCESS,
  tasks = [],
  setTasks,
  projects = [],
  taskStates = DEFAULT_TASK_STATES,
  taskStateColors,
  taskAccess = FULL_TASK_ACCESS,
  currentUser,
  mailConfigured,
  orderLinks,
  divisions = [],
  divisionColors = {},
  layoutMode = "full",
  onOpenFullView,
  tickets = [],
  setTickets,
  ticketStatuses = DEFAULT_TICKET_STATUSES,
  ticketSettings = DEFAULT_TICKET_SETTINGS,
  supportContracts = [],
  setSupportContracts,
  clickupConnected = false,
}) => {
  const t = (en: string, sk: string, hu: string) => userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  // Opened from a related record (the paired lead, a ticket…): "back" returns there, not to the list.
  const returnRoute = useReturnRoute();
  const projectStatuses = useProjectStatuses();
  // Removing something is a change, so the delete flag never outranks edit.
  const canDelete = canEdit && canDeleteProp;
  // The finance tab writes financialRecords, which the server gates on the
  // `financial` module, not `projects` — so it needs its own edit/delete
  // answer rather than inheriting canEdit/canDelete above.
  const canEditFinance = financeAccess.edit;
  const canDeleteFinance = financeAccess.edit && financeAccess.delete;
  const money = (v: number) => formatMoney(v, currencyCode || "EUR", userLanguage);
  // What a money attribute starts on. Only the default: the currency is stored
  // with the value, so each record keeps whichever one it was actually filled in.
  const defaultCurrency = currencyCode || "EUR";

  /**
   * The input pair behind a `money` attribute — amount on the left, its own
   * currency on the right. Shared by project attributes and timeline event
   * attributes so the two cannot drift apart.
   */
  /**
   * A list-valued attribute (a multi-option checkbox, a files list) is stored in
   * a free-form column, so sync.php JSON-encodes it on the way in and the
   * project-data table hands the text straight back. Local state holds the array
   * itself. Read both, or a saved checkbox selection comes back as a string,
   * fails `Array.isArray`, and silently reads as nothing ticked.
   */
  const asList = (rawVal: unknown): any[] => {
    if (Array.isArray(rawVal)) return rawVal;
    if (typeof rawVal === "string" && rawVal.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(rawVal);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  const renderMoneyInput = (
    rawVal: unknown,
    updateVal: (next: any) => void,
    compact = false
  ) => {
    const current = parseMoneyValue(rawVal, defaultCurrency);
    const inputClass = compact
      ? "flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
      : "flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 text-ui font-semibold bg-white text-slate-800";
    return (
      <div className="flex items-center gap-2">
        <input
          type="number"
          step="any"
          value={current.amount === null ? "" : String(current.amount)}
          onChange={e => {
            const raw = e.target.value.trim().replace(",", ".");
            const parsed = Number(raw);
            updateVal({
              amount: raw === "" || !Number.isFinite(parsed) ? null : parsed,
              currency: current.currency,
            });
          }}
          className={inputClass}
          placeholder={t("Amount", "Čiastka", "Összeg")}
        />
        <div className="w-28 shrink-0">
          <CustomSelect
            value={current.currency}
            onChange={code => updateVal({ amount: current.amount, currency: code })}
            className="text-ui"
            options={CURRENCY_OPTIONS.map(c => ({ value: c.code, label: `${c.code} ${c.symbol}` }))}
          />
        </div>
      </div>
    );
  };

  /**
   * A custom attribute as it reads outside edit mode — the value alone, in the
   * shape its type deserves (a money amount in its own currency, a file as a
   * link, a multi-option checkbox as chips), never an input box.
   */
  const renderAttrValue = (attr: any, rawVal: any): React.ReactNode => {
    const empty = <span className="text-slate-300 italic font-semibold">—</span>;

    switch (attr.type) {
      case "money": {
        if (isMoneyValueEmpty(rawVal, defaultCurrency)) return empty;
        const m = parseMoneyValue(rawVal, defaultCurrency);
        return <span className="font-bold text-slate-800">{formatMoney(m.amount || 0, m.currency, userLanguage)}</span>;
      }
      case "date":
        return rawVal ? formatDateLocalized(rawVal, userLanguage) : empty;
      case "datetime":
        return rawVal ? formatTimestampLocalized(String(rawVal).replace("T", " "), userLanguage) : empty;
      case "textarea":
        return rawVal ? <span className="whitespace-pre-line leading-relaxed">{rawVal}</span> : empty;
      case "checkbox": {
        if (!attr.options) return rawVal
          ? t("Yes", "Áno", "Igen")
          : <span className="text-slate-300 italic font-semibold">{t("No", "Nie", "Nem")}</span>;
        const picked = readChecklistValue(rawVal).checked;
        if (picked.length === 0) return empty;
        return (
          <div className="flex flex-wrap gap-1.5">
            {picked.map(opt => (
              <span key={String(opt)} className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 type-overline text-slate-600">
                {String(opt)}
              </span>
            ))}
          </div>
        );
      }
      case "files": {
        const files = asList(rawVal);
        if (files.length === 0) return empty;
        return (
          <div className="flex flex-col gap-1">
            {files.map((f: any, i: number) => (
              <a
                key={i}
                href={f.path}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-indigo-600 hover:text-indigo-800 truncate"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{f.name}</span>
              </a>
            ))}
          </div>
        );
      }
      case "contact": {
        const contact = leads.find(l => l.id === rawVal);
        if (!contact) return empty;
        return (
          <a href={`#${withReturn(`lead-${contact.id}`)}`} className="text-indigo-600 hover:text-indigo-800 font-bold">
            {contact.name}
          </a>
        );
      }
      default:
        return rawVal === "" || rawVal === null || rawVal === undefined ? empty : String(rawVal);
    }
  };

  // Global state wiring
  const [projectName, setProjectName] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  /* The date the project has to be completed by. A plain date next to the
     invoice date above — it counts down to nothing and flags nothing. */
  const [completionDeadline, setCompletionDeadline] = useState("");
  /* Why the project is late. Mandatory once it actually is — see the red flag
     block under the deadline. */
  const [delayReason, setDelayReason] = useState("");
  /* The real start and finish, set by hand. The start is prefilled with the
     creation day; a finish date outranks the deadline in the list. */
  const [startDate, setStartDate] = useState("");
  const [finishedAt, setFinishedAt] = useState("");
  const [status, setStatus] = useState("active");
  const [division, setDivision] = useState("");
  /* Phone of the project's contact. WAAI pairs WhatsApp chats to the project by it. */
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [referralLeadId, setReferralLeadId] = useState("");
  /* GitHub pairing: repository ("owner/name") and server branch; pushes to it are stored by the webhook. */
  const [githubRepo, setGithubRepo] = useState("");
  const [githubBranch, setGithubBranch] = useState("");
  const [clickupLists, setClickupLists] = useState<ClickUpProjectList[]>([]);
  /* Star priority, 1-5, 0 while nobody has rated it. Like the status below it,
     a click saves on the spot. */
  const [rating, setRating] = useState(0);
  const [associatedLeadId, setAssociatedLeadId] = useState("");
  const [associatedClientId, setAssociatedClientId] = useState("");
  const [selectedManagers, setSelectedManagers] = useState<string[]>([]);
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);
  // The paired lead is shown as the same green client card the lead view has;
  // the picker only comes back while re-pairing.
  const [pickingClient, setPickingClient] = useState(false);
  // The name is edited in the header itself: a pencil beside the title swaps
  // it for an input, committed on Enter or blur, dropped on Escape.
  const [isEditingNameState, setIsEditingName] = useState(false);
  const isEditingName = canEdit && isEditingNameState;
  const [nameDraft, setNameDraft] = useState("");
  const nameCancelledRef = React.useRef(false);
  // The custom attributes card is edited in place like the rest of the view —
  // anyone who may edit sees the inputs, and every change saves on its own.
  const isEditingAttrs = canEdit;
  const [dynamicData, setDynamicData] = useState<Record<string, any>>({});
  // The leads named by this project's contact attributes: their WhatsApp chats count as the project's.
  const contactLeadIds = useMemo(
    () => (projectType?.attributes || [])
      .filter(a => a.type === "contact")
      .map(a => dynamicData[a.id])
      .filter((v): v is string => typeof v === "string" && v !== ""),
    [projectType, dynamicData],
  );
  // The label being typed for a checkbox this project adds, per checkbox attribute.
  const [newChecklistLabels, setNewChecklistLabels] = useState<Record<string, string>>({});
  const [timeline, setTimeline] = useState<ProjectTimelineEvent[]>([]);
  const [gantt, setGantt] = useState<ProjectGanttRow[]>([]);
  // File slots added on this project alone, on top of the type's default files.
  const [customFileFields, setCustomFileFields] = useState<ProjectCustomFileField[]>([]);
  const [newCustomFileName, setNewCustomFileName] = useState("");
  // An upload finishes after an await, by which time the render that started it
  // is stale; the Files tab reads the slots from here so two uploads racing
  // each other cannot drop one another's file.
  const latestFilesRef = React.useRef({ data: dynamicData, custom: customFileFields });
  latestFilesRef.current = { data: dynamicData, custom: customFileFields };

  // Right Side tab control with URL sync
  const [defaultTabPref, setDefaultTabPref] = useUserPref("projectDefaultTab");

  /** Whether this project's type (and the viewer's task access) offers a tab. */
  const isTabAvailable = (tab: RightTab): boolean => {
    if (!projectType) return true;
    if (tab === "timeline") return projectType.hasTimeline;
    if (tab === "gantt") return projectType.hasGantt;
    if (tab === "tasks") return !!(setTasks && taskAccess.view);
    if (tab === "orders") return !!orderLinks && !isNew;
    return true;
  };

  /** The user's pinned tab when this project can show it, else the type's first tab. */
  const resolveDefaultRightTab = (): RightTab => {
    if (isRightTab(defaultTabPref) && isTabAvailable(defaultTabPref)) return defaultTabPref;
    if (!projectType || projectType.hasTimeline) return "timeline";
    return projectType.hasGantt ? "gantt" : "finances";
  };

  const getInitialRightTab = (): RightTab => {
    if (layoutMode === "sidebar") return resolveDefaultRightTab();
    const params = new URLSearchParams(window.location.hash.split("?")[1] || "");
    const tabParam = params.get("tab");
    return isRightTab(tabParam) ? tabParam : resolveDefaultRightTab();
  };

  const [activeRightTab, setActiveRightTab] = useState<RightTab>(getInitialRightTab);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const isSectionCollapsed = (key: string) =>
    collapsedSections[key] ?? (layoutMode === "sidebar" && key !== activeRightTab);
  const toggleSection = (key: string) =>
    setCollapsedSections((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? (layoutMode === "sidebar" && key !== activeRightTab)),
    }));
  const [timelineSlice, setTimelineSlice] = useState<{ projectId: string; count: number }>(() => ({
    projectId: project?.id ?? "",
    count: 40,
  }));
  const visibleTimelineCount = timelineSlice.projectId === (project?.id ?? "") ? timelineSlice.count : 40;
  useEffect(() => {
    setCollapsedSections({});
  }, [project?.id]);

  const leadsById = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  const timelineEventTypeById = useMemo(
    () => new Map((projectType?.timelineEventTypes ?? []).map(et => [et.id, et])),
    [projectType?.timelineEventTypes],
  );

  // GitHub pushes of a paired project: read-only items woven into the timeline (not part of the saved project).
  const showsTimeline = layoutMode === "sidebar" ? !isSectionCollapsed("timeline") : activeRightTab === "timeline";
  const projectPushes = useProjectPushes(project?.id ?? "", showsTimeline && !isNew && !!project?.githubRepo && !!projectType?.hasTimeline);
  // The paired lead's history, read-only and live (never copied into the project); a switch hides it.
  const [showLeadHistory, setShowLeadHistory] = useState(true);
  const leadHistory = useMemo(() => leadHistoryItems(associatedLeadId ? leadsById.get(associatedLeadId)?.timeline : undefined), [leadsById, associatedLeadId]);
  // The project's notes, one list for the Notes tab and the timeline; each change leaves its trace on the timeline.
  const projectNotes = useEntityNotes({ entityType: "project", entityId: isNew ? "" : (project?.id ?? ""), language: userLanguage, author: currentUser?.name, canEdit, canDelete, onActivity: trace => setTimeline(prev => [trace, ...prev]) });
  const noteById = useMemo(() => new Map(projectNotes.notes.map(n => [n.id, n])), [projectNotes.notes]);
  const timelineEntries = useMemo(() => {
    const merged = mergeLeadHistory(
      mergePushesIntoTimeline(
        projectTimelineWithNotes(timeline, projectNotes.status === "ready" ? projectNotes.notes : null, userLanguage),
        projectPushes.pushes,
      ),
      showLeadHistory ? leadHistory : [],
    );
    const stamp = (value: string) => (value || "").replace("T", " ").slice(0, 16);
    return merged
      .map((entry, index) => ({ entry, index, key: stamp(entry.timestamp) }))
      .sort((a, b) => (b.key > a.key ? 1 : b.key < a.key ? -1 : a.index - b.index))
      .map((item) => item.entry);
  }, [timeline, projectNotes.status, projectNotes.notes, userLanguage, projectPushes.pushes, showLeadHistory, leadHistory]);
  const visibleTimelineEntries = useMemo(
    () => timelineEntries.slice(0, visibleTimelineCount),
    [timelineEntries, visibleTimelineCount],
  );
  const hiddenTimelineCount = timelineEntries.length - visibleTimelineEntries.length;

  const handleRightTabChange = (tab: RightTab) => {
    setActiveRightTab(tab);
    if (layoutMode === "sidebar") return;
    const hash = window.location.hash;
    const [base, query] = hash.split("?");
    const params = new URLSearchParams(query || "");
    params.set("tab", tab);
    window.location.hash = `${base}?${params.toString()}`;
  };

  // Sidebar mode drawer closing animation & escape key handling
  const [isClosing, setIsClosing] = useState(false);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const requestClose = () => {
    if (layoutMode !== "sidebar") {
      onClose();
      return;
    }
    if (closeTimer.current !== null) return;
    setIsClosing(true);
    closeTimer.current = window.setTimeout(() => {
      onClose();
    }, 250);
  };

  const [isFinModalOpen, setIsFinModalOpen] = useState(false);
  useEffect(() => {
    if (layoutMode !== "sidebar") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isFinModalOpen && !pickingClient) {
        requestClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [layoutMode, isFinModalOpen, pickingClient]);

  // Project Financial Modal & Form
  const [finEditingRecord, setFinEditingRecord] = useState<FinancialRecord | null>(null);
  const [finFormType, setFinFormType] = useState<FinancialType>("income");
  const [finFormTitle, setFinFormTitle] = useState("");
  const [finFormInvoiceNumber, setFinFormInvoiceNumber] = useState("");
  const [finFormAmountPlanned, setFinFormAmountPlanned] = useState<number | "">("");
  const [finFormAmountReal, setFinFormAmountReal] = useState<number | "">("");
  const [finFormCategoryId, setFinFormCategoryId] = useState("");
  const [finFormStatus, setFinFormStatus] = useState<FinancialStatus>("pending");
  const [finFormIssueDate, setFinFormIssueDate] = useState(todayLocal());
  const [finFormDueDate, setFinFormDueDate] = useState("");
  const [finFormPaidDate, setFinFormPaidDate] = useState("");
  const [finFormDescription, setFinFormDescription] = useState("");

  // Timeline Event Form
  const [newTeTitle, setNewTeTitle] = useState("");
  const [newTeType, setNewTeType] = useState("phone");
  /* Why "Add event" did nothing: shown under the field it concerns (id "title" or an attribute id). */
  const [teIssue, setTeIssue] = useState<TimelineEventIssue | null>(null);
  const [newTeContent, setNewTeContent] = useState("");
  const [newTeTime, setNewTeTime] = useState("");
  const [timelineEventData, setTimelineEventData] = useState<Record<string, any>>({});

  // Gantt Row Form
  const [newGeTitle, setNewGeTitle] = useState("");
  const [newGeContactId, setNewGeContactId] = useState("");
  const [newGeStart, setNewGeStart] = useState("");
  const [newGeEnd, setNewGeEnd] = useState("");
  // Zoom is stored as the Compact pixel width and rendered × the view-size scale (docs/VIEW-SIZE.md §3.5).
  const { scale: viewScale } = useViewSize();
  const [columnBase, setColumnWidth] = useState(60);
  const columnWidth = columnBase * viewScale;
  const [selectedGanttEdit, setSelectedGanttEdit] = useState<ProjectGanttRow | null>(null);

  // File Upload states
  const [isUploading, setIsUploading] = useState<string | null>(null); // tracks active attribute.id uploading
  /* Which drop target the pointer is over, so only that one lights up. Paired
     with a counter, not a flag: dragging across a child fires leave on the parent. */
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragDepth = React.useRef(0);

  /* A file dropped beside a slot instead of on it would otherwise be opened by
     the browser, which navigates away from the app and loses the project. */
  useEffect(() => {
    const swallow = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, []);

  useEffect(() => {
    if (projectType?.timelineEventTypes && projectType.timelineEventTypes.length > 0) {
      setNewTeType(projectType.timelineEventTypes[0].id);
    } else {
      setNewTeType("note");
    }
  }, [projectType]);

  /* ── Autosave ─────────────────────────────────────────────────────────────
     There is no Save button: every change in the view is written back on its
     own. The editable fields are compared, in the shape the state holds them,
     against the project as last saved; a difference is saved after a short
     pause, so typing a sentence is one write rather than one per keystroke.
     A change still waiting when the view closes is written out on the way. */
  const editableSnapshot = (p: Project) => ({
    name: p.name || "",
    invoiceDate: p.invoiceDate || "",
    completionDeadline: p.completionDeadline || "",
    delayReason: p.delayReason || "",
    startDate: projectStartDate(p) || todayLocal(),
    finishedAt: p.finishedAt || "",
    status: p.status || "active",
    division: p.division || "",
    contactPhone: p.contactPhone || "",
    contactEmail: p.contactEmail || "",
    referralLeadId: p.referralLeadId || "",
    githubRepo: p.githubRepo || "",
    githubBranch: p.githubBranch || "",
    clickupLists: Array.isArray(p.clickupLists) ? p.clickupLists : [],
    rating: ratingValue(p.rating),
    leadId: p.leadId || "",
    clientId: p.clientId || "",
    managers: p.managers || [],
    employees: p.employees || [],
    data: p.data || {},
    customFileFields: Array.isArray(p.customFileFields) ? p.customFileFields : [],
    timeline: p.timeline || [],
    gantt: p.gantt || [],
  });

  /** The project as the view currently holds it, plus any values handed in directly. */
  const buildProject = (overrides: Partial<Project> = {}): Project | null => {
    if (!project || !projectType) return null;
    return {
      ...project,
      name: projectName.trim(),
      // Only a type with the field switched on can hold the date. Turning the
      // switch off on the type would otherwise leave an invisible date behind
      // that comes back (and, for the deadline, starts counting down again) the
      // moment someone turns it back on.
      invoiceDate: projectTypeHasInvoiceDate(projectType) ? (invoiceDate || null) : null,
      completionDeadline: projectType.hasDeadline ? (completionDeadline || null) : null,
      // Only kept while it is still the answer to something: a project that is
      // no longer late has no delay to explain, and leaving the old text behind
      // would make it reappear the next time a date slips.
      delayReason: projectType.hasDeadline ? (delayReason.trim() || null) : null,
      startDate: startDate || null,
      finishedAt: finishedAt || null,
      status,
      division: division || null,
      contactPhone: contactPhone.trim() || null,
      contactEmail: contactEmail.trim() || null,
      referralLeadId: referralLeadId || null,
      githubRepo: githubRepo || null,
      githubBranch: githubBranch || null,
      clickupLists,
      rating,
      leadId: associatedLeadId || null,
      clientId: associatedClientId || null,
      managers: selectedManagers,
      employees: selectedEmployees,
      data: dynamicData,
      customFileFields,
      timeline,
      gantt,
      ...overrides,
    };
  };
  const patchProject = (patch: Partial<Project>) => { // saves with `patch` applied: Tickets, Time and Acceptance criteria tabs
    const next = buildProject(patch);
    if (next) onSave(next, { close: false });
  };

  // Which project the state was last loaded from. Until the load effect has
  // run for a newly opened project the state still holds the previous one,
  // and comparing that against the new project would save it over it.
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const pendingSaveRef = React.useRef<Project | null>(null);
  const onSaveRef = React.useRef(onSave);
  onSaveRef.current = onSave;
  const [saveState, setSaveState] = useState<"saved" | "pending">("saved");

  /** Writes out a change that is still waiting for its pause, if there is one. */
  const flushPendingSave = React.useCallback(() => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    onSaveRef.current(pending, { close: false });
    setSaveState("saved");
  }, []);

  // Leaving the view — back to the list, or to another module — must not
  // drop the last edit made within the pause.
  useEffect(() => () => flushPendingSave(), [flushPendingSave]);
  // …nor a reload or a closed tab inside the pause.
  useEffect(() => registerPendingSave({
    isPending: () => pendingSaveRef.current !== null,
    flush: flushPendingSave,
  }), [flushPendingSave]);

  // A different project opened in the same view: fresh UI modes and tab.
  useEffect(() => {
    if (!project) return;
    setPickingClient(false);
    // A blank project has nothing to call it yet, so it opens on the name.
    setIsEditingName(isNew);
    nameCancelledRef.current = false;
    setNameDraft(project.name || "");

    // Resolve right tab from URL or defaults
    if (layoutMode !== "sidebar") {
      const params = new URLSearchParams(window.location.hash.split("?")[1] || "");
      const tabParam = params.get("tab");
      if (isRightTab(tabParam)) {
        setActiveRightTab(tabParam);
      } else if (projectType) {
        setActiveRightTab(resolveDefaultRightTab());
      }
    } else if (projectType) {
      setActiveRightTab(resolveDefaultRightTab());
    }
  }, [project?.id, projectType?.id]);

  useEffect(() => {
    if (!project) return;
    if (project.id !== loadedId) {
      // The previous project's last edit goes out before its state is replaced.
      flushPendingSave();
    } else if (pendingSaveRef.current) {
      // Same project, and an edit of ours is still on its way — reloading now
      // would throw it away.
      return;
    }
    const s = editableSnapshot(project);
    setProjectName(s.name);
    setInvoiceDate(s.invoiceDate);
    setCompletionDeadline(s.completionDeadline);
    setDelayReason(s.delayReason);
    setStartDate(s.startDate);
    setFinishedAt(s.finishedAt);
    setStatus(s.status);
    setDivision(s.division);
    setContactPhone(s.contactPhone);
    setContactEmail(s.contactEmail);
    setReferralLeadId(s.referralLeadId);
    setGithubRepo(s.githubRepo);
    setGithubBranch(s.githubBranch);
    setClickupLists(s.clickupLists);
    setRating(s.rating);
    setAssociatedLeadId(s.leadId);
    setAssociatedClientId(s.clientId);
    setSelectedManagers(s.managers);
    setSelectedEmployees(s.employees);
    setDynamicData(s.data);
    setCustomFileFields(s.customFileFields);
    setTimeline(s.timeline);
    setGantt(s.gantt);
    setLoadedId(project.id);
  }, [project, projectType]);

  const savedSnapshotJson = useMemo(
    () => (project ? JSON.stringify(editableSnapshot(project)) : ""),
    [project],
  );
  const currentSnapshotJson = useMemo(() => JSON.stringify({
    name: projectName,
    invoiceDate,
    completionDeadline,
    delayReason,
    startDate,
    finishedAt,
    status,
    division,
    contactPhone,
    contactEmail,
    referralLeadId,
    githubRepo,
    githubBranch,
    clickupLists,
    rating,
    leadId: associatedLeadId,
    clientId: associatedClientId,
    managers: selectedManagers,
    employees: selectedEmployees,
    data: dynamicData,
    customFileFields,
    timeline,
    gantt,
  }), [
    projectName, invoiceDate, completionDeadline, delayReason, startDate, finishedAt,
    status, division, contactPhone, contactEmail, referralLeadId, githubRepo, githubBranch,
    clickupLists, rating, associatedLeadId, associatedClientId, selectedManagers,
    selectedEmployees, dynamicData, customFileFields, timeline, gantt,
  ]);
  // A finish before the start is the one value that is never written — the
  // card says so under the dates, and the save resumes once it is fixed. Only
  // where the dates are shown: a type without them still gets its finish date
  // stamped on completion, and a save must not stall on a field nobody can see.
  const referralIndex = useReferralIndex(leads, projects);
  const finishBeforeStart = !!(projectType?.hasDeadline && finishedAt && startDate && finishedAt < startDate);

  useEffect(() => {
    if (!project || !canEdit || loadedId !== project.id) return;
    if (currentSnapshotJson === savedSnapshotJson || finishBeforeStart) {
      pendingSaveRef.current = null;
      setSaveState("saved");
      return;
    }
    pendingSaveRef.current = buildProject();
    setSaveState("pending");
    const timer = window.setTimeout(flushPendingSave, 600);
    return () => window.clearTimeout(timer);
  }, [currentSnapshotJson, savedSnapshotJson, finishBeforeStart, loadedId, canEdit]);

  // Project Financials Calculation & Revenue Analysis
  const projectFinancials = useMemo(() => {
    return financialRecords.filter((r) => r.projectId === project?.id);
  }, [financialRecords, project?.id]);

  const projectInvoices = useMemo(() => {
    return projectFinancials.filter((r) => r.type === "income");
  }, [projectFinancials]);

  const projectExpenses = useMemo(() => {
    return projectFinancials.filter((r) => r.type === "expense");
  }, [projectFinancials]);
  const timeTracking = useTimeTracking();
  const { visibleItems: visibleCostItems, labourCost, unpricedSeconds, toggleExclusion: handleToggleLabourExclusion } = useProjectTimeCosts({
    projectId: project?.id,
    enabled: timeTracking.enabled,
    canCosts: timeTracking.viewer.canCosts,
    totalsCost: timeTracking.totals.byProject[project?.id ?? ""]?.cost ?? null,
    totalsUnpricedSeconds: timeTracking.totals.byProject[project?.id ?? ""]?.unpricedSeconds ?? 0,
    version: timeTracking.version,
    language: userLanguage,
    onChanged: timeTracking.bump,
  });
  // Labour is part of costs, profit and margin: without the permission to see it those are not shown at all.
  const labourHidden = timeTracking.enabled && isLabourCostWithheld(timeTracking.totals.byProject[project?.id ?? ""]);

  const revenueAnalysis = useMemo(() => {
    let totalPlannedIncome = 0;
    let totalRealIncome = 0;
    let totalPlannedExpenses = 0;
    let totalRealExpenses = 0;

    // A recurring rule is not one more movement next to the payments it has
    // stored; its row counts only when it holds a legacy payment of its own.
    const plannedOf = (r: FinancialRecord) => (isRealMovement(r) || recurringOwnRowCharge(r) ? r.amountPlanned || 0 : 0);
    projectFinancials.forEach((r) => {
      const { real } = movementAmounts(r);
      if (r.type === "income") {
        totalPlannedIncome += plannedOf(r);
        totalRealIncome += real;
      } else {
        totalPlannedExpenses += plannedOf(r);
        totalRealExpenses += real;
      }
    });

    // Labour is computed from time entries. It is not a financial record, so
    // company totals never see it. It counts in this project's real profit.
    if (labourCost != null) totalRealExpenses += labourCost;

    const plannedProfit = totalPlannedIncome - totalPlannedExpenses;
    const realProfit = totalRealIncome - totalRealExpenses;
    const plannedMarginPct = totalPlannedIncome > 0 ? (plannedProfit / totalPlannedIncome) * 100 : 0;
    const realMarginPct = totalRealIncome > 0 ? (realProfit / totalRealIncome) * 100 : 0;

    // Expenses by category
    const catMap: Record<string, { name: string; planned: number; real: number; color: string }> = {};
    projectExpenses.forEach((e) => {
      const catId = e.categoryId || "uncat";
      const cat = financialCategories.find((c) => c.id === catId);
      const name = e.categoryPath || cat?.name || t("Uncategorized", "Bez kategórie", "Kategória nélkül");
      const color = cat?.color || "#ef4444";
      if (!catMap[catId]) {
        catMap[catId] = { name, planned: 0, real: 0, color };
      }
      catMap[catId].planned += plannedOf(e);
      catMap[catId].real += movementAmounts(e).real;
    });

    return {
      totalPlannedIncome,
      totalRealIncome,
      totalPlannedExpenses,
      totalRealExpenses,
      plannedProfit,
      realProfit,
      plannedMarginPct,
      realMarginPct,
      invoicesCount: projectInvoices.length,
      expensesCount: projectExpenses.length,
      expensesByCategory: Object.values(catMap).sort((a, b) => b.planned - a.planned),
      labourCost,
    };
  }, [projectFinancials, projectInvoices, projectExpenses, financialCategories, userLanguage, labourCost]);

  /* The budget is a cost ceiling — what the project may spend. The money
     already paid out and the costs planned so far are both measured against
     it; null while no budget is set. */
  const budgetAnalysis = useMemo(() => {
    const budget = Number(project?.budget);
    if (!Number.isFinite(budget) || budget <= 0) return null;
    const spent = revenueAnalysis.totalRealExpenses;
    const planned = revenueAnalysis.totalPlannedExpenses;
    return {
      budget,
      spent,
      planned,
      remaining: budget - spent,
      spentPct: (spent / budget) * 100,
      plannedPct: (planned / budget) * 100,
      tone: spent > budget ? "over" : planned > budget ? "atRisk" : "ok",
    } as const;
  }, [project?.budget, revenueAnalysis]);

  /* The budget editor on the finance tab: null while closed, the typed amount while open. */
  const [budgetDraft, setBudgetDraft] = useState<string | null>(null);
  useEffect(() => setBudgetDraft(null), [project?.id]);

  const handleSaveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || budgetDraft === null) return;
    const raw = budgetDraft.replace(/\s/g, "").replace(",", ".");
    const value = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    // Lives on the project, not in the view's state, so it is written directly.
    handleSave({ budget: value > 0 ? Math.round(value * 100) / 100 : null });
    setBudgetDraft(null);
  };

  const pairedLead = useMemo(() => leads.find((l) => l.id === associatedLeadId), [leads, associatedLeadId]);
  const firstMoneyAttr = useMemo(() => (projectType?.attributes || []).find((a) => a.type === "money"), [projectType]);

  const projectValueInfo = useMemo(
    () => resolveProjectValueWithSource(
      { id: project?.id, value: project?.value, data: dynamicData, leadId: project?.leadId, archived: project?.archived, projectTypeId: project?.projectTypeId, createdAt: project?.createdAt },
      projectType ?? undefined,
      pairedLead,
      defaultCurrency,
      { siblingProjects: projects, netMode: Boolean(companyBillingSettings?.financeNetMode) },
    ),
    [project?.id, project?.value, project?.leadId, project?.archived, project?.projectTypeId, project?.createdAt, dynamicData, projectType, pairedLead, defaultCurrency, projects, companyBillingSettings?.financeNetMode],
  );
  const projectTotalValue = projectValueInfo.value;

  /* Value, money received, invoiced-but-unpaid and not-yet-invoiced, split by
     Finance's own rules (cancelled rows excluded, partly paid rows split). */
  const billing = useMemo(
    () => projectBilling(projectTotalValue, financialRecords, project?.id ?? ""),
    [projectTotalValue, financialRecords, project?.id],
  );

  /* The project/contract value editor on the finance tab: null while closed, the typed amount while open. */
  const [contractValueDraft, setContractValueDraft] = useState<string | null>(null);
  useEffect(() => setContractValueDraft(null), [project?.id]);

  /* Writes the project value everywhere it lives: the paired lead, the project's
     data (and its first money attribute) and the project row itself. */
  const saveProjectValue = (amount: number, clearToNull = false) => {
    const rounded = Math.round(amount * 100) / 100;

    // 1. Update paired lead only when no other active project shares this lead
    const hasSharedSibling = Boolean(
      associatedLeadId && projects.some((p) => !p.archived && p.leadId === associatedLeadId && p.id !== project?.id)
    );
    if (associatedLeadId && setLeads && !clearToNull && !hasSharedSibling) {
      setLeads((prevLeads: Lead[]) =>
        prevLeads.map((l) => (l.id === associatedLeadId ? { ...l, value: rounded } : l))
      );
    }

    // 2. Update dynamicData (and money custom attribute if present)
    const nextDynamic: Record<string, any> = { ...dynamicData, _projectValue: clearToNull ? null : rounded };
    if (firstMoneyAttr) {
      nextDynamic[firstMoneyAttr.id] = clearToNull ? null : { amount: rounded, currency: defaultCurrency };
    }
    setDynamicData(nextDynamic);
    // Explicit 0 is persisted so this project does not fall back to a shared lead's value.
    handleSave({ value: clearToNull ? null : rounded, data: nextDynamic });
  };

  const handleSaveContractValue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || contractValueDraft === null) return;
    const raw = contractValueDraft.replace(/\s/g, "").replace(",", ".");
    const isBlank = raw === "";
    const value = isBlank ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    saveProjectValue(value, isBlank);
    setContractValueDraft(null);
  };

  /* "Edit remaining": how much is still to be paid to us. null while closed. A
     payment is always a NEW paid income row (existing invoices are never
     touched, so nothing is booked twice); a price change moves the project
     value to received + the typed amount. */
  type RemainingEditor = { mode: "payment" | "price"; amount: string; date: string };
  const [remainingEditor, setRemainingEditor] = useState<RemainingEditor | null>(null);
  useEffect(() => setRemainingEditor(null), [project?.id]);

  const canRecordPayment = canEditFinance && !!setFinancialRecords;
  const canEditRemaining = canRecordPayment || canEdit;

  const openRemainingEditor = (mode?: "payment" | "price", amount?: number) => {
    const m = mode ?? (canRecordPayment ? "payment" : "price");
    setContractValueDraft(null);
    setRemainingEditor({ mode: m, amount: String(amount ?? billing.stillToBePaid), date: todayLocal() });
  };

  /* What Save would do, or why it cannot. */
  const remainingPlan = useMemo(() => {
    if (!remainingEditor) return null;
    const raw = remainingEditor.amount.replace(/\s/g, "").replace(",", ".");
    const R = raw === "" ? NaN : Number(raw);
    if (!Number.isFinite(R) || R < 0) return { ok: false as const, kind: "invalid" as const };
    const rr = Math.round(R * 100) / 100;
    if (rr < billing.invoicedOpen) return { ok: false as const, kind: "belowOpen" as const, R: rr };
    if (remainingEditor.mode === "price") {
      return { ok: true as const, kind: "price" as const, R: rr, newValue: Math.round((billing.received + rr) * 100) / 100 };
    }
    const payment = Math.round((billing.stillToBePaid - rr) * 100) / 100;
    if (payment <= 0) return { ok: false as const, kind: "notLower" as const, R: rr };
    if (payment > billing.notInvoiced) return { ok: false as const, kind: "tooMuch" as const, R: rr };
    return { ok: true as const, kind: "payment" as const, R: rr, payment };
  }, [remainingEditor, billing]);

  const handleSaveRemaining = (e: React.FormEvent) => {
    e.preventDefault();
    if (!remainingEditor || !remainingPlan?.ok || !project) return;
    if (remainingPlan.kind === "price") {
      if (!canEdit) return;
      saveProjectValue(remainingPlan.newValue);
      setRemainingEditor(null);
      return;
    }
    if (!canRecordPayment) return;
    const date = remainingEditor.date && remainingEditor.date <= todayLocal() ? remainingEditor.date : todayLocal();
    const payload = mergeFinancialRecord(null, {
      id: `fr-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      type: "income",
      subtype: "regular",
      title: t("Payment received", "Prijatá platba", "Beérkezett befizetés"),
      description: null,
      categoryId: null,
      categoryPath: null,
      amountPlanned: remainingPlan.payment,
      amountReal: remainingPlan.payment,
      currency: currencyCode || "EUR",
      status: "paid",
      issueDate: date,
      dueDate: null,
      paidDate: date,
      invoiceNumber: null,
      paymentMethod: "bank_transfer",
      isRecurring: false,
      projectId: project.id,
      clientId: associatedClientId || associatedLeadId || null,
      taxRate: getDefaultVatRate(companyBillingSettings),
      createdBy: (window as any).ccrmCurrentUser?.email || "Admin",
      createdAt: new Date().toISOString(),
    });
    setFinancialRecords!((prev) => [payload, ...prev]);
    setRemainingEditor(null);
  };

  const handleOpenProjectFinModal = (type: FinancialType, record?: FinancialRecord) => {
    if (!canEdit) return;
    // This secondary form has no recurring UI at all and can never
    // faithfully represent a recurring rule — it must be edited from
    // Financial Management → Recurring instead.
    if (record?.isRecurring) return;
    if (record) {
      setFinEditingRecord(record);
      setFinFormType(record.type);
      setFinFormTitle(record.title);
      setFinFormInvoiceNumber(record.invoiceNumber || "");
      setFinFormAmountPlanned(record.amountPlanned);
      setFinFormAmountReal(record.amountReal);
      setFinFormCategoryId(record.categoryId || "");
      setFinFormStatus(record.status);
      setFinFormIssueDate(record.issueDate || todayLocal());
      setFinFormDueDate(record.dueDate || "");
      setFinFormPaidDate(record.paidDate || "");
      setFinFormDescription(record.description || "");
    } else {
      setFinEditingRecord(null);
      setFinFormType(type);
      setFinFormTitle("");
      setFinFormInvoiceNumber(type === "income" ? `FA-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}` : "");
      setFinFormAmountPlanned("");
      setFinFormAmountReal("");
      setFinFormCategoryId("");
      setFinFormStatus(type === "income" ? "pending" : "planned");
      setFinFormIssueDate(todayLocal());
      setFinFormDueDate("");
      setFinFormPaidDate("");
      setFinFormDescription("");
    }
    setIsFinModalOpen(true);
  };

  const handleSaveProjectFinancial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditFinance || !finFormTitle.trim() || !project) return;

    const planned = Number(finFormAmountPlanned) || 0;
    const rawReal = Number(finFormAmountReal) || 0;
    const isSettledStatus = finFormStatus === "paid" || finFormStatus === "partially_paid";
    const formValues: Partial<FinancialRecord> & Pick<FinancialRecord, "id"> = {
      id: finEditingRecord?.id || `fr-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      title: finFormTitle.trim(),
      description: finFormDescription.trim() || null,
      categoryId: finFormCategoryId || null,
      amountPlanned: planned,
      amountReal: finFormStatus === "paid" && rawReal === 0 && planned > 0 ? planned : rawReal,
      currency: currencyCode || "EUR",
      status: finFormStatus,
      issueDate: finFormIssueDate,
      dueDate: finFormDueDate || null,
      invoiceNumber: finFormInvoiceNumber.trim() || null,
      paidDate: isSettledStatus ? (finFormPaidDate || derivePaidDate(finEditingRecord, finFormStatus)) : null
    };

    // Only recompute the category breadcrumb when the category actually
    // changed (or this is a brand-new record) — otherwise omit it so the
    // merge preserves whatever breadcrumb the record already had.
    const previousCategoryId = finEditingRecord?.categoryId || "";
    if (!finEditingRecord || finFormCategoryId !== previousCategoryId) {
      formValues.categoryPath = finFormCategoryId
        ? categoryBreadcrumbs(financialCategories, finFormCategoryId).map((c) => c.name).join(" > ") || null
        : null;
    }

    if (!finEditingRecord) {
      // A brand-new record from this secondary form is always a one-off —
      // set the fields the form does not render, but only once, at
      // creation. Editing must never re-stamp these (see mergeFinancialRecord).
      formValues.type = finFormType;
      formValues.subtype = finFormType === "income" ? "invoice" : "material";
      formValues.paymentMethod = "bank_transfer";
      formValues.isRecurring = false;
      formValues.projectId = project.id;
      formValues.clientId = associatedClientId || associatedLeadId || null;
      formValues.taxRate = getDefaultVatRate(companyBillingSettings);
      formValues.createdBy = (window as any).ccrmCurrentUser?.email || "Admin";
      formValues.createdAt = new Date().toISOString();
    }

    const payload = mergeFinancialRecord(finEditingRecord, formValues);

    if (setFinancialRecords) {
      setFinancialRecords((prev) => {
        const exists = prev.some((r) => r.id === payload.id);
        if (exists) {
          return prev.map((r) => (r.id === payload.id ? payload : r));
        }
        return [payload, ...prev];
      });
    }

    setIsFinModalOpen(false);
  };

  /* Status labels and badge colours - copied from FinancialManagementView.tsx
     (movementStatusLabel / movementStatusBadgeClass) so a row reads the same here
     as in Finance. */
  const statusLabel = (status: FinancialStatus) => {
    switch (status) {
      case "planned": return t("Planned", "Plánované", "Tervezett");
      case "pending": return t("Pending", "Čaká na úhradu", "Fizetésre vár");
      case "paid": return t("Paid", "Uhradené", "Fizetve");
      case "partially_paid": return t("Partially Paid", "Čiastočne uhradené", "Részben fizetve");
      case "overdue": return t("Overdue", "Po splatnosti", "Lejárt");
      case "cancelled": return t("Cancelled", "Zrušené", "Törölve");
      default: return status;
    }
  };
  const statusBadgeClass = (status: FinancialStatus) =>
    status === "paid"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : status === "partially_paid"
        ? "bg-sky-50 text-sky-700 border-sky-200"
        : status === "pending"
          ? "bg-amber-50 text-amber-700 border-amber-200"
          : status === "overdue"
            ? "bg-rose-50 text-rose-700 border-rose-200"
            : "bg-slate-100 text-slate-600 border-slate-200";

  const handleDeleteProjectFinancial = (id: string) => {
    if (!canDeleteFinance || !setFinancialRecords) return;
    const target = financialRecords.find((r) => r.id === id);
    if (!target) return;
    deleteRecordsWithUndo({
      collection: "financialRecords",
      allRecords: financialRecords,
      targets: [target],
      setRecords: setFinancialRecords,
      lang: userLanguage,
      entity: "record",
      titleOf: (r) => r.title,
    });
  };

  if (!project || !projectType) return null;

  /** Sends one file to the server and returns it as a file slot stores it, or null when the upload failed. */
  const uploadFile = async (slotId: string, file: File): Promise<ProjectUploadedFile | null> => {
    setIsUploading(slotId);
    const eventId = `proj-${project.id}-${slotId}`;
    const formData = new FormData();
    formData.append("file", file);
    formData.append("eventId", eventId);

    try {
      const res = await fetch("/upload.php", {
        method: "POST",
        body: formData
      });
      const resData = await res.json();
      if (!resData.success) {
        alert(t("File upload failed", "Nahrávanie súboru zlyhalo", "Fájl feltöltés sikertelen"));
        return null;
      }
      const sizeStr = file.size > 1024 * 1024
        ? (file.size / (1024 * 1024)).toFixed(1) + " MB"
        : (file.size / 1024).toFixed(0) + " KB";
      return {
        name: resData.fileName || file.name,
        size: sizeStr,
        path: `/uploads/${eventId}_${resData.fileName || file.name}`
      };
    } catch (err) {
      console.error(err);
      return null;
    } finally {
      setIsUploading(null);
    }
  };

  /** Sends a whole selection one by one and keeps the ones that made it. */
  const uploadFiles = async (slotId: string, files: File[]): Promise<ProjectUploadedFile[]> => {
    const done: ProjectUploadedFile[] = [];
    for (const file of files) {
      const one = await uploadFile(slotId, file);
      if (one) done.push(one);
    }
    return done;
  };

  /** The drag handlers every drop zone shares — highlight, and take the files. */
  const dropZone = (id: string, onFiles: (files: File[]) => void) => ({
    onDragEnter: (e: React.DragEvent) => {
      if (!canEdit) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDropTarget(id);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!canEdit) return;
      // Without this the browser keeps its "no drop" cursor and never fires onDrop.
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!canEdit) return;
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropTarget(null);
    },
    onDrop: (e: React.DragEvent) => {
      if (!canEdit) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDropTarget(null);
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) onFiles(files);
    },
  });

  const handleFileUpload = async (attrId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files || []);
    input.value = "";
    await addFilesToAttribute(attrId, files);
  };

  /** Appends dropped or picked files to a `files` attribute in edit mode. */
  const addFilesToAttribute = async (attrId: string, files: File[]) => {
    if (files.length === 0 || !canEdit) return;
    const uploaded = await uploadFiles(attrId, files);
    if (uploaded.length === 0) return;
    setDynamicData(prev => ({
      ...prev,
      [attrId]: [...asList(prev[attrId]), ...uploaded]
    }));
  };

  const handleRemoveFile = (attrId: string, fileIndex: number) => {
    if (!canDelete) return;
    const removed = asList(dynamicData[attrId])[fileIndex];
    if (!removed) return;
    runUndoable({
      message: singleMessage(userLanguage, "file", "delete", removed.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => setDynamicData(prev => ({
        ...prev,
        [attrId]: asList(prev[attrId]).filter((_: any, idx: number) => idx !== fileIndex)
      })),
      revert: () => setDynamicData(prev => {
        const list = asList(prev[attrId]);
        if (list.some((f: any) => f.path === removed.path && f.name === removed.name)) return prev;
        const next = [...list];
        next.splice(Math.min(fileIndex, next.length), 0, removed);
        return { ...prev, [attrId]: next };
      }),
    });
  };

  /** The upload list and button for a files attribute or a document slot, in edit mode. */
  const renderFilesInput = (attrId: string, val: unknown) => (
    <div
      className={`space-y-2 rounded-xl transition-colors duration-150 ${
        dropTarget === attrId ? "ring-2 ring-indigo-400 bg-indigo-50/60" : ""
      }`}
      {...dropZone(attrId, files => { void addFilesToAttribute(attrId, files); })}
    >
      <div className="flex flex-col gap-1.5">
        {asList(val).map((f, fIdx) => (
          <div key={fIdx} className="flex items-center justify-between p-2 bg-slate-50 border border-slate-200 rounded-xl text-ui font-semibold">
            <a
              href={f.path}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-indigo-600 hover:text-indigo-800 truncate animate-fade-in"
            >
              <FileText className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate">{f.name}</span>
              <span className="text-micro text-slate-400 font-medium shrink-0">({f.size})</span>
            </a>
            {canDelete && (
              <HoldToConfirmButton
                  tone="danger"
                  lang={userLanguage}
                  what={f.name}
                  onConfirm={() => handleRemoveFile(attrId, fIdx)}
                  className="p-1 hover:bg-rose-50 rounded text-rose-600 shrink-0"
              >
                <Trash2 className="h-4 w-4" />
              </HoldToConfirmButton>
            )}
          </div>
        ))}
      </div>

      <div className="relative">
        <button
          type="button"
          disabled={isUploading === attrId}
          onClick={() => {
            const input = document.getElementById(`file-input-${attrId}`);
            input?.click();
          }}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-slate-300 text-ui font-semibold text-slate-500 hover:bg-slate-50 hover:border-slate-400 transition-all cursor-pointer disabled:opacity-50"
        >
          <Upload className="h-4 w-4 text-slate-400" />
          <span>
            {isUploading === attrId
              ? t("Uploading...", "Nahráva sa...", "Feltöltés...")
              : t("Upload file or drop it here", "Nahrať súbor alebo ho sem pretiahnite", "Fájl feltöltése vagy húzza ide")}
          </span>
        </button>
        <input
          type="file"
          multiple
          id={`file-input-${attrId}`}
          onChange={e => handleFileUpload(attrId, e)}
          className="hidden"
        />
      </div>
    </div>
  );

  /* ── Files tab ────────────────────────────────────────────────────────────
     The type's default files (uploads in `data[slot.id]`) followed by the
     slots added on this project alone (uploads inside each slot). None is
     required; a slot with nothing uploaded is only counted as missing. */
  type FileSlot = { id: string; name: string; custom: boolean; files: ProjectUploadedFile[] };
  const fileSlots: FileSlot[] = [
    ...(projectType.fileFields || []).map(f => ({ id: f.id, name: f.name, custom: false, files: asList(dynamicData[f.id]) })),
    ...customFileFields.map(f => ({ id: f.id, name: f.name, custom: true, files: Array.isArray(f.files) ? f.files : [] })),
  ];
  const missingFileCount = fileSlots.filter(s => s.files.length === 0).length;
  const missingFilesLabel = (n: number) =>
    userLanguage === "sk"
      ? n === 1 ? "1 súbor chýba" : n <= 4 ? `${n} súbory chýbajú` : `${n} súborov chýba`
      : userLanguage === "hu"
        ? `${n} fájl hiányzik`
        : `${n} ${n === 1 ? "file" : "files"} missing`;
  const newCustomFileTaken = fileSlots.some(s => s.name.toLowerCase() === newCustomFileName.trim().toLowerCase());
  const canAddCustomFile = canEdit && newCustomFileName.trim() !== "" && !newCustomFileTaken;

  const openTasksCount = useMemo(() => (setTasks && taskAccess.view)
    ? tasks.filter(tk =>
        tk.relatedProjectId === project?.id &&
        !tk.archived &&
        !isDoneTaskState(tk.status, taskStates) &&
        (taskAccess.viewAll || isOnPersonalDashboard(tk, currentUser ?? ""))
      ).length
    : 0, [setTasks, taskAccess.view, taskAccess.viewAll, tasks, project?.id, taskStates, currentUser]);

  const openTicketsCount = useMemo(() =>
    tickets.filter(tk =>
      tk.projectId === project?.id &&
      !tk.archived &&
      tk.status !== "resolved" &&
      tk.status !== "closed"
    ).length, [tickets, project?.id]);

  /** Writes the file slots back into the state; the autosave takes it from there. */
  const commitFiles = (nextData: Record<string, any>, nextCustom: ProjectCustomFileField[]) => {
    latestFilesRef.current = { data: nextData, custom: nextCustom };
    setDynamicData(nextData);
    setCustomFileFields(nextCustom);
  };

  /** Adds files to one slot — from its button, or dropped onto its card. */
  const addFilesToSlot = async (slot: FileSlot, files: File[]) => {
    if (files.length === 0 || !canEdit) return;
    const uploaded = await uploadFiles(slot.id, files);
    if (uploaded.length === 0) return;
    // Read the slots back after the await: the render that started the upload
    // is stale, and a second drop must not drop the first one's files.
    const { data, custom } = latestFilesRef.current;
    if (slot.custom) {
      commitFiles(data, custom.map(f => f.id === slot.id ? { ...f, files: [...(f.files || []), ...uploaded] } : f));
    } else {
      commitFiles({ ...data, [slot.id]: [...asList(data[slot.id]), ...uploaded] }, custom);
    }
  };

  const handleSlotUpload = async (slot: FileSlot, e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files || []);
    input.value = "";
    await addFilesToSlot(slot, files);
  };

  const handleSlotRemoveFile = (slot: FileSlot, fileIndex: number) => {
    if (!canDelete) return;
    const removed = slot.files[fileIndex];
    if (!removed) return;
    const putBack = (list: any[]) => {
      if (list.some((f: any) => f.path === removed.path && f.name === removed.name)) return list;
      const next = [...list];
      next.splice(Math.min(fileIndex, next.length), 0, removed);
      return next;
    };
    runUndoable({
      message: singleMessage(userLanguage, "file", "delete", removed.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => {
        const { data, custom } = latestFilesRef.current;
        if (slot.custom) {
          commitFiles(data, custom.map(f => f.id === slot.id ? { ...f, files: (f.files || []).filter((_, i) => i !== fileIndex) } : f));
        } else {
          commitFiles({ ...data, [slot.id]: asList(data[slot.id]).filter((_, i) => i !== fileIndex) }, custom);
        }
      },
      revert: () => {
        const { data, custom } = latestFilesRef.current;
        if (slot.custom) {
          commitFiles(data, custom.map(f => f.id === slot.id ? { ...f, files: putBack(f.files || []) } : f));
        } else {
          commitFiles({ ...data, [slot.id]: putBack(asList(data[slot.id])) }, custom);
        }
      },
    });
  };

  const handleAddCustomFileField = () => {
    if (!canAddCustomFile) return;
    const { data, custom } = latestFilesRef.current;
    const id = "pfile_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    commitFiles(data, [...custom, { id, name: newCustomFileName.trim(), files: [] }]);
    setNewCustomFileName("");
  };

  const handleRemoveCustomFileField = (slot: FileSlot) => {
    if (!canDelete) return;
    const { custom: before } = latestFilesRef.current;
    const index = before.findIndex(f => f.id === slot.id);
    const removedField = before[index];
    if (!removedField) return;
    runUndoable({
      message: singleMessage(userLanguage, "file", "delete", slot.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => {
        const { data, custom } = latestFilesRef.current;
        commitFiles(data, custom.filter(f => f.id !== slot.id));
      },
      // The whole field comes back with everything uploaded to it.
      revert: () => {
        const { data, custom } = latestFilesRef.current;
        if (custom.some(f => f.id === slot.id)) return;
        const next = [...custom];
        next.splice(Math.min(index, next.length), 0, removedField);
        commitFiles(data, next);
      },
    });
  };

  /** One file slot on the Files tab: red while nothing is uploaded, green once something is. */
  const renderFileSlot = (slot: FileSlot) => {
    const uploaded = slot.files.length > 0;
    const busy = isUploading === slot.id;
    const dropping = dropTarget === slot.id;
    return (
      <div
        key={slot.id}
        {...dropZone(slot.id, files => { void addFilesToSlot(slot, files); })}
        className={`p-3 rounded-2xl border transition-colors duration-200 animate-fade-in ${
          dropping
            ? "bg-indigo-50 border-indigo-300 ring-2 ring-indigo-400"
            : uploaded ? "bg-emerald-50 border-emerald-200" : "bg-rose-50 border-rose-200"
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {uploaded
              ? <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600" />
              : <CircleAlert className="h-4 w-4 shrink-0 text-rose-500" />}
            <span className="text-ui font-bold text-slate-800 truncate">{slot.name}</span>
            <span className={`type-overline shrink-0 ${uploaded ? "text-emerald-700" : "text-rose-600"}`}>
              {uploaded ? t("Uploaded", "Nahrané", "Feltöltve") : t("Missing", "Chýba", "Hiányzik")}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canEdit && (
              <label
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-caption font-bold text-slate-600 transition-all duration-150 active:scale-95 ${
                  busy ? "opacity-50 cursor-wait pointer-events-none" : "cursor-pointer hover:bg-slate-50 hover:border-slate-300"
                }`}
              >
                <Upload className="h-3.5 w-3.5 text-slate-400" />
                <span>{busy ? t("Uploading...", "Nahráva sa...", "Feltöltés...") : t("Upload", "Nahrať", "Feltöltés")}</span>
                <input type="file" multiple className="hidden" disabled={busy} onChange={e => handleSlotUpload(slot, e)} />
              </label>
            )}
            {slot.custom && canDelete && (
              <HoldToConfirmButton
                  tone="danger"
                  lang={userLanguage}
                  what={slot.name}
                  onConfirm={() => handleRemoveCustomFileField(slot)}
                  className="p-1.5 rounded-lg hover:bg-white/70 text-rose-600 transition-all duration-150 active:scale-95"
                  title={t("Remove custom file", "Odstrániť vlastný súbor", "Egyedi fájl eltávolítása")}
              >
                <Trash2 className="h-4 w-4" />
              </HoldToConfirmButton>
            )}
          </div>
        </div>

        {canEdit && (dropping || !uploaded) && (
          <p className={`mt-2 px-2.5 py-1.5 rounded-xl border border-dashed text-center type-overline transition-colors duration-150 ${
            dropping ? "border-indigo-400 text-indigo-600 bg-white/70" : "border-slate-300/70 text-slate-400"
          }`}>
            {t("Drop files here", "Pretiahnite súbory sem", "Húzza ide a fájlokat")}
          </p>
        )}

        {uploaded && (
          <div className="mt-2 flex flex-col gap-1.5">
            {slot.files.map((f, fIdx) => (
              <div key={fIdx} className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white/80 border border-emerald-100 rounded-xl text-ui font-semibold">
                <a
                  href={f.path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 min-w-0 text-indigo-600 hover:text-indigo-800 transition-colors duration-150"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate">{f.name}</span>
                  {f.size && <span className="text-micro text-slate-400 font-medium shrink-0">({f.size})</span>}
                </a>
                {canDelete && (
                  <HoldToConfirmButton
                      tone="danger"
                      lang={userLanguage}
                      what={f.name}
                      onConfirm={() => handleSlotRemoveFile(slot, fIdx)}
                      className="p-1 hover:bg-rose-50 rounded text-rose-600 shrink-0 transition-all duration-150 active:scale-95"
                      title={t("Remove", "Odobrať", "Eltávolítás")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </HoldToConfirmButton>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  /**
   * Writes the project back at once, with `overrides` for a value that lives
   * outside the view's own state (the budget). Everything else saves itself —
   * see the autosave above. A read-only role is refused here too.
   */
  const handleSave = (overrides: Partial<Project> = {}) => {
    if (!canEdit) return;
    const updated = buildProject(overrides);
    if (!updated) return;
    // Whatever was waiting is part of this write already.
    pendingSaveRef.current = null;
    onSave(updated, { close: false });
    setSaveState("saved");
  };

  const commitName = () => {
    // Escape unmounts the input, and a browser may still fire its blur.
    if (nameCancelledRef.current) { nameCancelledRef.current = false; return; }
    const next = nameDraft.trim();
    setProjectName(next);
    setNameDraft(next);
    setIsEditingName(false);
  };

  const cancelNameEdit = () => {
    nameCancelledRef.current = true;
    setNameDraft(projectName);
    setIsEditingName(false);
  };

  // Timeline Handlers
  const handleAddTimelineEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    // Nothing to log, or a required attribute left empty: say so under the field, never silently.
    const selectedTeType = projectType.timelineEventTypes?.find(t => t.id === newTeType);
    const activeTimelineAttributes = selectedTeType ? selectedTeType.attributes : [];
    const issue = findTimelineEventIssue({
      title: newTeTitle,
      content: newTeContent,
      attributes: activeTimelineAttributes,
      isEmpty: id => {
        const val = timelineEventData[id];
        return activeTimelineAttributes.find(a => a.id === id)?.type === "money"
          ? isMoneyValueEmpty(val, defaultCurrency)
          : (val === undefined || val === null || val === "" || (Array.isArray(val) && val.length === 0));
      },
    }, t);
    setTeIssue(issue);
    if (issue) return;
    // Details without a title are logged under the selected event type's name.
    const teTypeLabel = timelineEventTypeOptions(projectType.timelineEventTypes, t).find(o => o.value === newTeType)?.label ?? "";

    const isCustom = projectType.timelineEventTypes && projectType.timelineEventTypes.length > 0;
    const newEvent: ProjectTimelineEvent = {
      id: "pte-" + Date.now(),
      type: isCustom ? "custom" : newTeType,
      eventType: isCustom ? newTeType : undefined,
      timestamp: newTeTime || nowLocalStamp(),
      title: resolveTimelineEventTitle(newTeTitle, newTeContent, teTypeLabel),
      content: newTeContent.trim(),
      data: timelineEventData
    };

    setTimeline(prev => [newEvent, ...prev]);
    setNewTeTitle("");
    setNewTeContent("");
    setNewTeTime("");
    setTimelineEventData({});
  };

  const handleRemoveTimelineEvent = (id: string) => {
    if (!canDelete) return;
    const { removed } = removeByIds(timeline, [id], e => e.id);
    if (removed.length === 0) return;
    runUndoable({
      message: singleMessage(userLanguage, "event", "delete", removed[0].item.title),
      undoLabel: undoLabel(userLanguage),
      apply: () => setTimeline(prev => prev.filter(e => e.id !== id)),
      revert: () => setTimeline(prev => reinsertAt(prev, removed, e => e.id)),
    });
  };

  // Gantt Handlers
  const handleAddGanttRow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newGeTitle.trim()) return;

    const newRow: ProjectGanttRow = {
      id: "pgr-" + Date.now(),
      title: newGeTitle.trim(),
      contactId: newGeContactId,
      startDate: newGeStart || undefined,
      endDate: newGeEnd || undefined,
      progress: 0
    };

    setGantt(prev => [...prev, newRow]);
    setNewGeTitle("");
    setNewGeContactId("");
    setNewGeStart("");
    setNewGeEnd("");
  };

  const handleUpdateGanttProgress = (id: string, progress: number) => {
    if (!canEdit) return;
    setGantt(prev => prev.map(r => r.id === id ? { ...r, progress } : r));
  };

  /** The task editor writes straight into the rows, so it stays shut for a read-only role. */
  const openGanttEdit = (row: ProjectGanttRow) => {
    if (!canEdit) return;
    setSelectedGanttEdit(row);
  };

  const handleRemoveGanttRow = (id: string) => {
    if (!canDelete) return;
    const { removed } = removeByIds(gantt, [id], r => r.id);
    if (removed.length === 0) return;
    runUndoable({
      message: singleMessage(userLanguage, "ganttRow", "delete", removed[0].item.title),
      undoLabel: undoLabel(userLanguage),
      apply: () => setGantt(prev => prev.filter(r => r.id !== id)),
      revert: () => setGantt(prev => reinsertAt(prev, removed, r => r.id)),
    });
  };

  const getMonday = (d: Date) => {
    const date = new Date(d);
    const day = date.getDay();
    const diff = date.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(date.setDate(diff));
  };

  const getWeekNumber = (d: Date) => {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  };

  const formatWeekRange = (monday: Date) => {
    const weekNum = getWeekNumber(monday);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const formatMonthDay = (d: Date) => {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${months[d.getMonth()]} ${d.getDate()}`;
    };

    return `W${weekNum} ${formatMonthDay(monday)} - ${formatMonthDay(sunday)}`;
  };

  const formatDayHeader = (d: Date) => {
    const days = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
    return `${days[d.getDay()]} ${d.getDate()}`;
  };

  const handleZoomIn = () => setColumnWidth(prev => Math.min(prev + 10, 120));
  const handleZoomOut = () => setColumnWidth(prev => Math.max(prev - 10, 35));

  const getGanttTimelineData = () => {
    let minDate = new Date();
    minDate.setDate(minDate.getDate() - 10);
    let maxDate = new Date();
    maxDate.setDate(maxDate.getDate() + 20);

    const validDates = gantt
      .filter(r => r.startDate || r.endDate)
      .map(r => new Date(r.startDate || r.endDate!));
    const validEndDates = gantt
      .filter(r => r.startDate || r.endDate)
      .map(r => new Date(r.endDate || r.startDate!));

    if (validDates.length > 0) {
      const minVal = Math.min(...validDates.map(d => d.getTime()));
      const maxVal = validEndDates.length > 0 
        ? Math.max(...validEndDates.map(d => d.getTime()), ...validDates.map(d => d.getTime()))
        : Math.max(...validDates.map(d => d.getTime()));
      
      minDate = new Date(minVal - 5 * 24 * 60 * 60 * 1000);
      maxDate = new Date(maxVal + 10 * 24 * 60 * 60 * 1000);
    }

    const weekdays: Date[] = [];
    let curr = new Date(minDate);
    let count = 0;
    while (curr <= maxDate && count < 150) {
      const day = curr.getDay();
      if (day !== 0 && day !== 6) { // Skip weekends
        weekdays.push(new Date(curr));
      }
      curr.setDate(curr.getDate() + 1);
      count++;
    }

    const weekGroups: { monday: Date; startOffset: number; width: number; weekdays: Date[] }[] = [];
    const grouped: Record<string, Date[]> = {};
    weekdays.forEach(d => {
      const monday = getMonday(d);
      const mStr = monday.toISOString().slice(0, 10);
      if (!grouped[mStr]) grouped[mStr] = [];
      grouped[mStr].push(d);
    });

    let currentOffset = 0;
    Object.keys(grouped).sort().forEach(mStr => {
      const groupDays = grouped[mStr];
      const monday = new Date(mStr);
      const width = groupDays.length * columnWidth;
      weekGroups.push({
        monday,
        startOffset: currentOffset,
        width,
        weekdays: groupDays
      });
      currentOffset += width;
    });

    return { weekdays, weekGroups, totalTimelineWidth: currentOffset };
  };

  /** Deletes the whole project. The hold on the button is the confirmation; the list's Undo toast brings it back. */
  const handleDeleteProject = () => {
    if (!canDelete || !onDelete) return;
    // An edit still waiting would otherwise write the project straight back.
    pendingSaveRef.current = null;
    onDelete(project.id);
  };

  const renderIcon = (iconName: string, className?: string) => {
    const IconComponent = (Icons as any)[iconName];
    if (IconComponent) return <IconComponent className={className} />;
    return <Icons.Briefcase className={className} />;
  };

  const getTimelineIcon = (type: string, eventType?: string | null) => {
    if (eventType && projectType) {
      const customType = projectType.timelineEventTypes?.find(t => t.id === eventType);
      if (customType) {
        const IconComp = (Icons as any)[customType.icon];
        if (IconComp) {
          return <IconComp className="h-4 w-4" style={{ color: customType.color }} />;
        }
      }
    }
    switch (type) {
      case "phone": return <Icons.Phone className="h-4 w-4 text-sky-500" />;
      case "email": return <Icons.Mail className="h-4 w-4 text-pink-500" />;
      case "offer": return <Icons.FileText className="h-4 w-4 text-amber-500" />;
      case "appointment": return <Icons.Calendar className="h-4 w-4 text-indigo-500" />;
      default: return <Icons.MessageSquare className="h-4 w-4 text-purple-500" />;
    }
  };

  const isSidebar = layoutMode === "sidebar";

  const renderSidebarHeader = () => (
    <div className="shrink-0 bg-white border-b border-slate-200 px-5 py-4 select-none space-y-3">
      {/* Top action row */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 text-caption font-bold">
            <PanelRightOpen className="h-3.5 w-3.5" />
            <span>{t("Quick Edit", "Rýchla úprava", "Gyors szerkesztés")}</span>
          </span>
          {canEdit ? (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-micro font-semibold rounded-full ${
                finishBeforeStart ? "bg-rose-50 text-rose-600 border border-rose-200" : saveState === "pending" ? "text-slate-400" : "bg-emerald-50 text-emerald-600 border border-emerald-200"
              }`}
              data-testid="project-sidebar-save-state"
            >
              {finishBeforeStart ? (
                <>
                  <CircleAlert className="h-3 w-3 shrink-0" />
                  <span>{t("Check dates", "Skontrolujte dátumy", "Dátumok ellenőrzése")}</span>
                </>
              ) : saveState === "pending" ? (
                <>
                  <Icons.Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                  <span>{t("Saving…", "Ukladá sa…", "Mentés…")}</span>
                </>
              ) : (
                <>
                  <Icons.CloudCheck className="h-3 w-3 shrink-0" />
                  <span>{t("Saved", "Uložené", "Mentve")}</span>
                </>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-200 bg-amber-50 text-micro font-semibold text-amber-700">
              <Icons.Lock className="h-3 w-3 shrink-0" />
              <span>{t("Read-only", "Iba na čítanie", "Csak olvasható")}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenFullView && (
            <button
              type="button"
              onClick={onOpenFullView}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50 text-slate-700 hover:text-indigo-600 text-caption font-bold transition-all active:scale-95 cursor-pointer"
              title={t("Open full project view", "Otvoriť celú kartu projektu", "Teljes projekt megnyitása")}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden ws-sm:inline">{t("Full view", "Celá karta", "Teljes nézet")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={requestClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            title={t("Close", "Zatvoriť", "Bezárás")}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Project Title & Type */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="shrink-0" style={{ color: projectType.color }}>
            {renderIcon(projectType.icon, "h-7 w-7")}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {isEditingName ? (
                <input
                  value={nameDraft}
                  onChange={e => setNameDraft(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={e => {
                    if (e.key === "Enter") { e.preventDefault(); commitName(); }
                    else if (e.key === "Escape") { e.preventDefault(); cancelNameEdit(); }
                  }}
                  autoFocus
                  maxLength={200}
                  placeholder={t("e.g. Roof replacement, Kosice", "napr. Výmena strechy, Košice", "pl. Tetőcsere, Kassa")}
                  className="select-text min-w-0 w-full px-2 py-0.5 rounded-lg border border-indigo-300 bg-white type-entity-title text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-body"
                />
              ) : (
                <>
                  <h3 className="text-body font-heading font-bold text-slate-900 truncate">
                    {projectDisplayName(
                      { name: projectName, leadId: associatedLeadId },
                      leads,
                      t("New Project", "Nový projekt", "Új projekt"),
                    )}
                  </h3>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => { nameCancelledRef.current = false; setNameDraft(projectName); setIsEditingName(true); }}
                      className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-all cursor-pointer"
                      title={t("Rename project", "Premenovať projekt", "Projekt átnevezése")}
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                  )}
                </>
              )}
            </div>
            <p className="text-caption font-medium text-slate-500 truncate mt-0.5">
              {isEditingName && !nameDraft.trim()
                ? t(
                    "Left empty, the project is listed under the paired lead's name",
                    "Ak ostane prázdny, projekt sa zobrazí pod menom spárovaného leadu",
                    "Üresen hagyva a projekt a párosított lead nevén szerepel",
                  )
                : projectType.name}
            </p>
          </div>
        </div>

        {/* Header Action Buttons: Favorite, Archive, Delete */}
        <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
          {!isNew && (
            <FavoriteHeartButton
              entityId={project.id}
              type="project"
              title={projectName || projectDisplayName({ name: projectName, leadId: associatedLeadId }, leads, t("Untitled project", "Projekt bez návu", "Névtelen projekt"))}
              subtitle={projectType.name}
              color={projectType.color}
              icon={projectType.icon}
              url={`#projects/${project.id}`}
              showLabel={false}
              systemLanguage={userLanguage}
              className="bg-white border border-slate-200 hover:border-rose-300 p-2 rounded-xl shadow-xs"
            />
          )}

          {canEdit && !isNew && (project.archived ? (
            <button
              type="button"
              onClick={() => {
                handleSave({ archived: false });
                (window as any).showToast?.(t("Project restored.", "Projekt bol obnovený.", "Projekt visszaállítva."));
              }}
              className="p-2 rounded-xl text-amber-600 hover:bg-amber-50 hover:text-amber-800 transition-all cursor-pointer"
              title={t("Restore Project", "Obnoviť projekt", "Projekt visszaállítása")}
            >
              <ArchiveRestore className="h-4 w-4" />
            </button>
          ) : (
            <HoldToConfirmButton
              tone="archive"
              lang={userLanguage}
              what={projectName}
              onConfirm={() => {
                const previous = project.archived;
                runUndoable({
                  message: singleMessage(userLanguage, "project", "archive", projectName),
                  undoLabel: undoLabel(userLanguage),
                  apply: () => handleSave({ archived: true }),
                  revert: () => handleSave({ archived: previous }),
                });
              }}
              className="p-2 rounded-xl text-amber-600 hover:bg-amber-50 hover:text-amber-800 transition-all"
              title={t("Archive Project", "Archivovať projekt", "Projekt archiválása")}
              icon={<Archive className="h-4 w-4" />}
            />
          ))}

          {canDelete && !isNew && onDelete && (
            <HoldToConfirmButton
              tone="danger"
              lang={userLanguage}
              what={projectName}
              onConfirm={handleDeleteProject}
              className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition-all"
              title={t("Delete Project", "Vymazať projekt", "Projekt törlése")}
              icon={<Trash2 className="h-4 w-4" />}
            />
          )}
        </div>
      </div>
    </div>
  );

  const wrapSection = (
    key: string,
    icon: React.ReactNode,
    title: string,
    badge: React.ReactNode,
    content: React.ReactNode,
  ) => {
    if (!isSidebar) return content;
    const isCollapsed = isSectionCollapsed(key);
    return (
      <div key={key} className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-xs text-left">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100">
          <button
            type="button"
            onClick={() => toggleSection(key)}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
          >
            <span className="p-1.5 rounded-md bg-gray-100 text-gray-600 group-hover:bg-entity-subtle group-hover:text-entity-text transition-colors">
              {icon}
            </span>
            <h4 className="text-ui font-heading font-semibold text-gray-900 group-hover:text-entity-text transition-colors">
              {title}
            </h4>
            {badge}
          </button>
          <button
            type="button"
            onClick={() => toggleSection(key)}
            className="p-1.5 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
            title={isCollapsed ? t("Expand", "Rozbaliť", "Kibontás") : t("Collapse", "Zbaliť", "Összecsukás")}
          >
            {isCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>
        {!isCollapsed && <div className="pt-4">{content}</div>}
      </div>
    );
  };

  const mainView = (
    <div className={isSidebar ? "relative w-full max-w-2xl ws-lg:max-w-3xl bg-gray-50 flex flex-col h-full shadow-2xl border-l border-gray-200 transition-transform duration-200 ease-out transform " + (isClosing ? "translate-x-full" : "translate-x-0") : "w-full flex flex-col animate-fade-in text-left"}>

      {/* Entity header / Sidebar header */}
      {isSidebar ? (
        renderSidebarHeader()
      ) : (
        <EntityHeader
        className="shrink-0 select-none"
        onBack={returnRoute ? () => { window.location.hash = returnRoute; } : onClose}
        backLabel={returnLabel(returnRoute, t) ?? t("Back to list", "Späť na zoznam", "Vissza a listához")}
        backText={returnLabel(returnRoute, t) ?? undefined}
        title={
          <span className="flex items-center gap-2.5 min-w-0">
            <span className="shrink-0" style={{ color: projectType.color }}>
              {renderIcon(projectType.icon, "h-8 w-8")}
            </span>
            {/* Project name, edited in place. Projects used to have none and
                simply wore the paired lead's, which left a project paired with
                nobody with no name at all. Still optional: left empty, it
                reads as the lead. */}
            {isEditingName ? (
              <input
                value={nameDraft}
                onChange={e => setNameDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={e => {
                  if (e.key === "Enter") { e.preventDefault(); commitName(); }
                  else if (e.key === "Escape") { e.preventDefault(); cancelNameEdit(); }
                }}
                autoFocus
                maxLength={200}
                placeholder={t("e.g. Roof replacement, Kosice", "napr. Výmena strechy, Košice", "pl. Tetőcsere, Kassa")}
                className="select-text min-w-0 flex-1 max-w-xl px-2.5 py-1 -my-1 rounded-md border border-entity-solid bg-white type-entity-title text-gray-900 focus:outline-none focus:ring-2 focus:ring-entity-ring"
              />
            ) : (
              <>
                <span className="truncate">
                  {projectDisplayName(
                    { name: projectName, leadId: associatedLeadId },
                    leads,
                    t("New Project", "Nový projekt", "Új projekt"),
                  )}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => { nameCancelledRef.current = false; setNameDraft(projectName); setIsEditingName(true); }}
                    className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-all cursor-pointer"
                    title={t("Rename project", "Premenovať projekt", "Projekt átnevezése")}
                  >
                    <Edit3 className="h-5 w-5" />
                  </button>
                )}
              </>
            )}
          </span>
        }
        badges={<ReferralChip referrer={referralIndex.referrerOfProject({ ...project, leadId: associatedLeadId, clientId: associatedClientId, referralLeadId })} />}
        meta={
          isEditingName && !nameDraft.trim()
            ? t(
                "Left empty, the project is listed under the paired lead's name",
                "Ak ostane prázdny, projekt sa zobrazí pod menom spárovaného leadu",
                "Üresen hagyva a projekt a párosított lead nevén szerepel",
              )
            : projectType.name
        }
        actions={
          <>
            {/* Favorite Button */}
            {!isNew && (
              <FavoriteHeartButton
                entityId={project.id}
                type="project"
                title={projectName || projectDisplayName({ name: projectName, leadId: associatedLeadId }, leads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt"))}
                subtitle={projectType.name}
                color={projectType.color}
                icon={projectType.icon}
                url={`#projects/${project.id}`}
                showLabel
                systemLanguage={userLanguage}
                className="bg-white border border-slate-200 hover:border-rose-300 px-3.5 py-2.5 rounded-2xl shadow-xs"
              />
            )}

            {/* Archive / Restore Button */}
            {canEdit && !isNew && (project.archived ? (
              <button
                type="button"
                onClick={() => {
                  handleSave({ archived: false });
                  (window as any).showToast?.(t("Project restored.", "Projekt bol obnovený.", "Projekt visszaállítva."));
                }}
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-amber-600 font-heading font-bold text-ui hover:bg-amber-50 hover:text-amber-800 transition-all active:scale-95 cursor-pointer"
                title={t("Restore Project", "Obnoviť projekt", "Projekt visszaállítása")}
              >
                <ArchiveRestore className="h-4 w-4 shrink-0" />
                <span className="hidden ws-sm:inline">{t("Restore", "Obnoviť", "Visszaállítás")}</span>
              </button>
            ) : (
              <HoldToConfirmButton
                tone="archive"
                lang={userLanguage}
                what={projectName}
                onConfirm={() => {
                  const previous = project.archived;
                  runUndoable({
                    message: singleMessage(userLanguage, "project", "archive", projectName),
                    undoLabel: undoLabel(userLanguage),
                    apply: () => handleSave({ archived: true }),
                    revert: () => handleSave({ archived: previous }),
                  });
                }}
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-amber-600 font-heading font-bold text-ui hover:bg-amber-50 hover:text-amber-800 transition-all active:scale-95"
                title={t("Archive Project", "Archivovať projekt", "Projekt archiválása")}
                icon={<Archive className="h-4 w-4 shrink-0" />}
              >
                <span className="hidden ws-sm:inline">{t("Archive", "Archivovať", "Archiválás")}</span>
              </HoldToConfirmButton>
            ))}

            {/* Deleting a project that has never been saved would delete nothing,
                so the button only appears once the project exists. */}
            {canDelete && !isNew && onDelete && (
              <HoldToConfirmButton
                  tone="danger"
                  lang={userLanguage}
                  what={projectName}
                  onConfirm={handleDeleteProject}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-rose-500 font-heading font-bold text-ui hover:bg-rose-50 hover:text-rose-700 transition-all active:scale-95"
                  title={t("Delete Project", "Vymazať projekt", "Projekt törlése")}
                  icon={<Trash2 className="h-4 w-4 shrink-0" />}
              ><span className="hidden ws-sm:inline">{t("Delete", "Vymazať", "Törlés")}</span>
              </HoldToConfirmButton>
            )}
            {canEdit ? (
              /* No Save button: every change saves itself. This only says whether
                 the last one has gone out yet — or why it cannot. */
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 type-overline whitespace-nowrap transition-colors duration-200 ${
                  finishBeforeStart ? "text-rose-600" : saveState === "pending" ? "text-slate-400" : "text-emerald-600"
                }`}
                data-testid="project-save-state"
              >
                {finishBeforeStart ? (
                  <>
                    <CircleAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>{t("Not saved — check the dates", "Neuložené — skontrolujte dátumy", "Nincs mentve — ellenőrizze a dátumokat")}</span>
                  </>
                ) : saveState === "pending" ? (
                  <>
                    <Icons.Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span>{t("Saving…", "Ukladá sa…", "Mentés…")}</span>
                  </>
                ) : (
                  <>
                    <Icons.CloudCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>{t("All changes saved", "Všetko uložené", "Minden mentve")}</span>
                  </>
                )}
              </span>
            ) : (
              /* Read-only: the same pill the list wears, in place of the save state. */
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-200 bg-amber-50 type-overline text-amber-700 whitespace-nowrap"
                title={t(
                  "Your role can view this project but not change it.",
                  "Vaša rola môže tento projekt prezerať, ale nie meniť.",
                  "A szerepköre megtekintheti ezt a projektet, de nem módosíthatja.",
                )}
              >
                <Icons.Lock className="h-3 w-3 shrink-0" />
                <span>{t("Read-only access", "Iba na čítanie", "Csak olvasható")}</span>
              </span>
            )}
          </>
        }
      />
      )}

      {/* Workspace Body */}
      <div className={isSidebar ? "flex-1 overflow-y-auto p-4 ws-sm:p-6 space-y-4 scrollbar-thin text-left" : "grid grid-cols-1 ws-lg:grid-cols-12 gap-6 pt-6 items-start"}>
        
        {/* LEFT COLUMN: the project's own card, its custom attributes, then
            the paired client at the bottom. The project card is edited in
            place and every change saves itself; the attributes card keeps an
            Edit mode of its own. */}
        <ProjectLeftColumn isSidebar={isSidebar}>

          {/* PROJECT CARD DETAILS */}
          <div className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 pb-3">
              <h4 className="text-ui font-heading font-semibold text-gray-900">
                {t("Project Card Details", "Detaily karty projektu", "Projekt részletei")}
              </h4>
            </div>

            {/* Pipeline strip — edge to edge under the header, in place of its
                divider, the way the lead drawer shows the lead pipeline. Follows
                the live status, so it moves the moment the select below does. */}
            <PipelineStrip segments={projectPipelineSegments(status, t, projectStatuses)} className="-mx-5 mb-4" />

          <div className="space-y-4">
            {/* Status. Each status wears its own colour, badge and dropdown row alike. */}
            <div>
              <label className="block type-overline text-slate-400 mb-1">{t("Status", "Stav", "Állapot")}</label>
              <CustomSelect
                value={status}
                disabled={!canEdit}
                onChange={v => {
                  if (!canEdit) return;
                  setStatus(v);
                  // Completing stamps today as the real finish, reopening clears
                  // it — see finishedAtForStatus. Also for a type without the
                  // deadline field: the date it was finished is a fact either way.
                  const nextFinished = finishedAtForStatus(v, finishedAt, todayLocal(), projectStatuses);
                  setFinishedAt(nextFinished);
                }}
                className="!font-black"
                style={projectStatusBadgeStyle(status, projectStatuses)}
                icon={<span className="h-2 w-2 rounded-full shrink-0 inline-block" style={projectStatusDotStyle(status, projectStatuses)} />}
                options={projectStatusOptions(t, projectStatuses)}
              />
            </div>

            {/* Division */}
            <div>
              <label className="block type-overline text-slate-400 mb-1">
                {getTranslation(userLanguage, "profile.division")}
              </label>
              {!canEdit ? (
                division ? (
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-ui font-bold shadow-sm"
                    style={{
                      backgroundColor: `${divisionColors[division] || "#3b82f6"}15`,
                      color: divisionColors[division] || "#3b82f6",
                      borderColor: `${divisionColors[division] || "#3b82f6"}30`,
                    }}
                  >
                    <Icons.Building2 className="h-3.5 w-3.5 shrink-0" />
                    {division}
                  </span>
                ) : (
                  <span className="text-slate-300 italic font-semibold text-ui">
                    {t("No division", "Bez divízie", "Divízió nélkül")}
                  </span>
                )
              ) : (
                <CustomSelect
                  value={division}
                  disabled={!canEdit}
                  onChange={v => {
                    if (!canEdit) return;
                    setDivision(v);
                  }}
                  icon={<Icons.Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                  options={[
                    { value: "", label: t("No division", "Bez divízie", "Divízió nélkül") },
                    ...divisions.map(d => ({ value: d, label: d })),
                  ]}
                />
              )}
            </div>

            <ReferralField
              leads={leads}
              value={referralLeadId}
              onChange={setReferralLeadId}
              canEdit={canEdit}
              excludeIds={associatedLeadId ? [associatedLeadId] : undefined}
              inherited={referralLeadId ? null : referralIndex.referrerOfProject({ ...project, leadId: associatedLeadId, clientId: associatedClientId, referralLeadId: null })}
            />

            {/* Star priority — the same 1-5 rating a lead carries, and the same
                widget. Clicking the star it already wears clears the rating again. */}
            <div>
              <label className="block type-overline text-slate-400 mb-1">
                {getTranslation(userLanguage, "profile.priority_rating")}
              </label>
              <div className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200 w-fit">
                <StarRating
                  rating={rating}
                  userLanguage={userLanguage}
                  onChange={!canEdit ? undefined : (stars) => {
                    const next = rating === stars ? 0 : stars;
                    setRating(next);
                  }}
                />
                {rating === 0 && (
                  <span className="type-overline text-slate-400">
                    {t("Not rated", "Bez hodnotenia", "Nincs értékelve")}
                  </span>
                )}
              </div>
            </div>

            {/* Contact phone: who the project talks to. WAAI pairs WhatsApp chats to
                the project by this number, so the hint says so. */}
            <div>
              <label htmlFor="project-contact-phone" className="block type-overline text-slate-400 mb-1">
                {t("Contact phone", "Telefón kontaktu", "Kapcsolattartó telefonszáma")}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="project-contact-phone"
                  type="tel"
                  value={contactPhone}
                  readOnly={!canEdit}
                  onChange={e => setContactPhone(e.target.value)}
                  placeholder={canEdit ? "+421 900 000 000" : "—"}
                  className="w-full max-w-64 px-3 py-2 rounded-xl border-2 border-slate-200 bg-slate-50 text-body font-bold text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500 transition-all read-only:bg-transparent read-only:border-transparent read-only:pl-0"
                />
                <WhatsAppChip project={{ id: project.id, leadId: associatedLeadId || null, clientId: associatedClientId || null, contactPhone: project.contactPhone }} contactLeadIds={contactLeadIds} leads={leads} userLanguage={userLanguage} />
              </div>
              {canEdit && (
                <p className="mt-1 text-caption text-slate-400">
                  {t("Used to pair WhatsApp chats with this project.", "Podľa neho sa k projektu priraďujú WhatsApp chaty.", "Ennek alapján rendeli a rendszer a WhatsApp-csevegéseket a projekthez.")}
                </p>
              )}
            </div>

            <ProjectContactEmail userLanguage={userLanguage} value={contactEmail} canEdit={canEdit} onChange={setContactEmail} />

            <ProjectGithubFields userLanguage={userLanguage} repo={githubRepo} branch={githubBranch} canEdit={canEdit} onRepoChange={setGithubRepo} onBranchChange={setGithubBranch} />

            {clickupConnected && (
              <ProjectClickUpListsBar
                compact
                projectId={project.id}
                isNew={isNew}
                value={clickupLists}
                canEdit={canEdit}
                userLanguage={userLanguage}
                onChange={(next) => {
                  setClickupLists(next);
                  if (!isNew) patchProject({ clickupLists: next });
                }}
              />
            )}

            {/* Invoice date and deadline. Each has its own switch on the project
                type (Projects -> Settings -> project type): the invoice date is
                a plain date; the deadline is what counts down and flags a delay,
                measured against the real finish in the Timeline. */}
            {(projectTypeHasInvoiceDate(projectType) || projectType.hasDeadline) && (() => {
              const dl = evaluateProjectDeadline({ completionDeadline, status, finishedAt }, projectType, todayLocal(), projectStatuses);
              const missedDeadline = projectMissedDeadline(dl);
              const dateInputClass = "flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 text-ui font-semibold bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500";
              return (
                <div>
                  <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                  {projectTypeHasInvoiceDate(projectType) && (
                  <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Invoice date", "Termín fakturácie", "Számlázási határidő")}
                  </label>
                  {!canEdit ? (
                    <p className="text-ui font-bold text-slate-800">
                      {invoiceDate
                        ? formatDateLocalized(invoiceDate, userLanguage)
                        : <span className="text-slate-300 italic font-semibold">{t("No invoice date set", "Bez termínu fakturácie", "Nincs számlázási határidő")}</span>}
                    </p>
                  ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={e => setInvoiceDate(e.target.value)}
                      className={dateInputClass}
                    />
                    {invoiceDate && (
                      <button
                        type="button"
                        onClick={() => setInvoiceDate("")}
                        className="shrink-0 p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        title={t("Clear invoice date", "Zrušiť termín fakturácie", "Számlázási határidő törlése")}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  )}
                  </div>
                  )}

                  {projectType.hasDeadline && (
                  <div>
                  <label className="block type-overline text-slate-400 mb-1">
                    {t("Deadline", "Termín dokončenia", "Határidő")} {canEdit && projectType.deadlineRequired && <span className="text-red-500">*</span>}
                  </label>
                  {!canEdit ? (
                    <p className="text-ui font-bold text-slate-800">
                      {completionDeadline
                        ? formatDateLocalized(completionDeadline, userLanguage)
                        : <span className="text-slate-300 italic font-semibold">{t("No deadline set", "Bez termínu dokončenia", "Nincs határidő")}</span>}
                    </p>
                  ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={completionDeadline}
                      onChange={e => setCompletionDeadline(e.target.value)}
                      className={dateInputClass}
                    />
                    {completionDeadline && (
                      <button
                        type="button"
                        onClick={() => setCompletionDeadline("")}
                        className="shrink-0 p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        title={t("Clear deadline", "Zrušiť termín dokončenia", "Határidő törlése")}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  )}
                  {canEdit && projectType.deadlineRequired && !completionDeadline && (
                    <p className="mt-1 text-micro font-bold text-rose-600 leading-snug">
                      {t("A deadline is required for this project type.", "Termín dokončenia je pre tento typ projektu povinný.", "Ennél a projekt típusnál a határidő kötelező.")}
                    </p>
                  )}
                  </div>
                  )}

                  {/* The real start and finish. The finish, once set, is what the
                      deadline is measured against — and what the list shows. */}
                  {projectType.hasDeadline && (
                  <div>
                  <label className="block type-overline text-slate-400 mb-1">{t("Timeline", "Časová os", "Idővonal")}</label>
                  {!canEdit ? (
                    <p className="text-ui font-bold text-slate-800">
                      {startDate ? formatDateLocalized(startDate, userLanguage) : "—"}
                      {" – "}
                      {finishedAt
                        ? formatDateLocalized(finishedAt, userLanguage)
                        : <span className="text-slate-300 italic font-semibold">{t("in progress", "prebieha", "folyamatban")}</span>}
                    </p>
                  ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="w-14 shrink-0 type-overline text-slate-400">{t("Start", "Začiatok", "Kezdés")}</span>
                      <input
                        type="date"
                        value={startDate}
                        onChange={e => setStartDate(e.target.value)}
                        className={dateInputClass}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-14 shrink-0 type-overline text-slate-400">{t("Finish", "Koniec", "Befejezés")}</span>
                      <input
                        type="date"
                        value={finishedAt}
                        min={startDate || undefined}
                        onChange={e => setFinishedAt(e.target.value)}
                        className={dateInputClass}
                      />
                      {finishedAt && (
                        <button
                          type="button"
                          onClick={() => setFinishedAt("")}
                          className="shrink-0 p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title={t("Clear finish date", "Zrušiť dátum dokončenia", "Befejezés törlése")}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    {finishBeforeStart && (
                      <p className="text-micro font-bold text-rose-600 leading-snug">
                        {t(
                          "The finish cannot be before the start — changes are not saved until it is fixed.",
                          "Koniec nemôže byť pred začiatkom — zmeny sa neuložia, kým to neopravíte.",
                          "A befejezés nem lehet a kezdés előtt — a módosítások a javításig nem mentődnek.",
                        )}
                      </p>
                    )}
                  </div>
                  )}
                  </div>
                  )}
                  </div>

                  {dl && (
                    <p className={`mt-1.5 type-overline ${
                      missedDeadline
                        ? "text-rose-600"
                        : dl.tone === "soon"
                          ? "text-amber-600"
                          : dl.tone === "finished"
                            ? "text-emerald-600"
                            : "text-slate-400"
                    }`}>
                      {dl.tone === "finished"
                        ? dl.finishedLateDays > 0
                          ? t(`Finished ${dl.finishedLateDays} days after the deadline`, `Dokončené ${dl.finishedLateDays} dní po termíne`, `${dl.finishedLateDays} nappal a határidő után befejezve`)
                          : dl.plannedDeadline
                            ? t("Finished on time", "Dokončené v termíne", "Határidőre befejezve")
                            : t("Finished", "Dokončené", "Befejezve")
                        : dl.tone === "closed"
                        ? t("Closed — the deadline no longer applies.", "Uzavretý — termín už neplatí.", "Lezárva — a határidő már nem érvényes.")
                        : dl.isOverdue
                          ? t(`${dl.overdueDays} days overdue`, `${dl.overdueDays} dní po termíne`, `${dl.overdueDays} nappal késésben`)
                          : dl.daysLeft === 0
                            ? t("Due today", "Termín je dnes", "Ma esedékes")
                            : t(`${dl.daysLeft} days left`, `Ostáva ${dl.daysLeft} dní`, `${dl.daysLeft} nap van hátra`)}
                    </p>
                  )}

                  {/* The red flag. Once the project missed its deadline — still
                      open and past it, or finished (the finish date in the
                      Timeline) after it — the reason for the delay is required:
                      until it is written down the project wears a flag
                      everywhere it is listed. */}
                  {missedDeadline && (
                    <div className="mt-3 p-3 rounded-2xl border border-rose-200 bg-rose-50">
                      <label className="flex items-center gap-1.5 type-overline text-rose-700 mb-1.5">
                        <Icons.Flag className="h-3.5 w-3.5 shrink-0 fill-current" />
                        <span>{t("Reason for the delay", "Dôvod meškania", "A késés oka")}</span>
                        <span className="text-rose-500">*</span>
                      </label>

                      {canEdit ? (
                        <>
                          <textarea
                            value={delayReason}
                            onChange={e => setDelayReason(e.target.value)}
                            rows={2}
                            maxLength={500}
                            placeholder={t(
                              "e.g. waiting on the client's approval of the design",
                              "napr. čakáme na schválenie návrhu klientom",
                              "pl. az ügyfél jóváhagyására várunk",
                            )}
                            className={`w-full px-3 py-2 rounded-xl border text-ui font-semibold bg-white text-slate-800 resize-y focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 ${
                              delayReason.trim() ? "border-rose-200" : "border-rose-400"
                            }`}
                          />
                          {!delayReason.trim() && (
                            <p className="mt-1 text-micro font-bold text-rose-600 leading-snug">
                              {t(
                                "Required while the project is past its deadline — it stays flagged in the list until one is given.",
                                "Povinné, kým je projekt po termíne — v zozname ostane označený, kým ho nedoplníte.",
                                "Kötelező, amíg a projekt határidőn túl van — addig megjelölve marad a listában.",
                              )}
                            </p>
                          )}
                        </>
                      ) : delayReason.trim() ? (
                        <p className="text-ui font-semibold text-slate-700 whitespace-pre-wrap break-words">
                          {delayReason}
                        </p>
                      ) : (
                        <>
                          <p className="text-caption font-bold text-rose-600 leading-snug">
                            {t(
                              "No reason given yet — this project is flagged in the list until one is.",
                              "Zatiaľ bez zdôvodnenia — projekt je v zozname označený, kým ho nedoplníte.",
                              "Még nincs indoklás — a projekt megjelölve marad a listában, amíg meg nem adja.",
                            )}
                          </p>
                        </>
                      )}
                    </div>
                  )}

                </div>
              );
            })()}

            {/* The one Project Manager, edited in place: every user is offered, whatever the role, plus a saved
                name that is not a user. Choosing someone who is among the employees takes them off that list. */}
            <div>
              <label className="block type-overline text-slate-400 mb-1">{t("Project Manager", "Projektový manažér", "Projektmenedzser")}</label>
              {canEdit ? (() => {
                const current = selectedManagers[0] || "";
                const names = projectManagerPickerNames(users, current);
                const colorOf = (name: string) => users.find(u => u.name === name)?.color || "#64748b";
                return (
                  <CustomSelect
                    value={current}
                    onChange={name => {
                      setSelectedManagers(name ? [name] : []);
                      if (name) setSelectedEmployees(prev => prev.filter(e => e !== name));
                    }}
                    placeholder={t("Assign a manager...", "Priradiť manažéra...", "Menedzser kijelölése...")}
                    options={[
                      { value: "", label: t("Unassigned", "Nepriradený", "Nincs kijelölve") },
                      ...names.map(name => ({
                        value: name,
                        label: displayEmployeeName(name),
                        icon: <span className="h-2.5 w-2.5 rounded-full shrink-0 inline-block" style={{ backgroundColor: colorOf(name) }} />,
                      })),
                    ]}
                  />
                );
              })() : selectedManagers.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedManagers.slice(0, 1).map(name => {
                    const color = users.find(u => u.name === name)?.color || "#64748b";
                    return (
                      <span key={name} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border type-overline shadow-sm" style={{ backgroundColor: `${color}15`, color, borderColor: `${color}30` }}>
                        <Icons.User className="h-3 w-3 shrink-0" />
                        <span className="truncate max-w-[10rem]">{displayEmployeeName(name)}</span>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="text-ui font-semibold text-slate-300 italic">
                  {t("No project manager yet.", "Zatiaľ bez projektového manažéra.", "Még nincs projektmenedzser.")}
                </p>
              )}
            </div>

            <ProjectEmployeesField userLanguage={userLanguage} users={users} value={selectedEmployees} managers={selectedManagers} canEdit={canEdit} onChange={setSelectedEmployees} />

          </div>
          </div>

          {/* CUSTOM ATTRIBUTES — the type's own fields, on a card of their own,
              two to a row, edited in place like the project card above; every
              change saves itself. Viewers without edit rights get the values in
              reading shape. A value that needs the full width (long text, a
              file list, the money and contact pickers while editable) takes
              the whole row. */}
          {(projectType.attributes || []).length > 0 && (
          <div className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-gray-200">
              <h4 className="text-ui font-heading font-semibold text-gray-900">
                {t("Custom Attributes", "Vlastné atribúty", "Egyedi attribútumok")}
              </h4>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-4">
              {(() => {
                const attrs = projectType.attributes || [];
                const isWide = (a: typeof attrs[number]) => a.type === "textarea" || a.type === "files"
                  || (isEditingAttrs && (a.type === "money" || a.type === "contact"));
                // A half-width attribute with nothing beside it — the next one is
                // full-width, or there is no next one — takes the whole row.
                const lone = new Set<string>();
                let col = 0;
                attrs.forEach((a, i) => {
                  if (isWide(a)) { col = 0; return; }
                  if (col === 0 && (i === attrs.length - 1 || isWide(attrs[i + 1]))) lone.add(a.id);
                  col = col === 0 ? 1 : 0;
                });
                return attrs.map(attr => {
                const val = dynamicData[attr.id] ?? "";
                const updateVal = (newVal: any) => {
                  setDynamicData(prev => ({ ...prev, [attr.id]: newVal }));
                };
                const wide = isWide(attr) || lone.has(attr.id);
                // Nothing blocks a save any more, so an empty required value is
                // pointed out where it sits instead.
                const missingRequired = !!attr.required && (attr.type === "money"
                  ? isMoneyValueEmpty(dynamicData[attr.id], defaultCurrency)
                  : attr.type === "checkbox" && attr.options
                    ? readChecklistValue(dynamicData[attr.id]).checked.length === 0
                    : attr.type === "files"
                      ? asList(dynamicData[attr.id]).length === 0
                      : val === "" || val === null || (Array.isArray(val) && val.length === 0));
                // Required boxes — the type's and this project's own — still unticked.
                const missingBoxes = missingChecklistItems(attr, dynamicData[attr.id]);

                return (
                  <div key={attr.id} className={`min-w-0 break-words ${wide ? "col-span-2" : ""}`}>
                    <label className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-overline text-slate-400 mb-1">
                      <span>{attr.name} {canEdit && attr.required && <span className="text-red-500">*</span>}</span>
                      {missingBoxes.length > 0 && (
                        <span
                          title={missingBoxes.join(", ")}
                          className="px-1.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-600 text-micro font-bold normal-case tracking-normal leading-none tabular-nums animate-fade-in"
                        >
                          {missingBoxes.length} {t("missing", "chýba", "hiányzik")}
                        </span>
                      )}
                    </label>

                    {!isEditingAttrs ? (
                      <div className="text-ui font-bold text-slate-800">{renderAttrValue(attr, dynamicData[attr.id])}</div>
                    ) : (
                    <>
                    {/* Textfield */}
                    {attr.type === "textfield" && (
                      <input
                        type="text"
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      />
                    )}

                    {/* Textarea */}
                    {attr.type === "textarea" && (
                      <textarea
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        rows={3}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring resize-none"
                      />
                    )}

                    {/* Number */}
                    {attr.type === "number" && (
                      <input
                        type="number"
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      />
                    )}

                    {/* Money — amount plus the currency this record is in */}
                    {attr.type === "money" && renderMoneyInput(dynamicData[attr.id], updateVal)}

                    {/* Date */}
                    {attr.type === "date" && (
                      <input
                        type="date"
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      />
                    )}

                    {/* Time */}
                    {attr.type === "time" && (
                      <input
                        type="time"
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      />
                    )}

                    {/* Datetime */}
                    {attr.type === "datetime" && (
                      <input
                        type="datetime-local"
                        value={val}
                        onChange={e => updateVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      />
                    )}

                    {/* Select Dropdown */}
                    {attr.type === "select" && (
                      <CustomSelect
                        value={val}
                        onChange={v => updateVal(v)}
                        placeholder={t("Select option...", "Vybrať možnosť...", "Válasszon opciót...")}
                        options={(attr.options || []).map(opt => ({ value: opt, label: opt }))}
                      />
                    )}

                    {/* Checkbox (options-based or single boolean) */}
                    {attr.type === "checkbox" && (
                      <div className="space-y-1 py-1">
                        {attr.options ? (() => {
                          // The type's options, then the boxes this project added
                          // itself — the checklist twin of the Files tab's own slots.
                          const list = readChecklistValue(val);
                          const save = (next: Partial<typeof list>) => updateVal(writeChecklistValue({ ...list, ...next }));
                          const toggle = (label: string) => save({
                            checked: list.checked.includes(label)
                              ? list.checked.filter(o => o !== label)
                              : [...list.checked, label],
                          });
                          const requiredOptions = attr.requiredOptions || [];
                          const draft = newChecklistLabels[attr.id] || "";
                          const addExtra = () => {
                            const label = draft.trim();
                            if (!label) return;
                            const taken = [...(attr.options || []), ...list.extra.map(e => e.label)]
                              .some(l => l.toLowerCase() === label.toLowerCase());
                            if (!taken) save({ extra: [...list.extra, { label, required: true }] });
                            setNewChecklistLabels(prev => ({ ...prev, [attr.id]: "" }));
                          };
                          return (
                            <>
                              {(attr.options || []).map(opt => (
                                <label key={opt} className="flex items-center gap-2 cursor-pointer text-ui font-semibold text-slate-600">
                                  <input
                                    type="checkbox"
                                    checked={list.checked.includes(opt)}
                                    onChange={() => toggle(opt)}
                                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                                  />
                                  <span>{opt}</span>
                                  {requiredOptions.includes(opt) && <span className="text-red-500">*</span>}
                                </label>
                              ))}
                              {list.extra.map(extra => (
                                <div key={extra.label} className="group flex items-start gap-2 text-ui font-semibold text-slate-600">
                                  {/* Required reads as the same red "*" as the type's own
                                      options; a word-sized badge here squeezed the label
                                      to a few letters in a half-width column. */}
                                  <label className="flex min-w-0 items-start gap-2 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={list.checked.includes(extra.label)}
                                      onChange={() => toggle(extra.label)}
                                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600"
                                    />
                                    <span className="min-w-0 break-words">{extra.label}</span>
                                  </label>
                                  {(() => {
                                    const hint = extra.required
                                      ? t("Required — click to make optional", "Povinné — kliknutím nastavíte ako nepovinné", "Kötelező — kattintson az opcionálishoz")
                                      : t("Optional — click to make required", "Nepovinné — kliknutím nastavíte ako povinné", "Opcionális — kattintson a kötelezőhöz");
                                    return (
                                      <button
                                        type="button"
                                        aria-pressed={extra.required}
                                        aria-label={hint}
                                        title={hint}
                                        onClick={() => save({
                                          extra: list.extra.map(e => e.label === extra.label ? { ...e, required: !e.required } : e),
                                        })}
                                        className={`-ml-1 shrink-0 w-4 h-4 flex items-center justify-center rounded text-body leading-none font-bold transition-all duration-150 active:scale-90 cursor-pointer ${
                                          extra.required
                                            ? "text-red-500 hover:bg-rose-50"
                                            : "text-slate-300 hover:text-red-400 hover:bg-slate-100"
                                        }`}
                                      >
                                        *
                                      </button>
                                    );
                                  })()}
                                  {canDelete && (
                                    <HoldToConfirmButton
                                        tone="danger"
                                        lang={userLanguage}
                                        what={extra.label}
                                        onConfirm={() => {
                                        const previous = { extra: list.extra, checked: list.checked };
                                        runUndoable({
                                          message: singleMessage(userLanguage, "item", "delete", extra.label),
                                          undoLabel: undoLabel(userLanguage),
                                          apply: () => save({
                                            extra: list.extra.filter(e => e.label !== extra.label),
                                            checked: list.checked.filter(o => o !== extra.label),
                                          }),
                                          revert: () => save(previous),
                                        });
                                      }}
                                        className="shrink-0 p-0.5 rounded text-slate-300 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all duration-150 active:scale-95"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </HoldToConfirmButton>
                                  )}
                                </div>
                              ))}
                              <div className="flex items-center gap-1.5 pt-1">
                                <input
                                  type="text"
                                  value={draft}
                                  onChange={e => setNewChecklistLabels(prev => ({ ...prev, [attr.id]: e.target.value }))}
                                  onKeyDown={e => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      addExtra();
                                    }
                                  }}
                                  placeholder={t("Add checkbox…", "Pridať políčko…", "Jelölőnégyzet hozzáadása…")}
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 focus:outline-none focus:border-entity-solid"
                                />
                                <button
                                  type="button"
                                  onClick={addExtra}
                                  disabled={!draft.trim()}
                                  aria-label={t("Add checkbox", "Pridať políčko", "Jelölőnégyzet hozzáadása")}
                                  className="shrink-0 p-1.5 rounded-md bg-entity-solid text-white hover:bg-entity-solid-hover disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-150 cursor-pointer"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </>
                          );
                        })() : (
                          <label className="flex items-center gap-2 cursor-pointer text-ui font-semibold text-slate-600">
                            <input
                              type="checkbox"
                              checked={!!val}
                              onChange={e => updateVal(e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                            />
                            <span>{t("Yes / Enabled", "Áno / Povolené", "Igen / Engedélyezve")}</span>
                          </label>
                        )}
                      </div>
                    )}

                    {/* Radio Buttons */}
                    {attr.type === "radio" && (
                      <div className="space-y-1.5 py-1">
                        {(attr.options || []).map(opt => (
                          <label key={opt} className="flex items-center gap-2 cursor-pointer text-ui font-semibold text-slate-600">
                            <input
                              type="radio"
                              name={attr.id}
                              value={opt}
                              checked={val === opt}
                              onChange={() => updateVal(opt)}
                              className="h-4 w-4 border-slate-300 text-indigo-600"
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    )}

                    {/* Multiple Files Upload */}
                    {attr.type === "files" && renderFilesInput(attr.id, val)}

                    {/* Contact Picker attribute type */}
                    {attr.type === "contact" && (
                      <div className="space-y-2">
                        <ClientSelect
                          leads={leads}
                          value={val}
                          onChange={v => updateVal(v)}
                          placeholder={t("Select Contact...", "Vybrať kontakt...", "Kapcsolat választása...")}
                        />
                        {val && (() => {
                          const contact = leads.find(l => l.id === val);
                          if (!contact) return null;
                          return (
                            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-caption font-semibold text-slate-600 animate-fade-in">
                              <div className="flex items-center justify-between">
                                <span className="text-slate-800 font-bold">{contact.name}</span>
                                <a 
                                  href={`#${withReturn(`lead-${contact.id}`)}`}
                                  className="text-indigo-600 hover:text-indigo-800 text-micro underline"
                                >
                                  {t("View Profile", "Zobraziť profil", "Profil megtekintése")}
                                </a>
                              </div>
                              {contact.email && (
                                <div className="flex items-center gap-1.5 text-slate-500 min-w-0">
                                  <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                                  <span className="truncate" title={contact.email}>{contact.email}</span>
                                </div>
                              )}
                              {contact.phone && (
                                <div className="flex items-center gap-1.5 text-slate-500">
                                  <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                                  <span>{contact.phone}</span>
                                  <WhatsAppChip lead={contact} leads={leads} userLanguage={userLanguage} className="ml-1" />
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                    </>
                    )}

                    {canEdit && missingRequired && (
                      <p className="mt-1 text-micro font-bold text-rose-600 leading-snug">
                        {t("Required", "Povinné", "Kötelező")}
                      </p>
                    )}
                  </div>
                );
                });
              })()}
            </div>
          </div>
          )}

          {/* Lead / Client pairing — the project's half of the link. The
              same pairing is edited from the lead's "Linked projects" card,
              and both write the one field (`leadId`) that carries it. */}
          {(() => {
            const pairedLead = leads.find(l => l.id === associatedLeadId);
            const pairWith = (id: string) => {
              setAssociatedLeadId(id);
              setAssociatedClientId(id);
              setPickingClient(false);
              // Pairing a lead names the project after it, but only while it
              // has no name yet — re-pairing never overwrites what somebody
              // deliberately typed.
              const paired = leads.find(l => l.id === id);
              if (!projectName.trim() && paired?.name) setProjectName(paired.name);
              // Likewise the contact, division, rating and referral: an empty one is filled from the lead, one already set stays.
              const filled = fillEmptyFromLead({ contactPhone, contactEmail, division, rating, referralLeadId }, paired);
              setReferralLeadId(filled.referralLeadId || "");
              setContactPhone(filled.contactPhone);
              setContactEmail(filled.contactEmail);
              setDivision(filled.division || "");
              setRating(filled.rating || 0);
            };

            if (!pairedLead || pickingClient) {
              // Unpaired and not picking yet: the note that this project hangs on
              // nobody, and a way in. A read-only role only gets the note.
              if (!canEdit || !pickingClient) {
                return (
                  <div className="shrink-0 bg-white border border-dashed border-gray-300 rounded-lg p-5 shadow-xs text-center">
                    <Icons.Unlink className="h-5 w-5 text-gray-300 mx-auto mb-2" />
                    <p className="text-caption font-semibold text-gray-500 leading-snug">
                      {t(
                        "This project is not paired with any lead or client.",
                        "Tento projekt nie je spárovaný so žiadnym leadom ani klientom.",
                        "Ez a projekt nincs leaddel vagy ügyféllel párosítva.",
                      )}
                    </p>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setPickingClient(true)}
                        className="mt-2.5 px-3 py-1.5 rounded-md type-overline text-entity-text hover:bg-entity-subtle transition-colors cursor-pointer"
                      >
                        {t("Pair now", "Spárovať", "Párosítať")}
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <div className="shrink-0 bg-white border border-gray-200 rounded-lg p-5 shadow-xs">
                  <label className="block type-overline text-gray-500 mb-1">{t("Paired Lead / Client", "Spárovaný lead / klient", "Párosított lead / ügyfél")}</label>
                  <ClientSelect
                    leads={leads}
                    value={associatedLeadId}
                    onChange={pairWith}
                    noneLabel={t("No associated client", "Žiadny klient", "Nincs ügyfél")}
                    placeholder={t("Select Client...", "Vybrať klienta...", "Ügyfél választása...")}
                  />
                  {pairedLead && (
                    <button
                      type="button"
                      onClick={() => setPickingClient(false)}
                      className="mt-1.5 type-overline text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                    >
                      {t("Keep current pairing", "Ponechať súčasné spárovanie", "Jelenlegi párosítás megtartása")}
                    </button>
                  )}
                  <p className="mt-1 text-micro font-semibold text-slate-400 leading-snug">
                    {t(
                      "Not paired with anyone — pick a lead or client to link this project to.",
                      "Nie je spárovaný s nikým — vyberte lead alebo klienta, s ktorým sa projekt prepojí.",
                      "Nincs párosítva — válasszon leadet vagy ügyfelet a projekt összekapcsolásához.",
                    )}
                  </p>
                </div>
              );
            }

            // The same green card the lead view shows for its client, so a
            // pairing reads the same from either end of the link.
            const initials = pairedLead.name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map(w => w[0]?.toUpperCase() || "")
              .join("") || "?";
            const clientTypeLabel =
              pairedLead.clientType === "business"
                ? `🏢 ${t("Company / Business", "Firma / Podnikanie", "Cég / Vállalkozás")}`
                : pairedLead.clientType === "partner"
                  ? `🤝 ${t("Dealer Partner", "Obchodný partner", "Kereskedő partner")}`
                  : `👤 ${t("Private Person", "Súkromná osoba", "Magánszemély")}`;
            const addr = pairedLead.address;
            const city = addr?.city || pairedLead.city || "";
            const addressText = [addr?.street, city].filter(Boolean).join(", ") + (addr?.postalCode ? ` (${addr.postalCode})` : "");
            const noneAdded = <span className="text-slate-300 italic">{getTranslation(userLanguage, "profile.none_added")}</span>;

            return (
              <div
                style={entityAccentStyle("clients")}
                className="shrink-0 rounded-lg border border-gray-200 border-t-2 border-t-entity-solid bg-white shadow-xs p-4 space-y-3 text-gray-900"
              >
                <div className="border-b border-gray-200 pb-2.5 flex items-center justify-between gap-2 flex-wrap">
                  <span className="type-overline text-entity-text flex items-center gap-1.5 min-w-0">
                    <Icons.Briefcase className="h-4 w-4 text-entity-text shrink-0" />
                    <span>{getTranslation(userLanguage, "common.client_relationship_card")}</span>
                  </span>
                  <EntityBadge
                    entity="clients"
                    label={getTranslation(userLanguage, "common.synced_profile")}
                    href={`#${withReturn(recordHref(pairedLead))}`}
                    size="sm"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-md bg-entity-solid text-white flex items-center justify-center font-heading font-semibold text-body shadow-2xs shrink-0">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-body font-semibold text-gray-900 line-clamp-1">{pairedLead.name}</h4>
                    <span className="type-overline text-entity-text">{clientTypeLabel}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-caption bg-gray-50 p-3 rounded-md border border-gray-200">
                  <div className="space-y-0.5 min-w-0">
                    <span className="type-overline text-gray-500 block">
                      {getTranslation(userLanguage, "profile.phone_number")}
                    </span>
                    <span className="font-semibold text-gray-800 block truncate">
                      {pairedLead.phone ? (
                        <span className="flex items-center gap-1"><Phone className="h-3 w-3 text-entity-text shrink-0" />{pairedLead.phone}</span>
                      ) : noneAdded}
                    </span>
                    <WhatsAppChip lead={pairedLead} leads={leads} userLanguage={userLanguage} className="mt-1" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <span className="type-overline text-gray-500 block">
                      {getTranslation(userLanguage, "profile.email_address")}
                    </span>
                    <span className="font-semibold text-gray-800 block truncate">
                      {pairedLead.email ? (
                        <span className="flex items-center gap-1"><Mail className="h-3 w-3 text-entity-text shrink-0" /><span className="truncate" title={pairedLead.email}>{pairedLead.email}</span></span>
                      ) : noneAdded}
                    </span>
                  </div>
                  <div className="space-y-0.5 col-span-2 border-t border-gray-200 pt-2 mt-1">
                    <span className="type-overline text-gray-500 block">
                      {getTranslation(userLanguage, "profile.location_address")}
                    </span>
                    <span className="font-semibold text-gray-800 block">
                      {addressText ? (
                        <span className="flex items-center gap-1"><Icons.MapPin className="h-3.5 w-3.5 text-entity-text shrink-0" /><span className="line-clamp-1">{addressText}</span></span>
                      ) : noneAdded}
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
                        <Icons.Globe className="h-3.5 w-3.5 text-entity-text shrink-0" />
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
                      title={t("Pair with a different lead or client", "Spárovať s iným leadom alebo klientom", "Másik leaddel vagy ügyféllel párosítás")}
                    >
                      <Icons.Repeat className="h-3 w-3" />
                      {t("Change", "Zmeniť", "Módosítás")}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAssociatedLeadId(""); setAssociatedClientId(""); setPickingClient(false); }}
                      className="px-2.5 py-1.5 rounded-md type-overline text-gray-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer flex items-center gap-1"
                      title={t("Unpair this project", "Zrušiť spárovanie projektu", "Párosítás megszüntetése")}
                    >
                      <Icons.Unlink className="h-3 w-3" />
                      {t("Unpair", "Odpojiť", "Leválasztás")}
                    </button>
                  </div>
                  )}
                  <button
                    type="button"
                    onClick={() => { window.location.hash = withReturn(recordHref(pairedLead)); }}
                    className="px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white type-overline shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {getTranslation(userLanguage, "common.view_full_profile")}
                    <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
                  </button>
                </div>

                {canEdit && (
                <p className="text-micro font-medium text-gray-500 leading-snug">
                  {t(
                    "This project shows up on the lead's card too.",
                    "Tento projekt sa zobrazí aj na karte leadu.",
                    "Ez a projekt a lead kartonján is megjelenik.",
                  )}
                </p>
                )}
              </div>
            );
          })()}

          {!isNew && (
            <ReferralsCard
              index={referralIndex}
              focus={{ kind: "project", project: { ...project, leadId: associatedLeadId || null, clientId: associatedClientId || null, referralLeadId: referralLeadId || null } }}
            />
          )}
        </ProjectLeftColumn>

        {/* RIGHT COLUMN: Timeline & Gantt Tabs */}
        <div className={isSidebar ? "space-y-4 text-left" : "ws-lg:col-span-8 flex flex-col bg-white border border-gray-200 rounded-lg p-4 ws-sm:p-5 shadow-xs text-left"}>
          {/* Tab bar: icon, label, optional badge; scrolls sideways rather than wrapping. */}
          {!isSidebar && (
            <Tabs<RightTab>
              className="mb-4 shrink-0"
              value={activeRightTab}
              onChange={handleRightTabChange}
              defaultPin={{
                value: defaultTabPref,
                onChange: setDefaultTabPref,
                setLabel: t("Open projects on this tab", "Otvárať projekty na tejto karte", "Projektek megnyitása ezen a lapon"),
                clearLabel: t("Default tab — click to unpin", "Predvolená karta — kliknutím zrušíte", "Alapértelmezett lap — kattintson a feloldáshoz"),
              }}
              items={[
                { key: "timeline", hidden: !projectType.hasTimeline, icon: <Icons.Clock />, label: t("Timeline", "Časová os", "Idővonal") },
                { key: "notes", hidden: isNew, icon: <Icons.NotebookPen />, label: t("Notes", "Poznámky", "Jegyzetek") },
                { key: "criteria", icon: <Icons.ClipboardCheck />, label: t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok") },
                {
                  key: "tasks",
                  hidden: !(setTasks && taskAccess.view),
                  icon: <Icons.ListChecks />,
                  label: t("Tasks", "Úlohy", "Feladatok"),
                  // Open tasks, counted by the same visibility rule the tab lists them with.
                  count: openTasksCount || undefined,
                },
                { key: "time", hidden: !timeTracking.enabled, icon: <Icons.Timer />, label: t("Time", "Čas", "Idő"), badge: timeTracking.totals.byProject[project?.id ?? ""]?.seconds ? <span className="px-1.5 rounded-full text-micro font-semibold tabular-nums bg-teal-500/15 text-teal-700">{formatDuration(timeTracking.totals.byProject[project?.id ?? ""].seconds)}</span> : undefined },
                { key: "gantt", hidden: !projectType.hasGantt, icon: <Icons.GanttChartSquare />, label: t("Gantt Chart", "Ganttov diagram", "Gantt diagram") },
                {
                  key: "finances",
                  icon: <Coins />,
                  label: t("Finances", "Financie", "Pénzügyek"),
                  badge: (
                    <span className={`px-1.5 rounded-full text-micro font-semibold tabular-nums ${revenueAnalysis.realProfit >= 0 ? "bg-emerald-500/15 text-emerald-700" : "bg-rose-500/15 text-rose-700"}`}>
                      {labourHidden ? "—" : money(revenueAnalysis.realProfit)}
                    </span>
                  ),
                },
                {
                  key: "files",
                  icon: <Paperclip />,
                  label: t("Files", "Súbory", "Fájlok"),
                  badge: missingFileCount > 0 ? (
                    <span className="px-1.5 rounded-full text-micro font-semibold tabular-nums bg-rose-500/20 text-rose-600">{missingFileCount}</span>
                  ) : undefined,
                },
                { key: "orders", hidden: !orderLinks || isNew, icon: <Icons.ShoppingCart />, label: t("Orders", "Objednávky", "Rendelések"), count: orderLinks ? ordersOfProject(orderLinks.orders, project.id).length || undefined : undefined },
                {
                  key: "tickets",
                  hidden: !(projectType.hasTickets || project.ticketWidgetEnabled),
                  icon: <Icons.Ticket />,
                  label: t("Tickets & Widget", "Tikety a widget", "Jegyek és widget"),
                  count: openTicketsCount || undefined,
                },
              ]}
            />
          )}

          {activeRightTab === "orders" && orderLinks && !isNew && (
            <ProjectOrdersTab project={project} links={orderLinks} leads={leads} language={userLanguage} currency={currencyCode || "EUR"} />
          )}

          {/* TAB CONTENT: Tickets & Floating Widget */}
          {activeRightTab === "tickets" && (projectType.hasTickets || project.ticketWidgetEnabled) && (
            <div className="flex-1 ws-lg:overflow-y-auto scrollbar-thin ws-lg:pr-1">
              <ProjectTicketsPanel
                project={project}
                projectType={projectType}
                tickets={tickets}
                setTickets={setTickets}
                ticketStatuses={ticketStatuses}
                ticketSettings={ticketSettings}
                supportContracts={supportContracts}
                setSupportContracts={setSupportContracts}
                currencyCode={currencyCode}
                users={users}
                currentUser={currentUser}
                userLanguage={userLanguage}
                canEdit={canEdit}
                onUpdateProject={patchProject}
              />
            </div>
          )}

          {activeRightTab === "time" && timeTracking.enabled && project && (
            <div className="flex-1 ws-lg:overflow-y-auto scrollbar-thin ws-lg:pr-1 animate-in fade-in duration-150">
              <ProjectTimeTab
                project={project} users={users} tasks={tasks}
                language={userLanguage}
                currency={currencyCode || "EUR"}
                onPatch={patchProject}
              />
            </div>
          )}

          {/* TAB CONTENT: Tasks — ordinary tasks that carry this project's id */}
          {(isSidebar || activeRightTab === "tasks") && setTasks && taskAccess.view && wrapSection(
            "tasks",
            <Icons.ListChecks className="h-4 w-4 text-indigo-600" />,
            t("Tasks", "Úlohy", "Feladatok"),
            openTasksCount > 0 ? (
              <span className="px-2 py-0.5 rounded-full text-micro font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                {openTasksCount}
              </span>
            ) : undefined,
            <ProjectTasksPanel
              project={project}
              isNew={isNew}
              tasks={tasks}
              setTasks={setTasks}
              projects={projects}
              leads={leads}
              users={users}
              userLanguage={userLanguage}
              taskStates={taskStates}
              taskStateColors={taskStateColors}
              taskAccess={taskAccess}
              currentUser={currentUser}
              mailConfigured={mailConfigured}
              clickupConnected={clickupConnected}
              clickupLists={clickupLists}
              canEditProject={canEdit}
              canManageDevSpecs={canManageDevSpecs}
              onClickUpListsChange={(next) => {
                setClickupLists(next);
                if (!isNew) patchProject({ clickupLists: next });
              }}
            />
          )}

          {/* TAB CONTENT: Timeline */}
          {(isSidebar || activeRightTab === "timeline") && projectType.hasTimeline && wrapSection(
            "timeline",
            <Icons.Clock className="h-4 w-4 text-purple-600" />,
            t("Timeline", "Časová os", "Idővonal"),
            undefined,
            <div className={`flex-1 ${isSidebar ? "flex flex-col gap-5" : "ws-lg:overflow-hidden flex flex-col ws-lg:flex-row gap-6"}`}>
              {/* Timeline Form — writes an event, so a read-only role gets the list alone. */}
              {canEdit && (
              <div className={`${isSidebar ? "w-full" : "ws-lg:w-1/3"} flex flex-col shrink-0 bg-slate-50 p-4 border border-slate-200 rounded-2xl h-fit`}>
                <span className="type-overline text-slate-400 mb-3 block">
                  {t("Log Timeline Event", "Zaznamenať udalosť", "Esemény rögzítése")}
                </span>
                
                <form onSubmit={handleAddTimelineEvent} className="space-y-3.5 text-ui font-semibold">
                  <div>
                    <label className="block type-overline text-slate-400 mb-1">
                      {t("Event Title", "Názov udalosti", "Esemény címe")}
                                          </label>
                    <input
                      value={newTeTitle}
                      onChange={e => { setNewTeTitle(e.target.value); setTeIssue(null); }}
                      aria-invalid={teIssue?.field === "title"}
                      placeholder={t("e.g. Site survey completed", "napr. Zameranie dokončené", "pl. Helyszíni felmérés kész")}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white aria-[invalid=true]:border-rose-400"
                    />
                    {teIssue?.field === "title" && <p role="alert" className="mt-1 text-caption font-semibold text-rose-600">{teIssue.message}</p>}
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">{t("Event Type", "Typ", "Típus")}</label>
                    <CustomSelect
                      value={newTeType}
                      onChange={v => { setNewTeType(v); setTeIssue(null); }}
                      options={timelineEventTypeOptions(projectType.timelineEventTypes, t)}
                    />
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">{t("Timestamp (Optional)", "Dátum a čas", "Dátum és idő")}</label>
                    <input
                      type="datetime-local"
                      value={newTeTime}
                      onChange={e => setNewTeTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">
                      {t("Content details...", "Podrobnosti", "Részletek")}
                                          </label>
                    <textarea
                      value={newTeContent}
                      onChange={e => { setNewTeContent(e.target.value); setTeIssue(null); }}
                      rows={3}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white resize-none"
                    />
                  </div>

                  {/* DYNAMIC TIMELINE EVENT ATTRIBUTES FIELDS */}
                  {(() => {
                    const selectedTeType = projectType.timelineEventTypes?.find(t => t.id === newTeType);
                    const activeTimelineAttributes = selectedTeType ? selectedTeType.attributes : [];
                    return activeTimelineAttributes.map(attr => {
                      const val = timelineEventData[attr.id] ?? "";
                      const updateVal = (newVal: any) => {
                        setTimelineEventData(prev => ({ ...prev, [attr.id]: newVal }));
                        setTeIssue(null);
                      };

                      return (
                        <div key={attr.id} className="text-left mt-2">
                          <label className="block type-overline text-slate-400 mb-1">
                            {attr.name} {attr.required && <span className="text-red-500">*</span>}
                          </label>
                          {attr.type === "textfield" && (
                            <input
                              type="text"
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          )}
                          {attr.type === "textarea" && (
                            <textarea
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              rows={2}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white resize-none text-slate-800"
                            />
                          )}
                          {attr.type === "number" && (
                            <input
                              type="number"
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          )}
                          {attr.type === "money" && renderMoneyInput(timelineEventData[attr.id], updateVal, true)}
                          {attr.type === "date" && (
                            <input
                              type="date"
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          )}
                          {attr.type === "time" && (
                            <input
                              type="time"
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          )}
                          {attr.type === "datetime" && (
                            <input
                              type="datetime-local"
                              value={val}
                              onChange={e => updateVal(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          )}
                          {attr.type === "select" && (
                            <CustomSelect
                              value={val}
                              onChange={v => updateVal(v)}
                              placeholder={t("Select...", "Vybrať...", "Kiválasztás...")}
                              options={(attr.options || []).map(opt => ({ value: opt, label: opt }))}
                            />
                          )}
                          {attr.type === "contact" && (
                            <ClientSelect
                              leads={leads}
                              value={val}
                              onChange={v => updateVal(v)}
                              placeholder={t("Select Contact...", "Vybrať kontakt...", "Kapcsolat választása...")}
                            />
                          )}
                          {attr.type === "checkbox" && (
                            <div className="space-y-1 py-1">
                              {attr.options ? (
                                attr.options.map(opt => {
                                  const checkedList = asList(val);
                                  const isChecked = checkedList.includes(opt);
                                  return (
                                    <label key={opt} className="flex items-center gap-2 cursor-pointer text-ui text-slate-700 select-none">
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => {
                                          const nextList = isChecked 
                                            ? checkedList.filter(o => o !== opt)
                                            : [...checkedList, opt];
                                          updateVal(nextList);
                                        }}
                                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                                      />
                                      <span>{opt}</span>
                                    </label>
                                  );
                                })
                              ) : (
                                <label className="flex items-center gap-2 cursor-pointer text-ui text-slate-700 select-none">
                                  <input
                                    type="checkbox"
                                    checked={!!val}
                                    onChange={e => updateVal(e.target.checked)}
                                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                                  />
                                  <span>{t("Yes", "Áno", "Igen")}</span>
                                </label>
                              )}
                            </div>
                          )}
                          {attr.type === "radio" && (
                            <div className="space-y-1.5 py-1">
                              {(attr.options || []).map(opt => (
                                <label key={opt} className="flex items-center gap-2 cursor-pointer text-ui text-slate-700 select-none">
                                  <input
                                    type="radio"
                                    name={`te-${attr.id}`}
                                    value={opt}
                                    checked={val === opt}
                                    onChange={() => updateVal(opt)}
                                    className="h-4 w-4 border-slate-300 text-indigo-600"
                                  />
                                  <span>{opt}</span>
                                </label>
                              ))}
                            </div>
                          )}
                          {attr.type === "files" && (
                            <div className="space-y-2">
                              <div className="flex flex-col gap-1.5">
                                {asList(val).map((f, fIdx) => (
                                  <div key={fIdx} className="flex items-center justify-between p-2 bg-white border border-slate-200 rounded-xl text-micro">
                                    <span className="truncate max-w-37.5 font-bold text-slate-700">{f.name}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const currentFiles = asList(val);
                                        const next = currentFiles.filter((_: any, idx: number) => idx !== fIdx);
                                        updateVal(next);
                                      }}
                                      className="p-0.5 text-rose-600 hover:text-rose-800"
                                    >
                                      &times;
                                    </button>
                                  </div>
                                ))}
                              </div>
                              <div className="relative">
                                <button
                                  type="button"
                                  disabled={isUploading === `te-${attr.id}`}
                                  onClick={() => {
                                    document.getElementById(`te-file-input-${attr.id}`)?.click();
                                  }}
                                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-slate-300 text-micro font-bold text-slate-500 hover:bg-slate-100/50 hover:border-slate-400 transition-all cursor-pointer disabled:opacity-50"
                                >
                                  <Upload className="h-3.5 w-3.5 text-slate-400" />
                                  <span>{isUploading === `te-${attr.id}` ? t("Uploading...", "Nahráva sa...", "Feltöltés...") : t("Upload File", "Nahrať súbor", "Fájl feltöltése")}</span>
                                </button>
                                <input
                                  type="file"
                                  id={`te-file-input-${attr.id}`}
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    if (!file || !canEdit) return;
                                    setIsUploading(`te-${attr.id}`);
                                    const eventId = `pte-${project.id}-${attr.id}-${Date.now()}`;
                                    const formData = new FormData();
                                    formData.append("file", file);
                                    formData.append("eventId", eventId);
                                    try {
                                      const res = await fetch("/upload.php", { method: "POST", body: formData });
                                      const resData = await res.json();
                                      if (resData.success) {
                                        const sizeStr = file.size > 1024 * 1024 ? (file.size / (1024 * 1024)).toFixed(1) + " MB" : (file.size / 1024).toFixed(0) + " KB";
                                        const uploaded = { name: resData.fileName || file.name, size: sizeStr, path: `/uploads/${eventId}_${resData.fileName || file.name}` };
                                        const current = asList(val);
                                        updateVal([...current, uploaded]);
                                      }
                                    } catch (err) {
                                      console.error(err);
                                    } finally {
                                      setIsUploading(null);
                                    }
                                  }}
                                  className="hidden"
                                />
                              </div>
                            </div>
                          )}
                          {teIssue?.field === attr.id && <p role="alert" className="mt-1 text-caption font-semibold text-rose-600">{teIssue.message}</p>}
                        </div>
                      );
                    });
                  })()}

                  <button
                    type="submit"
                    className="w-full flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white font-semibold shadow-xs cursor-pointer mt-4"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t("Add Event", "Pridať udalosť", "Esemény hozzáadása")}</span>
                  </button>
                </form>
              </div>
              )}

              {/* Timeline Events List */}
              <div className="flex-1 ws-lg:overflow-y-auto space-y-3.5 ws-lg:pr-1 scrollbar-thin">
                {canEdit && !isNew && projectNotes.status === "ready" && <TimelineNoteComposer store={projectNotes} language={userLanguage} users={users} />}
                {leadHistory.length > 0 && <LeadHistoryToggle count={leadHistory.length} shown={showLeadHistory} onChange={setShowLeadHistory} language={userLanguage} />}
                {visibleTimelineEntries.length === 0 ? (
                  <div className="h-full min-h-50 flex items-center justify-center border border-dashed border-gray-200 rounded-lg p-6 text-gray-400 text-ui">
                    {t("No events logged for this project yet.", "Zatiaľ neboli zaznamenané žiadne udalosti.", "Még nincsenek események rögzítve.")}
                  </div>
                ) : (
                  visibleTimelineEntries.map(event => { const noteItem = noteById.get(event.id); return isLeadHistoryItem(event) ? <LeadHistoryTimelineItem key={event.id} item={event} leadName={pairedLead?.name} language={userLanguage} /> : isPushItem(event) ? <ProjectPushTimelineItem key={event.id} item={event} language={userLanguage} /> : isNoteActivity(event) ? <NoteActivityRow key={event.id} title={event.title} content={event.content} timestamp={event.timestamp} language={userLanguage} /> : isAttachmentDeletedTrace(event) ? <AttachmentDeletedRow key={event.id} title={event.title} content={event.content} timestamp={event.timestamp} language={userLanguage} /> : noteItem ? <TimelineNoteCard key={event.id} note={noteItem} store={projectNotes} language={userLanguage} users={users} canEdit={canEdit} canDelete={canDelete} /> : (
                    <div key={event.id} className="p-4 bg-gray-50 border border-gray-200 rounded-lg shadow-2xs text-ui font-medium relative group flex gap-3.5 animate-fade-in">
                      <div className="p-2 rounded-md bg-white border border-gray-200 shrink-0 self-start shadow-2xs">
                        {getTimelineIcon(event.type, event.eventType)}
                      </div>
                      <div className="flex-1 text-left">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-gray-900 text-ui font-semibold">{event.title}</span>
                            {event.eventType && (
                              <span className="type-overline text-entity-text bg-entity-subtle border border-entity-border px-2 py-0.5 rounded-md">
                                {timelineEventTypeById.get(event.eventType)?.name || event.eventType}
                              </span>
                            )}
                          </div>
                          <span className="text-micro text-slate-400 font-medium flex items-center gap-1">
                            <Icons.Clock className="h-3 w-3" />
                            {formatTimestampLocalized(event.timestamp, userLanguage)}
                          </span>
                        </div>
                        {event.content && (
                          <p className="text-slate-500 font-medium mt-1 leading-relaxed whitespace-pre-line">
                            {event.content}
                          </p>
                        )}

                        {/* Timeline custom event attributes values */}
                        {event.data && Object.keys(event.data).length > 0 && (() => {
                          const eventTypeObj = event.eventType ? timelineEventTypeById.get(event.eventType) : undefined;
                          const eventTypeAttrs = eventTypeObj ? eventTypeObj.attributes : [];
                          if (eventTypeAttrs.length === 0) return null;

                          return (
                            <div className="mt-2.5 grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/50">
                              {eventTypeAttrs.map(attr => {
                                const rawVal = event.data?.[attr.id];
                                if (rawVal === undefined || rawVal === null || rawVal === "" || (Array.isArray(rawVal) && rawVal.length === 0)) return null;

                                let renderedVal = rawVal;
                                if (attr.type === "money") {
                                  const parsed = parseMoneyValue(rawVal, defaultCurrency);
                                  if (parsed.amount === null) return null;
                                  renderedVal = formatMoney(parsed.amount, parsed.currency, userLanguage, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  });
                                } else if (attr.type === "contact") {
                                  const c = typeof rawVal === "string" ? leadsById.get(rawVal) : undefined;
                                  renderedVal = c ? c.name : rawVal;
                                } else if (attr.type === "files") {
                                  const filesList = asList(rawVal);
                                  renderedVal = (
                                    <div className="flex flex-col gap-1 mt-0.5">
                                      {filesList.map((f: any, fIdx: number) => (
                                        <a key={fIdx} href={f.path} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline flex items-center gap-1 text-micro font-bold">
                                          <FileText className="h-3 w-3 shrink-0 text-slate-400" />
                                          <span className="truncate max-w-30">{f.name}</span>
                                        </a>
                                      ))}
                                    </div>
                                  );
                                } else if (Array.isArray(rawVal)) {
                                  renderedVal = rawVal.join(", ");
                                } else if (typeof rawVal === "boolean") {
                                  renderedVal = rawVal ? "Yes" : "No";
                                }

                                return (
                                  <div key={attr.id} className="text-left text-caption font-semibold text-slate-500">
                                    <span className="type-overline text-slate-400 block">{attr.name}</span>
                                    <div className="text-slate-700 mt-0.5">{renderedVal}</div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>

                      {canDelete && (
                        <HoldToConfirmButton
                            tone="danger"
                            lang={userLanguage}
                            what={event.title}
                            onConfirm={() => handleRemoveTimelineEvent(event.id)}
                            className="absolute right-3 bottom-3 opacity-0 group-hover:opacity-100 p-1.5 hover:bg-rose-50 text-rose-600 rounded-lg transition-all"
                        >
                          <Trash2 className="h-4.5 w-4.5" />
                        </HoldToConfirmButton>
                      )}
                    </div>
                  ); })
                )}
                {hiddenTimelineCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setTimelineSlice({ projectId: project?.id ?? "", count: visibleTimelineCount + 40 })}
                    className="w-full py-2.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-ui font-semibold text-gray-600 transition-colors cursor-pointer"
                  >
                    {t(
                      `Show older (${hiddenTimelineCount})`,
                      `Zobraziť staršie (${hiddenTimelineCount})`,
                      `Régebbiek megjelenítése (${hiddenTimelineCount})`,
                    )}
                  </button>
                )}
                {projectPushes.failed && <ProjectPushesFailedNote language={userLanguage} />}
              </div>
            </div>
          )}

          {(isSidebar || activeRightTab === "criteria") && wrapSection("criteria", <Icons.ClipboardCheck className="h-4 w-4 text-indigo-600" />, t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok"), undefined,
            <ProjectAcceptanceCriteria project={project} canEdit={canEdit} isNew={isNew} userName={currentUser?.name ?? ""} language={userLanguage} onPatch={patchProject} />
          )}

          {/* TAB CONTENT: Gantt Chart */}
          {(isSidebar || activeRightTab === "gantt") && projectType.hasGantt && (() => {
            if (isSidebar && isSectionCollapsed("gantt")) {
              return wrapSection("gantt", <Icons.GanttChartSquare className="h-4 w-4 text-sky-600" />, t("Gantt Chart", "Ganttov diagram", "Gantt diagram"), undefined, null);
            }
            const { weekdays, weekGroups, totalTimelineWidth } = getGanttTimelineData();
            return wrapSection(
              "gantt",
              <Icons.GanttChartSquare className="h-4 w-4 text-sky-600" />,
              t("Gantt Chart", "Ganttov diagram", "Gantt diagram"),
              undefined,
              <div className="flex-1 ws-lg:overflow-hidden flex flex-col gap-4 text-ui font-semibold">
                
                {/* Gantt Entry Form Inline — adds a row, so only for a role that may edit. */}
                {canEdit && (
                <form onSubmit={handleAddGanttRow} className="bg-slate-50 p-4 border border-slate-200 rounded-2xl flex flex-wrap gap-4 items-end shrink-0">
                  <div className="flex-1 min-w-50">
                    <label className="block type-overline text-slate-400 mb-1">{t("Task Title", "Názov úlohy", "Feladat címe")}</label>
                    <input
                      value={newGeTitle}
                      onChange={e => setNewGeTitle(e.target.value)}
                      placeholder={t("e.g. Slab fabrication", "napr. Výroba dosiek", "pl. Lapok gyártása")}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">{t("Assignee Contact", "Kontakt", "Kapcsolat")}</label>
                    <div className="min-w-37.5">
                      <ClientSelect
                        leads={leads}
                        value={newGeContactId}
                        onChange={v => setNewGeContactId(v)}
                        placeholder={t("Select Contact...", "Vybrať kontakt...", "Kapcsolat választása...")}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">{t("Start Date", "Začiatok", "Kezdet")}</label>
                    <input
                      type="date"
                      value={newGeStart}
                      onChange={e => setNewGeStart(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block type-overline text-slate-400 mb-1">{t("End Date", "Koniec", "Vége")}</label>
                    <input
                      type="date"
                      value={newGeEnd}
                      onChange={e => setNewGeEnd(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <button
                    type="submit"
                    className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white font-semibold shadow-xs cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t("Add Row", "Pridať", "Hozzáadás")}</span>
                  </button>
                </form>
                )}

                {/* THE GANTT CONTAINER: Left Table & Right Timeline Scrollable */}
                <div className="flex-1 border border-gray-200 rounded-lg overflow-hidden bg-white shadow-xs flex flex-col relative min-h-87.5">
                  
                  {/* Zoom controls floating */}
                  <div className="absolute right-4 top-3.5 z-30 flex items-center gap-1 bg-white/90 backdrop-blur border border-slate-200 p-1.5 rounded-xl shadow-sm">
                    <button
                      type="button"
                      onClick={handleZoomOut}
                      className="p-1 hover:bg-slate-100 rounded text-slate-600 transition-colors"
                    >
                      <Icons.Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="type-overline text-slate-400 px-1.5 select-none">{columnBase}px</span>
                    <button
                      type="button"
                      onClick={handleZoomIn}
                      className="p-1 hover:bg-slate-100 rounded text-slate-600 transition-colors"
                    >
                      <Icons.Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex-1 flex overflow-hidden">
                    
                    {/* LEFT SIDE PANEL: Tasks table */}
                    <div className="w-85 shrink-0 flex flex-col border-r border-slate-200 bg-white z-10 shadow-[2px_0_5px_rgba(0,0,0,0.015)]">
                      {/* Left Header */}
                      <div className="h-19 border-b border-slate-200 flex items-center justify-between px-4 shrink-0 bg-slate-50/20">
                        <span className="type-overline text-slate-400">{t("Task Name", "Názov úlohy", "Feladat")}</span>
                        <div className="flex items-center gap-4">
                          <span className="type-overline text-slate-400 pr-4">{t("Due Date", "Termín", "Határidő")}</span>
                        </div>
                      </div>

                      {/* Left Body List */}
                      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 scrollbar-none" id="gantt-left-body" onScroll={(e) => {
                        const rightBody = document.getElementById("gantt-right-body");
                        if (rightBody) rightBody.scrollTop = (e.target as HTMLDivElement).scrollTop;
                      }}>
                        {gantt.map(row => {
                          const isCompleted = row.progress === 100;
                          return (
                            <div key={row.id} className="h-11 flex items-center justify-between px-4 hover:bg-slate-50 transition-colors shrink-0">
                              <div className="flex items-center gap-2 flex-1 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateGanttProgress(row.id, isCompleted ? 0 : 100)}
                                  className="focus:outline-none shrink-0 cursor-pointer"
                                >
                                  {isCompleted ? (
                                    <Icons.CheckCircle2 className="h-4.5 w-4.5 text-blue-500 fill-blue-50" />
                                  ) : (
                                    <div className="h-4.5 w-4.5 rounded-full border border-slate-300 bg-white hover:border-slate-500 transition-colors" />
                                  )}
                                </button>
                                <input
                                  value={row.title}
                                  onChange={e => {
                                    const val = e.target.value;
                                    setGantt(prev => prev.map(r => r.id === row.id ? { ...r, title: val } : r));
                                  }}
                                  className="bg-transparent border-none focus:outline-none focus:ring-1 focus:ring-indigo-500/30 rounded px-1.5 py-0.5 flex-1 min-w-0 truncate text-slate-800 font-bold"
                                  placeholder={t("Task name", "Názov úlohy", "Feladat neve")}
                                />
                              </div>
                              <div className="flex items-center gap-1 shrink-0 ml-2">
                                <button
                                  type="button"
                                  onClick={() => openGanttEdit(row)}
                                  className="text-slate-500 hover:text-indigo-600 hover:bg-indigo-50/50 font-bold px-2 py-0.5 rounded-xl border border-slate-200 transition-all text-micro cursor-pointer"
                                >
                                  {row.endDate ? (
                                    new Date(row.endDate).toLocaleDateString(userLanguage === "sk" ? "sk-SK" : userLanguage === "hu" ? "hu-HU" : "en-GB", { month: "short", day: "numeric" })
                                  ) : (
                                    <Icons.Calendar className="h-3.5 w-3.5 text-slate-400" />
                                  )}
                                </button>
                                <HoldToConfirmButton
                                    tone="danger"
                                    lang={userLanguage}
                                    what={row.title}
                                    onConfirm={() => handleRemoveGanttRow(row.id)}
                                    className="text-slate-400 hover:text-rose-600 p-1 hover:bg-rose-50 rounded-lg transition-colors shrink-0"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </HoldToConfirmButton>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* RIGHT SIDE PANEL: Timeline scrollable */}
                    <div className="flex-1 flex flex-col overflow-hidden bg-slate-50/30">
                      
                      {/* Timeline Header */}
                      <div className="h-19 border-b border-slate-200 overflow-x-hidden overflow-y-hidden shrink-0 bg-slate-50/20" id="gantt-right-header">
                        <div style={{ width: totalTimelineWidth, height: "100%" }} className="flex flex-col relative select-none">
                          {/* Weeks Row */}
                          <div className="h-9.5 border-b border-slate-100 relative">
                            {weekGroups.map((g, idx) => (
                              <div
                                key={idx}
                                className="absolute h-full border-r border-slate-100 flex items-center justify-center type-overline text-slate-500 bg-slate-50/20 px-2"
                                style={{
                                  left: g.startOffset,
                                  width: g.width
                                }}
                              >
                                <span className="truncate">{formatWeekRange(g.monday)}</span>
                              </div>
                            ))}
                          </div>
                          {/* Days Row */}
                          <div className="h-9.5 relative">
                            {weekdays.map((d, idx) => (
                              <div
                                key={idx}
                                className="absolute h-full border-r border-slate-100 flex items-center justify-center type-overline text-slate-400"
                                style={{
                                  left: idx * columnWidth,
                                  width: columnWidth
                                }}
                              >
                                {formatDayHeader(d)}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Timeline Body */}
                      <div 
                        className="flex-1 overflow-auto" 
                        id="gantt-right-body"
                        onScroll={(e) => {
                          const target = e.target as HTMLDivElement;
                          const header = document.getElementById("gantt-right-header");
                          if (header) header.scrollLeft = target.scrollLeft;
                          const leftBody = document.getElementById("gantt-left-body");
                          if (leftBody) leftBody.scrollTop = target.scrollTop;
                        }}
                      >
                        <div style={{ width: totalTimelineWidth, minHeight: "100%" }} className="relative divide-y divide-slate-100">
                          {/* Grid background lines */}
                          <div className="absolute inset-y-0 flex z-0 pointer-events-none">
                            {weekdays.map((_, idx) => (
                              <div 
                                key={idx} 
                                className="h-full border-r border-slate-100/70 shrink-0" 
                                style={{ width: columnWidth }}
                              />
                            ))}
                          </div>

                          {/* Task Timeline Rows */}
                          {gantt.map(row => {
                            let hasPill = false;
                            let pillLeft = 0;
                            let pillWidth = 0;

                            const effectiveStart = row.startDate || row.endDate;
                            const effectiveEnd = row.endDate || row.startDate;

                            if (effectiveStart && effectiveEnd) {
                              const startIdx = weekdays.findIndex(d => d.toISOString().slice(0,10) === effectiveStart);
                              const endIdx = weekdays.findIndex(d => d.toISOString().slice(0,10) === effectiveEnd);
                              if (startIdx !== -1 && endIdx !== -1) {
                                hasPill = true;
                                const leftIdx = Math.min(startIdx, endIdx);
                                const rightIdx = Math.max(startIdx, endIdx);
                                pillLeft = leftIdx * columnWidth;
                                pillWidth = (rightIdx - leftIdx + 1) * columnWidth;
                              }
                            }

                            const contact = leads.find(l => l.id === row.contactId);
                            const contactName = contact?.name || "";
                            const initials = contactName ? contactName.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase() : "";

                            return (
                              <div key={row.id} className="h-11 relative shrink-0 z-10 flex items-center bg-transparent">
                                {hasPill ? (
                                  <div 
                                    className="absolute h-full flex items-center transition-all duration-300"
                                    style={{
                                      left: pillLeft,
                                      width: `calc(100% - ${pillLeft}px)`
                                    }}
                                  >
                                    {/* Green Pill bar */}
                                    <div 
                                      className="h-6 rounded-lg bg-emerald-500/20 border border-emerald-500/40 shrink-0 select-none cursor-pointer flex items-center justify-center hover:bg-emerald-500/30 transition-colors"
                                      style={{ width: pillWidth }}
                                      onClick={() => openGanttEdit(row)}
                                      title={`${formatDateLocalized(row.startDate || row.endDate, userLanguage)} to ${formatDateLocalized(row.endDate || row.startDate, userLanguage)}`}
                                    />
                                    
                                    {/* Assignee initials badge */}
                                    {initials && (
                                      <div 
                                        className={`h-5.5 w-5.5 rounded-full shrink-0 flex items-center justify-center type-overline text-white ml-2 shadow-sm ${
                                          row.progress === 100 ? "bg-blue-500" : "bg-orange-500"
                                        }`}
                                        title={contactName}
                                      >
                                        {initials}
                                      </div>
                                    )}

                                    {/* Task name display next to badge */}
                                    <span 
                                      className="ml-2 text-caption font-bold text-slate-700 truncate cursor-pointer hover:underline max-w-75"
                                      onClick={() => openGanttEdit(row)}
                                    >
                                      {row.title}
                                    </span>
                                  </div>
                                ) : (
                                  // If no dates set, show yellow dot and name on the left of timeline
                                  <div className="absolute h-full flex items-center left-3">
                                    <div className="h-2 w-2 rounded-full bg-amber-400 shrink-0 animate-pulse" />
                                    {initials && (
                                      <div className="h-5 w-5 rounded-full bg-slate-500 shrink-0 flex items-center justify-center text-micro font-bold text-white ml-2 shadow-sm">
                                        {initials}
                                      </div>
                                    )}
                                    <span 
                                      className="ml-2 text-caption font-bold text-slate-400 italic cursor-pointer hover:underline truncate max-w-62.5"
                                      onClick={() => openGanttEdit(row)}
                                    >
                                      {row.title} ({t("no dates", "bez termínu", "nincs határidő")})
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                    </div>

                  </div>
                </div>

              </div>
            );
          })()}

          {/* GANTT EDIT MODAL */}
          {selectedGanttEdit && (
            <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 animate-fade-in">
              <div className="bg-white rounded-lg p-6 w-full max-w-md shadow-lg border border-gray-200 text-left space-y-4">
                <div className="flex items-center justify-between border-b border-gray-200 pb-3">
                  <h4 className="font-heading font-semibold text-body text-gray-900">
                    {t("Edit Task Details", "Upraviť podrobnosti úlohy", "Feladat részleteinek szerkesztése")}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setSelectedGanttEdit(null)}
                    className="p-1 hover:bg-gray-100 rounded-md text-gray-400 hover:text-gray-600 transition-all cursor-pointer"
                  >
                    <Icons.X className="h-4.5 w-4.5" />
                  </button>
                </div>

                <div className="space-y-3.5 text-ui font-medium text-gray-700">
                  <div>
                    <label className="block type-overline text-gray-500 mb-1">{t("Task Title", "Názov úlohy", "Feladat címe")}</label>
                    <input
                      type="text"
                      value={selectedGanttEdit.title}
                      onChange={e => {
                        const val = e.target.value;
                        setSelectedGanttEdit(prev => prev ? { ...prev, title: val } : null);
                        setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, title: val } : r));
                      }}
                      className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white font-semibold text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                    />
                  </div>

                  <div>
                    <label className="block type-overline text-gray-500 mb-1">{t("Assignee Contact", "Kontakt", "Kapcsolat")}</label>
                    <ClientSelect
                      leads={leads}
                      value={selectedGanttEdit.contactId}
                      onChange={v => {
                        setSelectedGanttEdit(prev => prev ? { ...prev, contactId: v } : null);
                        setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, contactId: v } : r));
                      }}
                      placeholder={t("Select Contact...", "Vybrať kontakt...", "Kapcsolat választása...")}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block type-overline text-gray-500 mb-1">{t("Start Date", "Začiatok", "Kezdet")}</label>
                      <input
                        type="date"
                        value={selectedGanttEdit.startDate || ""}
                        onChange={e => {
                          const val = e.target.value;
                          setSelectedGanttEdit(prev => prev ? { ...prev, startDate: val || undefined } : null);
                          setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, startDate: val || undefined } : r));
                        }}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block type-overline text-gray-500 mb-1">{t("End Date", "Koniec", "Vége")}</label>
                      <input
                        type="date"
                        value={selectedGanttEdit.endDate || ""}
                        onChange={e => {
                          const val = e.target.value;
                          setSelectedGanttEdit(prev => prev ? { ...prev, endDate: val || undefined } : null);
                          setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, endDate: val || undefined } : r));
                        }}
                        className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block type-overline text-gray-500 mb-1.5">{t("Progress", "Postup", "Haladás")} ({selectedGanttEdit.progress}%)</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={selectedGanttEdit.progress}
                        onChange={e => {
                          const val = parseInt(e.target.value);
                          setSelectedGanttEdit(prev => prev ? { ...prev, progress: val } : null);
                          setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, progress: val } : r));
                        }}
                        className="flex-1 accent-entity-solid"
                      />
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedGanttEdit(prev => prev ? { ...prev, progress: 0 } : null);
                            setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, progress: 0 } : r));
                          }}
                          className="px-2 py-1 rounded-md bg-gray-100 hover:bg-gray-200 text-micro cursor-pointer"
                        >
                          0%
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedGanttEdit(prev => prev ? { ...prev, progress: 100 } : null);
                            setGantt(prev => prev.map(r => r.id === selectedGanttEdit.id ? { ...r, progress: 100 } : r));
                          }}
                          className="px-2 py-1 rounded-md bg-entity-subtle hover:bg-entity-muted text-entity-text text-micro cursor-pointer"
                        >
                          100%
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-3">
                  <button
                    type="button"
                    onClick={() => setSelectedGanttEdit(null)}
                    className="px-4 py-2 bg-entity-solid hover:bg-entity-solid-hover text-white font-semibold rounded-md text-ui shadow-xs transition-colors cursor-pointer"
                  >
                    {t("Close", "Zatvoriť", "Bezárás")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {(isSidebar || activeRightTab === "notes") && !isNew && wrapSection("notes", <Icons.NotebookPen className="h-4 w-4 text-yellow-600" />, t("Notes", "Poznámky", "Jegyzetek"), null,
            <ProjectNotesSection projectId={project.id} language={userLanguage} author={currentUser?.name} users={users} canEdit={canEdit} canDelete={canDelete} store={projectNotes} />)}

          {/* TAB CONTENT: Files — the type's default files, then this project's own */}
          {(isSidebar || activeRightTab === "files") && wrapSection(
            "files",
            <Paperclip className="h-4 w-4 text-amber-600" />,
            t("Files", "Súbory", "Fájlok"),
            missingFileCount > 0 ? (
              <span className="px-2 py-0.5 rounded-full text-micro font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                {missingFileCount}
              </span>
            ) : undefined,
            <div className={`flex-1 ${isSidebar ? "space-y-5" : "ws-lg:overflow-y-auto space-y-5 scrollbar-thin ws-lg:pr-1"} animate-in fade-in duration-150 text-left`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col min-w-0">
                  <span className="font-heading font-bold text-body text-slate-800 flex items-center gap-1.5">
                    <Paperclip className="h-4 w-4 text-slate-400" />
                    {t("Files", "Súbory", "Fájlok")}
                  </span>
                  <span className="text-caption font-medium text-slate-400 mt-0.5">
                    {t(
                      "Default files come from the project type. Custom files belong to this project only.",
                      "Predvolené súbory určuje typ projektu. Vlastné súbory patria len tomuto projektu.",
                      "Az alapértelmezett fájlokat a projekt típus adja. Az egyedi fájlok csak ehhez a projekthez tartoznak.",
                    )}
                  </span>
                </div>
                {fileSlots.length > 0 && (
                  missingFileCount > 0 ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-rose-200 bg-rose-50 type-overline text-rose-700 whitespace-nowrap">
                      <CircleAlert className="h-3.5 w-3.5" />
                      {missingFilesLabel(missingFileCount)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-200 bg-emerald-50 type-overline text-emerald-700 whitespace-nowrap">
                      <CircleCheck className="h-3.5 w-3.5" />
                      {t("All files uploaded", "Všetky súbory nahrané", "Minden fájl feltöltve")}
                    </span>
                  )
                )}
              </div>

              {/* Default files */}
              <div className="space-y-2">
                <span className="block type-overline text-slate-400">
                  {t("Default files", "Predvolené súbory", "Alapértelmezett fájlok")}
                </span>
                {fileSlots.some(s => !s.custom) ? (
                  fileSlots.filter(s => !s.custom).map(renderFileSlot)
                ) : (
                  <p className="p-3 border-2 border-dashed border-slate-200 rounded-2xl text-center text-slate-400 text-ui font-semibold">
                    {t("This project type has no default files.", "Tento typ projektu nemá predvolené súbory.", "Ennek a projekt típusnak nincsenek alapértelmezett fájljai.")}
                  </p>
                )}
              </div>

              {/* Custom files — this project only */}
              <div className="space-y-2">
                <span className="block type-overline text-slate-400">
                  {t("Custom files", "Vlastné súbory", "Egyedi fájlok")}
                </span>
                {fileSlots.some(s => s.custom) ? (
                  fileSlots.filter(s => s.custom).map(renderFileSlot)
                ) : (
                  <p className="text-caption font-semibold text-slate-400">
                    {t("No custom files on this project.", "Tento projekt nemá vlastné súbory.", "Ennek a projektnek nincsenek egyedi fájljai.")}
                  </p>
                )}

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 bg-gray-50 p-3 rounded-lg border border-gray-200">
                    <input
                      value={newCustomFileName}
                      onChange={e => setNewCustomFileName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomFileField();
                        }
                      }}
                      placeholder={t("e.g. Building permit", "napr. Stavebné povolenie", "pl. Építési engedély")}
                      className="flex-1 min-w-[8rem] px-3 py-2 rounded-md border border-gray-300 text-ui font-medium bg-white text-gray-900 transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity-solid"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomFileField}
                      disabled={!canAddCustomFile}
                      title={newCustomFileTaken ? t("A file with this name already exists.", "Súbor s týmto názvom už existuje.", "Ilyen nevű fájl már lézik.") : undefined}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white font-semibold text-ui shadow-xs transition-all duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <Plus className="h-4 w-4" />
                      <span>{t("Add custom file", "Pridať vlastný súbor", "Egyedi fájl hozzáadása")}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB CONTENT: Finances & Revenue Analysis (CRITICAL REQUIREMENT #5, #6, #7) */}
          {(isSidebar || activeRightTab === "finances") && wrapSection(
            "finances",
            <Coins className="h-4 w-4 text-emerald-600" />,
            t("Finances", "Financie", "Pénzügyek"),
            <span className={`px-2 py-0.5 rounded-full text-micro font-semibold tabular-nums ${revenueAnalysis.realProfit >= 0 ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-rose-50 text-rose-700 border border-rose-200"}`}>
              {labourHidden ? "—" : money(revenueAnalysis.realProfit)}
            </span>,
            <div className={`flex-1 ${isSidebar ? "space-y-6" : "ws-lg:overflow-y-auto space-y-6 scrollbar-thin ws-lg:pr-1"} animate-in fade-in duration-150 text-left`}>
              {/* 0. Top Row: Project Value & Invoicable + Project Cost Budget */}
              <div className="grid grid-cols-1 ws-md:grid-cols-2 gap-4">
                {/* 0A. PROJECT VALUE & INVOICABLE */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                      <Receipt className="h-4 w-4 text-blue-600 shrink-0" />
                      <span className="text-ui font-bold text-slate-900">
                        {t("Project Value & Invoicable", "Hodnota projektu a fakturácia", "Projekt értéke és számlázható")}
                      </span>
                      {billing.value > 0 && contractValueDraft === null && (
                        <>
                          <span className="text-body font-bold text-slate-900">{money(billing.value)}</span>
                          {projectValueInfo.inheritedFromLead && (
                            <span
                              data-testid="project-value-inherited-badge"
                              title={t(
                                "Inherited from the linked lead. Click Edit Value to set a project-specific amount.",
                                "Zdedené z prepojeného leadu. Kliknutím na Upraviť hodnotu nastavíte sumu pre tento projekt.",
                                "A kapcsolódó leadből örökölve. Kattintson az Érték módosítása gombra egyedi projektérték megadásához.",
                              )}
                              className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-micro font-semibold text-amber-700 whitespace-nowrap"
                            >
                              {t("From lead", "Z leadu", "Leadből")}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {canEdit && (contractValueDraft === null ? (
                      <button
                        type="button"
                        onClick={() => { setRemainingEditor(null); setContractValueDraft(billing.value > 0 ? String(billing.value) : ""); }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition-all active:scale-95 whitespace-nowrap"
                      >
                        {billing.value > 0 ? <Edit3 className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        {billing.value > 0
                          ? t("Edit Value", "Upraviť hodnotu", "Érték módosítása")
                          : t("Set Value", "Nastaviť hodnotu", "Érték megadása")}
                      </button>
                    ) : (
                      <form onSubmit={handleSaveContractValue} className="flex items-center gap-1.5">
                        <input
                          autoFocus
                          type="number"
                          min="0"
                          step="0.01"
                          value={contractValueDraft}
                          onChange={(e) => setContractValueDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") setContractValueDraft(null); }}
                          placeholder="0.00"
                          aria-label={t("Project Value", "Hodnota projektu", "Projekt értéke")}
                          className="w-28 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-ui font-bold focus:outline-none focus:border-blue-500 transition-colors"
                        />
                        <span className="text-caption font-bold text-slate-500">{currencyCode || defaultCurrency}</span>
                        <button
                          type="submit"
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition-all active:scale-95"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t("Save", "Uložiť", "Mentés")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setContractValueDraft(null)}
                          className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer transition-colors"
                          aria-label={t("Cancel", "Zrušiť", "Mégse")}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </form>
                    ))}
                  </div>

                  {billing.value <= 0 ? (
                    <p className="text-caption text-slate-500">
                      {t(
                        "No project value set yet. Set one to track the total billable amount and remaining balance to invoice.",
                        "Hodnota projektu zatiaľ nie je nastavená. Nastavte ju pre sledovanie celkovej fakturovateľnej sumy a zostávajúcej čiastky.",
                        "Még nincs megadva a projekt értéke. Adja meg a teljes számlázható összeg és a hátralévő keret követéséhez.",
                      )}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative flex w-full h-2 bg-slate-200/70 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-500 ${billing.overInvoiced > 0 ? "bg-amber-500" : "bg-emerald-500"}`}
                          style={{ width: `${Math.min(100, (billing.received / billing.value) * 100)}%` }}
                        />
                        <div
                          className={`h-full transition-all duration-500 ${billing.overInvoiced > 0 ? "bg-amber-400" : "bg-blue-500"}`}
                          style={{ width: `${Math.max(0, Math.min(100 - Math.min(100, (billing.received / billing.value) * 100), (billing.invoicedOpen / billing.value) * 100))}%` }}
                        />
                      </div>
                      <div className="text-caption text-slate-500">
                        {t("Received", "Prijaté", "Beérkezett")} <strong className="text-emerald-700">{money(billing.received)}</strong>
                        {" · "}
                        {t("Invoiced, unpaid", "Vyfakturované, neuhradené", "Számlázva, fizetetlen")} <strong className="text-blue-700">{money(billing.invoicedOpen)}</strong>
                        {" · "}
                        {t("Not invoiced yet", "Zatiaľ nevyfakturované", "Még nem számlázott")} <strong className="text-slate-700">{money(billing.notInvoiced)}</strong>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                        <span className={`text-ui font-bold ${billing.overInvoiced > 0 ? "text-amber-600" : billing.stillToBePaid > 0 ? "text-blue-700" : "text-emerald-700"}`}>
                          {billing.stillToBePaid > 0
                            ? `${t("Still to be paid to us:", "Ešte nám zostáva uhradiť:", "Még fizetendő nekünk:")} ${money(billing.stillToBePaid)}`
                            : billing.overInvoiced > 0
                              ? `${t("Invoiced exceeds value by", "Vyfakturované presahuje o", "Túlszámlázva:")} ${money(billing.overInvoiced)}`
                              : t("Fully paid", "Plne uhradené", "Teljesen kifizetve")}
                        </span>
                        {canEditRemaining && remainingEditor === null && (
                          <button
                            type="button"
                            onClick={() => openRemainingEditor()}
                            className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            {t("Edit remaining", "Upraviť zostávajúce", "Hátralék módosítása")}
                          </button>
                        )}
                      </div>
                      {billing.overInvoiced > 0 && billing.stillToBePaid > 0 && (
                        <p className="text-caption font-bold text-amber-600">
                          {`${t("Invoiced exceeds value by", "Vyfakturované presahuje o", "Túlszámlázva:")} ${money(billing.overInvoiced)}`}
                        </p>
                      )}

                      {remainingEditor !== null && (
                        <form
                          onSubmit={handleSaveRemaining}
                          onKeyDown={(e) => { if (e.key === "Escape") setRemainingEditor(null); }}
                          className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden text-caption font-bold">
                              <button
                                type="button"
                                disabled={!canRecordPayment}
                                onClick={() => setRemainingEditor({ ...remainingEditor, mode: "payment" })}
                                className={`px-3 py-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${remainingEditor.mode === "payment" ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                              >
                                {t("Payment received", "Prijatá platba", "Beérkezett befizetés")}
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => setRemainingEditor({ ...remainingEditor, mode: "price" })}
                                className={`px-3 py-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${remainingEditor.mode === "price" ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                              >
                                {t("Price changed", "Zmena ceny", "Ár változott")}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setRemainingEditor(null)}
                              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer transition-colors"
                              aria-label={t("Cancel", "Zrušiť", "Mégse")}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="flex flex-wrap items-end gap-3">
                            <label className="space-y-1">
                              <span className="block text-caption font-semibold text-slate-500">{t("Still to be paid to us", "Ešte nám zostáva uhradiť", "Még fizetendő nekünk")}</span>
                              <span className="flex items-center gap-1.5">
                                <input
                                  autoFocus
                                  type="text"
                                  inputMode="decimal"
                                  value={remainingEditor.amount}
                                  onChange={(e) => setRemainingEditor({ ...remainingEditor, amount: e.target.value })}
                                  placeholder="0.00"
                                  aria-label={t("Still to be paid to us", "Ešte nám zostáva uhradiť", "Még fizetendő nekünk")}
                                  className="w-32 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-ui font-bold focus:outline-none focus:border-blue-500 transition-colors"
                                />
                                <span className="text-caption font-bold text-slate-500">{currencyCode || defaultCurrency}</span>
                              </span>
                            </label>
                            {remainingEditor.mode === "payment" && (
                              <label className="space-y-1">
                                <span className="block text-caption font-semibold text-slate-500">{t("Payment date", "Dátum platby", "Befizetés dátuma")}</span>
                                <input
                                  type="date"
                                  value={remainingEditor.date}
                                  max={todayLocal()}
                                  onChange={(e) => setRemainingEditor({ ...remainingEditor, date: e.target.value })}
                                  aria-label={t("Payment date", "Dátum platby", "Befizetés dátuma")}
                                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-ui font-bold focus:outline-none focus:border-blue-500 transition-colors"
                                />
                              </label>
                            )}
                          </div>
                          <p
                            data-testid="remaining-explanation"
                            className={`text-caption ${remainingPlan && !remainingPlan.ok ? "text-rose-600" : "text-slate-500"}`}
                          >
                            {!remainingPlan || remainingPlan.kind === "invalid"
                              ? t("Enter an amount of 0 or more.", "Zadajte sumu 0 alebo viac.", "Adjon meg 0 vagy nagyobb összeget.")
                              : remainingPlan.kind === "belowOpen"
                                ? t(
                                    `${money(billing.invoicedOpen)} is already invoiced and unpaid. Mark those invoices paid, or cancel them, in the invoice table below.`,
                                    `${money(billing.invoicedOpen)} je už vyfakturované a neuhradené. Označte tieto faktúry ako uhradené alebo ich zrušte v tabuľke faktúr nižšie.`,
                                    `${money(billing.invoicedOpen)} már ki van számlázva és nincs kifizetve. Jelölje a számlákat kifizetettnek, vagy törölje őket az alábbi számlatáblában.`,
                                  )
                                : remainingPlan.kind === "notLower"
                                  ? t(
                                      "A payment can only lower the amount. To raise it, choose Price changed.",
                                      "Platba môže sumu iba znížiť. Na zvýšenie zvoľte Zmena ceny.",
                                      "A befizetés csak csökkentheti az összeget. Növeléshez válassza az Ár változott lehetőséget.",
                                    )
                                  : remainingPlan.kind === "tooMuch"
                                    ? t(
                                        "A separate payment can only cover the part that is not invoiced yet.",
                                        "Samostatná platba môže pokryť iba zatiaľ nevyfakturovanú časť.",
                                        "Külön befizetés csak a még nem számlázott részt fedezheti.",
                                      )
                                    : remainingPlan.kind === "payment"
                                      ? t(
                                          `A paid income of ${money(remainingPlan.payment)} will be added to Finance.`,
                                          `Do financií sa pridá uhradený príjem ${money(remainingPlan.payment)}.`,
                                          `${money(remainingPlan.payment)} összegű, kifizetett bevétel kerül a pénzügyekbe.`,
                                        )
                                      : t(
                                          `The project value changes from ${money(billing.value)} to ${money(remainingPlan.newValue)}. Finance is not affected.`,
                                          `Hodnota projektu sa zmení z ${money(billing.value)} na ${money(remainingPlan.newValue)}. Financie to neovplyvní.`,
                                          `A projekt értéke ${money(billing.value)}-ról ${money(remainingPlan.newValue)}-ra változik. A pénzügyeket ez nem érinti.`,
                                        )}
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              disabled={!remainingPlan?.ok || (remainingEditor.mode === "payment" ? !canRecordPayment : !canEdit)}
                              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition-all active:scale-95"
                            >
                              <Check className="h-3.5 w-3.5" />
                              {t("Save", "Uložiť", "Mentés")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemainingEditor(null)}
                              className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-xl text-ui font-bold cursor-pointer transition-colors"
                            >
                              {t("Cancel", "Zrušiť", "Mégse")}
                            </button>
                          </div>
                        </form>
                      )}

                      {canRecordPayment && billing.notInvoiced > 0 && remainingEditor === null && contractValueDraft === null && (
                        <button
                          type="button"
                          onClick={() => openRemainingEditor("payment", billing.invoicedOpen)}
                          className="mt-1 w-full px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-ui font-bold whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer shadow-sm transition-all active:scale-95"
                        >
                          <CircleCheck className="h-3.5 w-3.5" />
                          {billing.received + billing.invoicedOpen === 0
                            ? `${t("Mark whole value as paid", "Označiť celú hodnotu ako uhradenú", "Teljes érték kifizetettnek jelölése")} (${money(billing.notInvoiced)})`
                            : `${t("Mark the uninvoiced rest as paid", "Označiť nevyfakturovaný zvyšok ako uhradený", "A nem számlázott maradék kifizetettnek jelölése")} (${money(billing.notInvoiced)})`}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 0B. PROJECT BUDGET — the ceiling the direct costs are measured against */}
                <div className="p-4 rounded-lg bg-gray-50 border border-gray-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Wallet className="h-4 w-4 text-entity-text shrink-0" />
                      <span className="text-ui font-semibold text-gray-900">
                        {t("Project Budget", "Rozpočet projektu", "Projekt költségvetése")}
                      </span>
                      {budgetAnalysis && budgetDraft === null && (
                        <span className="text-body font-semibold text-gray-900">{money(budgetAnalysis.budget)}</span>
                      )}
                    </div>

                    {canEdit && (budgetDraft === null ? (
                      <button
                        type="button"
                        onClick={() => setBudgetDraft(budgetAnalysis ? String(budgetAnalysis.budget) : "")}
                        className="px-3 py-1.5 bg-entity-solid hover:bg-entity-solid-hover text-white rounded-md text-ui font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                      >
                        {budgetAnalysis ? <Edit3 className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        {budgetAnalysis
                          ? t("Edit Budget", "Upraviť rozpočet", "Költségvetés módosítása")
                          : t("Set Budget", "Nastaviť rozpočet", "Költségvetés megadása")}
                      </button>
                    ) : (
                      <form onSubmit={handleSaveBudget} className="flex items-center gap-1.5">
                        <input
                          autoFocus
                          type="number"
                          min="0"
                          step="0.01"
                          value={budgetDraft}
                          onChange={(e) => setBudgetDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") setBudgetDraft(null); }}
                          placeholder="0.00"
                          aria-label={t("Project Budget", "Rozpočet projektu", "Projekt költségvetése")}
                          className="w-28 px-3 py-1.5 rounded-md border border-gray-300 bg-white text-ui font-semibold focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring transition-colors"
                        />
                        <span className="text-caption font-semibold text-gray-500">{currencyCode || defaultCurrency}</span>
                        <button
                          type="submit"
                          className="px-3 py-1.5 bg-entity-solid hover:bg-entity-solid-hover text-white rounded-md text-ui font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t("Save", "Uložiť", "Mentés")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setBudgetDraft(null)}
                          className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer transition-colors"
                          aria-label={t("Cancel", "Zrušiť", "Mégse")}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </form>
                    ))}
                  </div>

                  {budgetAnalysis && labourHidden ? (
                    <LabourHiddenNote language={userLanguage} className="text-caption text-slate-500" />
                  ) : !budgetAnalysis ? (
                    <p className="text-caption text-slate-500">
                      {t(
                        "No budget set yet. Set one to see how the project's costs compare with it. (The \"Planned\" figures below are the sums of the planned amounts on invoices and expenses.)",
                        "Rozpočet zatiaľ nie je nastavený. Po nastavení uvidíte, ako sa k nemu majú náklady projektu. (Hodnoty „Plán“ nižšie sú súčty plánovaných súm na faktúrach a výdavkoch.)",
                        "Még nincs költségvetés megadva. Megadása után látható, hogyan viszonyulnak hozzá a projekt költségei. (Az alábbi „Terv” értékek a számlák és kiadások tervezett összegeinek összegei.)",
                      )}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="relative w-full h-2 bg-slate-200/70 rounded-full overflow-hidden">
                        <div
                          className={`absolute inset-y-0 left-0 rounded-full transition-all duration-500 ${budgetAnalysis.tone === "ok" ? "bg-emerald-200" : "bg-amber-200"}`}
                          style={{ width: `${Math.min(budgetAnalysis.plannedPct, 100)}%` }}
                        />
                        <div
                          className={`absolute inset-y-0 left-0 rounded-full transition-all duration-500 ${budgetAnalysis.tone === "over" ? "bg-rose-500" : budgetAnalysis.tone === "atRisk" ? "bg-amber-500" : "bg-emerald-500"}`}
                          style={{ width: `${Math.min(budgetAnalysis.spentPct, 100)}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-caption text-slate-500">
                        <span>
                          {t("Spent:", "Minuté:", "Elköltve:")} <strong className="text-slate-700">{money(budgetAnalysis.spent)}</strong> ({budgetAnalysis.spentPct.toFixed(0)}%)
                          {" · "}
                          {t("Planned costs:", "Plánované náklady:", "Tervezett költségek:")} <strong className="text-slate-700">{money(budgetAnalysis.planned)}</strong> ({budgetAnalysis.plannedPct.toFixed(0)}%)
                        </span>
                        <span className={`font-bold ${budgetAnalysis.tone === "over" ? "text-rose-600" : budgetAnalysis.tone === "atRisk" ? "text-amber-600" : "text-emerald-600"}`}>
                          {budgetAnalysis.remaining >= 0
                            ? `${t("Remaining:", "Zostáva:", "Hátralévő:")} ${money(budgetAnalysis.remaining)}`
                            : `${t("Over budget by", "Prekročené o", "Túllépés:")} ${money(-budgetAnalysis.remaining)}`}
                          {budgetAnalysis.tone === "atRisk" && ` · ${t("planned costs exceed the budget", "plánované náklady prekračujú rozpočet", "a tervezett költségek meghaladják a keretet")}`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 1. Project Revenue & Profitability Scorecard */}
              <div className="grid grid-cols-1 ws-sm:grid-cols-2 ws-lg:grid-cols-4 gap-3">
                {/* Revenue Card */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between type-overline text-slate-500">
                    <span>{t("Project Revenue", "Príjmy z projektu", "Projekt bevételek")}</span>
                    <TrendingUp className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="text-title font-bold text-slate-900 mt-1">
                    {money(revenueAnalysis.totalRealIncome)}
                  </div>
                  <div className="text-caption text-slate-500 mt-0.5">
                    {t("Planned:", "Plán:", "Terv:")} <strong>{money(revenueAnalysis.totalPlannedIncome)}</strong>
                  </div>
                </div>

                {/* Costs Card */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between type-overline text-slate-500">
                    <span>{t("Project Costs", "Priame náklady", "Közvetlen költségek")}</span>
                    <TrendingDown className="h-4 w-4 text-rose-500" />
                  </div>
                  <div className="text-title font-bold text-slate-900 mt-1">
                    {labourHidden ? "—" : money(revenueAnalysis.totalRealExpenses)}
                  </div>
                  <div className="text-caption text-slate-500 mt-0.5">
                    {t("Planned:", "Plán:", "Terv:")} <strong>{money(revenueAnalysis.totalPlannedExpenses)}</strong>
                    <ProjectTimeFinanceLines language={userLanguage} money={money} labourCost={revenueAnalysis.labourCost} labourHidden={labourHidden} unpricedSeconds={unpricedSeconds} billableValue={timeTracking.enabled ? timeTracking.totals.byProject[project?.id ?? ""]?.billableValue : null} billableComplete={timeTracking.totals.byProject[project?.id ?? ""]?.billableComplete} />
                  </div>
                </div>

                {/* Net Profit Card */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between type-overline text-slate-500">
                    <span>{t("Net Profit", "Čistý zisk", "Nettó nyereség")}</span>
                    <DollarSign className="h-4 w-4 text-indigo-500" />
                  </div>
                  <div className={`text-title font-bold mt-1 ${revenueAnalysis.realProfit >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {labourHidden ? "—" : money(revenueAnalysis.realProfit)}
                  </div>
                  <div className="text-caption text-slate-500 mt-0.5">
                    {t("Planned:", "Plán:", "Terv:")} <strong>{money(revenueAnalysis.plannedProfit)}</strong>
                  </div>
                </div>

                {/* Profit Margin Card */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between type-overline text-slate-500">
                    <span>{t("Profit Margin", "Zisková marža", "Haszonkulcs")}</span>
                    <Coins className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className={`text-title font-bold mt-1 ${revenueAnalysis.realMarginPct >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {labourHidden ? "—" : `${revenueAnalysis.realMarginPct.toFixed(1)}%`}
                  </div>
                  <div className="text-caption text-slate-500 mt-0.5">
                    {t("Planned:", "Plán:", "Terv:")} <strong>{revenueAnalysis.plannedMarginPct.toFixed(1)}%</strong>
                  </div>
                </div>
              </div>

              {/* 2. INVOICES SECTION */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-emerald-600" />
                    <span className="text-ui font-bold text-slate-900">
                      {t("Issued & Scheduled Invoices", "Faktúry a vystavené doklady", "Kimenő és tervezett számlák")} ({projectInvoices.length})
                    </span>
                  </div>
                  {canEditFinance && (
                    <button
                      type="button"
                      onClick={() => handleOpenProjectFinModal("income")}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("Issue / Plan Invoice", "Vystaviť / naplánovať faktúru", "Új számla kiállítása")}
                    </button>
                  )}
                </div>

                {projectInvoices.length === 0 ? (
                  <div className="py-6 text-center text-ui text-slate-400 font-medium">
                    {t("No invoices issued for this project yet.", "K tomuto projektu zatiaľ neboli vystavené žiadne faktúry.", "Még nincsenek számlák rögzítve ehhez a projekthez.")}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-ui">
                      <thead className="bg-slate-50 text-slate-400 border-b border-slate-200">
                        <tr>
                          <th className="bg-slate-50 py-2 px-3 font-semibold">{t("Date", "Dátum", "Dátum")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold">{t("Invoice # & Title", "Číslo FA a popis", "Számlaszám és tétel")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Planned (€)", "Plánované (€)", "Tervezett (€)")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Real (€)", "Uhradené (€)", "Fizetett (€)")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-center">{t("Status", "Stav", "Állapot")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 font-semibold text-slate-700">
                        {projectInvoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-white/80">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div>{formatDateLocalized(inv.issueDate, userLanguage)}</div>
                              {inv.dueDate && <div className="text-micro text-slate-400">{t("Due:", "Splatné:", "Esedékes:")} {formatDateLocalized(inv.dueDate, userLanguage)}</div>}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{inv.title}</div>
                              {inv.invoiceNumber && <span className="text-micro font-mono text-slate-500">#{inv.invoiceNumber}</span>}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-normal ${inv.status === "cancelled" ? "line-through text-slate-400" : "text-slate-500"}`}>{money(inv.amountPlanned)}</td>
                            <td className={`py-2.5 px-3 text-right font-bold ${inv.status === "cancelled" ? "line-through text-slate-400" : "text-emerald-600"}`}>{money(inv.amountReal)}</td>
                            <td className="py-2.5 px-3 text-center">
                              <span className={`inline-flex px-2 py-0.5 rounded-full border text-micro font-bold ${statusBadgeClass(inv.status)}`}>
                                {statusLabel(inv.status)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1">
                                {canEditFinance && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenProjectFinModal("income", inv)}
                                    disabled={inv.isRecurring}
                                    title={inv.isRecurring ? t("This is a recurring rule — edit it from Financial Management → Recurring.", "Toto je opakovaná platba — upravte ju v Finančnom prehľade → Opakované platby.", "Ez egy ismétlődő szabály — szerkessze a Pénzügyek → Ismétlődők nézetben.") : undefined}
                                    className="p-1 text-slate-400 hover:text-indigo-600 rounded disabled:opacity-40 disabled:hover:text-slate-400 disabled:cursor-not-allowed"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {canDeleteFinance && (
                                  <HoldToConfirmButton
                                      tone="danger"
                                      lang={userLanguage}
                                      what={inv.title}
                                      onConfirm={() => handleDeleteProjectFinancial(inv.id)}
                                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </HoldToConfirmButton>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 3. EXPENSES SECTION */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingDown className="h-4 w-4 text-rose-600" />
                    <span className="text-ui font-bold text-slate-900">
                      {t("Direct Project Costs & Materials", "Priame náklady a materiál projektu", "Közvetlen projektköltségek és anyagok")} ({projectExpenses.length + visibleCostItems.filter((i) => !i.excluded).length})
                    </span>
                  </div>
                  {canEditFinance && (
                    <button
                      type="button"
                      onClick={() => handleOpenProjectFinModal("expense")}
                      className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-ui font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("Add Project Expense", "Pridať výdavok k projektu", "Új kiadás rögzítése")}
                    </button>
                  )}
                </div>

                {projectExpenses.length === 0 && visibleCostItems.length === 0 ? (
                  <div className="py-6 text-center text-ui text-slate-400 font-medium">
                    {t("No expenses logged for this project yet.", "K tomuto projektu zatiaľ neboli zaevidované žiadne výdavky.", "Még nincsenek kiadások rögzítve.")}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-ui">
                      <thead className="bg-slate-50 text-slate-400 border-b border-slate-200">
                        <tr>
                          <th className="bg-slate-50 py-2 px-3 font-semibold">{t("Date", "Dátum", "Dátum")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold">{t("Expense Title & Category", "Názov a kategória", "Megnevezés és kategória")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Planned (€)", "Plánované (€)", "Tervezett (€)")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Real (€)", "Zaplatené (€)", "Kifizetett (€)")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-center">{t("Status", "Stav", "Állapot")}</th>
                          <th className="bg-slate-50 py-2 px-3 font-semibold text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 font-semibold text-slate-700">
                        {projectExpenses.map((exp) => (
                          <tr key={exp.id} className="hover:bg-white/80">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {formatDateLocalized(exp.issueDate, userLanguage)}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{exp.title}</div>
                              {exp.categoryPath && <span className="text-micro text-slate-400">{exp.categoryPath}</span>}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-normal ${exp.status === "cancelled" ? "line-through text-slate-400" : "text-slate-500"}`}>{money(exp.amountPlanned)}</td>
                            <td className={`py-2.5 px-3 text-right font-bold ${exp.status === "cancelled" ? "line-through text-slate-400" : "text-rose-600"}`}>{money(exp.amountReal)}</td>
                            <td className="py-2.5 px-3 text-center">
                              <span className={`inline-flex px-2 py-0.5 rounded-full border text-micro font-bold ${statusBadgeClass(exp.status)}`}>
                                {statusLabel(exp.status)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1">
                                {canEditFinance && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenProjectFinModal("expense", exp)}
                                    disabled={exp.isRecurring}
                                    title={exp.isRecurring ? t("This is a recurring rule — edit it from Financial Management → Recurring.", "Toto je opakovaná platba — upravte ju v Finančnom prehľade → Opakované platby.", "Ez egy ismétlődő szabály — szerkessze a Pénzügyek → Ismétlődők nézetben.") : undefined}
                                    className="p-1 text-slate-400 hover:text-indigo-600 rounded disabled:opacity-40 disabled:hover:text-slate-400 disabled:cursor-not-allowed"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {canDeleteFinance && (
                                  <HoldToConfirmButton
                                      tone="danger"
                                      lang={userLanguage}
                                      what={exp.title}
                                      onConfirm={() => handleDeleteProjectFinancial(exp.id)}
                                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </HoldToConfirmButton>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                        <ProjectTimeCostRows
                          items={visibleCostItems}
                          language={userLanguage}
                          money={money}
                          canToggle={canEditFinance && timeTracking.viewer.canCosts}
                          onToggle={(item) => void handleToggleLabourExclusion(item)}
                        />
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 4. Cost Structure Breakdown by Category */}
              {revenueAnalysis.expensesByCategory.length > 0 && (
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2 text-ui font-bold text-slate-700">
                    <PieChart className="h-4 w-4 text-indigo-600" />
                    <span>{t("Project Cost Breakdown by Category", "Štruktúra nákladov projektu podľa kategórií", "Költségstruktúra kategóriák szerint")}</span>
                  </div>
                  <div className="space-y-2">
                    {revenueAnalysis.expensesByCategory.map((cat, idx) => {
                      const pct = revenueAnalysis.totalRealExpenses > 0 ? (cat.real / revenueAnalysis.totalRealExpenses) * 100 : 0;
                      return (
                        <div key={idx} className="p-2 bg-white rounded-xl border border-slate-100">
                          <div className="flex items-center justify-between text-ui mb-1">
                            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                              {cat.name}
                            </span>
                            <span className="font-bold text-slate-900">
                              {money(cat.real)} <span className="text-micro text-slate-400">({pct.toFixed(0)}%)</span>
                            </span>
                          </div>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all" style={{ backgroundColor: cat.color, width: `${Math.min(pct, 100)}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PROJECT FINANCIAL MODAL */}
          {isFinModalOpen && (
            <ProjectFinancialModal
              finEditingRecord={finEditingRecord}
              finFormType={finFormType}
              finFormTitle={finFormTitle}
              setFinFormTitle={setFinFormTitle}
              finFormInvoiceNumber={finFormInvoiceNumber}
              setFinFormInvoiceNumber={setFinFormInvoiceNumber}
              finFormAmountPlanned={finFormAmountPlanned}
              setFinFormAmountPlanned={setFinFormAmountPlanned}
              finFormAmountReal={finFormAmountReal}
              setFinFormAmountReal={setFinFormAmountReal}
              finFormCategoryId={finFormCategoryId}
              setFinFormCategoryId={setFinFormCategoryId}
              finFormStatus={finFormStatus}
              setFinFormStatus={setFinFormStatus}
              finFormIssueDate={finFormIssueDate}
              setFinFormIssueDate={setFinFormIssueDate}
              finFormDueDate={finFormDueDate}
              setFinFormDueDate={setFinFormDueDate}
              finFormPaidDate={finFormPaidDate}
              setFinFormPaidDate={setFinFormPaidDate}
              financialCategories={financialCategories}
              onClose={() => setIsFinModalOpen(false)}
              onSubmit={handleSaveProjectFinancial}
              t={t}
            />
          )}

        </div>

      </div>

    </div>
  );

  if (isSidebar) {
    return createPortal(
      <div className="fixed inset-0 z-[100000] flex justify-end overflow-hidden" role="dialog" aria-modal="true">
        {/* Backdrop */}
        <div
          onClick={requestClose}
          className={`fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity duration-200 ${
            isClosing ? "opacity-0" : "opacity-100"
          }`}
        />
        {mainView}
      </div>,
      document.body
    );
  }

  return mainView;
};
