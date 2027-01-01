export interface ClientAddress {
  street: string;
  city: string;
  postalCode: string;
  country: string;
}

// Business-document event types. They behave like `offer` (a note plus one or
// more attached documents) but name the actual paperwork being filed against
// the lead.
export const DOCUMENT_EVENT_TYPES = [
  "order",            // OBJEDNÁVKA
  "advance_receipt", // DOKLAD O PRIJATOM PREDDAVKU
  "invoice",          // FAKTÚRA
  "delivery_note",    // DODACÍ LIST
] as const;

export type DocumentEventType = (typeof DOCUMENT_EVENT_TYPES)[number];

// Note: `TimelineEventType` is already taken by the project-type configuration
// entity further down, so the lead timeline's own discriminator is named
// LeadEventType.
export type LeadEventType =
  | "phone"
  | "email"
  | "note"
  | "offer"
  | "appointment"
  // Written automatically whenever the lead moves to another pipeline state.
  // The old → new pair lives in `content` as plain text (there is no column for
  // it), so it survives the sync round-trip like any other logged event and its
  // date/time stay editable afterwards.
  | "status_change"
  | "whatsapp"
  // The trace a note leaves ("Note added / edited / deleted" + a snippet). Notes themselves are their
  // own entity (see Note); this entry is read-only on the timeline. Built by utils/noteActivity.ts.
  | "note_activity"
  // Written when a proforma is issued from Invoicing. It is not a hand-loggable
  // document type, so it is not in DOCUMENT_EVENT_TYPES.
  | "proforma_invoice"
  // "Príloha": a general-purpose entry whose point is the files it carries (photos, a ZIP, a
  // signed scan). Not business paperwork, so it is not in DOCUMENT_EVENT_TYPES and stays out
  // of the Business documents tab.
  | "attachment"
  // The trace a deleted file leaves ("Attachment deleted" + the file name), read-only. Built by
  // utils/timelineFiles.ts when a file is removed from an entry (documents registry, client Files
  // tab, MCP delete_file).
  | "attachment_deleted"
  | DocumentEventType;

/** The kinds of record a note can be attached to. A new module adds its kind here and in api/notes.php. */
export type NoteEntityType = "lead" | "project";

/** A free-text note on one record: its own entity, managed only from the record's Notes tab. */
export interface Note {
  id: string;
  entityType: NoteEntityType;
  entityId: string;
  /** The note's plain text, always. */
  content: string;
  /** The same note as rich editor blocks (JSON `EditorBlock[]`) when it was written in the rich editor. */
  blocks?: string | null;
  /** The user who wrote it; null for a note migrated from an entry nobody signed. */
  author: string | null;
  /** Voice recording of a note written in a timeline log form. */
  audioFile: string | null;
  /** Local wall-clock "YYYY-MM-DD HH:MM:SS", like timeline timestamps. */
  createdAt: string;
  updatedAt: string;
}

// One file attached to a timeline event. Events can carry several (e.g. a batch
// of advance invoices logged in one go).
export interface TimelineAttachment {
  name: string;
  size?: string; // human readable, e.g. "1.5 MB"
  path?: string; // server-returned path, e.g. "/uploads/ev-123_doc.pdf"
}

export interface TimelineEvent {
  id: string;
  type: LeadEventType;
  timestamp: string; // YYYY-MM-DD HH:MM
  title: string;
  content: string;
  amount?: number; // for offers
  extraTime?: string; // for appointments
  fileName?: string; // name of attached file — first attachment (legacy single-file field)
  fileSize?: string; // size of attached file e.g. "1.5 MB"
  fileType?: "offer" | "contract" | "invoice";
  filePath?: string; // server-returned path to the attached file, e.g. "/uploads/ev-123_doc.pdf"
  // Every attached document. The fileName/fileSize/filePath trio above mirrors
  // the first entry so events written before this existed still render.
  attachments?: TimelineAttachment[];
  isOutgoing?: boolean;
  // Mail entries only: the mailbox the message was read from (a label such as "Info"),
  // whose personal mailbox that is (the login e-mail; absent for a company mailbox),
  // and whether the background job stored a readable body (read on demand through
  // mail_broker.php?action=get_filed_mail, never carried by the sync).
  mailAccount?: string;
  mailOwner?: string;
  hasStoredBody?: boolean;
  audioFile?: string; // path to audio recording file
  transcription?: string; // RAG or speech-to-text transcript
  // Who produced this entry — the user who logged the note, sent the mail or
  // moved the lead to another state. Optional on purpose: entries nobody in the
  // CRM triggered (incoming mail, imported paperwork) and every event written
  // before this field existed simply have no author and render without a name.
  author?: string;
  // Mail entries only: removed from the lead timeline by the user. The row is
  // kept so the mailbox importer does not file the message again.
  hidden?: boolean;
  externalUrl?: string; // deep link into the external system (e.g. /c/xyz?m=abc)
  // Never stored: name of the client this message belongs to, set while a lead without
  // its own e-mail shows its client's mail (utils/leadMailSource.ts). Read-only there.
  inheritedFromClient?: string;
}

/**
 * Who a new lead is handed to when it arrives without an owner — leads captured
 * by the public webhook, created by a workflow, imported, or added in the app
 * without picking a project manager.
 *
 * The assignment itself is made server-side (sync.php / api/pipeline.php) so a
 * single rotation cursor is shared by every device and every entry point; the
 * client only edits these rules and shows the result.
 */
export type LeadAssignmentMode =
  | "off"        // nobody is auto-assigned — new leads stay unassigned
  | "selected"   // hand out to the chosen users, in the order they are listed
  | "all";       // hand out to every registered user

export interface LeadAssignmentSettings {
  mode: LeadAssignmentMode;
  /** Ordered pool for mode "selected"; ignored otherwise. Names, matching `Lead.owner`. */
  users: string[];
  /**
   * Kept so the stored blob stays a stable shape. Assignment always round-robins
   * through the pool — a pool of one person is simply that person every time.
   */
  rotate: boolean;
}

/**
 * Turns every incoming lead into a project automatically.
 *
 * Like {@link LeadAssignmentSettings}, the work is done server-side
 * (ccrm_auto_create_project_for_lead in api/auth.php) so it covers the ways a
 * lead can arrive without ever passing through this app — the public web-form
 * webhook and workflow create_lead/create_client actions — and so two devices
 * syncing the same new lead cannot produce two projects for it.
 */
export interface ProjectAutoCreateSettings {
  enabled: boolean;
  /**
   * The type a lead no category rule matched is given a project of — the lead
   * carries no interest category, or none of the ones it carries is mapped
   * below. "" leaves such a lead without a project.
   */
  projectTypeId: string;
  /**
   * Interest category name -> the project type a lead in that category gets.
   * A lead in several mapped categories gets one project per category.
   *
   * Keyed by name rather than by the permanent list id, because the name is the
   * identity everywhere else in the app (a lead stores category names, the
   * colour map is keyed by name); a rename carries the entry across with it.
   */
  categoryTypes: Record<string, string>;
  /** Put the lead's project manager on the new project as its manager. */
  assignOwner: boolean;
}

export interface ClientContact {
  id: string;
  companyClientId?: string | null;
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string;
  phone?: string;
  contactRole?: string | null;
  contactTags?: string[];
  notes?: string;
  archived?: boolean;
  createdAt?: string;
}

export interface Lead {
  id: string;
  name: string;             // Client name
  city: string;             // City
  clientType: "person" | "business" | "partner"; // Client type
  status: string;           // Lead state
  source: string;           // Lead source
  owner: string;            // Project manager
  assignedEmployees?: string[]; // People working on it besides the project manager (user names)
  division?: string | null; // Assigned business division (e.g. Head office, Branch Budapest)
  value: number;            // Lead value
  adjustment?: number;      // Client value adjustment (independent from deals/pipeline)
  createdAt: string;
  rating?: number;          // Star rating (1-5)
  
  // Extended Client Details
  phone?: string;
  email?: string;
  /** Separate free-text description shown below phone/email, on list hover, and in the optional 2-line column. */
  description?: string;
  address?: ClientAddress;
  
  // Corporate registries (when clientType is business or partner)
  companyId?: string;
  taxId?: string;
  vatId?: string;
  contactPerson?: string;
  /**
   * The contact person's first and last name as typed; `contactPerson` is composed from them (docs/NEWSLETTER.md C18).
   * For `clientType: "person"` they are the person's own name instead, and `contactPerson` is not composed (B1.7).
   */
  contactFirstName?: string;
  contactLastName?: string;
  website?: string;
  establishmentDate?: string;
  legalForm?: string;
  skNace?: string;
  organizationSize?: string;
  ownershipType?: string;
  dataSource?: string;
  dissolutionDate?: string;
  region?: string;
  district?: string;
  /** The price level this client buys on (Settings → Price levels); empty = the items' default sell price. */
  priceLevelId?: string | null;
  
  // Interactive Timeline Logs
  timeline?: TimelineEvent[];
  
  // VAT Validation Results Cache
  vatValidationResult?: {
    valid: boolean;
    name?: string;
    address?: string;
    checkedAt?: string;
    error?: string;
  } | null;
  
  // Lead Interested Categories
  categories?: string[];

  // Free-text description of what the client is interested in / the problem to
  // be solved. Captured on the "add new lead" form and editable afterwards.
  interestNote?: string;

  // Lead Referral (links to another Lead/Client ID)
  referralLeadId?: string;

  // The client record (a `client-*` row) this lead belongs to. Replaces matching
  // by name, which cannot tell two people of the same name apart. Absent on leads
  // that no client has been created for or linked to yet.
  clientId?: string | null;

  // True after someone removed the client link on purpose (lead page → client card →
  // Unlink). Turns off the same-name fallback for this lead; cleared by a new link.
  clientUnlinked?: boolean | null;

  // For Person clients (`clientType === "person"`): optional link to a Business/Partner
  // company client (`client-*`) where this person serves as a client-side contact (HR,
  // site manager, billing contact). Rented agency employees NEVER live in `leads`.
  companyClientId?: string | null;
  contactRole?: string | null;
  contactTags?: string[] | null;

  // Which channel first brought the visitor to the website (facebook,
  // instagram, google, direct, ...) and a free-text detail (medium, campaign,
  // referrer, landing page). Reported by the public web-form webhook and
  // shown read-only; the sync never writes it back.
  trafficOrigin?: string;
  trafficOriginDetail?: string;

  // Follow-up tracking — a map of completed follow-ups keyed by the lowercased
  // lead-state name, value = YYYY-MM-DD it was ticked. One checkbox is shown per
  // state flagged for follow-up in Settings (leadStateFollowUp).
  followUps?: Record<string, string>;

  // AI Summary & Verification Fingerprint
  aiSummary?: string;
  aiSummaryFingerprint?: string;
  financialSummary?: string;

  // Customer category (Clients → Categories): one node of the client category
  // tree, or null. A client profile spans every lead sharing its name, so the
  // client register writes it to all of them together.
  clientCategoryId?: string | null;

  // Archived from the client register: hidden from the client list until
  // restored. Like clientCategoryId, set on every lead of the profile.
  archived?: boolean;

  // Custom fields configured under Settings -> Leads -> Custom fields (`LEAD_ATTRIBUTES`).
  // Keyed by attribute id, mirroring `Project.data` (stored in `leads.custom_fields_json`).
  data?: Record<string, any>;

  // Whitelist of e-mail addresses (or @domain patterns) allowed to submit tickets
  // for this client. Empty or absent means any sender is accepted verbatim.
  ticketAllowedEmails?: string[];

  // "Leads without movement" (utils/quietLeads.ts). Both are server-owned: the sync
  // never writes them back, they change through api/lead_quiet.php.
  // First day the lead may show up as quiet again, "YYYY-MM-DD"; shared per lead.
  quietSnoozeUntil?: string | null;
  // The newest note (`notes` table) or task created/completed for the lead, which the
  // browser does not otherwise hold for every lead. Counts as movement.
  linkedActivity?: { at: string; kind: "note" | "task" } | null;
}

/**
 * A customer category — the finance category tree's shape (up to three levels,
 * a colour, a hand-set position among siblings) without the income/expense
 * split. Clients carry one through Lead.clientCategoryId.
 */
export interface ClientCategory {
  id: string;
  name: string;
  parentId?: string | null;
  level: 1 | 2 | 3;
  /** Position among the siblings under the same parent, lowest first. */
  sortOrder?: number;
  color?: string | null;
  icon?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * A price-offer category — the same tree as ClientCategory (up to three levels,
 * a colour, a hand-set position among siblings), kept as its own list so offers
 * are filed independently of the finance and customer trees. Offers carry one
 * through InvoiceOffer.categoryId.
 */
export interface OfferCategory {
  id: string;
  name: string;
  parentId?: string | null;
  level: 1 | 2 | 3;
  /** Position among the siblings under the same parent, lowest first. */
  sortOrder?: number;
  color?: string | null;
  icon?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface Appointment {
  id: string;
  clientName: string;
  email: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  duration: number; // minutes
  status: "pending" | "confirmed" | "cancelled";
  notes: string;
  synced: boolean;
}

export interface GeneratedDocument {
  id: string;
  title: string;
  type: "proposal" | "quote" | "contract";
  clientName: string;
  value: number;
  content: string;
  createdAt: string;
  status: "draft" | "sent" | "signed" | "expired";
}

export interface MarketingChannel {
  name: string;
  spend: number;
  revenue: number;
  leadsCount: number;
}

export interface ClickUpProjectList {
  id: string;
  name: string;
  folderName?: string | null;
  spaceName?: string | null;
}

export interface ClickUpTaskMeta {
  clickupId: string;
  listId: string;
  listName?: string;
  statusName?: string;
  statusColor?: string;
}

export interface TaskAcceptanceCriterion {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: "low" | "medium" | "high";
  startDate?: string; // YYYY-MM-DD
  deadline: string; // YYYY-MM-DD
  deadlineTime?: string; // HH:MM (overdue time)
  owner: string;    // Primary assignee's name, a label (empty when unassigned; kept for DB compatibility)
  /** users.id of the primary assignee; null when the stored name matches no single user. The server's identity, see `.agents/rules/identify-by-id.md`. */
  ownerId?: string | null;
  createdBy?: string; // Immutable creator's name, a label; absent on legacy tasks
  /** users.id of the creator; null/absent on legacy tasks or an unknown name. */
  createdById?: string | null;
  createdAt?: string; // timestamp or date when task was created
  assignedUsers: string[]; // names (current labels) of assigned team members
  /**
   * users.id of each assignee, index-aligned with `assignedUsers` (null for a name that matches
   * no single user, e.g. a deleted account). Sent by the server; who-may-do-what compares these
   * ids, not the names (taskSelectors.ts). Keep aligned when editing: utils/taskAssignees.ts.
   */
  assigneeIds?: (string | null)[];
  relatedLeadId?: string; // linked lead or client id (optional)
  /**
   * The project this task belongs to, if any. Such a task is an ordinary task —
   * it lives on the Tasks board like any other — and is also listed in the
   * project's own Tasks tab.
   */
  relatedProjectId?: string;
  /** The support ticket this task was created from or linked to, if any. */
  relatedTicketId?: string;
  /** The rented employee / agency candidate (`agency_workers.id`) this task belongs to, if any. */
  relatedAgencyWorkerId?: string | null;
  isLocking?: boolean; // if true, it blocks related lead from transitioning stages until done
  completedBy?: string; // name (label) of user who completed the task
  /** users.id of who completed the task; null/absent when unknown. */
  completedById?: string | null;
  completedAt?: string; // timestamp (YYYY-MM-DD HH:MM) when completed
  isAiGenerated?: boolean; // if true, task was generated by AI
  archived?: boolean; // if true, hidden from active calendar/global views regardless of status
  /**
   * "Remind me": user name → that user's reminders (a list of specs, or a legacy
   * single preset string). Sent by the server (api/task_reminders.php).
   */
  emailReminders?: Record<string, TaskReminderValue>;
  tags?: string[];
  /**
   * The task cannot be moved to a done state until `conclusion` is filled in.
   * Only offered while Settings → Tasks → "Offer 'Requires conclusion'" is on,
   * but a task that already carries the flag keeps it when the setting is
   * switched off again.
   */
  requiresConclusion?: boolean;
  /** How the task was finished — a short note or report, written when it is completed. */
  conclusion?: string;
  /**
   * Who stored `conclusion`: "ai" = through an AI assistant (MCP), absent = a person in the app.
   * Decided by the server (api/task_conclusion.php); read it through conclusionViaAi().
   */
  conclusionSource?: "ai" | null;
  /** Expected effort, in minutes. Compared with tracked time; null when unset. */
  estimateMinutes?: number | null;
  /** Task category: null / absent = none, "bug" = Bug. A string so more categories need no migration. */
  category?: string | null;
  /**
   * The deadline the task was first given. Kept by the server on every save (set when the task is
   * created, or pinned to the previous date at its first postponement); never sent by a client.
   */
  originalDeadline?: string | null;
  /** How many times the deadline was pushed to a later date. Kept by the server; read-only. */
  deadlineMoves?: number;
  /** Server-maintained timestamp of when the task first moved out of its initial unstarted status or completed. */
  firstStartedAt?: string | null;
  /** Server-maintained count of how many times this task was reopened from a done status. */
  reopenedCount?: number;
  /** Every reopening of a finished task, oldest first: `at` is a UTC ISO instant, `by` the user's name. Written by the server only; read-only. */
  reopens?: { at: string; by: string | null; byId?: string | null }[];
  /** Integration that pushed the task in over the machine API ("waai" or "clickup"); read-only, set by the server. */
  externalSource?: string | null;
  /** Path of the source chat or external task URL (`https://app.clickup.com/t/...`); read-only. */
  externalUrl?: string | null;
  /** The chat gave no deadline, so CCRM filled one in and nobody has moved it since; read-only. */
  dueInferred?: boolean;
  /** Parent Koperniq task id when synced as a ClickUp subtask. */
  parentTaskId?: string | null;
  /** Optional acceptance criteria checklist items for this task. */
  acceptanceCriteria?: TaskAcceptanceCriterion[];
  /** ClickUp display metadata (list, native status name & color, ClickUp id). */
  clickupMeta?: ClickUpTaskMeta | null;
  /** ID of the RecurringTaskTemplate series that generated this task occurrence, if any. */
  recurringSourceId?: string | null;
  /** The unshifted scheduled date (YYYY-MM-DD) this occurrence was created for. */
  recurringOccurrenceDate?: string | null;
  /** Denormalized count of active comments in task_activities. */
  commentCount?: number;
  /** Denormalized count of active attachments in task_files. */
  fileCount?: number;
  /** Task-level emoji reactions map (`emoji -> userNames[]`). */
  reactions?: Record<string, string[]> | null;
}

/** Settings → Tasks. Stored as one blob, like {@link ProjectAutoCreateSettings}. */
export interface TaskSettings {
  /** Offer the "Requires conclusion" checkbox when a task is created. */
  offerConclusion: boolean;
  /** Whether the "Requires conclusion" checkbox should be checked by default on new tasks. */
  defaultRequiresConclusion: boolean;
}

/** When a task e-mail reminder goes out: the deadline's morning, 1 hour or 1 day before. */
export type TaskEmailReminder = "morning" | "1h" | "1d";

/** What a reminder counts from: the task's start date or its deadline. */
export type TaskReminderAnchor = "start" | "deadline";
export type TaskReminderUnit = "minutes" | "hours" | "days" | "weeks";

/**
 * One reminder a user set on a task. A user can have several; a legacy single
 * `TaskEmailReminder` string reads as one deadline-anchored preset.
 * Mirrors ccrm_task_reminder_specs() in api/task_reminders.php.
 */
export type TaskReminderSpec =
  | { kind: TaskEmailReminder; anchor: TaskReminderAnchor }
  | {
      kind: "custom";
      anchor: TaskReminderAnchor;
      amount: number;
      unit: TaskReminderUnit;
      direction: "before" | "after";
      /** HH:MM, days/weeks only. */
      time?: string;
    };

/** One user's stored reminder value: the legacy string or a list of specs. */
export type TaskReminderValue = TaskEmailReminder | TaskReminderSpec[];

export type TaskRecurrenceMode = "schedule" | "after_completion";
export type TaskRecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";
export type TaskWeekendRule = "keep" | "before" | "after";

export interface TaskRecurrenceConfig {
  /** For weekly: 1 = Monday ... 7 = Sunday */
  dayOfWeek?: number;
  /** For monthly: day of month (e.g. 15th) vs nth weekday (e.g. 3rd Friday, last Friday) */
  monthlyType?: "day_of_month" | "nth_weekday";
  /** For monthly day_of_month: 1-31 */
  dayOfMonth?: number;
  /** For monthly nth_weekday: 1 = 1st, 2 = 2nd, 3 = 3rd, 4 = 4th, -1 = last */
  weekOfMonth?: number;
  /** For yearly: month 1-12 */
  month?: number;
}

export interface TaskRecurrence {
  mode: TaskRecurrenceMode;
  frequency: TaskRecurrenceFrequency;
  interval: number; // >= 1
  config?: TaskRecurrenceConfig;
  weekendRule: TaskWeekendRule;
  leadDays: number; // 0 - 365
  startsOn: string; // YYYY-MM-DD
  endsOn?: string | null; // YYYY-MM-DD
  paused?: boolean;
  lastOccurrence?: string | null; // YYYY-MM-DD
  lastOccurrenceId?: string | null;
}

export interface RecurringTaskTemplate {
  id: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  owner: string;
  assignedUsers: string[];
  createdBy?: string;
  createdAt?: string;
  startDate?: string | null; // YYYY-MM-DD (next appearance date)
  deadline?: string | null; // YYYY-MM-DD (next due date)
  deadlineTime?: string | null;
  relatedLeadId?: string | null;
  relatedProjectId?: string | null;
  relatedTicketId?: string | null;
  relatedAgencyWorkerId?: string | null;
  isLocking?: boolean;
  requiresConclusion?: boolean;
  estimateMinutes?: number | null;
  /** Copied onto every occurrence; see `Task.category`. */
  category?: string | null;
  emailReminders?: Record<string, TaskReminderValue>;
  tags?: string[];
  recurrence: TaskRecurrence;
}

export interface TimeLog {
  id: string;
  employeeName: string;
  projectName: string;
  clientName: string;
  hours: number;
  date: string; // YYYY-MM-DD
  description: string;
}

// Note: Full Employee interface defined below in Employees, Salaries & Vacation Management section


export interface FormField {
  id: string;
  label: string;
  type: "text" | "email" | "tel" | "textarea" | "select";
  required: boolean;
  options?: string[]; // for select dropdowns
}

export interface CustomForm {
  id: string;
  title: string;
  description: string;
  fields: FormField[];
  createdAt: string;
  submissionsCount: number;
}

export interface FormSubmission {
  id: string;
  formId: string;
  submittedAt: string;
  data: Record<string, string>;
}

export interface UserActivityLog {
  id: string;
  action: string;
  timestamp: string;
  details?: string;
  type: "login" | "create" | "update" | "delete" | "system";
}

export interface UserProfile {
  // Server-assigned row id (a hash of the e-mail). Absent on records created in
  // the browser until they have been synced back; the delta sync relies on it to
  // tell an edited row from an untouched one.
  id?: string;
  name: string;
  email: string;
  password?: string;
  role: string;
  color: string;
  activityLog?: UserActivityLog[];
  metadata_json?: any;
}

export type PermissionValue = "edit" | "view" | "nothing";

export interface RolePermission {
  name: string;
  // Sparse map of permission key -> value. Keys absent from a stored role are
  // resolved by src/utils/permissions.ts (legacy defaults, folded legacy keys);
  // never read this map directly in a view — go through buildAccess().
  permissions: {
    [key: string]: PermissionValue | undefined;
  };
  defaultNavLayout?: string[]; // Array of active module item IDs in order
}

export interface UnifiedEntryRegistry {
  id: string;
  name: string;
  entryName?: string;
  folderName?: string;
  icon: string;
  color: string;
  modules: string[]; // e.g. ["title", "due_date", "file"]
  folderModules: string[]; // e.g. ["title", "due_date", "file"]
  foldersEnabled: boolean;
  showFolderSummary?: boolean;
  warningDays?: number;
  archived: boolean;
}

export interface UnifiedEntryRow {
  id: string;
  parentId: string | null;
  isFolder: boolean;
  title?: string;
  dueDate?: string;
  fileName?: string;
  fileSize?: string;
  fileType?: string;
  filePath?: string;
  clientId?: string; // Links entry/folder to a Client/Lead ID
  leadId?: string; // Links entry/folder to a Lead ID
  numberValue?: number;
  moneyAmount?: number;
  moneyCurrency?: string; // Per-entry currency for moneyAmount, e.g. "EUR"
  warningDays?: number;
  icon?: string;
}

export interface CustomDashboard {
  id: string;
  name: string;
  icon: string;
  color: string;
  prompts: { prompt: string; layout: any }[];
  layout: {
    widgets: any[];
  };
  activeModel: string;
  archived: boolean;
}

export type ProjectAttributeType = 
  | "textfield" 
  | "textarea" 
  | "select" 
  | "date" 
  | "time" 
  | "datetime" 
  | "number" 
  | "money" 
  | "checkbox" 
  | "radio" 
  | "files"
  | "contact";

export type LeadAttributeType = ProjectAttributeType;

export interface ProjectAttribute {
  id: string;
  name: string;
  type: ProjectAttributeType;
  required: boolean;
  options?: string[];
  /**
   * A "checkbox" attribute with options only: the options every project of the
   * type is expected to tick. The project card counts the ones still unticked
   * beside the attribute's title. Unlike `required`, which asks for any one
   * option, this names each box that has to be checked.
   */
  requiredOptions?: string[];
}

export type LeadAttribute = ProjectAttribute;

/**
 * A checkbox added to one project only, on top of its type's options — the
 * checklist counterpart of {@link ProjectCustomFileField}. Stored inside the
 * attribute's own value; see readChecklistValue in utils/projectColumns.ts.
 */
export interface ProjectChecklistExtra {
  label: string;
  required: boolean;
}

/**
 * One column of the projects list, as a project type lays it out.
 *
 * `key` is either a built-in column — "name", "type", "client", "managers",
 * "rating", "deadline", "progress", "status" — or `attr:<attributeId>` for one
 * of the type's own custom attributes. See utils/projectColumns.ts, which owns
 * the catalogue and reconciles a saved layout with the columns that exist today.
 */
export interface ProjectListColumn {
  key: string;
  visible: boolean;
}

export interface TimelineEventType {
  id: string;
  name: string;
  color: string;
  icon: string;
  attributes: ProjectAttribute[];
}

export interface ProjectType {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  attributes: ProjectAttribute[];
  hasTimeline: boolean;
  hasGantt: boolean;
  /**
   * Projects of this type are time-boxed: they carry a deadline, and the list
   * counts down to it — measured against the real finish date in the project's
   * Timeline once there is one. Off by default, so a type that is not time-boxed
   * shows no deadline field and no countdown anywhere — the same opt-in shape as
   * hasTimeline and hasGantt.
   */
  hasDeadline?: boolean;
  /**
   * Projects of this type carry an invoice date: a plain date, no countdown.
   * Its own switch, apart from `hasDeadline`.
   */
  hasInvoiceDate?: boolean;
  /**
   * How many days ahead of the deadline a project starts warning, which is what
   * turns the countdown badge amber. 0 means "only once it is actually late".
   * See normalizeDeadlineWarningDays in utils/projects.ts.
   */
  deadlineWarningDays?: number;
  /** A project of this type cannot be saved without a deadline. Only read while hasDeadline is on. */
  deadlineRequired?: boolean;
  /**
   * Legacy switch for the default files. The Files tab no longer has an on/off
   * switch — a type with default files shows them — so this is always written
   * as true and never read.
   */
  hasFiles?: boolean;
  /** The default files: named document slots every project of this type carries (contract, GDPR consent, ...). */
  fileFields?: ProjectFileField[];
  timelineEventTypes?: TimelineEventType[];
  /**
   * Which columns the projects list shows for this type, and in what order —
   * built-in columns and the type's own custom attributes side by side.
   *
   * Absent (on every type saved before this existed) means "never arranged",
   * and reads as the default layout: the eight built-in columns, attributes
   * off. The list only honours it while it is showing a single project type,
   * because an attribute column means nothing to a project of another type.
   */
  listColumns?: ProjectListColumn[];
  /**
   * Whether projects of this type have the Support Tickets & Floating HTML Widget
   * module enabled by default. Optional opt-in toggle when creating/editing a project type.
   */
  hasTickets?: boolean;
}

/**
 * One default file slot of a project type. Its uploads live in
 * `Project.data[id]`, in the same shape a "files" attribute stores.
 */
export interface ProjectFileField {
  id: string;
  name: string;
  /** Legacy. Every file is optional now; kept only so old saved types still parse. */
  required?: boolean;
}

/** An uploaded file, as a "files" attribute or file slot stores it. */
export interface ProjectUploadedFile {
  name: string;
  size: string;
  path: string;
}

/** A file slot added to one project only, on top of its type's default files. */
export interface ProjectCustomFileField {
  id: string;
  name: string;
  files: ProjectUploadedFile[];
}

export interface ProjectTimelineEvent {
  id: string;
  type: string; // fallback or general categorizer
  eventType?: string; // custom event type ID
  timestamp: string; // YYYY-MM-DD HH:MM or YYYY-MM-DDTHH:MM
  title: string;
  content?: string;
  data?: Record<string, any>; // timeline event custom attributes
}

export interface ProjectGanttRow {
  id: string;
  title: string;
  contactId: string; // client id
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  progress: number; // 0-100
}

/**
 * The key of a project status. The statuses themselves are configured per
 * installation (Settings → Project settings → Project statuses) — see
 * ProjectStatusDef and DEFAULT_PROJECT_STATUS_DEFS in utils/projects.ts, which
 * also hold the five built-ins every installation starts with.
 */
export type ProjectStatus = string;

/**
 * One acceptance criterion of a project. `createdAt` / `removedAt` are UTC ISO 8601 with `Z`; `removedAt` is
 * null while it is live. The server owns the stamps (`createdAt`, `createdBy`, `removedAt`, `removedBy`);
 * the browser's are provisional until the next pull. `createdAt` is null only for a stored entry without one.
 */
export interface AcceptanceCriterion {
  id: string;
  title: string;
  done: boolean;
  createdAt: string | null;
  createdBy: string | null;
  removedAt: string | null;
  removedBy: string | null;
}

export interface Project {
  id: string;
  projectTypeId: string;
  /**
   * What the project is called. Optional, and empty on every project created
   * before it existed: projects used to borrow the paired lead's name and had
   * no name of their own, which left an unpaired project literally unnameable.
   * Prefilled from the lead when one is picked, then free to diverge — see
   * projectDisplayName in utils/projects.ts for the fallback order.
   */
  name?: string;
  /**
   * The lead this project is paired with, or null when it stands alone. The
   * pairing is edited from both ends — "Paired lead / client" on the project,
   * and the "Linked projects" card on the lead — and one lead can carry
   * several projects, so the lead side is always a lookup by this field.
   */
  leadId?: string | null;
  clientId?: string | null;
  status: string; // a ProjectStatusDef key (utils/projects.ts)
  division?: string | null; // Assigned business division (e.g. Head office, Branch Budapest)
  /** Lead or client who referred this project (a leads row id), as `Lead.referralLeadId`. */
  referralLeadId?: string | null;
  /**
   * How important this project is, 1-5 stars — the same hand-set priority a
   * lead carries (see {@link Lead.rating}), and filtered and sorted by the same
   * options in the projects list.
   *
   * 0 (or absent) means "not rated": unlike a lead, which is born at three
   * stars, a project starts unrated so the list does not claim a priority
   * nobody set. Absent from a sync payload means "unchanged" — an older client
   * cannot wipe a rating simply by pushing a project it never knew had one.
   */
  rating?: number;
  managers: string[]; // employee ids or names
  /**
   * Employees assigned to the project besides its managers (one PM, many employees). Same id kind as
   * `managers`; stored in `project_employees`. Absent from a sync payload means "unchanged".
   */
  employees?: string[];
  data: Record<string, any>; // keyed by attribute.id
  /**
   * Invoice date as "YYYY-MM-DD", or null when none is set ("Termín fakturácie").
   * A plain date: it drives no countdown and no delay flag. Only ever shown for
   * a project whose type has `hasInvoiceDate`.
   */
  invoiceDate?: string | null;
  /**
   * The date the project has to be completed by ("Deadline" / "Termín
   * dokončenia"), "YYYY-MM-DD", or null when none is set. This is the date the
   * countdown and the delay flag run on, against the real finish date. Only ever
   * shown for a project whose type has `hasDeadline`.
   */
  completionDeadline?: string | null;
  /**
   * Why this project is running late. Required — and only required — once the
   * project is actually past its deadline: the red flag on the list stays lit
   * until someone writes down what happened, so a slipped date is explained
   * rather than merely noticed. Empty on every project that is not late.
   */
  delayReason?: string | null;
  /**
   * When the work really started, "YYYY-MM-DD". Null until someone sets it,
   * and read as the creation date meanwhile — see projectStartDate().
   */
  startDate?: string | null;
  /**
   * When the work really finished, "YYYY-MM-DD", set by hand. Once set it
   * outranks `deadline` in every list, badge and sort.
   */
  finishedAt?: string | null;
  /** Server creation timestamp. Read-only; never sent back as anything meaningful. */
  createdAt?: string | null;
  timeline?: ProjectTimelineEvent[];
  gantt?: ProjectGanttRow[];
  /**
   * What the project may spend, in the default currency — the ceiling its
   * direct costs are measured against on the finance tab. Null while unset.
   */
  budget?: number | null;
  /**
   * Project contract value / total invoicable amount, in the default currency.
   * Invoices are billed against this amount on the finance tab. Stored in `projects.value`.
   */
  value?: number | null;
  /**
   * File slots added on this project alone, each carrying its own uploads.
   * Stored whole in `projects.custom_files_json`; absent from a payload means
   * "unchanged", so an older client cannot wipe them.
   */
  customFileFields?: ProjectCustomFileField[];
  archived?: boolean;
  /**
   * Phone of the project's contact, as typed. WAAI pairs WhatsApp chats to the project by it.
   * Absent on save means "unchanged", so an older client cannot wipe it.
   */
  contactPhone?: string | null;
  /** E-mail of the project's contact, as typed; copied from the lead on conversion. Absent on save means "unchanged". */
  contactEmail?: string | null;
  /**
   * Acceptance criteria of the project; a removed one stays in the list (soft removal, `removedAt`).
   * Stored whole in `projects.acceptance_criteria_json`; absent from a payload means "unchanged".
   * Rules: utils/acceptanceCriteria.ts.
   */
  acceptanceCriteria?: AcceptanceCriterion[];
  /**
   * When the scope was approved (UTC ISO 8601 with `Z`); null = not approved. Criteria created after it are
   * scope creep. Read-only: the server stamps it through its own action (api/project_scope_action.php); a
   * project save never carries it.
   */
  scopeApprovedAt?: string | null;
  /** Name of the user who approved the scope. Read-only, like `scopeApprovedAt`. */
  scopeApprovedBy?: string | null;
  /**
   * The GitHub repository this project is paired with, "owner/name"; pushes to it are stored by the
   * webhook (api/github_webhook.php). Normalised by the server (utils/githubRepo.ts has the same rules);
   * absent on save means "unchanged", null or "" clears it.
   */
  githubRepo?: string | null;
  /** The server branch whose pushes count; empty or null = the repository's default branch. Same save rules. */
  githubBranch?: string | null;
  /** Hours the project is expected to take. Null while unset. */
  hoursBudget?: number | null;
  /** Default billable hourly rate for time logged on this project. */
  billableRate?: number | null;
  /** Internal work. Time on it is not client work in the salary allocation report. */
  isInternal?: boolean;
  /** Linked ClickUp lists whose tasks & subtasks mirror into this project. */
  clickupLists?: ClickUpProjectList[];

  // Support Tickets, Floating Widget & Monthly Retainer Configuration (stored on the project)
  ticketWidgetEnabled?: boolean;
  ticketAllowedDomains?: string[];
  ticketAllowedEmails?: string[];
  ticketPublicHash?: string | null;
  ticketWidgetConfig?: TicketWidgetConfig | null;
  ticketRetainer?: ProjectRetainerConfig | null;
}

// Warehouse & Inventory Management Types

export interface Warehouse {
  id: string;
  name: string;
  code: string;
  address?: string | null;
  managerUserId?: string | null;
  isDefault: boolean;
  createdAt?: string;
}

export interface SupplierContact {
  name: string;
  position?: string;
  phone?: string;
  email?: string;
}

export interface Supplier {
  id: string;
  name: string;
  companyId?: string | null; // IČO
  taxId?: string | null;     // DIČ
  vatId?: string | null;     // IČ DPH
  street?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  iban?: string | null;
  swift?: string | null;
  paymentDueDays: number;
  notes?: string | null;
  contacts: SupplierContact[];
  createdAt?: string;
}

export interface WarehouseItem {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  description?: string | null;
  category?: string | null;
  categories?: string[];
  unit: string; // 'ks' | 'm²' | 'bm' | 'm³' | 'kg' | 'l' | 'balenie' | string
  minStock: number;
  optimalStock: number;
  defaultLocation?: string | null;
  hasExpiration: boolean;
  imageUrl?: string | null;
  defaultSellPrice: number;
  avgPurchasePrice: number; // Weighted Average Purchase price (WAP)
  lastPurchasePrice: number;
  /** VAT rate of this item; null/absent = use the company default (Settings → Invoicing). */
  vatRate?: number | null;
  /** Price per price level (Settings → Price levels), keyed by level id. `defaultSellPrice` is the fallback. */
  priceLevels?: Record<string, number>;
  /** Units (`unit`) in one package, e.g. 1.44 m² per pack; with an optional package label ("bal"). */
  packQuantity?: number | null;
  packUnit?: string | null;
  /** The record in an outside system (an ERP / MRP) this item came from: read-only, what syncs and imports upsert by. */
  externalSource?: string | null;
  externalId?: string | null;
  /** Codes beside the SKU (supplier code, manufacturer code); searched wherever items are. */
  altCodes?: string[];
  weightKg?: number | null;
  createdAt?: string;
}

export interface WarehouseStock {
  /** Synthetic `<warehouseId>:<itemId>`, emitted by sync.php so the delta diff can track the row. */
  id?: string;
  warehouseId: string;
  itemId: string;
  quantity: number;
  reservedQuantity: number;
  location?: string | null;
}

export interface WarehouseBatch {
  id: string;
  itemId: string;
  warehouseId: string;
  batchNumber: string;
  expirationDate: string; // YYYY-MM-DD
  initialQuantity: number;
  currentQuantity: number;
  purchasePrice: number;
  createdAt?: string;
}

export type WarehouseMovementType = 'inward' | 'outward' | 'transfer' | 'adjustment';
export type WarehouseMovementStatus = 'draft' | 'confirmed' | 'cancelled';

export interface WarehouseMovementItem {
  id: string;
  movementId?: string;
  itemId: string;
  batchId?: string | null;
  quantity: number;
  unitPurchasePrice: number;
  unitSellPrice: number;
  totalPrice: number;
  expirationDate?: string | null;
  note?: string | null;
}

export interface WarehouseMovement {
  id: string;
  documentNumber: string; // e.g. PRI-2026-0001, VYD-2026-0001
  type: WarehouseMovementType;
  status: WarehouseMovementStatus;
  warehouseId: string;
  targetWarehouseId?: string | null;
  supplierId?: string | null;
  leadId?: string | null;
  totalCostValue: number;
  totalSellValue: number;
  totalProfitValue: number;
  createdBy: string;
  note?: string | null;
  fileName?: string | null;
  filePath?: string | null;
  issuedAt: string;
  createdAt?: string;
  items: WarehouseMovementItem[];
}

// ==========================================
// Financial Management & Invoicing Types
// ==========================================

export type FinancialType = 'income' | 'expense';
export type FinancialStatus = 'planned' | 'pending' | 'paid' | 'partially_paid' | 'overdue' | 'cancelled';
export type FinancialRecurringFrequency = 'weekly' | 'monthly' | 'yearly';
export type FinancialOperatingMode = 'connected' | 'simplified';
export type FinancialSimplifiedTable = Record<string, string>;

export interface FinancialCategory {
  id: string;
  type: FinancialType;
  name: string;
  parentId?: string | null;
  level: 1 | 2 | 3;
  /** Position among the siblings under the same parent, lowest first. */
  sortOrder?: number;
  color?: string | null;
  icon?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface FinancialRecurrenceConfig {
  dayOfWeek?: number; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday (for weekly)
  monthlyType?: 'day_of_month' | 'nth_weekday'; // for monthly
  dayOfMonth?: number; // 1-31 (for monthly day_of_month)
  weekOfMonth?: number; // 1 = 1st, 2 = 2nd, 3 = 3rd, 4 = 4th, -1 = last (for monthly nth_weekday)
  month?: number; // 1-12 (for yearly)
  /**
   * Every N weeks / months / years (1 when absent). Counted from the rule's
   * first charge on or after `recurringStartDate` — see `recurringInterval`.
   */
  interval?: number;
}

/**
 * One closed chapter in a recurring rule's price history.
 *
 * A recurring movement is stored as a single rule, not as one row per charge,
 * so every report derives its past occurrences from the rule. Without this the
 * rule's current amount would be applied backwards: raising the rent from 500
 * to 600 would rewrite every month already paid at 500. An entry pins what was
 * really charged — occurrences dated `until` or earlier (but after the previous
 * entry) cost this much; anything later uses the record's own amounts.
 */
export interface FinancialRecurringAmountPeriod {
  /** Last occurrence date charged this amount, inclusive, `YYYY-MM-DD`. */
  until: string;
  amountPlanned: number;
  amountReal: number;
}

export interface FinancialRecord {
  id: string;
  type: FinancialType;
  subtype?: string; // 'regular' | 'invoice' | 'expense' | 'tax' | 'salary' | 'material' | 'overhead'
  title: string;
  description?: string | null;
  categoryId?: string | null;
  categoryPath?: string | null;
  amountPlanned: number;
  amountReal: number;
  currency?: string; // default 'EUR'
  status: FinancialStatus;
  issueDate: string; // YYYY-MM-DD
  dueDate?: string | null; // YYYY-MM-DD
  paidDate?: string | null; // YYYY-MM-DD
  paymentMethod?: string | null; // 'bank_transfer' | 'card' | 'cash' | 'credit'
  isRecurring: boolean;
  recurringFrequency?: FinancialRecurringFrequency | null;
  recurringConfig?: FinancialRecurrenceConfig | null;
  recurringStartDate?: string | null;
  recurringEndDate?: string | null;
  /**
   * The end date the rule was actually meant to have, remembered while a
   * pause is in effect (a pause stamps `recurringEndDate` with today's date
   * to stop future charges — see `handleToggleRecurringActive` — which would
   * otherwise overwrite a real planned end; resuming restores it here).
   */
  recurringPlannedEndDate?: string | null;
  /**
   * Superseded amounts of a recurring rule, oldest first. `amountPlanned` /
   * `amountReal` above are always the figures in force now; this is what the
   * occurrences before the last change were charged. See
   * `utils/recurringExpenses.ts`.
   */
  recurringAmountHistory?: FinancialRecurringAmountPeriod[] | null;
  /**
   * Scheduled days (`YYYY-MM-DD`) this rule no longer charges, because a
   * stored one-off movement stands in for each of them (see
   * `recurringSourceId`). Editing one charge of a rule — "this month the rent
   * was 520 €, paid on the 3rd" — writes that movement and lists its scheduled
   * day here, so the table, trend, ledger and forecast all stop charging it.
   */
  recurringSkippedDates?: string[] | null;
  /**
   * On a recurring rule: every charge on or before this day (`YYYY-MM-DD`) is
   * either a stored movement or deliberately absent (deleted by the user, or a
   * day the rule was paused). The materializer advances it to today on every
   * run, and `recurringCharges` never draws a day on or before it, so editing
   * the schedule or resuming a paused rule changes only the future.
   * `null` until the first run (see `recurringRuleDeletion.ts`).
   */
  recurringMaterializedThrough?: string | null;
  /**
   * On a one-off movement: the recurring rule it replaces one charge of, and
   * the scheduled day (`YYYY-MM-DD`) it stands in for. Deleting the movement
   * un-skips that day on the rule, so the schedule charges it again.
   */
  recurringSourceId?: string | null;
  recurringOccurrenceDate?: string | null;
  projectId?: string | null; // NULL for Global Company-Wide record
  clientId?: string | null;  // NULL for Global Company-Wide record
  invoiceNumber?: string | null;
  taxRate?: number; // e.g. 20 for 20%
  attachments?: TimelineAttachment[];
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectRevenueAnalysis {
  projectId: string;
  totalPlannedIncome: number;
  totalRealIncome: number;
  totalPlannedExpenses: number;
  totalRealExpenses: number;
  plannedProfit: number;
  realProfit: number;
  plannedMarginPct: number;
  realMarginPct: number;
  invoicesCount: number;
  paidInvoicesCount: number;
  expensesCount: number;
  expensesByCategory: Record<string, { planned: number; real: number; categoryName: string; color: string }>;
}

// ==========================================
// Invoices & Price Offers (Version 1.9)
// ==========================================

export type InvoiceOfferType = 'price_offer' | 'proforma' | 'invoice';
export type InvoiceOfferMode = 'default' | 'custom' | 'external';
/**
 * A status key. Proformas and invoices use the six built-ins (draft, sent, approved,
 * rejected, invoiced, cancelled); a price offer's status is a key from the configurable list (utils/offerStatuses.ts),
 * so any string must be tolerated.
 */
export type InvoiceOfferStatus = string;
export type ExternalInvoiceProvider = 'superfaktura' | 'idoklad';

export interface InvoiceOfferItem {
  id: string;
  warehouseItemId?: string | null;
  sku?: string | null;
  name: string;
  description?: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number; // e.g. 20 for 20%
  discountPct: number; // 0-100
  totalPrice: number; // calculated line total with/without VAT depending on config
}

export interface UspCardItem {
  id?: string;
  title: string;
  subtitle: string;
  icon?: string;
}

export interface InvoiceOffer {
  id: string;
  documentNumber: string; // e.g. CP-2026-001 or FA-2026-001
  type: InvoiceOfferType;
  mode: InvoiceOfferMode;
  externalProvider?: ExternalInvoiceProvider | null;
  externalId?: string | null;
  externalPdfUrl?: string | null;
  
  // Mandatory Lead / Client Pairing
  leadId: string;
  clientId?: string | null;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  clientStreet?: string | null;
  clientCity?: string | null;
  clientPostalCode?: string | null;
  clientCountry?: string | null;
  clientIco?: string | null;
  clientDic?: string | null;
  clientIcdph?: string | null;
  
  // Content & Customisation
  title: string; // e.g. "Predbežná cenová ponuka"
  subject: string; // e.g. "Rekonštrukcia plochej strechy — Šahy"
  location?: string | null; // e.g. "Šahy"
  greetingNote?: string | null; // e.g. "Dobrý deň, pán Šimon Zsolt Frenko,"
  introNote?: string | null; // Trust paragraph
  
  // Value Proposition / USP Highlights
  uspCards: UspCardItem[];
  reassuranceNote?: string | null;
  
  // Items Scope
  items: InvoiceOfferItem[];
  
  // Financial totals
  subtotal: number;
  vatAmount: number;
  totalPrice: number;
  priceRangeMin?: number | null;
  priceRangeMax?: number | null;
  currency: string; // 'EUR', 'CZK', etc.
  
  // Execution Parameters (3 key cards)
  durationText?: string | null; // e.g. "2–3 dni"
  startDateText?: string | null; // e.g. "Koniec júna"
  warrantyText?: string | null; // e.g. "10 rokov"
  
  // Closing & Action
  nextStepsNote?: string | null;
  closingNote?: string | null;
  signOffTeam?: string | null; // e.g. "Tím SIGNUM Slovakia s.r.o."
  /** Values the reconstructed template introduced. Capped at 24 strings. */
  customFields?: Record<string, string> | null;
  
  // Custom AI Template metadata
  customTemplateId?: string | null;
  customTemplateStyle?: Record<string, any> | null;
  
  // Status & File
  status: InvoiceOfferStatus;
  statusChangedAt?: string | null; // YYYY-MM-DD — when `status` last changed
  issuedAt: string; // YYYY-MM-DD
  validUntil?: string | null; // YYYY-MM-DD
  dueDate?: string | null; // YYYY-MM-DD
  fileName?: string | null;
  filePath?: string | null;
  /** offer_categories.id a price offer is filed under; null = no category. */
  categoryId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string | null;
}

export interface CompanyBillingSettings {
  companyName: string;
  companySubtitle?: string;
  companyLogoUrl?: string | null;
  street: string;
  city: string;
  postalCode: string;
  country: string;
  companyId: string; // IČO
  taxId: string;     // DIČ
  vatId: string;     // IČ DPH
  email: string;
  phone: string;
  phoneSecondary?: string;
  website: string;
  iban: string;
  swift: string;
  bankName: string;
  
  // Default terms. Seeded into every new price offer by PriceOffersView (offer texts), so the names
  // here must match the forms that write them: Settings → Invoicing (identity, bank, VAT) and the Price Offers settings (offer texts).
  defaultPaymentDueDays: number;
  defaultVatRate: number;
  /** When true, finance ledger bridge, offer-to-lead sync, and lead→project inheritance use net (VAT-excluded) amounts. */
  financeNetMode?: boolean;
  vatRates?: number[]; // Configured VAT rates for orders & invoices (defaults to [23, 19, 10, 5, 0])
  shippingMethods?: string[]; // Configured shipping methods for orders (e.g. DPD, Packeta, GLS, etc.)
  paymentMethods?: string[]; // Configured payment methods for orders (e.g. Prevod na účet, Dobierka, etc.)
  defaultPaymentMethod?: string; // Pre-selected payment method for new orders
  defaultWarrantyText: string;
  defaultDurationText: string;
  defaultStartDateText?: string;
  defaultNextSteps: string;
  defaultSocialProof: string; // reference clients printed in the document footer
  defaultUspCards: UspCardItem[];
}

export interface ExternalInvoicingConfig {
  superfaktura: {
    enabled: boolean;
    email: string;
    apiKey: string;
    companyId: string;
    sandbox: boolean;
  };
  idoklad: {
    enabled: boolean;
    clientId: string;
    clientSecret: string;
    sandbox: boolean;
  };
}

export interface AiCustomTemplate {
  id: string;
  name: string;
  description?: string;
  sourcePdfUrl?: string;
  sourcePdfName?: string;
  colors: {
    primary: string;
    secondary: string;
    background: string;
    accent: string;
    text: string;
  };
  typography: {
    fontFamily: string;
    headingStyle: string;
  };
  sectionsOrder: string[];
  customBannerText?: string;
  badgeStyle?: 'rounded' | 'square' | 'pill';
  /**
   * The look read from the sample PDF: a bounded set of variants, validated by
   * `resolveAiTemplate` (src/utils/aiTemplateBlueprint.ts). Absent on a template
   * generated before the variants existed, which keeps its original look.
   */
  layout?: {
    headerStyle?: string;
    tableHeaderStyle?: string;
    uspCardStyle?: string;
    totalBannerStyle?: string;
    fontFamily?: string;
    headings?: { usp?: string; items?: string; nextStep?: string };
  } | null;
  /**
   * The reconstructed PDF. Absent (or null) on a template that is still a
   * colour skin of the Signum document — those keep CustomAiOfferTemplate.
   */
  document?: import("../utils/offerDocument").OfferDocument | null;
  createdAt: string;
}

// ============================================================================
// Employees, Salaries & Vacation Management
// ============================================================================

export interface EmployeeFile {
  id: string;
  name: string;
  filePath?: string;
  url?: string;
  fileSize?: string | number;
  size?: number;
  fileType?: string;
  type?: string;
  uploadedAt: string;
}

export interface Employee {
  id: string;
  /** The login this record is linked to (users.id). Set by a person, never derived from an e-mail. */
  userId?: string | null;
  /** Display name: "first last" for a person, the company / item name otherwise. Derived on save. */
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  /** employee = a person; contractor = an external supplier (person/freelancer, sole trader, or company); ledger = a payroll-only line such as commission. */
  kind?: 'employee' | 'contractor' | 'ledger';
  /** Subtype of an external supplier (`kind === 'contractor'`): person (freelancer, no IČO/DIČ/company name), sole_trader (živnostník), or company (firma). */
  contractorType?: 'person' | 'sole_trader' | 'company' | null;
  /** IČO, DIČ and IČ DPH of a business contractor (sole trader or company); null for person freelancers and other kinds. */
  companyId?: string | null;
  taxId?: string | null;
  vatId?: string | null;
  /** Job title (programmer, designer...). Not the app permission role — that lives on the linked user. */
  position?: string | null;
  department?: string | null;
  avatar?: string;
  performanceScore?: number;
  pin?: string | null;
  email?: string | null;
  phone?: string | null;
  addressStreet?: string | null;
  addressCity?: string | null;
  addressZip?: string | null;
  addressCountry?: string | null;
  /**
   * Whose public-holiday calendar this person works by (SK or HU), which decides how many working
   * days a month has for their monthly cost rate in time tracking. Null = the company's own
   * country. Never derived from the UI language.
   */
  workCountry?: 'SK' | 'HU' | null;
  salaryType?: 'monthly' | 'daily' | 'hourly';
  salaryAmount?: number;
  salaryDueDay?: number | null;
  /** Contracted hours per day (part-time). Null = the company's hoursPerDay time tracking setting. */
  hoursPerDay?: number | null;
  vacationAllowances?: Record<string, number>;
  timeTrackingProvider?: 'toggl' | 'clockify' | 'manual';
  timeTrackingUserId?: string | null;
  timeTrackingUserName?: string | null;
  autoExpense?: boolean;
  expenseCategoryId?: string | null;
  files?: EmployeeFile[];
  isActive?: boolean;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
  leaves?: {
    id: string;
    startDate: string;
    endDate: string;
    type: "vacation" | "sick" | "personal";
    status: "pending" | "approved" | "rejected";
  }[];
}

export interface SalaryCategoryItem {
  categoryId: string;
  categoryName: string;
  salary?: number;
  paid?: number;
  amount?: number;
  paidAmount?: number;
}

export interface EmployeeSalary {
  id: string;
  employeeId: string;
  periodType: 'monthly' | 'weekly';
  periodKey: string;
  year: number;
  periodNumber: number;
  items: SalaryCategoryItem[];
  totalSalary: number;
  totalPaid: number;
  /**
   * Cena práce from the month's payslip: what the person cost the company in total. Typed by
   * hand each month, never computed; employees only (contractors and ledger lines leave it null).
   */
  laborCost?: number | null;
  /** Na výplatu from the payslip: the net amount the employee receives. Typed by hand; employees only. */
  netPay?: number | null;
  status: 'pending' | 'partially_paid' | 'paid';
  dueDate?: string | null;
  paymentDate?: string | null;
  paymentMethod?: string | null;
  financialRecordId?: string | null;
  note?: string | null;
  /**
   * When the month was closed: stamped by the server the first time it becomes paid in full, and
   * kept when a later edit (a higher Cena práce) makes it partially paid again. The time-entry lock
   * reads this, not `status`. Cleared only by an admin's explicit reopen. Server-owned.
   */
  closedAt?: string | null;
  closedBy?: string | null;
  /**
   * An admin's request to reopen the month: the `closedAt` being reopened. The server clears the
   * stamp only while it still equals this value, so a copy re-sent later cannot undo a newer close.
   */
  reopenClosedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmployeeVacation {
  id: string;
  employeeId: string;
  vacationTypeId: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  status: 'requested' | 'approved' | 'rejected' | 'taken' | 'pending';
  note?: string | null;
  approvedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface SalaryTypeConfig {
  id: string;
  name: string;
  color?: string;
  defaultAmount?: number;
}

export interface VacationTypeConfig {
  id: string;
  name: string;
  isPaid?: boolean;
  defaultDays?: number;
  defaultAllowance?: number;
  color?: string;
}

export interface EmployeeSettings {
  salaryPeriod?: 'monthly' | 'weekly';
  salaryDueDay?: number;
  defaultSalaryDueDay?: number;
  autoExpense?: boolean;
  defaultAutoExpense?: boolean;
  expenseCategoryId?: string;
  defaultExpenseCategoryId?: string;
  salaryTypes?: SalaryTypeConfig[];
  vacationTypes?: VacationTypeConfig[];
  togglApiKey?: string;
  togglWorkspaceId?: string;
  timeTracking?: {
    provider: 'toggl' | 'clockify';
    togglApiToken: string;
    togglWorkspaceId: string;
    clockifyApiKey?: string;
    clockifyWorkspaceId?: string;
  };
}
export interface FavoriteItem {
  id: string;
  type: FavoriteEntityType;
  title: string;
  subtitle?: string;
  color?: string;
  icon?: string;
  url: string;
  parentId?: string;
  addedAt: string;
}

export type FavoriteEntityType = "project" | "client" | "lead" | "entry";

// ── E-SHOP & COMMERCIAL ORDERS ENGINE ─────────────────────────
export type OrderType = 'sales' | 'purchase';
export type CustomerType = 'client' | 'guest';
export type OrderPaymentStatus = 'unpaid' | 'paid' | 'partially_paid' | 'refunded';
export type OrderItemType = 'product' | 'service';

export interface DeliveryAddress {
  recipient?: string | null;
  street?: string | null;
  city?: string | null;
  zip?: string | null;
  country: string;
  phone?: string | null;
  notes?: string | null;
}

export interface BillingAddress {
  name?: string | null;
  street?: string | null;
  city?: string | null;
  zip?: string | null;
  country: string;
  ico?: string | null;
  dic?: string | null;
  icDph?: string | null;
}

export interface GuestCustomer {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  ico?: string | null;
  dic?: string | null;
  icDph?: string | null;
}

export interface OrderItem {
  id: string;
  orderId: string;
  itemType: OrderItemType; // 'product' vs 'service'
  itemId?: string | null;  // References WarehouseItem.id for physical products
  sku?: string | null;
  ean?: string | null;
  name: string;
  variantTitle?: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;       // Net price per unit
  discountPercent: number;
  taxRate: number;         // e.g. 20 for 20% DPH
  totalNetAmount: number;
  totalGrossAmount: number;
  fulfilledQuantity: number;
  serviceCode?: string | null; // e.g. 'SHIPPING_DPD', 'PAYMENT_COD'
  notes?: string | null;
  sortOrder: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  type: OrderType;
  status: string; // Dynamically matched against OrderStatusDef.key

  // Customer Attachment
  customerType: CustomerType;
  clientId?: string | null;   // References Lead.id for registered sales clients
  supplierId?: string | null; // References Supplier.id for purchase orders
  projectId?: string | null;  // References Project.id: the project this order belongs to
  guest?: GuestCustomer;

  // Delivery & Billing
  delivery: DeliveryAddress;
  shippingMethod?: string | null;
  shippingPickupPointId?: string | null;
  shippingTrackingNumber?: string | null;

  billing: BillingAddress;
  paymentMethod?: string | null;
  paymentStatus: OrderPaymentStatus;
  paidAt?: string | null;
  paymentReference?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  invoiceIssuedAt?: string | null;

  // Financial Totals
  currency: string;
  itemsNetAmount: number;     // Physical goods net subtotal
  servicesNetAmount: number;  // Additional services net subtotal
  totalNetAmount: number;     // Total net
  totalTaxAmount: number;     // Total VAT
  totalGrossAmount: number;   // Total gross to pay

  // Schedule & Operations
  orderDate: string;          // YYYY-MM-DD
  requestedDeliveryDate?: string | null;
  confirmedDeliveryDate?: string | null;
  warehouseId?: string | null;
  notes?: string | null;
  customerNote?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;

  items?: OrderItem[];
}

// ==========================================
// Support & Ticket Management Types
// ==========================================

export type TicketPriority = "critical" | "high" | "normal" | "low";
export type TicketType = "bug" | "question" | "feature_request" | "incident" | "billing";
export type TicketChannel = "widget" | "email" | "portal" | "manual";
export type TicketStatusCategory = "new" | "open" | "waiting" | "resolved" | "closed";

export interface TicketStatusDef {
  id: string;
  key?: string;
  label?: string;
  category: TicketStatusCategory;
  group?: TicketStatusCategory;
  labelSk: string;
  labelEn: string;
  labelHu: string;
  color: string;
  pausesSla: boolean;
  isTerminal: boolean;
  sortOrder: number;
  order?: number;
}

export type TicketStatusDefinition = TicketStatusDef;

export interface ProjectRetainerConfig {
  enabled: boolean;
  name?: string;
  monthlyHours: number;
  /** Day of the month (1..31) when the monthly retainer hour counter resets. */
  resetDay: number;
  overageRate?: number | null;
  currency?: string;
  slaTier?: "basic" | "standard" | "priority" | "premium" | "enterprise" | string;
}

export interface TicketWidgetConfig {
  primaryColor?: string;
  position?: "bottom-right" | "bottom-left";
  buttonLabel?: string;
  title?: string;
  subtitle?: string;
  captureErrors?: boolean;
  allowScreenshots?: boolean;
  allowFollowUp?: boolean;
  retainer?: ProjectRetainerConfig | null;
}

export interface TicketAttachment {
  id?: string;
  name: string;
  type?: string;
  size?: string;
  url?: string;
  path?: string;
  dataUrl?: string;
}

export interface TicketCapturedError {
  time: string;
  type: string;
  message: string;
  detail?: string;
}

export interface TicketLinkedEmail {
  id: string;
  uid: number | string;
  folder: string;
  mailboxId?: string;
  eventId?: string;
  messageId?: string;
  subject: string;
  fromName?: string;
  fromAddress?: string;
  date?: string;
  linkedAt: string;
}

export interface TicketMetadata {
  url?: string;
  userAgent?: string;
  viewport?: string;
  errors?: TicketCapturedError[];
  consoleErrors?: string[];
  linkedEmails?: TicketLinkedEmail[];
  [key: string]: any;
}

export type TicketTimelineEventType =
  | "public_reply"
  | "internal_note"
  | "note"
  | "call"
  | "phone"
  | "email"
  | "appointment"
  | "time_logged"
  | "client_reply"
  | "ticket_created";

export interface TicketMessage {
  id: string;
  ticketId?: string;
  authorType: "client" | "agent" | "system";
  authorUserId?: string | null;
  authorName?: string | null;
  authorEmail?: string | null;
  isInternal: boolean;
  eventType?: TicketTimelineEventType | string;
  title?: string | null;
  body: string;
  attachments?: TicketAttachment[];
  emailMessageId?: string | null;
  createdAt: string;
}

export interface TicketTaskLink {
  id: string;
  ticketId?: string;
  taskId: string;
  taskTitle?: string;
  syncMode: "auto_resolve" | "manual";
  createdAt?: string;
}

export interface TicketTimeEntry {
  id: string;
  ticketId?: string;
  userName: string;
  minutes: number;
  billable: boolean;
  note?: string | null;
  description?: string | null;
  loggedAt?: string;
  createdAt?: string;
}

export interface Ticket {
  id: string;
  ticketNumber: string;
  subject: string;
  title?: string;
  description?: string | null;
  status: string;
  priority: TicketPriority;
  type: TicketType;
  channel?: TicketChannel;
  source?: TicketChannel | string;
  projectId?: string | null;
  leadId?: string | null;
  clientId?: string | null;
  agencyWorkerId?: string | null;
  contractId?: string | null;
  reporterName?: string | null;
  reporterEmail?: string | null;
  reporterPhone?: string | null;
  assignedUser?: string | null;
  assignedUsers?: string[];
  tags?: string[];
  slaFirstResponseDueAt?: string | null;
  firstResponseDueAt?: string | null;
  slaFirstRespondedAt?: string | null;
  firstRespondedAt?: string | null;
  slaResolutionDueAt?: string | null;
  resolutionDueAt?: string | null;
  slaPausedAt?: string | null;
  slaPausedTotalSeconds?: number;
  billable?: boolean;
  loggedMinutes?: number;
  metadata?: TicketMetadata | null;
  widgetMetadata?: TicketMetadata | null;
  screenshotPath?: string | null;
  attachments?: TicketAttachment[];
  publicToken?: string | null;
  emailMessageId?: string | null;
  isArchived?: boolean;
  archived?: boolean;
  createdAt: string;
  updatedAt?: string;
  resolvedAt?: string | null;
  closedAt?: string | null;
  reopenedCount?: number;
  messages?: TicketMessage[];
  /** Ids of timeline entries the agent removed in this tab; a save deletes exactly these, never a message merely missing from `messages` (sync.php). */
  removedMessageIds?: string[];
  taskLinks?: TicketTaskLink[];
  /**
   * Deprecated. Ticket time is stored in `time_entries` and read from
   * `api/time_entries.php`. The sync blob always sends `[]`. `loggedMinutes`
   * is still a derived total for older clients.
   */
  timeEntries?: TicketTimeEntry[];
}

export interface SupportContract {
  id: string;
  leadId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  name: string;
  tier?: "basic" | "standard" | "priority" | "premium" | "enterprise" | string;
  slaTier?: "basic" | "standard" | "priority" | "premium" | "enterprise" | string;
  monthlyHours?: number;
  monthlyHoursIncluded?: number;
  resetDay?: number;
  usedHours?: number;
  hoursUsedThisMonth?: number;
  hourlyOverageRate?: number | null;
  hourlyRate?: number | null;
  overageRate?: number | null;
  hourlyRateOverrun?: number | null;
  currency?: string;
  slaFirstResponseMins?: number | null;
  slaResolutionMins?: number | null;
  /** Per-priority SLA hours, synced from `support_contracts.sla_response_*_hours`. */
  slaResponseCriticalHours?: number | null;
  slaResponseHighHours?: number | null;
  slaResponseNormalHours?: number | null;
  slaResponseLowHours?: number | null;
  slaResolveCriticalHours?: number | null;
  slaResolveHighHours?: number | null;
  slaResolveNormalHours?: number | null;
  slaResolveLowHours?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  isActive?: boolean;
  active?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface TicketReplyTemplate {
  id: string;
  title: string;
  name?: string;
  subject?: string;
  shortcut?: string;
  body: string;
}

export interface TicketSettingsConfig {
  imapEnabled: boolean;
  imapHost: string;
  imapPort: number;
  imapEncryption: "ssl" | "tls" | "none" | string;
  imapUser: string;
  imapPassword?: string;
  imapFolder: string;
  smtpHost: string;
  smtpPort: number;
  smtpEncryption: "ssl" | "tls" | "none" | string;
  smtpUser: string;
  smtpPassword?: string;
  fromName: string;
  fromEmail: string;
  aiRoutingEnabled: boolean;
  openAiKey?: string;
  businessHours: {
    timezone: string;
    workDays: number[];
    startHour: string;
    endHour: string;
  };
  slaTargets: Record<
    TicketPriority,
    {
      firstResponseMins: number;
      resolutionMins: number;
    }
  >;
  replyTemplates: TicketReplyTemplate[];
  cannedResponses?: TicketReplyTemplate[];
}

export type TicketSettings = TicketSettingsConfig;
export type TicketSystemSettings = TicketSettingsConfig;

export interface CustomCalendar {
  id: string;
  name: string;
  color: string;
  description?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface CustomCalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  startTime?: string | null; // HH:MM
  endTime?: string | null;   // HH:MM
  notes?: string | null;
  color?: string | null;
  owner?: string | null;
  relatedLeadId?: string | null;
  relatedProjectId?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface TaskChatImage {
  url: string;
  name: string;
  w: number;
  h: number;
  size?: number;
}

export type TaskActivityEventType =
  | "created"
  | "status"
  | "priority"
  | "deadline"
  | "assignees"
  | "archived"
  | "conclusion"
  | "file_uploaded"
  | "file_deleted";

export type TaskActivityFilter = "all" | "comments" | "history" | "files";

export interface TaskFile {
  id: string;
  taskId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  imageWidth?: number | null;
  imageHeight?: number | null;
  isCodePreviewable: boolean;
  language?: string;
  uploadedBy: string;
  createdAt: string;
  url: string;
  downloadUrl: string;
}

export interface TaskActivityItem {
  id: number;
  taskId: string;
  kind: "comment" | "state_change";
  eventType?: TaskActivityEventType | null;
  authorName: string;
  body: string;
  meta?: {
    images?: TaskChatImage[];
    editedAt?: string;
    from?: string;
    to?: string;
    postponed?: boolean;
    added?: string[];
    removed?: string[];
    archived?: boolean;
    text?: string;
    [key: string]: unknown;
  } | null;
  reactions?: Record<string, string[]> | null;
  deleted?: boolean;
  createdAt: string;
  updatedAt: string;
}




