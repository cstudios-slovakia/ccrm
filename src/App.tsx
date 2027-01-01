import { useState, useEffect, useLayoutEffect, useMemo, useRef, lazy, Suspense, type ComponentType, type MouseEvent as ReactMouseEvent } from "react";
import { Sidebar } from "./components/Sidebar";
import { Header } from "./components/Header";
import type { TaskHubData } from "./components/tasks/MultiCalendarPanel";
import { TimeTrackingProvider } from "./hooks/useTimeTracking";
import { buildDemoDirectory } from "./components/whatsapp/demo/demoDirectory";
import { crmHashForRecord } from "./components/whatsapp/lib/routes";
import { ProjectRequestDialog } from "./components/timeTracking/ProjectRequestDialog";
import { PresenceDialog } from "./components/timeTracking/PresenceDialog";
import { TaskStatusTimerBridge } from "./components/timeTracking/TaskStatusTimerBridge";
import { reportLocalTaskEdit } from "./utils/taskStatusTimerHook";
import type { TimeDeps } from "./components/timeTracking/shared";
import { canEditTask as userMayEditTask, keepTaskPeopleIds } from "./utils/taskSelectors";
import { composerOriginFrom, type ComposerOrigin } from "./components/tasks/composer/composerModel";
import { TableFullscreenEnhancer } from "./components/ui/TableFullscreenEnhancer";
import { PerfDiagnosticsGate } from "./components/ui/PerfDiagnosticsGate";
import type { Lead, UserProfile, RolePermission, Task, RecurringTaskTemplate, UnifiedEntryRegistry, UnifiedEntryRow, CustomDashboard, TaskSettings, ProjectType, ProjectAttribute, Project, Warehouse, Supplier, WarehouseItem, WarehouseStock, WarehouseBatch, WarehouseMovement, FinancialCategory, ClientCategory, ClientContact, OfferCategory, FinancialRecord, FinancialOperatingMode, FinancialSimplifiedTable, InvoiceOffer, CompanyBillingSettings, ExternalInvoicingConfig, AiCustomTemplate, LeadAssignmentSettings, ProjectAutoCreateSettings, Employee, EmployeeSalary, EmployeeVacation, EmployeeSettings, Order, Ticket, SupportContract, TicketStatusDef, TicketSystemSettings } from "./types";
import { clearedSecretKeys } from "./utils/secretClears";
import { findSelf, isDifferentSessionUser } from "./utils/sessionIdentity";
import { DEFAULT_LEAD_ASSIGNMENT, normalizeLeadAssignment } from "./utils/leadAssignment";
import { normalizeLeadAttributes } from "./utils/leadAttributes";
import { DEFAULT_PROJECT_AUTO_CREATE, normalizeProjectAutoCreate } from "./utils/projectAutoCreate";
import { DEFAULT_TASK_SETTINGS, normalizeTaskSettings } from "./utils/taskConclusion";
import { defaultProjectStatus, normalizeProjectStatusDefs, type ProjectStatusDef } from "./utils/projects";
import { normalizeInvoiceStatusDefs, normalizeOfferStatusDefs, type OfferStatusDef } from "./utils/offerStatuses";
import { normalizePriceLevels, type PriceLevel } from "./utils/priceLevels";
import { ProjectStatusesProvider } from "./hooks/useProjectStatuses";
import { normalizeOrderStatusDefs, type OrderStatusDef } from "./utils/orders";
import { OrderStatusesProvider } from "./hooks/useOrderStatuses";
import { TaskSettingsProvider } from "./hooks/useTaskSettings";
import { RecurringTemplatesProvider } from "./hooks/useRecurringTemplates";
import { normalizeTicketStatuses, normalizeTicketSettings, isClosedTicketStatus } from "./utils/tickets";
import { normalizeLeadStateSla, type LeadStateSla } from "./utils/leadSla";
import { isSystemMailConfigured } from "./utils/taskReminders";
import {
  requestBrowserNotificationPermission,
  sendTaskPushNotification,
  getBrowserNotificationPermission,
  registerWebPushSubscription,
} from "./utils/browserNotifications";
import { isDoneTaskState, tasksFromServer } from "./utils/projectTasks";
import { sanitizeTimerActions, type TaskStateTimerActions } from "./utils/taskStateTimerActions";
import { normalizeListIds, type ListIds } from "./utils/listIds";
import { computeSettingsSig, computePushSig, computeEmptyDeltaPushSig } from "./utils/settingsSig";
import { adoptWrittenVersions, advanceSettingsBaseline, changedSettings, rolesToSend, settingsEligible, takeSettingsBaseline, type SettingsBaseline } from "./utils/settingsDelta";
import { agencyRightsFrom } from "./utils/agencyRights";
import { VERSION } from "./utils/version";
import { reconcileInvoiceMovements } from "./utils/invoiceFinanceBridge";
import { materializeDueCharges } from "./utils/recurringRuleDeletion";
import { todayLocal, formatTimestampLocalized } from "./utils/localTime";
import { parseAppHash, workspaceResetKey } from "./utils/hash";
import { useWorkspaceScrollReset } from "./utils/workspaceScroll";
import { isClientRecord, recordHref } from "./utils/clientRecord";
import { hasLaunchIntent } from "./utils/launchIntent";
import { useAppBadge } from "./utils/appBadge";
import { PwaInstallBanner } from "./components/PwaInstallBanner";
import { HOME_DASHBOARD_ID, buildDefaultHomeDashboard } from "./utils/dashboardWidgets";
import { SOCIAL_MEDIA_ENABLED } from "./utils/featureFlags";
import type { MeetingNote } from "./components/MeetingRoomView";
import { getTranslation, formatTranslation } from "./utils/translations";
import {
  DEFAULT_LANGUAGE,
  isLang,
  personalLanguage,
  readCachedSystemLanguage,
  readRememberedLanguage,
  resolveLanguage,
  writeCachedSystemLanguage,
  writeRememberedLanguage,
} from "./utils/languagePrefs";
import { orderLeadStates } from "./utils/leadStates";
import { buildAccess, firstAllowedRoute, permissionKeyForRoute } from "./utils/permissions";
import { employeeRightsFrom } from "./utils/employeeRights";
import { AccessDeniedView } from "./components/AccessDeniedView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AiKeyBanner } from "./components/ui/AiKeyBanner";
import { ModuleSetupRequired } from "./components/ui/ModuleSetupRequired";
import { isPersonalMailboxConfigured, isVectorDbConfigured } from "./utils/moduleRequirements";
import { listMyConnectors } from "./utils/companyMailboxes";
import { hasOpenAiKey, openAiSettings } from "./utils/aiConfig";
import { QuickAddClientProvider } from "./components/ui/QuickAddClient";
import type { CopilotCorner } from "./components/executive/FloatingCopilotOrb";
import { allowedQuickAdd } from "./utils/quickAdd";
import { NotificationSidebar, useNotifications } from "./components/notifications/NotificationSidebar";
import { AuroraBackground } from "./components/ui/AuroraBackground";
import { EntityScope } from "./components/tremor/EntityScope";
import { resolveRouteEntityHex } from "./utils/entityAccent";
import { useCurrentScreenContext } from "./hooks/useCurrentScreenContext";
import { RefreshCw, AlertOctagon, Trash2, Copy, Brain, Mail, Bell, X, Plus, ArrowUpRight } from "lucide-react";
import { AppLoadingScreen } from "./components/AppLoadingScreen";
import { getStoredTheme, getStoredThemeMode, isThemeMode, startThemeWatcher, type Appearance, type ThemeMode } from "./utils/theme";
import { startViewSizeWatcher } from "./utils/viewSize";
import { adoptPulledVersions, recordBaseFor, recordVersionStore, settleRecordVersions, versionDropMark, withoutDroppedSince, type RecordVersions } from "./utils/recordVersions";
import { adoptServerChange, baselineOf, diffRecords, FINANCIAL_BLOB_KEYS, omitUnchangedGithubPairing, skipHoldsBaseline, skipIsLostWork, withStockRowIds, type FinancialBlobKey, type RecordBaseline } from "./utils/syncDiff";
import { pickerProjectTypes, withPickerClients, workableProjectStubs } from "./utils/workableProjects";
import { canCreateProjectFromTime, createPickerProject } from "./components/timeTracking/createPickerProject";
import { EMPTY_READ_SCOPE, parseReadScope, sameReadScope, type ReadScope } from "./utils/readScope";
import { ReadScopeContext } from "./hooks/useReadScope";
import { WhatsAppLinksContext } from "./hooks/useWhatsAppLinks";
import { EMPTY_WHATSAPP_DATA, parseWhatsAppData, sameWhatsAppData, type WhatsAppData } from "./utils/whatsappLinks";
import { adoptableSessionUser } from "./utils/sessionUser";
import { beginPull, onDeletionRefused, pendingDeletionIds, pendingDeletionRecords, withoutPendingDeletions } from "./utils/pendingDeletions";
import { encodePendingPush, NOT_SAVED_TOAST, PENDING_PUSH_STORAGE_KEY, usePendingPushReplay } from "./hooks/usePendingPushReplay";
import { createUndoQueue } from "./utils/undoQueue";
import { asLang, restoredMessage } from "./utils/undoMessages";
import { fetchWithTimeout, runInSyncOrder, setPageClosing, SYNC_WRITE_TIMEOUT_MS, syncTail, whenWritesSettled } from "./utils/syncOrder";
import { runDeleteNow } from "./utils/undoable";
import { UndoToast } from "./components/ui/UndoToast";
import { hasPersistentStorage } from "./utils/safeStorage";
import { LicenseBanner } from "./components/LicenseBanner";
import { PasskeySetupOffer } from "./components/PasskeySetupOffer";
import type { LoginMethod } from "./utils/passkeys";
import { useModuleCatalog } from "./utils/moduleCatalog";
import { countActive, shouldMarkModuleWizardPending, shouldShowModuleWizard } from "./utils/moduleWizard";
import { fetchLicenseState } from "./utils/licenseApi";
import type { LicenseState } from "./utils/license";
import type { UserPrefs, UserPrefsApi } from "./utils/userPrefs";
import {
  DEFAULT_USER_PREFS,
  UserPrefsContext,
  clearLegacyPrefs,
  hasStoredPrefs,
  parseUserMetadata,
  readLegacyPrefs,
  readUserPrefs,
} from "./utils/userPrefs";
import {
  clearLegacyStartMenuLayout,
  readLegacyStartMenuLayout,
} from "./utils/startMenuLayout";
import type { SidebarGroup } from "./utils/sidebarLayout";
import { ShellWidgetsProvider } from "./components/shell/ShellWidgetsContext";
import { StickyBackProvider } from "./components/shell/StickyBackContext";
import type { FinancialTrendSettings } from "./utils/financialTrend";
import {
  EMPTY_FINANCIAL_TREND,
  clearLegacyFinancialTrend,
  isFinancialTrendEmpty,
  normalizeFinancialTrend,
  readLegacyFinancialTrend,
} from "./utils/financialTrend";
import { flushPendingSaves } from "./utils/pendingSaves";
import { updatePwaManifest } from "./utils/pwaManifest";
import { PRODUCT_NAME, normalizeSystemTitleOverride, resolveSystemTitle, resolveTitleWithProduct, setSystemTitle } from "./utils/brand";
import { HoldToConfirmButton } from "./components/ui/HoldToConfirm";
import { clearErrorLogsWithUndo } from "./utils/errorLogs";
import { setNameOrderEmployees, setNameOrderLanguage } from "./utils/nameOrder";
import { DASHBOARD_SECTION_ALIASES, DASHBOARD_SECTION_LABEL_KEY, LEGACY_WIDGET_DASHBOARD, NEW_DASHBOARD_EDITION } from "./utils/dashboardSection";

/**
 * Routes whose whole purpose depends on OpenAI. Visiting one without a
 * configured key gets the AiKeyBanner above the view. Views that merely have an
 * AI corner (clients, leads) are deliberately absent — they mount the banner
 * next to the affected section instead of over the whole screen.
 */
const AI_DEPENDENT_TABS = ["rag_ai", "automation", "meetings", "email"];

// Upper bound for one /sync.php poll (probe or full pull). Past this the request
// is abandoned so the next 5s tick can try again instead of waiting on a hung socket.
const SYNC_REQUEST_TIMEOUT_MS = 30_000;

/** The company's own brand name only ("" = default). Not `crm_system_name`, which holds the resolved name for index.html's boot title. */
const SYSTEM_NAME_OVERRIDE_KEY = "crm_system_name_override";

// Helper for resilient lazy loading: automatically reloads page if a build update changed chunk hash filenames
const safeLazy = <T extends ComponentType<any>>(importFn: () => Promise<{ default: T }>) =>
  lazy(async () => {
    try {
      return await importFn();
    } catch (error: any) {
      const isChunkError = error && (
        error.name === "ChunkLoadError" ||
        (error.message && (
          error.message.includes("Failed to fetch dynamically imported module") ||
          error.message.includes("Importing a module script failed") ||
          error.message.includes("Loading chunk")
        ))
      );
      // The auto-reload is rate-limited through sessionStorage. When the browser
      // forbids storage we fall back to an in-memory stand-in, which starts empty
      // after every reload — the limiter would never trip and a genuinely missing
      // chunk would reload the page forever. In that case we let the error reach
      // the ErrorBoundary, which offers the user a manual reload instead.
      if (isChunkError && hasPersistentStorage("sessionStorage")) {
        const reloadKey = "ccrm_chunk_reload";
        const lastReload = sessionStorage.getItem(reloadKey);
        const now = Date.now();
        if (!lastReload || now - parseInt(lastReload, 10) > 10000) {
          sessionStorage.setItem(reloadKey, now.toString());
          window.location.reload();
        }
      }
      throw error;
    }
  });

// The edition switch picks the Performance Dashboard: the KPI overview, or the one every customer keeps.
const Dashboard = safeLazy(() => NEW_DASHBOARD_EDITION
  ? import("./components/Dashboard").then(m => ({ default: m.Dashboard }))
  : import("./components/LegacyPerformanceDashboard").then(m => ({ default: m.Dashboard })));
const SettingsView = safeLazy(() => import("./components/SettingsView").then(m => ({ default: m.SettingsView })));
const LeadsDatagrid = safeLazy(() => import("./components/LeadsDatagrid").then(m => ({ default: m.LeadsDatagrid })));
const ClientsView = safeLazy(() => import("./components/ClientsView").then(m => ({ default: m.ClientsView })));
const NewsletterView = safeLazy(() => import("./components/newsletter/NewsletterView").then(m => ({ default: m.NewsletterView })));
const FilesView = safeLazy(() => import("./components/FilesView").then(m => ({ default: m.FilesView })));
const PersonalSettingsView = safeLazy(() => import("./components/PersonalSettingsView").then(m => ({ default: m.PersonalSettingsView })));
const EmailView = safeLazy(() => import("./components/EmailView").then(m => ({ default: m.EmailView })));
const RagAiView = safeLazy(() => import("./components/RagAiView").then(m => ({ default: m.RagAiView })));
const SaiModule = safeLazy(() => import("./components/sai/SaiModule").then(m => ({ default: m.SaiModule })));
const ProjectsView = safeLazy(() => import("./components/ProjectsView").then(m => ({ default: m.ProjectsView })));
import { RoomsDialogHost } from "./components/rooms/RoomsDialogHost";
import { backdropDismiss } from "./hooks/useOutsideDismiss";
const MeetingRoomView = safeLazy(() => import("./components/MeetingRoomView").then(m => ({ default: m.MeetingRoomView })));
const UnifiedEntryView = safeLazy(() => import("./components/UnifiedEntryView").then(m => ({ default: m.UnifiedEntryView })));
const DynamicDashboardView = safeLazy(() => import("./components/DynamicDashboardView").then(m => ({ default: m.DynamicDashboardView })));
const UpdateNotesView = safeLazy(() => import("./components/UpdateNotesView").then(m => ({ default: m.UpdateNotesView })));
const AutomationView = safeLazy(() => import("./components/AutomationView").then(m => ({ default: m.AutomationView })));
const SocialMediaView = safeLazy(() => import("./components/SocialMediaView").then(m => ({ default: m.SocialMediaView })));
const WarehouseView = safeLazy(() => import("./components/WarehouseView").then(m => ({ default: m.WarehouseView })));
const FinancialManagementView = safeLazy(() => import("./components/FinancialManagementView").then(m => ({ default: m.FinancialManagementView })));
const PriceOffersView = safeLazy(() => import("./components/PriceOffersView").then(m => ({ default: m.PriceOffersView })));
const EmployeesView = safeLazy(() => import("./components/employees/EmployeesView").then(m => ({ default: m.EmployeesView })));
const RoomsPage = safeLazy(() => import("./components/rooms/RoomsPage").then(m => ({ default: m.RoomsPage })));
const DevicesPage = safeLazy(() => import("./components/devices/DevicesPage").then(m => ({ default: m.DevicesPage })));
const AgencyView = safeLazy(() => import("./components/agency/AgencyView").then(m => ({ default: m.AgencyView })));
const OrdersView = safeLazy(() => import("./components/OrdersView").then(m => ({ default: m.OrdersView })));
const TicketsView = safeLazy(() => import("./components/TicketsView").then(m => ({ default: m.TicketsView })));
const PublicProjectTicketsView = safeLazy(() => import("./components/PublicProjectTicketsView").then(m => ({ default: m.PublicProjectTicketsView })));
const LoginView = safeLazy(() => import("./components/LoginView").then(m => ({ default: m.LoginView })));
const TaskDashboardView = safeLazy(() => import("./components/TaskDashboardView").then(m => ({ default: m.TaskDashboardView })));
const TaskDetailView = safeLazy(() => import("./components/TaskDetailView").then(m => ({ default: m.TaskDetailView })));
const AdvancedTaskView = safeLazy(() => import("./components/tasks/advanced/AdvancedTaskView").then(m => ({ default: m.AdvancedTaskView })));
const TimeTrackingView = safeLazy(() => import("./components/timeTracking/TimeTrackingView").then(m => ({ default: m.TimeTrackingView })));
const WhatsAppModule = safeLazy(() => import("./components/whatsapp/WhatsAppModule").then(m => ({ default: m.WhatsAppModule })));
const QuickTaskModal = safeLazy(() => import("./components/QuickTaskModal").then(m => ({ default: m.QuickTaskModal })));
const InstallerWizard = safeLazy(() => import("./components/InstallerWizard").then(m => ({ default: m.InstallerWizard })));
const FilePreviewPane = safeLazy(() => import("./components/FilePreviewPane"));
const FloatingCopilotOrb = safeLazy(() => import("./components/executive/FloatingCopilotOrb").then(m => ({ default: m.FloatingCopilotOrb })));
const CopilotSidebar = safeLazy(() => import("./components/executive/CopilotSidebar").then(m => ({ default: m.CopilotSidebar })));
const ModuleSetupWizard = safeLazy(() => import("./components/ModuleSetupWizard").then(m => ({ default: m.ModuleSetupWizard })));


const EMPTY_DEMO_DIRECTORY = { get: () => null, search: () => [] };

function App() {
  const activePushesRef = useRef(0);
  const visiblePushesRef = useRef(0);
  const lastPushTimeRef = useRef(0);
  // Set when the server refused a record as a conflict (someone else wrote it
  // after our last pull). Our copy of that record is stale, and re-sending it
  // once baseSyncedAt has moved on would pass the server's guard and overwrite
  // the newer row. The poller answers this with a full pull as soon as the
  // post-push quiet window closes, instead of waiting for dataVersion to move.
  const pullAfterConflictRef = useRef(false);
  // Set when a push is rejected with 401 (session expired) so the unsaved
  // change can be replayed after the user re-authenticates.
  const pendingPushRef = useRef(false);
  // Latest-value refs so a push that updates one entity never ships a stale copy of the
  // others (sync.php destructively replaces each collection, so a stale array would delete
  // freshly-created rows — the root cause of "assignment/recording resets" bugs).
  const leadsRef = useRef<Lead[]>([]);
  const tasksRef = useRef<Task[]>([]);
  const recurringTasksRef = useRef<RecurringTaskTemplate[]>([]);
  const rolesRef = useRef<RolePermission[]>([]);
  const usersRef = useRef<UserProfile[]>([]);
  const meetingNotesRef = useRef<MeetingNote[]>([]);
  const integrationsConfigRef = useRef<any>(null);
  // What this tab may save of the settings (utils/settingsDelta.ts): only the keys the user changed since the
  // server last gave them, never before a pull for the signed-in user, never from a render older than the
  // last pull. The pull number, the baseline and the stored versions the server echoes back (settingsBase).
  const settingsEpochRef = useRef(0);
  const settingsBaselineRef = useRef<SettingsBaseline | null>(null);
  const settingsVersionsRef = useRef<Record<string, string> | null>(null);
  // Integration secrets the user emptied since the last push. Sent once as
  // `clearSecrets`; without it the server keeps a stored secret when it receives a blank.
  const pendingClearSecretsRef = useRef<Set<string>>(new Set());
  // The unified-entry registry as the server last sent or accepted it. Every push
  // carries the registry whole (sync.php walks it to reach each entry's rows), and
  // sync.php refuses it from anyone without general_config edit. That refusal is
  // only lost work when the registry differs from this; otherwise every push by
  // such a user warned "Some changes were not saved".
  const unifiedEntriesSigRef = useRef<string | null>(null);
  const unifiedEntriesRef = useRef<UnifiedEntryRegistry[]>([]);
  const unifiedEntriesDataRef = useRef<Record<string, UnifiedEntryRow[]>>({});
  const customDashboardsRef = useRef<CustomDashboard[]>([]);
  const projectTypesRef = useRef<ProjectType[]>([]);
  const projectsRef = useRef<Project[]>([]);
  const warehousesRef = useRef<Warehouse[]>([]);
  const suppliersRef = useRef<Supplier[]>([]);
  const warehouseItemsRef = useRef<WarehouseItem[]>([]);
  const warehouseStockRef = useRef<WarehouseStock[]>([]);
  const warehouseBatchesRef = useRef<WarehouseBatch[]>([]);
  const warehouseMovementsRef = useRef<WarehouseMovement[]>([]);
  const financialCategoriesRef = useRef<FinancialCategory[]>([]);
  const financialRecordsRef = useRef<FinancialRecord[]>([]);
  const invoicesOffersRef = useRef<InvoiceOffer[]>([]);
  const aiCustomTemplatesRef = useRef<AiCustomTemplate[]>([]);
  const clientCategoriesRef = useRef<ClientCategory[]>([]);
  const clientContactsRef = useRef<ClientContact[]>([]);
  const offerCategoriesRef = useRef<OfferCategory[]>([]);
  const financialTrendRef = useRef<FinancialTrendSettings>(EMPTY_FINANCIAL_TREND);
  const financialModeRef = useRef<FinancialOperatingMode>("connected");
  const financialSimplifiedTableRef = useRef<FinancialSimplifiedTable>({});
  const companyBillingSettingsRef = useRef<CompanyBillingSettings | null>(null);
  const invoiceStatusesRef = useRef<OfferStatusDef[]>(normalizeInvoiceStatusDefs(null));
  const invoicingIntegrationsRef = useRef<ExternalInvoicingConfig | null>(null);
  const employeesRef = useRef<Employee[]>([]);
  const employeeSalariesRef = useRef<EmployeeSalary[]>([]);
  const employeeVacationsRef = useRef<EmployeeVacation[]>([]);
  const employeeSettingsRef = useRef<EmployeeSettings | null>(null);
  // What the server last showed this session. The push echoes the blob on every
  // save; when it still matches, leave it out so a role that may read People but
  // not edit general settings is not told the echo failed to save.
  const employeeSettingsSigRef = useRef<string | null>(null);
  // The role registry as the server last gave it (or this tab last saved): a save carries roles only when they differ.
  const rolesSigRef = useRef<string | null>(null);
  // The same for the three finance blobs, which are sent whole on every push. A
  // role without finance edit (or read) was told after every save — the first one
  // right after login — that these had not reached the server.
  const financialBlobSigRef = useRef<Record<FinancialBlobKey, string | null>>({
    financialTrend: null, financialMode: null, financialSimplifiedTable: null,
  });
  const ticketsRef = useRef<Ticket[]>([]);
  const supportContractsRef = useRef<SupportContract[]>([]);
  // DB clock from the last GET/POST. Sent back as baseSyncedAt so the server can
  // avoid deleting records a concurrent user added after our snapshot.
  const baseSyncedAtRef = useRef<string | null>(null);
  // Serializes outbound pushes so two near-simultaneous saves (e.g. a rename that
  // triggers both a leads push and the settings-effect push) commit in order and
  // cannot revert each other on the server.
  // Signature of the settings we last knew the SERVER held. The settings-sync
  // effect pushes ONLY when the live settings diverge from this — i.e. a genuine
  // user edit — and never when the change came from applying the server's own
  // data. Without this the app echoes the loaded settings straight back and the
  // saving indicator flashes on every page load / poll. (A boolean "skip first
  // run" flag is not enough: the first run is often consumed by the pre-session
  // 401 bootstrap, before the real settings even arrive.)
  const lastSyncedSettingsSigRef = useRef<string | null>(null);
  const lastAppliedSettingsJsonRef = useRef<string | null>(null);
  const [settingsPullTick, setSettingsPullTick] = useState(0); // re-runs the settings effect after each pull
  // Pending debounced settings push (see the settings-sync effect). Non-null means a
  // settings edit is on screen but not yet on its way to the server, which the
  // beforeunload guard has to treat exactly like an in-flight save.
  const settingsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pending debounced preference push (filter chips, sort order, UI toggles).
  // Kept separate from `settingsPushTimerRef` so filter clicks react in 1 frame
  // without flashing "Saving..." or triggering the unload warning dialog.
  const prefPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushStateToServerRef = useRef<(...args: any[]) => Promise<void>>(async () => {});
  const flushPrefPushRef = useRef<() => void>(() => {});
  // Minute-granular local date string (YYYY-MM-DD) for Sidebar overdue badges.
  const [todayKey, setTodayKey] = useState(() => todayLocal());
  // Signature of the full push payload the server last confirmed (via a successful
  // push or a fresh poll pull). A 401'd push only counts as a "lost" edit — worth
  // alarming the user about and replaying after re-login — when its content
  // actually diverges from this. With no confirmed baseline yet (e.g. before
  // the initial authenticated sync), there is no evidence that a rejected
  // background push represents a user edit, so it must stay silent.
  const lastConfirmedPushSigRef = useRef<string | null>(null);
  // Per-entity baseline of what the server is known to hold (see diffRecords).
  // Rebuilt from every full pull, advanced after every accepted push. Empty means
  // "nothing confirmed yet" and forces a full send.
  const syncedRecordsRef = useRef<Record<string, RecordBaseline>>({});
  const ueSyncedRecordsRef = useRef<Record<string, RecordBaseline>>({});
  const recordVersionsRef = recordVersionStore; // record version of each record, from the pull and the answers of saves (utils/recordVersions.ts)
  // A pull's baseline, held until the render that puts the pulled records into the
  // state refs commits (see the layout effect after the refs). Adopted any earlier,
  // a push in between diffed the old, possibly still empty, state against the new
  // baseline and named every record deleted.
  const stagedBaselineRef = useRef<{ records: Record<string, RecordBaseline>; ue: Record<string, RecordBaseline>; versions: RecordVersions; since?: number } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSyncIndicatorVisible, setIsSyncIndicatorVisible] = useState(false);
  const [isInstalled, setIsInstalled] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [dbInfo, setDbInfo] = useState<{ host: string; port: string; name: string; user: string; type?: string } | null>(null);

  const getTabFromHash = () => {
    const rawHash = window.location.hash.replace("#", "");
    // Split the query off on "?" only, and the alias-able base off on the first
    // "/" only. Splitting on /[/?]/ at once turned "settings/managers" into
    // "settings?managers": every sub-path (settings sections, unified edit ids,
    // warehouse/financial sub-views) was dropped, and a settings section click
    // did nothing. The rest of the route keeps its original case, because
    // client-/user- routes carry names.
    const qIdx = rawHash.indexOf("?");
    const pathRaw = qIdx === -1 ? rawHash : rawHash.slice(0, qIdx);
    const queryRaw = qIdx === -1 ? "" : rawHash.slice(qIdx + 1);
    const slashIdx = pathRaw.indexOf("/");
    const baseRaw = slashIdx === -1 ? pathRaw : pathRaw.slice(0, slashIdx);
    const subPath = slashIdx === -1 ? "" : pathRaw.slice(slashIdx);
    const hashLower = baseRaw.toLowerCase();

    // Map common synonyms & aliases directly to canonical app tabs
    const aliasMap: Record<string, string> = {
      ...DASHBOARD_SECTION_ALIASES,
      finances: "financial",
      financials: "financial",
      cashflow: "financial",
      finance: "financial",
      penzugy: "financial",
      penzugyek: "financial",
      offers: "invoices",
      // Invoices are listed in the Documents registry, not in the Price Offers module.
      invoice: "files",
      szamlak: "files",
      faktury: "files",
      kanban: "tasks",
      task: "tasks",
      meeting: "meetings",
      documents: "files",
      social: "social_media",
      client: "clients",
      lead: "leads",
      project: "projects",
      order: "orders",
      objednavky: "orders",
      rendelesek: "orders",
      ticket: "tickets",
      podpora: "tickets",
      support: "tickets",
      employee: "employees",
      salaries: "employees",
      salary: "employees",
      vacation: "employees",
      vacations: "employees",
      mzdy: "employees",
      berek: "employees",
    };

    if (hashLower === "my-employment" || hashLower === "my_employment" || hashLower === "myemployment") {
      return "employees/me";
    }

    const resolvedBase = aliasMap[hashLower] || hashLower;

    if (resolvedBase.startsWith("client-") || resolvedBase.startsWith("lead-") || resolvedBase.startsWith("user-") || resolvedBase.startsWith("project-") || resolvedBase.startsWith("task-") || resolvedBase.startsWith("employee-") || resolvedBase.startsWith("ue_") || resolvedBase.startsWith("dash_") || resolvedBase.startsWith("settings") || resolvedBase.startsWith("warehouse") || resolvedBase.startsWith("financial") || resolvedBase.startsWith("invoices") || resolvedBase.startsWith("orders") || resolvedBase.startsWith("order-") || resolvedBase.startsWith("tickets") || resolvedBase.startsWith("ticket-") || resolvedBase.startsWith("public-tickets") || resolvedBase.startsWith("sai") || resolvedBase.startsWith("automation") || resolvedBase.startsWith("employees") || resolvedBase.startsWith("agency") || resolvedBase.startsWith("rooms") || resolvedBase.startsWith("devices")) {
      // An alias maps to its canonical tab; anything else keeps its original case.
      const route = (aliasMap[hashLower] || baseRaw) + subPath;
      return queryRaw ? `${route}?${queryRaw}` : route;
    }
    const validTabs = ["dashboard", "overview", "leads", "clients", "invoices", "orders", "tickets", "tasks", "files", "personal-settings", "email", "rag_ai", "sai", "automation", "meetings", "projects", "time-tracking", "whatsapp", "newsletter", "updates", "warehouse", "financial", "employees", "agency", "rooms", "devices", ...(SOCIAL_MEDIA_ENABLED ? ["social_media"] : [])];
    if (typeof window !== "undefined" && (window.location.search.includes("embed=tasks") || window.location.search.includes("embed=true"))) {
      if (!hashLower || hashLower === "" || hashLower === "dashboard") {
        return "tasks";
      }
    }
    if (!validTabs.includes(resolvedBase)) return "dashboard";
    const route = resolvedBase + subPath;
    return queryRaw ? `${route}?${queryRaw}` : route;
  };

  const [activeTab, setActiveTab] = useState(getTabFromHash);
  useWorkspaceScrollReset(activeTab);
  // The WhatsApp module keeps its frame alive (hidden) once opened, so coming back is instant and the badge stays live.
  const [whatsappOpened, setWhatsappOpened] = useState(false);
  const [whatsappUnread, setWhatsappUnread] = useState(0);
  useEffect(() => {
    if (activeTab.split("?")[0].split("/")[0].toLowerCase() === "whatsapp") setWhatsappOpened(true);
  }, [activeTab]);
  const [isInitialSyncResolved, setIsInitialSyncResolved] = useState(false);

  // Executive Copilot State
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [copilotCorner, setCopilotCorner] = useState<CopilotCorner>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("ccrm_copilot_corner") as CopilotCorner;
      if (saved && ["bottom-right", "bottom-left", "top-right", "top-left"].includes(saved)) {
        return saved;
      }
    }
    return "bottom-right";
  });
  type ToastPayload = {
    // Identity, not the message text: two saves in a row raise the same wording,
    // and matching on the text let the first toast's timer close the second one early.
    id: number;
    message: string;
    variant: "info" | "error" | "warning";
    action?: { label: string; onClick: () => void };
  };
  const [toast, setToast] = useState<ToastPayload | null>(null);
  // The Undo toast has its own slot: an ordinary toast raised a moment later (a
  // save confirmation, an error) must not replace it and take the Undo button away.
  const [undoToast, setUndoToast] = useState<{
    actionId: string;
    message: string;
    undoLabel: string;
    durationMs: number;
  } | null>(null);
  const undoQueueRef = useRef(createUndoQueue());
  // Set while the page is going away, so the final push is sent with keepalive.
  const unloadingRef = useRef(false);
  const flushSyncRef = useRef<() => void>(() => {});
  // Set while the finance ledger still holds the movement of an invoice deleted under an open undo window.
  const ledgerStaleRef = useRef(false);
  // The invoices that were deleted under an open undo window; their movements go once it has closed.
  const ledgerHeldRef = useRef<InvoiceOffer[]>([]);
  const [previewFile, setPreviewFile] = useState<{ url: string; name: string } | null>(null);
  const toastIdRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A toast raised while a save is still in flight waits here instead of going on
  // screen next to the "Saving…" pill — the two contradict each other, and users
  // read "Ukladá sa…" and "…bol úspešne uložený!" side by side as a broken app.
  // It is released the moment the save lands (see the flush effect below).
  const pendingToastRef = useRef<ToastPayload | null>(null);
  const pendingToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Puts a toast on screen and (re)arms its auto-dismiss timer. Only touches refs
  // and setState, so the copy captured by the window.showToast installer stays valid.
  const displayToast = (next: ToastPayload) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = null;
    setToast(next);
    // Toasts carrying an action stay until the user acts on them or dismisses them.
    if (!next.action) {
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        setToast(curr => (curr?.id === next.id ? null : curr));
      }, 5000);
    }
  };

  const flushPendingToast = () => {
    const held = pendingToastRef.current;
    if (pendingToastTimerRef.current) clearTimeout(pendingToastTimerRef.current);
    pendingToastTimerRef.current = null;
    if (!held) return;
    pendingToastRef.current = null;
    displayToast(held);
  };
  const flushPendingToastRef = useRef(flushPendingToast);
  flushPendingToastRef.current = flushPendingToast;

  // Release the held toast as soon as the save that suppressed it finishes, so the
  // user reads one banner at a time: "Ukladá sa…" first, then "…bol úspešne uložený!".
  useEffect(() => {
    if (isSyncIndicatorVisible) return;
    flushPendingToastRef.current();
  }, [isSyncIndicatorVisible]);

  useEffect(() => {
    (window as any).previewFile = (url: string, name: string) => {
      setPreviewFile({ url, name });
    };

    (window as any).showToast = (
      message: string,
      actionOrVariant?: { label: string; onClick: () => void } | "error" | "warning",
      explicitVariant?: "error" | "warning"
    ) => {
      // A dozen call sites put a severity string in the second slot instead of an
      // action. Taken literally that produced a toast with an empty action button
      // that never auto-dismissed, so normalise the two shapes here. A caller that
      // needs both — an actionable failure, e.g. "AI key missing / Open settings"
      // — passes the severity in the third slot.
      const action = actionOrVariant && typeof actionOrVariant === "object" ? actionOrVariant : undefined;
      const variant: ToastPayload["variant"] =
        explicitVariant ||
        (actionOrVariant === "error" || actionOrVariant === "warning" ? actionOrVariant : "info");
      const next: ToastPayload = { id: ++toastIdRef.current, message, variant, action };
      // visiblePushesRef is bumped the moment a save is queued (not when the request
      // actually starts), because callers fire their success toast synchronously right
      // after asking for the push — this check would otherwise always miss.
      if (visiblePushesRef.current > 0) {
        pendingToastRef.current = next;
        if (pendingToastTimerRef.current) clearTimeout(pendingToastTimerRef.current);
        // Safety valve: a stalled or very slow push must never swallow the message.
        pendingToastTimerRef.current = setTimeout(() => flushPendingToastRef.current(), 4000);
        return;
      }
      displayToast(next);
    };

    // Archive/delete with Undo. Shown immediately (never held back behind a save —
    // the delay would eat the undo window) and settled exactly once: Undo runs
    // onUndo; expiry, ×, a newer undo toast, pagehide and logout run onCommit.
    window.showUndoToast = (opts: UndoToastOptions) => {
      const queue = undoQueueRef.current;
      const actionId = queue.register({
        onUndo: () => {
          opts.onUndo();
          const stored = window.localStorage?.getItem("crm_language");
          displayToast({
            id: ++toastIdRef.current,
            message: restoredMessage(stored === "en" || stored === "hu" ? stored : "sk"),
            variant: "info",
          });
        },
        onCommit: opts.onCommit,
      });
      // register() has just committed whatever was pending before this action.
      setUndoToast({ actionId, message: opts.message, undoLabel: opts.undoLabel, durationMs: opts.durationMs ?? 6000 });
    };
    window.ccrmFlushSync = () => flushSyncRef.current();
    // Invoices the server did not delete keep their ledger entries.
    const offRefused = onDeletionRefused((key, ids) => {
      if (key === "invoicesOffers") ledgerHeldRef.current = ledgerHeldRef.current.filter((inv) => !ids.includes(inv.id));
    });
    return () => {
      delete window.showUndoToast;
      delete window.ccrmFlushSync;
      offRefused();
    };
  }, []);

  // A shown archive/delete must never be dropped: when the page is hidden or
  // closed, every pending action is committed and the push is flushed (with
  // keepalive, so the request outlives the page).
  useEffect(() => {
    const commitAll = (unloading: boolean) => {
      if (unloading) {
        unloadingRef.current = true;
        setPageClosing(true);
        flushPrefPushRef.current();
      }
      if (undoQueueRef.current.commitAll() > 0) setUndoToast(null);
    };
    const onPageHide = () => commitAll(true);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") commitAll(false);
      else { unloadingRef.current = false; setPageClosing(false); }
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Ctrl/Cmd+Z undoes the visible archive/delete — but never while the user is
  // typing, where it means "undo my text".
  useEffect(() => {
    if (!undoToast) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      e.preventDefault();
      if (undoQueueRef.current.undo(undoToast.actionId)) setUndoToast(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoToast]);
  // Only the company's OWN choice (Settings → System title) is stored; "" means
  // "none". `systemName` below is the title to display: the override, or Koperniq.
  // The product name itself (Koperniq) is not stored anywhere: see utils/brand.ts.
  const [systemNameOverride, setSystemNameOverride] = useState(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(SYSTEM_NAME_OVERRIDE_KEY);
      // First load after the update: the name older versions cached, so an install
      // that kept "CCRM" does not flash Koperniq until the server answers.
      if (stored === null) {
        const old = localStorage.getItem("crm_system_name");
        if (old && old !== PRODUCT_NAME) stored = old;
      }
    } catch (_) {}
    const override = normalizeSystemTitleOverride(stored);
    // Before the first render, so nothing paints under the wrong name.
    setSystemTitle(override);
    return override;
  });
  const systemName = resolveSystemTitle(systemNameOverride);
  // Title and product together, for the browser tab and the installed app: "Lapidea (Koperniq)".
  const systemTitleWithProduct = resolveTitleWithProduct(systemNameOverride);
  useLayoutEffect(() => {
    setSystemTitle(systemNameOverride);
    try { localStorage.setItem(SYSTEM_NAME_OVERRIDE_KEY, systemNameOverride); } catch (_) {}
  }, [systemNameOverride]);

  // Synchronize PWA manifest & mobile app title with the system title
  useEffect(() => {
    updatePwaManifest(systemNameOverride);
  }, [systemNameOverride]);
  // The company language. Starts from the last value the server reported (so a
  // reload does not flash the default) and is replaced by the server's answer,
  // which reaches even the login screen (see sync.php's 401 body).
  const [systemLanguage, setSystemLanguage] = useState<"en" | "sk" | "hu">(
    () => readCachedSystemLanguage() ?? DEFAULT_LANGUAGE
  );
  // The language on screen. Only the first paint reads the mirror; the effect
  // below owns it from then on (see utils/languagePrefs.ts for the rules).
  const [userLanguage, setUserLanguage] = useState<"en" | "sk" | "hu">(() => {
    const stored = typeof window !== 'undefined' ? localStorage.getItem("crm_language") : null;
    return isLang(stored) ? stored : readCachedSystemLanguage() ?? DEFAULT_LANGUAGE;
  });
  const currentScreenContext = useCurrentScreenContext(activeTab, userLanguage);
  // Appearance (light/dark/system/auto) and the light palette are independent:
  // switching to dark and back has to give the user their herb theme again.
  const [userTheme, setUserTheme] = useState<string>(getStoredTheme);
  const [themeMode, setThemeMode] = useState<ThemeMode>(getStoredThemeMode);
  const [appearance, setAppearance] = useState<Appearance>(
    () => (document.documentElement.getAttribute("data-appearance") === "dark" ? "dark" : "light")
  );

  // The watcher owns the actual repaint. It also has to react to the OS theme
  // flipping and to the sun rising or setting, so it reads the current choice
  // through a ref rather than being re-attached on every change.
  const themeStateRef = useRef({ mode: themeMode, palette: userTheme });
  themeStateRef.current = { mode: themeMode, palette: userTheme };
  useEffect(
    // Re-attached on every explicit change so the watcher repaints at once and
    // re-arms its timers for the mode that is now in force.
    () => startThemeWatcher(() => themeStateRef.current, setAppearance),
    [themeMode, userTheme]
  );

  // View size (docs/VIEW-SIZE.md): index.html painted the first frame; this keeps
  // the attribute true when the window crosses an Auto threshold or another tab
  // changes the setting.
  useEffect(() => startViewSizeWatcher(), []);

  // Same three-language shorthand every view uses for one-off copy that has no
  // entry in translations.ts.
  const t = (en: string, sk: string, hu: string) => userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  // Empty string means "auto" — follow the region's currency (see currencyForRegion) until an admin overrides it.
  const [systemCurrency, setSystemCurrency] = useState<string>("");

  // Meeting Room state
  const [meetingsAction, setMeetingsAction] = useState<"list" | "new" | "record">("list");
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  // The header button the composer grew out of; it shrinks back into it on close.
  const [quickTaskOrigin, setQuickTaskOrigin] = useState<ComposerOrigin | undefined>(undefined);
  const openQuickTask = (e?: ReactMouseEvent<HTMLElement>, anchor?: HTMLElement | null) => {
    setQuickTaskOrigin(composerOriginFrom(e, "plain", anchor));
    setQuickTaskOpen(true);
  };
  // Server-backed state. The real rows arrive with the first sync GET (see
  // meeting_notes / project_types / projects in sync.php) and every edit is
  // pushed back through updateMeetingNotesAndSync & friends, exactly like leads
  // and tasks below. They used to also be mirrored into localStorage as a
  // paint-ahead cache: that duplicated the server as a source of truth, went
  // stale as soon as the user opened a second device, and — because the cache
  // miss fell back to two hardcoded demo meetings — briefly showed fake
  // meetings in a real customer's CRM on any fresh browser.
  const [meetingNotes, setMeetingNotes] = useState<MeetingNote[]>([]);

  // Project Management state
  const [projectTypes, setProjectTypes] = useState<ProjectType[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  // Warehouse & Inventory Management state
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouseItems, setWarehouseItems] = useState<WarehouseItem[]>([]);
  const [warehouseStock, setWarehouseStock] = useState<WarehouseStock[]>([]);
  const [warehouseBatches, setWarehouseBatches] = useState<WarehouseBatch[]>([]);
  const [warehouseMovements, setWarehouseMovements] = useState<WarehouseMovement[]>([]);
  const [financialCategories, setFinancialCategories] = useState<FinancialCategory[]>([]);
  const [financialRecords, setFinancialRecords] = useState<FinancialRecord[]>([]);
  const [invoicesOffers, setInvoicesOffers] = useState<InvoiceOffer[]>([]);
  const [aiCustomTemplates, setAiCustomTemplates] = useState<AiCustomTemplate[]>([]);
  const [clientCategories, setClientCategories] = useState<ClientCategory[]>([]);
  const [clientContacts, setClientContacts] = useState<ClientContact[]>([]);
  const [offerCategories, setOfferCategories] = useState<OfferCategory[]>([]);
  /**
   * Manual weekly bank-balance anchors behind the finance trend chart. Shared
   * workspace data (stored in `system_settings.FINANCIAL_TREND`), not a browser
   * setting — see utils/financialTrend.ts for why it moved out of localStorage.
   */
  const [financialTrend, setFinancialTrend] = useState<FinancialTrendSettings>(EMPTY_FINANCIAL_TREND);
  const [financialMode, setFinancialMode] = useState<FinancialOperatingMode>("connected");
  const [financialSimplifiedTable, setFinancialSimplifiedTable] = useState<FinancialSimplifiedTable>({});
  const [companyBillingSettings, setCompanyBillingSettings] = useState<CompanyBillingSettings | null>(null);
  const [invoicingIntegrations, setInvoicingIntegrations] = useState<ExternalInvoicingConfig | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  // Display-only name order (surname first in Hungarian), by the language on screen; see utils/nameOrder.ts.
  setNameOrderLanguage(userLanguage);
  useMemo(() => setNameOrderEmployees(employees), [employees]);
  const [employeeSalaries, setEmployeeSalaries] = useState<EmployeeSalary[]>([]);
  const [employeeVacations, setEmployeeVacations] = useState<EmployeeVacation[]>([]);
  const [employeeSettings, setEmployeeSettings] = useState<EmployeeSettings | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const ordersRef = useRef<Order[]>([]);
  const [orderStatuses, setOrderStatuses] = useState<OrderStatusDef[]>(() => normalizeOrderStatusDefs(null));
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [supportContracts, setSupportContracts] = useState<SupportContract[]>([]);
  const [ticketStatuses, setTicketStatuses] = useState<TicketStatusDef[]>(() => normalizeTicketStatuses(null));
  const [ticketSettings, setTicketSettings] = useState<TicketSystemSettings>(() => normalizeTicketSettings(null));
  const [cerpVersion, setCerpVersion] = useState<string | null>(() => {
    if (typeof window !== "undefined" && (window as unknown as { __CERP_VERSION__?: string }).__CERP_VERSION__) {
      return (window as unknown as { __CERP_VERSION__?: string }).__CERP_VERSION__ || null;
    }
    return null;
  });

  useEffect(() => {
    const detectCerp = async () => {
      try {
        if (typeof window !== "undefined" && (window as unknown as { __CERP_VERSION__?: string }).__CERP_VERSION__) {
          setCerpVersion((window as unknown as { __CERP_VERSION__?: string }).__CERP_VERSION__ || null);
          return;
        }
        const res = await fetch("/erp/api/bootstrap.php", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.installed !== false) {
            const ver = data.version || "0.1.30-Alloy";
            setCerpVersion(ver);
            if (typeof window !== "undefined") {
              (window as unknown as { __CERP_INSTALLED__?: boolean }).__CERP_INSTALLED__ = true;
              (window as unknown as { __CERP_VERSION__?: string }).__CERP_VERSION__ = ver;
            }
          }
        }
      } catch (_) {}
    };
    detectCerp();
  }, []);
  // What the server withheld from this session (sync.php `readScope`).
  const [readScope, setReadScope] = useState<ReadScope>(EMPTY_READ_SCOPE);
  // Projects created from the time-tracking picker without the projects module, until a sync lists them.
  const [timeCreatedProjects, setTimeCreatedProjects] = useState<Project[]>([]);
  // WhatsApp chats WAAI paired with clients, leads and projects. Read-only: never pushed back.
  const [whatsAppData, setWhatsAppData] = useState<WhatsAppData>(EMPTY_WHATSAPP_DATA);

  // Initial states set to empty / defaults without localStorage or mockData loaders
  const [leads, setLeads] = useState<Lead[]>([]);
  // What the WhatsApp module's demo chats link to (docs/WHATSAPP-DEMO-MODULE.md C5.4); only read in demo mode.
  const whatsappDemoDirectory = useMemo(
    () => (isDemoMode ? buildDemoDirectory(leads, projects) : EMPTY_DEMO_DIRECTORY),
    [isDemoMode, leads, projects],
  );
  const [tasks, setTasks] = useState<Task[]>([]);
  const [recurringTasks, setRecurringTasks] = useState<RecurringTaskTemplate[]>([]);
  const lastKnownRecurringTasksRef = useRef<RecurringTaskTemplate[] | null>(null);

  const [unifiedEntries, setUnifiedEntries] = useState<UnifiedEntryRegistry[]>([]);
  const [unifiedEntriesData, setUnifiedEntriesData] = useState<Record<string, UnifiedEntryRow[]>>({});
  const [customDashboards, setCustomDashboards] = useState<CustomDashboard[]>([]);

  const [leadStates, setLeadStates] = useState<string[]>([
    "new", "contacted", "offer sent", "accepted", "rejected"
  ]);

  const [taskStates, setTaskStates] = useState<string[]>([
    "New", "In progress", "Blocked", "Done"
  ]);

  const [taskStateColors, setTaskStateColors] = useState<Record<string, string>>({
    "New": "#3b82f6",
    "In progress": "#f59e0b",
    "Blocked": "#ef4444",
    "Done": "#10b981"
  });

  // Status → timer action (TT2 D10.1). Nothing is mapped on an existing install.
  const [taskStateTimerActions, setTaskStateTimerActions] = useState<TaskStateTimerActions>({});

  // The project statuses, configured in Settings → Project settings. Handed to
  // every view through ProjectStatusesProvider.
  const [projectStatuses, setProjectStatuses] = useState<ProjectStatusDef[]>(() => normalizeProjectStatusDefs(null));
  // The price-offer statuses, configured in Price offers → Settings → Offer statuses.
  const [offerStatuses, setOfferStatuses] = useState<OfferStatusDef[]>(() => normalizeOfferStatusDefs(null));
  const [invoiceStatuses, setInvoiceStatuses] = useState<OfferStatusDef[]>(() => normalizeInvoiceStatusDefs(null));
  // The named price lists (Settings → Invoicing → Price levels) items carry a price for and clients buy on.
  const [priceLevels, setPriceLevels] = useState<PriceLevel[]>(() => normalizePriceLevels(null));

  const [leadSources, setLeadSources] = useState<string[]>([
    "showroom", "facebook", "instagram", "website"
  ]);

  // Placeholders only — the real, language-aware lists are seeded at install
  // (see ccrm_default_lists in api/schema.php) and arrive with the first sync.
  const [leadCategories, setLeadCategories] = useState<string[]>([
    "Products", "Services"
  ]);

  const [divisions, setDivisions] = useState<string[]>([]);

  const [divisionColors, setDivisionColors] = useState<Record<string, string>>({});

  // The permanent id each source / category answers to when a website form
  // names it (`source_id` / `category_id` in the /api/pipeline.php payload).
  // Kept apart from the lists above precisely so that reordering them in
  // Settings cannot change what a form already deployed means — see
  // src/utils/listIds.ts. Filled in from the server on the first sync.
  const [leadSourceIds, setLeadSourceIds] = useState<ListIds>({});
  const [leadCategoryIds, setLeadCategoryIds] = useState<ListIds>({});

  const [leadStateColors, setLeadStateColors] = useState<Record<string, string>>({
    "new": "#3b82f6",
    "contacted": "#0ea5e9",
    "offer sent": "#6366f1",
    "accepted": "#10b981",
    "rejected": "#ef4444"
  });

  const [leadSourceColors, setLeadSourceColors] = useState<Record<string, string>>({
    "showroom": "#10b981",
    "facebook": "#3b82f6",
    "instagram": "#ec4899",
    "website": "#8b5cf6"
  });

  const [leadCategoryColors, setLeadCategoryColors] = useState<Record<string, string>>({
    "Products": "#f59e0b",
    "Services": "#10b981"
  });

  const [leadStageGroups, setLeadStageGroups] = useState<Record<string, "new" | "in_progress" | "closed">>({
    "new": "new",
    "contacted": "in_progress",
    "offer sent": "in_progress",
    "accepted": "closed",
    "rejected": "closed"
  });

  const [leadStateParents, setLeadStateParents] = useState<Record<string, string>>({});

  // Pipeline order shown everywhere in the app — the raw `leadStates` array keeps
  // insertion order, so it has to be sorted the way Settings lists the stages.
  const orderedLeadStates = useMemo(
    () => orderLeadStates(leadStates, leadStageGroups, leadStateParents),
    [leadStates, leadStageGroups, leadStateParents],
  );

  // Per-state flag: which lead states show a "Follow-up done" checkbox on the lead.
  // Keyed by lowercased state name (admin-configurable in Settings). Robust to
  // renaming/removing states — a removed state's entry simply stops mattering.
  const [leadStateFollowUp, setLeadStateFollowUp] = useState<Record<string, boolean>>({});

  // Per-state SLA: how many days a lead may sit in that phase before the leads
  // list and the lead detail start flagging it. Keyed by lowercased state name;
  // a state without an entry simply has no limit. See utils/leadSla.ts.
  const [leadStateSla, setLeadStateSla] = useState<LeadStateSla>({});

  // Who new leads without an owner are handed to (Settings → Users). The rules
  // live here; the actual pick is made server-side so one rotation is shared by
  // every device and by leads that never pass through this app at all (the
  // public webhook, workflow actions, imports).
  const [leadAssignment, setLeadAssignment] = useState<LeadAssignmentSettings>(DEFAULT_LEAD_ASSIGNMENT);
  const [leadAttributes, setLeadAttributes] = useState<ProjectAttribute[]>([]);

  // Whether every new lead is paired with a freshly created project, and of
  // which type (Projects → Settings). Like the rules above, the creation itself
  // happens server-side so it also covers leads that never pass through this
  // app — the public webhook and workflow actions — and so two devices syncing
  // the same new lead cannot each produce a project for it.
  const [projectAutoCreate, setProjectAutoCreate] = useState<ProjectAutoCreateSettings>(DEFAULT_PROJECT_AUTO_CREATE);
  // Settings → Tasks. Today only whether the "Requires conclusion" checkbox is
  // offered when a task is created.
  const [taskSettings, setTaskSettings] = useState<TaskSettings>(DEFAULT_TASK_SETTINGS);
  const [clickupConnected, setClickupConnected] = useState(false);

  const [integrationsConfig, setIntegrationsConfig] = useState<any>({
    emailProvider: "smtp",
    smtpHost: "",
    smtpPort: "465",
    smtpSecure: "ssl",
    smtpAuth: true,
    smtpUser: "",
    smtpPassword: "",
    senderName: PRODUCT_NAME,
    senderEmail: "",
    exchUrl: "https://outlook.office365.com/EWS/Exchange.asmx",
    exchDomain: "",
    exchAuth: "oauth",
    exchClientId: "00000000-0000-0000-0000-000000000000",
    exchTenantId: "00000000-0000-0000-0000-000000000000",
    exchClientSecret: "",
    exchPassword: "",
    exchMailbox: "",
    metaAppId: "",
    metaAppSecret: "",
    metaAccessToken: "",
    googleDevToken: "",
    googleClientId: "",
    googleClientSecret: "",
    googleRefreshToken: "",
    adsConnected: false,
    campaigns: [],
    zernioApiKey: "",
    zernioConnected: false,
    zernioAccounts: []
  });


  // Roles Registry
  const [roles, setRoles] = useState<RolePermission[]>([]);

  // Users Directory
  const [users, setUsers] = useState<UserProfile[]>([]);

  // Current session (null represents logged-out state)
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    const stored = sessionStorage.getItem("crm_current_user_rbac");
    return stored ? JSON.parse(stored) : null;
  });
  // How this tab was signed in (null when the session was restored). The
  // passkey setup offer is only made after a password login.
  const [loginMethod, setLoginMethod] = useState<LoginMethod | null>(null);
  useEffect(() => {
    if (!currentUser) setLoginMethod(null);
  }, [currentUser]);

  useEffect(() => {
    if (currentUser) {
      sessionStorage.setItem("crm_current_user_rbac", JSON.stringify(currentUser));
    } else {
      sessionStorage.removeItem("crm_current_user_rbac");
    }
  }, [currentUser]);

  // Register Web Push subscription if permission was already granted
  useEffect(() => {
    if (currentUser && typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      registerWebPushSubscription(currentUser).catch(() => {});
    }
  }, [currentUser?.email]);

  const [showNotifBanner, setShowNotifBanner] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return !sessionStorage.getItem("ccrm_notif_banner_dismissed");
  });

  // Licence for this installation. Fetched once per session and re-checked on a
  // slow timer — it changes about once a year, and api/license.php throttles the
  // call it makes to the licence server behind this anyway.
  //
  // `null` means "not known yet, or could not be read", and every consumer treats
  // that as "say nothing": no banner, no seat limit. A licence check that fails
  // must never be the reason someone cannot add a colleague.
  const [licenseState, setLicenseState] = useState<LicenseState | null>(null);
  // Read from inside the sync push handler, which is rebuilt on every render and
  // must not close over a licence state that was current three renders ago.
  const licenseStateRef = useRef<LicenseState | null>(null);
  licenseStateRef.current = licenseState;

  useEffect(() => {
    if (!currentUser) {
      setLicenseState(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      const next = await fetchLicenseState();
      if (!cancelled && next) setLicenseState(next);
    };
    load();
    // Six hours: long enough to be invisible, short enough that a licence that
    // expires overnight is reflected in a browser tab left open for days.
    const timer = window.setInterval(load, 6 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentUser?.email]);

  // Theme, error sidebar and the leads-screen view modes are per-user
  // preferences read out of the DB — see the UserPrefs block below.
  const [errorLogs, setErrorLogs] = useState<any[]>([]);
  const [selectedLog, setSelectedLog] = useState<any | null>(null);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  const fetchErrorLogs = async () => {
    setIsLoadingLogs(true);
    try {
      const response = await fetch("/api/error_logs.php");
      const data = await response.json();
      if (data.success) {
        setErrorLogs(data.logs || []);
      }
    } catch (e) {
      console.error("Failed to fetch error logs", e);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  // The hold on the button is the confirmation; the logs are deleted on the server
  // when the undo window closes (utils/errorLogs).
  const clearErrorLogs = () => {
    clearErrorLogsWithUndo({ logs: errorLogs, setLogs: setErrorLogs, lang: asLang(userLanguage) });
  };

  const handleCopyLogDetails = (log: any) => {
    const text = `### ${PRODUCT_NAME} Exception Report
- **Timestamp**: ${log.created_at}
- **Request**: ${log.request_method} ${log.request_uri}
- **Error Message**: ${log.message}
- **File**: ${log.file ? `${log.file}:${log.line}` : 'N/A'}

#### Stack Trace
\`\`\`
${log.trace || ''}
\`\`\`

#### Request Payload
\`\`\`json
${log.payload || ''}
\`\`\`
`;
    navigator.clipboard.writeText(text).then(() => {
      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(t("Error details copied!", "Detaily boli skopírované!", "A hiba részletei kimásolva!"));
      }
    });
  };

  // Resolve a user's personal interface language from their DB-backed metadata.
  // Per-user language lives in metadata_json.language — the same durable, server-synced
  // place we keep their default landing page and nav layout — NOT sessionStorage, which
  // is per-tab, wiped on browser close, and doesn't follow the user across devices.
  // personalLanguage() returns null when the user hasn't chosen one, so we fall
  // back to the system language.
  //
  // Logged in:  personal language -> company language.
  // Logged out: the language this browser's last user chose personally -> company
  //             language. A user without a personal choice clears that memory, so
  //             an uncustomised browser's login screen follows the company language.
  useEffect(() => {
    const personal = personalLanguage(currentUser);
    if (currentUser) writeRememberedLanguage(personal);
    setUserLanguage(resolveLanguage({
      loggedIn: !!currentUser,
      personal,
      remembered: readRememberedLanguage(),
      system: systemLanguage,
    }));
  }, [currentUser, systemLanguage]);

  useEffect(() => {
    writeCachedSystemLanguage(systemLanguage);
  }, [systemLanguage]);

  // Mirror the active language into localStorage. Components that render OUTSIDE
  // the App tree — the ErrorBoundary that wraps it — have no other way to know
  // which language to crash in.
  useEffect(() => {
    try {
      localStorage.setItem("crm_language", userLanguage);
    } catch (e) {
      // Private-mode / quota failures must never break rendering.
    }
  }, [userLanguage]);

  // Change the active UI language and persist it as the user's personal preference in
  // their DB-backed metadata, so it survives refreshes, re-logins and other devices.
  // Falls back to just updating local state when no user is logged in (e.g. login screen).
  const changeUserLanguage = (lang: "en" | "sk" | "hu") => {
    setUserLanguage(lang);
    if (!currentUser) return;
    let currentMeta: any = {};
    try {
      currentMeta = typeof currentUser.metadata_json === "string"
        ? JSON.parse(currentUser.metadata_json || "{}")
        : (currentUser.metadata_json || {});
    } catch (e) {
      console.error("Error parsing user metadata_json", e);
    }
    const nextMeta = { ...currentMeta, language: lang };
    updateUsersAndSync(prevUsers => prevUsers.map(u =>
      u.email === currentUser.email ? { ...u, metadata_json: nextMeta } : u
    ));
    // Keep the in-memory currentUser in step so the effect above doesn't briefly revert.
    setCurrentUser(prev => prev ? { ...prev, metadata_json: nextMeta } : prev);
  };

  // Dynamically update browser tab document title based on the active view and language preference
  useEffect(() => {
    // Routes carry sub-paths and query strings (e.g. "settings/branding",
    // "meetings/new?record=true") — strip them so the base view still resolves.
    const baseTab = activeTab.split(/[/?]/)[0];
    let viewName = "";
    if (baseTab.startsWith("client-")) {
      viewName = decodeURIComponent(baseTab.replace("client-", ""));
    } else if (baseTab.startsWith("lead-")) {
      const leadId = baseTab.replace("lead-", "");
      const targetLead = leads.find(l => String(l.id) === leadId);
      viewName = targetLead ? targetLead.name : "Lead";
    } else if (baseTab.startsWith("user-")) {
      viewName = decodeURIComponent(baseTab.replace("user-", ""));
    } else if (baseTab.startsWith("dash_")) {
      const dashId = baseTab.replace("dash_", "");
      const dash = (customDashboards || []).find(d => String(d.id) === dashId);
      viewName = dash ? dash.name : t("Dashboard", "Nástenka", "Irányítópult");
    } else if (baseTab.startsWith("ue_")) {
      const ueId = baseTab.replace("ue_", "");
      const ue = unifiedEntries.find(u => String(u.id) === ueId);
      viewName = ue ? ue.name : t("Records", "Záznamy", "Nyilvántartás");
    } else {
      switch (baseTab) {
        case "leads":
          viewName = getTranslation(userLanguage, "sidebar.leads");
          break;
        case "clients":
          viewName = getTranslation(userLanguage, "sidebar.clients");
          break;
        case "files":
          viewName = getTranslation(userLanguage, "sidebar.files");
          break;
        case "meetings":
          viewName = getTranslation(userLanguage, "sidebar.meetings");
          break;
        case "settings":
          viewName = getTranslation(userLanguage, "sidebar.settings");
          break;
        case "overview":
          viewName = getTranslation(userLanguage, "sidebar.analytics");
          break;
        case "tasks":
          viewName = getTranslation(userLanguage, "sidebar.tasks");
          break;
        case "projects":
          viewName = t("Projects", "Projekty", "Projektek");
          break;
        case "email":
          viewName = t("Mail Client", "Pošta", "Levelezés");
          break;
        case "rag_ai":
          viewName = t("RAG AI Assistant", "RAG AI Asistent", "RAG AI Asszisztens");
          break;
        case "sai":
          viewName = "SAI";
          break;
        case "automation":
          viewName = t("Automation", "Automatizácia", "Automatizálás");
          break;
        case "social_media":
          viewName = t("Social Media", "Sociálne siete", "Közösségi média");
          break;
        case "personal-settings":
          viewName = t("Personal Settings", "Osobné nastavenia", "Személyes beállítások");
          break;
        case "warehouse":
          viewName = t("Warehouse & Inventory", "Sklad a zásoby", "Raktár és készlet");
          break;
        case "employees":
          viewName = getTranslation(userLanguage, "sidebar.employees");
          break;
        case "agency":
          viewName = getTranslation(userLanguage, "sidebar.agency");
          break;
        case "rooms": viewName = t("Meeting rooms", "Zasadačky", "Tárgyalók"); break;
        case "devices": viewName = t("External Devices", "Externé zariadenia", "Külső eszközök"); break;
        case "invoices":
          viewName = t("Price Offers", "Cenové ponuky", "Árajánlatok");
          break;
        case "orders":
          viewName = t("Orders", "Objednávky", "Rendelések");
          break;
        case "tickets":
          viewName = getTranslation(userLanguage, "sidebar.tickets");
          break;
        case "dashboard":
          viewName = getTranslation(userLanguage, DASHBOARD_SECTION_LABEL_KEY);
          break;
        default:
          viewName = getTranslation(userLanguage, "sidebar.tasks");
          break;
      }
    }

    // Dev-only version suffix so worktrees running side by side on different
    // vite ports are distinguishable by tab title; import.meta.env.DEV is
    // false in a production build, so this never reaches deployed instances.
    document.title = import.meta.env.DEV
      ? `${viewName} | ${systemTitleWithProduct} — ${VERSION}`
      : `${viewName} | ${systemTitleWithProduct}`;
  }, [activeTab, systemTitleWithProduct, userLanguage, leads, customDashboards, unifiedEntries]);
  // Single permission resolver for the shell: sidebar, launcher, header
  // shortcuts and the route guard all read from it. Views receive their own
  // `ModuleAccess` slice so none of them has to know about roles.
  const hasCurrentUser = !!currentUser;
  const currentUserId = currentUser?.id;
  const currentUserRole = currentUser?.role;
  const currentUserEmail = currentUser?.email;
  const access = useMemo(
    () => buildAccess(hasCurrentUser ? ({ id: currentUserId, role: currentUserRole } as UserProfile) : null, roles),
    [hasCurrentUser, currentUserId, currentUserRole, roles],
  );
  const employeeRights = useMemo(() => employeeRightsFrom(access), [access]);
  const agencyRights = useMemo(() => agencyRightsFrom(access), [access]);
  const agencyEnabled = !!currentUser?.id && access.can("agency") && !(integrationsConfig?.disabledModules || []).includes("agency");
  const dashboardSourceAccess = useMemo(() => ({ can: access.can, isAdmin: access.isAdmin }), [access]);

  const taskAccess = (() => {
    const m = access.module("tasks");
    return {
      view: m.view,
      create: m.edit,
      edit: m.edit,
      delete: m.delete,
      viewAll: access.can("tasks.view_all"),
      weeklyPlanView: access.can("tasks.weekly_plan"),
      weeklyPlanEdit: access.canEdit("tasks.weekly_plan"),
    };
  })();

  const taskHubData = useMemo<TaskHubData>(() => ({
    projectTypes, projectStatuses, financialRecords, invoicesOffers, invoiceStatuses,
    employeeSalaries, employeeVacations, orders, warehouseBatches, meetingNotes,
    unifiedEntries, unifiedEntriesData, supportContracts, systemCurrency,
    rbac: {
      projects: access.can("projects"), financial: access.can("financial"), invoices: access.can("invoices"),
      employees: access.can("employees"), leads: access.can("leads"), meetings: access.can("meetings"),
      orders: access.can("orders"), warehouse: access.can("warehouse"), newsletter: access.can("newsletter"),
      social: access.can("social"), tickets: access.can("tickets"),
    },
  }), [projectTypes, projectStatuses, financialRecords, invoicesOffers, invoiceStatuses, employeeSalaries, employeeVacations, orders, warehouseBatches, meetingNotes, unifiedEntries, unifiedEntriesData, supportContracts, systemCurrency, access]);

  // --- DYNAMICALLY DERIVED COMPATIBILITY PARAMETERS ---
  const projectManagers = users.map(u => u.name);
  const projectManagerColors = users.reduce((acc, u) => {
    acc[u.name] = u.color;
    return acc;
  }, {} as Record<string, string>);

  // Settings still reads single keys by name (its categories map 1:1 to keys).
  const getPermission = (section: string) => access.value(section);

  // Guard routing pathway from unauthorised users
  useEffect(() => {
    if (currentUser && activeTab.startsWith("settings") && !access.hasSettingsAccess) {
      const target = firstAllowedRoute(access) ?? "dashboard";
      setActiveTab(target);
      window.location.hash = target;
    }
  }, [activeTab, currentUser, roles]);

  // Keep latest-value refs current on every render so pushStateToServer can fall back to
  // the freshest state for any entity the caller did not explicitly update.
  leadsRef.current = leads;
  tasksRef.current = tasks;
  recurringTasksRef.current = recurringTasks;
  rolesRef.current = roles;
  usersRef.current = users;
  meetingNotesRef.current = meetingNotes;
  integrationsConfigRef.current = integrationsConfig;
  unifiedEntriesRef.current = unifiedEntries;
  unifiedEntriesDataRef.current = unifiedEntriesData;
  customDashboardsRef.current = customDashboards;
  projectTypesRef.current = projectTypes;
  projectsRef.current = projects;
  warehousesRef.current = warehouses;
  suppliersRef.current = suppliers;
  warehouseItemsRef.current = warehouseItems;
  warehouseStockRef.current = warehouseStock;
  warehouseBatchesRef.current = warehouseBatches;
  warehouseMovementsRef.current = warehouseMovements;
  financialCategoriesRef.current = financialCategories;
  financialRecordsRef.current = financialRecords;
  invoicesOffersRef.current = invoicesOffers;
  aiCustomTemplatesRef.current = aiCustomTemplates;
  clientCategoriesRef.current = clientCategories;
  clientContactsRef.current = clientContacts;
  offerCategoriesRef.current = offerCategories;
  financialTrendRef.current = financialTrend;
  financialModeRef.current = financialMode;
  financialSimplifiedTableRef.current = financialSimplifiedTable;
  companyBillingSettingsRef.current = companyBillingSettings;
  invoiceStatusesRef.current = invoiceStatuses;
  invoicingIntegrationsRef.current = invoicingIntegrations;
  employeesRef.current = employees;
  employeeSalariesRef.current = employeeSalaries;
  employeeVacationsRef.current = employeeVacations;
  employeeSettingsRef.current = employeeSettings;
  ordersRef.current = orders;
  ticketsRef.current = tickets;
  supportContractsRef.current = supportContracts;
  useLayoutEffect(() => {
    const staged = stagedBaselineRef.current;
    if (staged) [stagedBaselineRef.current, syncedRecordsRef.current, ueSyncedRecordsRef.current, recordVersionsRef.current] = [null, staged.records, staged.ue, withoutDroppedSince(staged.versions, staged.since)]; // a base the tab dropped after this pull started stays dropped
  });

  // --- REAL-TIME SERVER SYNCHRONIZER ENGINE ---
  // Everything the settings screens hold, as the settings block of a save. Built from this render's state.
  const buildSettingsBlock = (nextIntegrationsConfig?: any) => ({
    systemName: systemNameOverride,
    systemLanguage,
    systemCurrency,
    leadStates,
    leadSources,
    leadCategories,
    divisions,
    divisionColors,
    leadSourceIds,
    leadCategoryIds,
    leadStateColors,
    leadSourceColors,
    leadCategoryColors,
    leadStageGroups,
    leadStateParents,
    leadStateFollowUp,
    leadStateSla,
    leadAssignment,
    leadAttributes,
    projectAutoCreate,
    taskStates,
    taskStateColors,
    taskStateTimerActions,
    taskSettings,
    projectStatuses,
    offerStatuses,
    invoiceStatuses,
    priceLevels,
    orderStatuses,
    ticketStatuses,
    ticketSettings,
    integrationsConfig: nextIntegrationsConfig ?? integrationsConfigRef.current,
    clearSecrets: [...pendingClearSecretsRef.current],
    companyBillingSettings: companyBillingSettingsRef.current,
    invoicingIntegrations: invoicingIntegrationsRef.current,
    financialMode: financialModeRef.current,
    financialSimplifiedTable: financialSimplifiedTableRef.current
  });
  const settingsRenderEpoch = settingsEpochRef.current;
  const settingsCtx = () => ({ userId: String(currentUser?.id ?? ""), renderEpoch: settingsRenderEpoch, currentEpoch: settingsEpochRef.current });

  const pushStateToServer = (
    nextLeads?: Lead[],
    nextTasks?: Task[],
    nextRoles?: RolePermission[],
    nextIntegrationsConfig?: any,
    nextUsers?: UserProfile[],
    nextMeetingNotes?: MeetingNote[],
    nextUnifiedEntries?: UnifiedEntryRegistry[],
    nextUnifiedEntriesData?: Record<string, UnifiedEntryRow[]>,
    nextCustomDashboards?: CustomDashboard[],
    nextProjectTypes?: ProjectType[],
    nextProjects?: Project[],
    nextWarehouses?: Warehouse[],
    nextSuppliers?: Supplier[],
    nextWarehouseItems?: WarehouseItem[],
    nextWarehouseStock?: WarehouseStock[],
    nextWarehouseBatches?: WarehouseBatch[],
    nextWarehouseMovements?: WarehouseMovement[],
    nextFinancialCategories?: FinancialCategory[],
    nextFinancialRecords?: FinancialRecord[],
    nextInvoicesOffers?: InvoiceOffer[],
    nextAiCustomTemplates?: AiCustomTemplate[],
    nextClientCategories?: ClientCategory[],
    nextOrders?: Order[],
    nextOfferCategories?: OfferCategory[],
    options?: { showIndicator?: boolean }
  ): Promise<void> => {
    if (!isInstalled || !currentUser || !isInitialSyncResolved) return syncTail();
    const shouldShowIndicator = options?.showIndicator !== false;
    if (shouldShowIndicator) {
      // Counted here, not in doPush: the change is unsaved the instant it is queued, and showToast holds "…saved!" until it lands.
      visiblePushesRef.current++;
      setIsSyncIndicatorVisible(true);
    }
    // Queued behind any in-flight save (and delete): the server applies them in the order they were made.
    const doPush = async () => {
    setIsSyncing(true);
    activePushesRef.current++;
    lastPushTimeRef.current = Date.now();
    const liveLeads = nextLeads ?? leadsRef.current;
    const liveTasks = nextTasks ?? tasksRef.current;
    const liveRecurringTasks = recurringTasksRef.current;
    const liveUsers = nextUsers ?? usersRef.current;
    const liveMeetingNotes = nextMeetingNotes ?? meetingNotesRef.current;
    const liveUnifiedEntries = nextUnifiedEntries ?? unifiedEntriesRef.current;
    const liveUnifiedEntriesData = nextUnifiedEntriesData ?? unifiedEntriesDataRef.current;
    const liveCustomDashboards = nextCustomDashboards ?? customDashboardsRef.current;
    const liveProjectTypes = nextProjectTypes ?? projectTypesRef.current;
    const liveProjects = nextProjects ?? projectsRef.current;
    const liveWarehouses = nextWarehouses ?? warehousesRef.current;
    const liveSuppliers = nextSuppliers ?? suppliersRef.current;
    const liveWarehouseItems = nextWarehouseItems ?? warehouseItemsRef.current;
    const liveWarehouseStock = nextWarehouseStock ?? warehouseStockRef.current;
    const liveWarehouseBatches = nextWarehouseBatches ?? warehouseBatchesRef.current;
    const liveWarehouseMovements = nextWarehouseMovements ?? warehouseMovementsRef.current;
    const liveFinancialCategories = nextFinancialCategories ?? financialCategoriesRef.current;
    const liveFinancialRecords = nextFinancialRecords ?? financialRecordsRef.current;
    const liveInvoicesOffers = nextInvoicesOffers ?? invoicesOffersRef.current;
    const liveAiCustomTemplates = nextAiCustomTemplates ?? aiCustomTemplatesRef.current;
    const liveClientCategories = nextClientCategories ?? clientCategoriesRef.current;
    const liveClientContacts = clientContactsRef.current;
    const liveOfferCategories = nextOfferCategories ?? offerCategoriesRef.current;
    const liveEmployees = employeesRef.current;
    const liveEmployeeSalaries = employeeSalariesRef.current;
    const liveEmployeeVacations = employeeVacationsRef.current;
    const liveEmployeeSettings = employeeSettingsRef.current;
    const liveOrders = nextOrders ?? ordersRef.current;
    const liveTickets = ticketsRef.current;
    const liveSupportContracts = supportContractsRef.current;
    const liveRoles = nextRoles ?? rolesRef.current;

    const payload: any = {
      baseSyncedAt: baseSyncedAtRef.current,
      leads: liveLeads,
      tasks: liveTasks,
      recurringTasks: liveRecurringTasks,
      users: liveUsers,
      roles: liveRoles,
      meetingNotes: liveMeetingNotes,
      unifiedEntries: liveUnifiedEntries,
      unifiedEntriesData: liveUnifiedEntriesData,
      customDashboards: liveCustomDashboards,
      projectTypes: liveProjectTypes,
      projects: liveProjects,
      warehouses: liveWarehouses,
      suppliers: liveSuppliers,
      warehouseItems: liveWarehouseItems,
      warehouseStock: liveWarehouseStock,
      warehouseBatches: liveWarehouseBatches,
      warehouseMovements: liveWarehouseMovements,
      financialCategories: liveFinancialCategories,
      financialRecords: liveFinancialRecords,
      invoicesOffers: liveInvoicesOffers,
      aiCustomTemplates: liveAiCustomTemplates,
      clientCategories: liveClientCategories,
      clientContacts: liveClientContacts,
      offerCategories: liveOfferCategories,
      employees: liveEmployees,
      employeeSalaries: liveEmployeeSalaries,
      employeeVacations: liveEmployeeVacations,
      employeeSettings: liveEmployeeSettings,
      orders: liveOrders,
      tickets: liveTickets,
      supportContracts: liveSupportContracts,
      // Always sent whole: it is one small blob, and the server's contract is
      // "omitted means unchanged", so narrowing it would be indistinguishable
      // from a client that predates the key.
      financialTrend: financialTrendRef.current,
      financialMode: financialModeRef.current,
      financialSimplifiedTable: financialSimplifiedTableRef.current
    };
    // Only the settings this tab changed, none before a pull for this user (utils/settingsDelta.ts).
    const settingsOk = settingsEligible(settingsBaselineRef.current, settingsCtx());
    const sentSettings = changedSettings(buildSettingsBlock(nextIntegrationsConfig), settingsBaselineRef.current, settingsCtx());
    if (sentSettings) payload.settings = sentSettings;
    // Always a map (empty = "none stored"): a save without one is an older bundle, whose changes the server refuses.
    if (settingsOk) payload.settingsBase = settingsVersionsRef.current ?? {};
    if (rolesToSend(liveRoles, rolesSigRef.current) === undefined) delete payload.roles;
    // The employee settings and the finance blobs follow the same rule (sync.php keeps a blob whose key is absent).
    if (!settingsOk || employeeSettingsSigRef.current === null || JSON.stringify(payload.employeeSettings ?? null) === employeeSettingsSigRef.current) {
      delete payload.employeeSettings;
    }
    for (const key of FINANCIAL_BLOB_KEYS) {
      const sig = financialBlobSigRef.current[key];
      if (!settingsOk || sig === null || JSON.stringify(payload[key] ?? null) === sig) delete payload[key];
    }

    // Narrow the payload to what actually changed. A save never deletes (docs/SYNC-SAFETY.md,
    // phase 4): a record that left this tab's copy is simply not sent, and its deletion is a request of
    // its own (utils/recordDeleteApi.ts). So no deleted-ids list is built and an empty or half-loaded
    // tab can name nothing deleted.
    const pendingBaselines: Record<string, RecordBaseline> = {};
    const pendingUeBaselines: Record<string, RecordBaseline> = {};
    {
      const narrow = (key: string, records: any[]) => {
        const { changed, next } = diffRecords(records, syncedRecordsRef.current[key]);
        payload[key] = key === "projects" ? omitUnchangedGithubPairing(changed, syncedRecordsRef.current[key]) : changed;
        pendingBaselines[key] = next;
      };
      narrow("leads", liveLeads);
      narrow("tasks", liveTasks);
      narrow("recurringTasks", liveRecurringTasks);
      narrow("users", liveUsers);
      narrow("meetingNotes", liveMeetingNotes);
      narrow("customDashboards", liveCustomDashboards);
      narrow("projectTypes", liveProjectTypes);
      narrow("projects", liveProjects);
      narrow("warehouses", liveWarehouses);
      narrow("suppliers", liveSuppliers);
      narrow("warehouseItems", liveWarehouseItems);
      // Stock rows carry no id of their own; without one every row would be re-sent
      // as an absolute quantity on every push (see withStockRowIds).
      narrow("warehouseStock", withStockRowIds(liveWarehouseStock));
      narrow("warehouseBatches", liveWarehouseBatches);
      narrow("warehouseMovements", liveWarehouseMovements);
      narrow("financialCategories", liveFinancialCategories);
      narrow("financialRecords", liveFinancialRecords);
      narrow("invoicesOffers", liveInvoicesOffers);
      narrow("aiCustomTemplates", liveAiCustomTemplates);
      narrow("clientCategories", liveClientCategories);
      narrow("clientContacts", liveClientContacts);
      narrow("offerCategories", liveOfferCategories);
      narrow("employees", liveEmployees);
      narrow("employeeSalaries", liveEmployeeSalaries);
      narrow("employeeVacations", liveEmployeeVacations);
      narrow("orders", liveOrders);
      narrow("tickets", liveTickets);
      narrow("supportContracts", liveSupportContracts);

      // The registry list stays whole on purpose: sync.php walks unifiedEntries to
      // reach each entry's dynamic table, so an entry omitted here would silently
      // stop its rows syncing. It is a handful of definitions, not user data.
      const ueChanged: Record<string, any[]> = {};
      for (const [ueId, rows] of Object.entries(liveUnifiedEntriesData ?? {})) {
        const { changed, next } = diffRecords(rows as any[], ueSyncedRecordsRef.current[ueId]);
        ueChanged[ueId] = changed;
        pendingUeBaselines[ueId] = next;
      }
      payload.unifiedEntriesData = ueChanged;
      payload.syncProtocol = 2;
      payload.recordBase = recordBaseFor(payload, recordVersionsRef.current); // read here, in the lane, after the answer before this save was adopted
    }

    try {
      const body = JSON.stringify(payload);
      try {
        if (body.length < 4_000_000) {
          sessionStorage.setItem(PENDING_PUSH_STORAGE_KEY, encodePendingPush(body));
        }
      } catch { /* private mode or a full quota — the request itself still goes out */ }
      // No answer ends by itself (an abort is a network failure: the tab keeps its changes and retries), not holding the lane.
      const res = await fetchWithTimeout(fetch, "/sync.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        // The page is closing: let the request outlive it (keepalive bodies are capped at 64 KB).
        keepalive: unloadingRef.current && body.length < 60000
      }, unloadingRef.current ? 0 : SYNC_WRITE_TIMEOUT_MS);
      if (res.status === 401) {
        setCurrentUser(null);
        // Only treat this as a lost edit worth replaying after re-login if the
        // payload actually diverges from what
        // the server last confirmed. Otherwise this was an automatic background
        // push (e.g. the settings-resync effect) that happened to land after the
        // session had already died — nothing was really lost, so stay quiet.
        const pushSig = computePushSig({ ...payload, roles: liveRoles });
        const isRealUnsavedChange =
          lastConfirmedPushSigRef.current !== null &&
          pushSig !== lastConfirmedPushSigRef.current;
        if (isRealUnsavedChange) {
          // The mutation did not persist. Remember it so it is replayed from the
          // latest state refs once the user logs back in (see onLoginSuccess).
          pendingPushRef.current = true;
        }
      } else if (res.ok) {
        try { sessionStorage.removeItem(PENDING_PUSH_STORAGE_KEY); } catch { /* ignore */ }
        // The server now holds this exact payload — remember it so a later 401
        // can tell a genuine unsaved edit apart from an echoed no-op push.
        lastConfirmedPushSigRef.current = computePushSig({ ...payload, roles: liveRoles });
        // The clears this push carried are stored now; a failed push keeps them queued.
        for (const k of payload.settings?.clearSecrets ?? []) pendingClearSecretsRef.current.delete(k);
        let out: any = null;
        try {
          out = await res.json();
        } catch { /* non-JSON (PHP warning before the body) — still advance below */ }
        try {
          // PDO may return NOW() as a DateTime/number on some hosts; the server
          // now stringifies, but coerce anyway so a delete after create still
          // carries a usable baseSyncedAt.
          const clock = out?.serverTime;
          if (clock != null && String(clock).trim() !== "" && String(clock) !== "[object Object]") {
            baseSyncedAtRef.current = String(clock);
          }
          // Collections the server refused to write or delete. Keep the previous
          // baseline for those so a skipped lead delete is retried instead of
          // being treated as saved, then resurrected by the next GET.
          const skipped = new Set<string>(
            Array.isArray(out?.permissionSkipped) ? out.permissionSkipped.map(String) : [],
          );
          const conflicted: Record<string, string[]> = {};
          if (out?.conflicts && typeof out.conflicts === "object") {
            for (const [k, ids] of Object.entries(out.conflicts as Record<string, unknown>)) {
              if (Array.isArray(ids) && ids.length) conflicted[k] = ids.map(String);
            }
          }
          // The settings this save carried are stored now, unless the server refused one (then it asks us
          // to pull, which re-bases everything and brings the stored versions).
          if (payload.settings && settingsBaselineRef.current && !conflicted.settings && ![...skipped].some((tag) => tag.startsWith("settings:"))) {
            settingsBaselineRef.current = advanceSettingsBaseline(settingsBaselineRef.current, payload.settings);
          }
          // Adopt the versions of exactly the keys this save wrote (any block); never others, the tab has not seen them change.
          settingsVersionsRef.current = adoptWrittenVersions(settingsVersionsRef.current, out?.settingsWritten);
          recordVersionsRef.current = settleRecordVersions(recordVersionsRef.current, payload.recordBase, out); // the versions this save wrote: the next save of the same record proves them (none readable: its bases are dropped)
          // The server ignored deletions this save asked for (only a body replayed from an older
          // build can): our copy is not what the server holds, so pull.
          if (out?.reloadRequired === true) {
            pullAfterConflictRef.current = true;
            lastAppliedSettingsJsonRef.current = null;
          }
          if (conflicted.settings) {
            lastAppliedSettingsJsonRef.current = null;
          }
          for (const [key, next] of Object.entries(pendingBaselines)) {
            // A reason suffix (users:nameTaken, leads:outside-scope, …) refuses
            // the collection the same way a bare name does: keep the previous
            // baseline so the edit is sent again instead of looking saved.
            if (skipHoldsBaseline(skipped, key)) {
              continue;
            }
            const conflictIds = conflicted[key] ?? [];
            if (conflictIds.length && syncedRecordsRef.current[key]) {
              const merged = new Map(next);
              const prev = syncedRecordsRef.current[key];
              for (const id of conflictIds) {
                if (prev.has(id)) merged.set(id, prev.get(id) as string);
                else merged.delete(id);
              }
              syncedRecordsRef.current[key] = merged;
            } else {
              syncedRecordsRef.current[key] = next;
            }
          }
          if (!skipHoldsBaseline(skipped, "unifiedEntriesData")) {
            Object.assign(ueSyncedRecordsRef.current, pendingUeBaselines);
          }
          if (payload.roles !== undefined && !conflicted.settings && !skipped.has("settings:ROLES_RBAC")) rolesSigRef.current = JSON.stringify(payload.roles);
          if (payload.employeeSettings !== undefined && !skipHoldsBaseline(skipped, "employeeSettings")) {
            employeeSettingsSigRef.current = JSON.stringify(payload.employeeSettings ?? null);
          }
          for (const key of FINANCIAL_BLOB_KEYS) {
            if (payload[key] !== undefined && !skipHoldsBaseline(skipped, key)) {
              financialBlobSigRef.current[key] = JSON.stringify(payload[key] ?? null);
            }
          }
          const registrySig = JSON.stringify(payload.unifiedEntries ?? null);
          const workPayload = registrySig === unifiedEntriesSigRef.current
            ? { ...payload, unifiedEntries: undefined }
            : payload;
          if (payload.unifiedEntries !== undefined && !skipHoldsBaseline(skipped, "unifiedEntries")) {
            unifiedEntriesSigRef.current = registrySig;
          }
          const skippedWork = [...skipped].filter((tag) => skipIsLostWork(tag, workPayload as { [key: string]: unknown }));
          const conflictCount = Object.values(conflicted).reduce((n, ids) => n + ids.length, 0);
          if (conflictCount > 0) pullAfterConflictRef.current = true;
          if ((skippedWork.length || conflictCount) && typeof (window as any).showToast === "function") {
            (window as any).showToast(t(NOT_SAVED_TOAST.en, NOT_SAVED_TOAST.sk, NOT_SAVED_TOAST.hu), "warning");
          }
          // Owners the server put on brand-new, unassigned leads (Settings →
          // Users → auto-assignment). Adopt them locally: without this the
          // client keeps its blank owner, shows the lead as unassigned until
          // the next full pull, and pushes the blank straight back over the
          // server's pick on the following sync.
          const assigned = out?.assignedOwners;
          if (assigned && typeof assigned === "object" && Object.keys(assigned).length > 0) {
            setLeads((prev) =>
              prev.map((lead) => {
                const owner = assigned[lead.id];
                if (typeof owner !== "string" || !owner || lead.owner) return lead;
                const adopted = { ...lead, owner };
                // Already stored: keep it out of the next push (see adoptServerChange).
                adoptServerChange(syncedRecordsRef.current.leads, lead, adopted);
                return adopted;
              })
            );
          }
          // Projects the server paired with brand-new leads (Projects →
          // Settings → automatic project creation). Adopt them the same way:
          // without this they would not appear until the next full pull, and a
          // client still on protocol v1 would push its own project list back
          // over them, taking them with it.
          const created = out?.createdProjects;
          if (Array.isArray(created) && created.length > 0) {
            setProjects((prev) => {
              const known = new Set(prev.map((p) => p.id));
              const additions = (created as Project[]).filter(
                (p) => p && typeof p.id === "string" && !known.has(p.id)
              );
              if (additions.length === 0) return prev;
              for (const p of additions) adoptServerChange(syncedRecordsRef.current.projects, undefined, p);
              const next = [...additions, ...prev];
              projectsRef.current = next;
              return next;
            });
          }
          // Accounts the server refused because the licence has no seat left.
          // The push itself succeeded, so without this the new colleague would
          // simply not be there after the next poll, with nothing said.
          if (Array.isArray(out?.seatRejections) && out.seatRejections.length > 0) {
            const emails = out.seatRejections.filter((e: unknown) => typeof e === "string");
            if (emails.length > 0 && typeof (window as any).showToast === "function") {
              (window as any).showToast(
                formatTranslation(userLanguage, "license.seat_rejected", {
                  emails: emails.join(", "),
                  max: licenseStateRef.current?.maxUsers ?? "—",
                }),
                "warning"
              );
            }
          }
          if (typeof window !== "undefined" && Array.isArray(payload.tasks) && payload.tasks.length > 0) window.dispatchEvent(new Event("ccrm-task-chains-updated"));
        } catch { /* non-JSON response — keep the previous snapshot clock */ }
      } else {
        // Any other failure (400 invalid payload, 413 too large, 500 DB error).
        // Previously this was swallowed silently, so the change stayed on screen
        // optimistically and then vanished on the next poll with no explanation
        // (exactly the "uploaded offer disappears" report). Surface it instead so
        // the user knows the save did not persist and can retry.
        let serverMsg = "";
        try { serverMsg = (await res.clone().json())?.message || ""; }
        catch { try { serverMsg = await res.text(); } catch { /* ignore */ } }
        console.error("sync.php push failed", res.status, serverMsg); recordVersionsRef.current = settleRecordVersions(recordVersionsRef.current, payload.recordBase, null);
        if (typeof (window as any).showToast === "function") {
          (window as any).showToast(
            t(
              `Change not saved (server ${res.status}). Please try again.`,
              `Zmena sa neuložila (server ${res.status}). Skúste to znova.`,
              `A módosítás nem mentődött el (szerver: ${res.status}). Próbálja újra.`
            ) + (serverMsg ? ` — ${String(serverMsg).slice(0, 140)}` : "")
          );
        }
      }
    } catch (err) {
      console.warn("Failed immediate push to sync.php", err); recordVersionsRef.current = settleRecordVersions(recordVersionsRef.current, payload.recordBase, null); // the server may have committed: do not hold the old base
      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(t(
          "Change not saved — network error. Please check your connection and try again.",
          "Zmena sa neuložila — chyba siete. Skontrolujte pripojenie a skúste to znova.",
          "A módosítás nem mentődött el — hálózati hiba. Ellenőrizze a kapcsolatot, és próbálja újra."
        ));
      }
    } finally {
      activePushesRef.current = Math.max(0, activePushesRef.current - 1);
      if (activePushesRef.current === 0) {
        setIsSyncing(false);
      }
      if (shouldShowIndicator) {
        visiblePushesRef.current = Math.max(0, visiblePushesRef.current - 1);
        if (visiblePushesRef.current === 0) {
          setIsSyncIndicatorVisible(false);
        }
      }
    }
    };
    return runInSyncOrder(doPush);
  };
  flushSyncRef.current = () => {
    // Invoices deleted under an open undo window kept their ledger movement; now
    // that the window has closed, let the ledger catch up (this also pushes).
    if (ledgerStaleRef.current && pendingDeletionIds("invoicesOffers").size === 0) {
      const held = ledgerHeldRef.current;
      ledgerHeldRef.current = [];
      updateInvoicesOffersAndSync(invoicesOffersRef.current, held);
      return;
    }
    void pushStateToServer();
  };

  // Logout kills the session: settle every pending archive/delete and wait (bounded, 20 s) for the writes behind it.
  const commitPendingUndos = async () => {
    if (undoQueueRef.current.commitAll() > 0) setUndoToast(null);
    try { await whenWritesSettled(); } catch { /* the push reports its own failure */ }
  };

  const updateUnifiedEntriesAndSync = (
    newEntries: UnifiedEntryRegistry[] | ((prev: UnifiedEntryRegistry[]) => UnifiedEntryRegistry[]),
    newData?: Record<string, UnifiedEntryRow[]> | ((prev: Record<string, UnifiedEntryRow[]>) => Record<string, UnifiedEntryRow[]>)
  ) => {
    let resolvedData = unifiedEntriesData;
    if (newData) {
      resolvedData = typeof newData === "function" ? newData(unifiedEntriesData) : newData;
      setUnifiedEntriesData(resolvedData);
    }
    setUnifiedEntries(prev => {
      const nextEntries = typeof newEntries === "function" ? newEntries(prev) : newEntries;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, nextEntries, resolvedData);
      return nextEntries;
    });
  };

  const updateUnifiedEntriesDataAndSync = (
    ueId: string,
    updater: UnifiedEntryRow[] | ((prev: UnifiedEntryRow[]) => UnifiedEntryRow[])
  ) => {
    setUnifiedEntriesData(prev => {
      const currentRows = prev[ueId] || [];
      const nextRows = typeof updater === "function" ? updater(currentRows) : updater;
      const nextData = { ...prev, [ueId]: nextRows };
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, nextData);
      return nextData;
    });
  };

  const updateCustomDashboardsAndSync = (
    newDashboards: CustomDashboard[] | ((prev: CustomDashboard[]) => CustomDashboard[])
  ) => {
    setCustomDashboards(prev => {
      const nextDashboards = typeof newDashboards === "function" ? newDashboards(prev) : newDashboards;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, nextDashboards);
      return nextDashboards;
    });
  };

  /**
   * The Dashboard section is stored as a reserved entry in `customDashboards`,
   * so it syncs and versions exactly like a user-made AI panel. Until someone
   * saves a change to it there is nothing on the server, and the starter layout
   * from `buildDefaultHomeDashboard()` stands in.
   */
  const homeDashboard = useMemo(
    () => customDashboards.find(d => d.id === HOME_DASHBOARD_ID) || buildDefaultHomeDashboard(),
    [customDashboards]
  );

  const updateRolesAndSync = (newRoles: RolePermission[] | ((prev: RolePermission[]) => RolePermission[])) => {
    setRoles(prev => {
      const nextRoles = typeof newRoles === "function" ? newRoles(prev) : newRoles;
      pushStateToServer(undefined, undefined, nextRoles);
      return nextRoles;
    });
  };

  const updateIntegrationsConfigAndSync = (next: any) => {
    setIntegrationsConfig((prev: any) => {
      const updated = typeof next === "function" ? next(prev) : next;
      for (const k of clearedSecretKeys(prev, updated)) pendingClearSecretsRef.current.add(k);
      pushStateToServer(undefined, undefined, undefined, updated);
      return updated;
    });
  };

  const syncIntegrationsConfig = (config: any) => {
    if (!config) return;
    setIntegrationsConfig((prev: any) => {
      if (JSON.stringify(config) === JSON.stringify(prev)) return prev;
      return config;
    });
  };

  const updateLeadsAndSync = async (updater: Lead[] | ((prev: Lead[]) => Lead[])) => {
    setLeads((prev) => {
      const nextLeads = typeof updater === "function" ? updater(prev) : updater;
      leadsRef.current = nextLeads;
      pushStateToServer(nextLeads);
      return nextLeads;
    });
  };

  const updateTasksAndSync = (newTasks: Task[] | ((prev: Task[]) => Task[])) => {
    setTasks(prev => {
      const nextTasks = keepTaskPeopleIds(prev, typeof newTasks === "function" ? newTasks(prev) : newTasks, usersRef.current); // ids follow edited names
      tasksRef.current = nextTasks;
      reportLocalTaskEdit(prev, nextTasks); // D10.2: status -> the current user's own timer
      pushStateToServer(undefined, nextTasks);
      return nextTasks;
    });
  };

  useEffect(() => {
    const onTaskMetaPatch = (e: Event) => {
      const detail = (e as CustomEvent<{ taskId?: string; commentCount?: number; reactions?: Record<string, string[]> | null; fileCount?: number }>).detail;
      if (!detail?.taskId) return;
      setTasks(prev => {
        const next = prev.map(tk =>
          tk.id === detail.taskId
            ? {
                ...tk,
                ...(detail.commentCount !== undefined ? { commentCount: detail.commentCount } : {}),
                ...(detail.reactions !== undefined ? { reactions: detail.reactions } : {}),
                ...(detail.fileCount !== undefined ? { fileCount: detail.fileCount } : {}),
              }
            : tk
        );
        tasksRef.current = next;
        return next;
      });
    };
    window.addEventListener("ccrm-task-meta-patch", onTaskMetaPatch);
    return () => window.removeEventListener("ccrm-task-meta-patch", onTaskMetaPatch);
  }, []);

  const updateRecurringTasksAndSync = (newRec: RecurringTaskTemplate[] | ((prev: RecurringTaskTemplate[]) => RecurringTaskTemplate[])) => {
    setRecurringTasks(prev => {
      const next = typeof newRec === "function" ? newRec(prev) : newRec;
      recurringTasksRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateProjectsAndSync = (newProjects: Project[] | ((prev: Project[]) => Project[])) => {
    setProjects(prev => {
      const nextProjects = typeof newProjects === "function" ? newProjects(prev) : newProjects;
      projectsRef.current = nextProjects;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, nextProjects);
      return nextProjects;
    });
  };

  const updateProjectTypesAndSync = (newTypes: ProjectType[] | ((prev: ProjectType[]) => ProjectType[])) => {
    setProjectTypes(prev => {
      const nextTypes = typeof newTypes === "function" ? newTypes(prev) : newTypes;
      projectTypesRef.current = nextTypes;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, nextTypes);
      return nextTypes;
    });
  };

  const updateWarehousesAndSync = (newWarehouses: Warehouse[] | ((prev: Warehouse[]) => Warehouse[])) => {
    setWarehouses(prev => {
      const next = typeof newWarehouses === "function" ? newWarehouses(prev) : newWarehouses;
      warehousesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateSuppliersAndSync = (newSuppliers: Supplier[] | ((prev: Supplier[]) => Supplier[])) => {
    setSuppliers(prev => {
      const next = typeof newSuppliers === "function" ? newSuppliers(prev) : newSuppliers;
      suppliersRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateWarehouseItemsAndSync = (newItems: WarehouseItem[] | ((prev: WarehouseItem[]) => WarehouseItem[])) => {
    setWarehouseItems(prev => {
      const next = typeof newItems === "function" ? newItems(prev) : newItems;
      warehouseItemsRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateWarehouseStockAndSync = (newStock: WarehouseStock[] | ((prev: WarehouseStock[]) => WarehouseStock[])) => {
    setWarehouseStock(prev => {
      const next = typeof newStock === "function" ? newStock(prev) : newStock;
      warehouseStockRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateWarehouseBatchesAndSync = (newBatches: WarehouseBatch[] | ((prev: WarehouseBatch[]) => WarehouseBatch[])) => {
    setWarehouseBatches(prev => {
      const next = typeof newBatches === "function" ? newBatches(prev) : newBatches;
      warehouseBatchesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateWarehouseMovementsAndSync = (newMovements: WarehouseMovement[] | ((prev: WarehouseMovement[]) => WarehouseMovement[])) => {
    setWarehouseMovements(prev => {
      const next = typeof newMovements === "function" ? newMovements(prev) : newMovements;
      warehouseMovementsRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateFinancialCategoriesAndSync = (newCats: FinancialCategory[] | ((prev: FinancialCategory[]) => FinancialCategory[])) => {
    setFinancialCategories(prev => {
      const next = typeof newCats === "function" ? newCats(prev) : newCats;
      financialCategoriesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateFinancialRecordsAndSync = (newRecs: FinancialRecord[] | ((prev: FinancialRecord[]) => FinancialRecord[])) => {
    setFinancialRecords(prev => {
      const next = typeof newRecs === "function" ? newRecs(prev) : newRecs;
      financialRecordsRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  /**
   * Save the trend anchors. The ref is set before pushing rather than passed as
   * an argument: pushStateToServer reads this blob straight out of the ref, so
   * there is no positional slot to thread it through.
   */
  const updateFinancialTrendAndSync = (next: FinancialTrendSettings) => {
    financialTrendRef.current = next;
    setFinancialTrend(next);
    pushStateToServer();
  };

  const updateFinancialModeAndSync = (next: FinancialOperatingMode) => {
    financialModeRef.current = next;
    setFinancialMode(next);
    pushStateToServer();
  };

  const updateFinancialSimplifiedTableAndSync = (
    updater: FinancialSimplifiedTable | ((prev: FinancialSimplifiedTable) => FinancialSimplifiedTable)
  ) => {
    const prev = financialSimplifiedTableRef.current;
    const next = typeof updater === "function" ? updater(prev) : updater;
    financialSimplifiedTableRef.current = next;
    setFinancialSimplifiedTable(next);
    pushStateToServer();
  };

  /**
   * Every invoice change is mirrored into the finance ledger (audit F27): an
   * issued invoice owns one linked `pending` income movement. Resolved against
   * the refs rather than inside a state updater, so both collections change
   * together and go out in one push.
   */
  const updateInvoicesOffersAndSync = (
    newOffers: InvoiceOffer[] | ((prev: InvoiceOffer[]) => InvoiceOffer[]),
    forgotten: InvoiceOffer[] = [],
  ) => {
    // `forgotten`: invoices whose deletion has just been confirmed. They left the list under the Undo window, so
    // this call is the first to see them gone and removes their movements.
    const prev = invoicesOffersRef.current;
    const next = typeof newOffers === "function" ? newOffers(prev) : newOffers;
    invoicesOffersRef.current = next;
    setInvoicesOffers(next);
    const prevRecords = financialRecordsRef.current;
    // An invoice whose deletion can still be undone keeps its ledger movement: the
    // movement is derived from the invoice, but may carry a category or project
    // the user set, which re-deriving it on Undo would lose. It is cleaned up
    // once the undo window has closed (see ledgerStaleRef in flushSyncRef).
    const heldInvoices = (pendingDeletionRecords("invoicesOffers") as InvoiceOffer[])
      .filter((inv) => !next.some((o) => o.id === inv.id));
    ledgerStaleRef.current = heldInvoices.length > 0;
    if (heldInvoices.length) {
      const known = new Set(ledgerHeldRef.current.map((inv) => inv.id));
      ledgerHeldRef.current = [...ledgerHeldRef.current, ...heldInvoices.filter((inv) => !known.has(inv.id))];
    }
    const nextRecords = reconcileInvoiceMovements(
      forgotten.length ? [...prev, ...forgotten.filter((inv) => !prev.some((o) => o.id === inv.id))] : prev,
      heldInvoices.length ? [...next, ...heldInvoices] : next,
      prevRecords,
      undefined,
      invoiceStatusesRef.current,
      { netMode: Boolean(companyBillingSettingsRef.current?.financeNetMode) },
    );
    if (nextRecords !== prevRecords) {
      financialRecordsRef.current = nextRecords;
      setFinancialRecords(nextRecords);
      // A movement the bridge removed (its invoice was deleted, cancelled, rejected or retyped) is a deletion:
      // a save never deletes, so the server is asked, in order before the save below. Refused: it comes back.
      const kept = new Set(nextRecords.map((r) => r.id));
      const removed = prevRecords.filter((r) => !kept.has(r.id));
      if (removed.length) {
        runDeleteNow({
          // onlyIfUnsettled: this tab judged them unsettled from its own copy; the server checks again.
          deletions: [{ key: "financialRecords", records: removed, onlyIfUnsettled: true }],
          apply: () => {},
          revert: () => {
            const back = removed.filter((r) => !financialRecordsRef.current.some((o) => o.id === r.id));
            financialRecordsRef.current = [...back, ...financialRecordsRef.current];
            setFinancialRecords(financialRecordsRef.current);
          },
          failureMessage: t("The ledger entry of the invoice could not be removed", "Záznam faktúry vo financiách sa nepodarilo odstrániť", "A számla főkönyvi tétele nem törölhető"),
          lang: asLang(userLanguage),
        });
      }
    }
    pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, nextRecords !== prevRecords ? nextRecords : undefined, next);
  };

  const updateClientCategoriesAndSync = (newCats: ClientCategory[] | ((prev: ClientCategory[]) => ClientCategory[])) => {
    setClientCategories(prev => {
      const next = typeof newCats === "function" ? newCats(prev) : newCats;
      clientCategoriesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateClientContactsAndSync = (newContacts: ClientContact[] | ((prev: ClientContact[]) => ClientContact[])) => {
    setClientContacts(prev => {
      const next = typeof newContacts === "function" ? newContacts(prev) : newContacts;
      clientContactsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateOfferCategoriesAndSync = (newCats: OfferCategory[] | ((prev: OfferCategory[]) => OfferCategory[])) => {
    setOfferCategories(prev => {
      const next = typeof newCats === "function" ? newCats(prev) : newCats;
      offerCategoriesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateAiCustomTemplatesAndSync = (newTemplates: AiCustomTemplate[] | ((prev: AiCustomTemplate[]) => AiCustomTemplate[])) => {
    setAiCustomTemplates(prev => {
      const next = typeof newTemplates === "function" ? newTemplates(prev) : newTemplates;
      aiCustomTemplatesRef.current = next;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, next);
      return next;
    });
  };

  const updateEmployeesAndSync = (newEmployees: Employee[] | ((prev: Employee[]) => Employee[])) => {
    setEmployees(prev => {
      const next = typeof newEmployees === "function" ? newEmployees(prev) : newEmployees;
      employeesRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateEmployeeSalariesAndSync = (newSalaries: EmployeeSalary[] | ((prev: EmployeeSalary[]) => EmployeeSalary[])) => {
    setEmployeeSalaries(prev => {
      const next = typeof newSalaries === "function" ? newSalaries(prev) : newSalaries;
      employeeSalariesRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateEmployeeVacationsAndSync = (newVacations: EmployeeVacation[] | ((prev: EmployeeVacation[]) => EmployeeVacation[])) => {
    setEmployeeVacations(prev => {
      const next = typeof newVacations === "function" ? newVacations(prev) : newVacations;
      employeeVacationsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateEmployeeSettingsAndSync = (newSettings: EmployeeSettings | ((prev: EmployeeSettings) => EmployeeSettings)) => {
    setEmployeeSettings(prev => {
      const next = typeof newSettings === "function" ? newSettings(prev as any) : newSettings;
      employeeSettingsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateOrdersAndSync = (newOrders: Order[] | ((prev: Order[]) => Order[])) => {
    setOrders(prev => {
      const next = typeof newOrders === "function" ? newOrders(prev) : newOrders;
      ordersRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateTicketsAndSync = (newTickets: Ticket[] | ((prev: Ticket[]) => Ticket[])) => {
    setTickets(prev => {
      const next = typeof newTickets === "function" ? newTickets(prev) : newTickets;
      ticketsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateSupportContractsAndSync = (newContracts: SupportContract[] | ((prev: SupportContract[]) => SupportContract[])) => {
    setSupportContracts(prev => {
      const next = typeof newContracts === "function" ? newContracts(prev) : newContracts;
      supportContractsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateCompanyBillingSettingsAndSync = (newSettings: CompanyBillingSettings | null | ((prev: CompanyBillingSettings | null) => CompanyBillingSettings | null)) => {
    setCompanyBillingSettings(prev => {
      const next = typeof newSettings === "function" ? newSettings(prev) : newSettings;
      companyBillingSettingsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateInvoicingIntegrationsAndSync = (newIntegrations: ExternalInvoicingConfig | null | ((prev: ExternalInvoicingConfig | null) => ExternalInvoicingConfig | null)) => {
    setInvoicingIntegrations(prev => {
      const next = typeof newIntegrations === "function" ? newIntegrations(prev) : newIntegrations;
      invoicingIntegrationsRef.current = next;
      pushStateToServer();
      return next;
    });
  };

  const updateMeetingNotesAndSync = (newNotes: MeetingNote[] | ((prev: MeetingNote[]) => MeetingNote[])) => {
    setMeetingNotes(prev => {
      const nextNotes = typeof newNotes === "function" ? newNotes(prev) : newNotes;
      meetingNotesRef.current = nextNotes;
      pushStateToServer(undefined, undefined, undefined, undefined, undefined, nextNotes);
      return nextNotes;
    });
  };

  const updateUsersAndSync = (newUsers: UserProfile[] | ((prev: UserProfile[]) => UserProfile[])) => {
    const nextUsers = typeof newUsers === "function" ? newUsers(usersRef.current) : newUsers;
    usersRef.current = nextUsers;
    setUsers(nextUsers);
    // Keep the logged-in profile in step, but hand out a new object only when
    // its own row actually changed — an unrelated user's edit must not reset
    // everything that keys off the currentUser identity.
    setCurrentUser(me => {
      if (!me) return me;
      const updatedMe = findSelf(nextUsers, me);
      if (!updatedMe || JSON.stringify(updatedMe) === JSON.stringify(me)) return me;
      return updatedMe;
    });
    pushStateToServer(undefined, undefined, undefined, undefined, nextUsers);
  };

  // ---------------------------------------------------------------------------
  // Per-user interface preferences (theme, error sidebar, leads view modes, seen
  // release note, custom RAG agent).
  //
  // These live in the user's DB row under metadata_json.preferences and reach
  // every screen through UserPrefsContext, so no view has to prop-drill them.
  // They were previously kept in localStorage/sessionStorage, which meant they
  // did not follow the account to another device, were lost whenever the browser
  // cleared site data, and — on iOS Safari with "Block All Cookies", where even
  // reading localStorage throws — crashed the app before it could paint.
  // ---------------------------------------------------------------------------

  // Nobody is logged in on the login screen, so there is no row to write to;
  // preference changes made there stay in memory for the session.
  const [anonPrefs, setAnonPrefs] = useState<Partial<UserPrefs>>({});

  // Keyed on the metadata blob rather than on the currentUser object: a background
  // poll hands out a fresh profile object every few seconds, and rebuilding the
  // preferences (and with them the context value) each time would re-render every
  // consumer for nothing. The blob is a string while it comes from the server, so
  // React's dependency comparison sees an unchanged value.
  const isLoggedIn = !!currentUser;
  const currentUserMetaJson = currentUser?.metadata_json;
  const userPrefs = useMemo<UserPrefs>(
    () => (isLoggedIn
      ? readUserPrefs({ metadata_json: currentUserMetaJson })
      : { ...DEFAULT_USER_PREFS, ...anonPrefs }),
    [isLoggedIn, currentUserMetaJson, anonPrefs]
  );

  pushStateToServerRef.current = pushStateToServer;

  const flushPrefPush = () => {
    if (prefPushTimerRef.current !== null) {
      clearTimeout(prefPushTimerRef.current);
      prefPushTimerRef.current = null;
      void pushStateToServerRef.current(
        undefined, undefined, undefined, undefined, usersRef.current,
        undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        { showIndicator: false }
      );
    }
  };
  flushPrefPushRef.current = flushPrefPush;

  // `change` receives the latest stored preferences (usersRef, not a render
  // snapshot) and returns the fields to overwrite, so two writes in one tick —
  // "clear all filters" — build on each other instead of the second undoing the first.
  const patchUserPrefs = (change: (current: UserPrefs) => Partial<UserPrefs>) => {
    if (!currentUser) {
      setAnonPrefs(prev => ({ ...prev, ...change({ ...DEFAULT_USER_PREFS, ...prev }) }));
      return;
    }
    let updatedMeta: any = null;
    const nextUsers = usersRef.current.map(u => {
      if (u.email === currentUser.email) {
        const meta = parseUserMetadata(u);
        const current = readUserPrefs(u);
        const nextMeta = {
          ...meta,
          preferences: { ...current, ...change(current) }
        };
        updatedMeta = nextMeta;
        return { ...u, metadata_json: nextMeta };
      }
      return u;
    });
    usersRef.current = nextUsers;
    setUsers(nextUsers);
    if (updatedMeta) {
      setCurrentUser(prev => prev ? { ...prev, metadata_json: updatedMeta } : prev);
    }
    // Debounce the network write so filter chips / view toggles react in 1 frame
    // without flashing "Saving..." or kicking off a push storm.
    if (prefPushTimerRef.current) clearTimeout(prefPushTimerRef.current);
    prefPushTimerRef.current = setTimeout(() => {
      prefPushTimerRef.current = null;
      void pushStateToServerRef.current(
        undefined, undefined, undefined, undefined, usersRef.current,
        undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        { showIndicator: false }
      );
    }, 800);
  };

  const setUserPref = <K extends keyof UserPrefs>(key: K, value: UserPrefs[K]) => {
    patchUserPrefs(() => ({ [key]: value } as Partial<UserPrefs>));
  };

  const setListFilter = (key: string, value: unknown) => {
    patchUserPrefs(current => {
      const next = { ...current.listFilters };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return { listFilters: next };
    });
  };

  // A recurring rule's payment is written to the database when its day arrives,
  // not recomputed from the schedule on every read (see recurringRuleDeletion.ts).
  // Only a session that may edit finance and was handed the finance records does
  // it, and only after the first sync, so it never works from an empty or
  // withheld list. Deterministic ids make two sessions writing the same payment
  // converge on one row.
  const canMaterializeCharges =
    isInitialSyncResolved && !isDemoMode && access.module("financial").edit && !readScope.restricted.includes("financialRecords");
  const materializeChargesRef = useRef<() => void>(() => {});
  materializeChargesRef.current = () => {
    if (!canMaterializeCharges) return;
    const prev = financialRecordsRef.current;
    const next = materializeDueCharges(prev, todayLocal(), new Date().toISOString());
    if (next !== prev) updateFinancialRecordsAndSync(next);
  };
  useEffect(() => {
    materializeChargesRef.current();
  }, [financialRecords, canMaterializeCharges]);
  useEffect(() => {
    // An app left open across midnight must still notice the new day.
    const timer = window.setInterval(() => {
      materializeChargesRef.current();
      setTodayKey(prev => {
        const next = todayLocal();
        return prev === next ? prev : next;
      });
    }, 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  // The context value must not close over a stale setter: pushStateToServer reads
  // isInitialSyncResolved from its own closure and silently drops pushes when it
  // is still false, so a memoised setter captured on first render would never
  // save anything.
  const setUserPrefRef = useRef(setUserPref);
  setUserPrefRef.current = setUserPref;
  const setListFilterRef = useRef(setListFilter);
  setListFilterRef.current = setListFilter;
  const userPrefsApi = useMemo<UserPrefsApi>(() => ({
    prefs: userPrefs,
    setPref: (key, value) => setUserPrefRef.current(key, value),
    setListFilter: (key, value) => setListFilterRef.current(key, value)
  }), [userPrefs]);

  const whatsAppContext = useMemo(
    () => ({ ...whatsAppData, viewerId: currentUser?.id ?? null }),
    [whatsAppData, currentUser?.id],
  );

  const errorSidebarEnabled = userPrefs.errorSidebarEnabled;
  const isNotificationSidebarOpen = userPrefs.notificationSidebarOpen;
  const setNotificationSidebarOpen = (open: boolean) => {
    setUserPref("notificationSidebarOpen", open);
    if (open) setIsCopilotOpen(false);
  };
  const notificationsFeed = useNotifications(currentUser, userLanguage);

  // The appearance and the palette live in two places on purpose: localStorage,
  // which index.html can read before the first frame, and the user's DB row,
  // which follows the account to another browser. This adopts the row whenever
  // it disagrees — on login, and after a sync brings a change made elsewhere.
  //
  // Read straight out of the blob rather than through `userPrefs`, which fills
  // absent keys in from DEFAULT_USER_PREFS: an account that has never saved a
  // theme would otherwise look like it had chosen "system", and adopting that
  // would throw away the choice the visitor just made in this browser.
  const storedThemePrefs = useMemo(() => {
    const preferences = parseUserMetadata({ metadata_json: currentUserMetaJson }).preferences;
    return preferences && typeof preferences === "object"
      ? { mode: (preferences as Partial<UserPrefs>).themeMode, palette: (preferences as Partial<UserPrefs>).theme }
      : { mode: undefined, palette: undefined };
  }, [currentUserMetaJson]);
  const storedThemeMode = storedThemePrefs.mode;
  const storedThemePalette = storedThemePrefs.palette;
  useEffect(() => {
    if (!isLoggedIn) return;
    if (isThemeMode(storedThemeMode) && storedThemeMode !== themeModeRef.current) {
      setThemeMode(storedThemeMode);
    }
    if (storedThemePalette && storedThemePalette !== themePaletteRef.current) {
      setUserTheme(storedThemePalette);
    }
  }, [isLoggedIn, storedThemeMode, storedThemePalette]);

  // Writing a preference re-renders with a new `userPrefs`, so the effect above
  // must compare against what is on screen right now, not against a value it
  // captured — otherwise a local change and the row it just wrote fight.
  const themeModeRef = useRef(themeMode);
  themeModeRef.current = themeMode;
  const themePaletteRef = useRef(userTheme);
  themePaletteRef.current = userTheme;

  const changeThemeMode = (mode: ThemeMode) => {
    setThemeMode(mode);
    setUserPref("themeMode", mode);
  };
  const changeThemePalette = (palette: string) => {
    setUserTheme(palette);
    setUserPref("theme", palette);
  };

  useEffect(() => {
    if (errorSidebarEnabled) {
      fetchErrorLogs();
      const interval = setInterval(fetchErrorLogs, 15000);
      return () => clearInterval(interval);
    }
  }, [errorSidebarEnabled]);

  // One-shot adoption of the preferences an existing install still has sitting in
  // localStorage, so this change doesn't reset everybody's theme on first login.
  // Gated on a resolved sync and on the profile actually being present in `users`
  // — pushing a users array we haven't loaded yet would be a write of nothing.
  // Keyed on the email rather than a plain flag so that signing in as a second
  // user in the same tab migrates their preferences too.
  const legacyPrefsMigratedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    if (legacyPrefsMigratedForRef.current === currentUser.email) return;
    if (!users.some(u => u.email === currentUser.email)) return;
    legacyPrefsMigratedForRef.current = currentUser.email;

    if (hasStoredPrefs(currentUser)) {
      clearLegacyPrefs();
      return;
    }
    const legacyPrefs = readLegacyPrefs();
    const nextMeta = {
      ...parseUserMetadata(currentUser),
      // The appearance is seeded from what this browser is actually showing,
      // not from DEFAULT_USER_PREFS: writing the default here would be read
      // straight back by the adoption effect above and would silently undo the
      // theme the visitor picked before they ever logged in.
      preferences: {
        ...DEFAULT_USER_PREFS,
        ...legacyPrefs,
        themeMode,
        theme: userTheme,
        // This branch is the only place a never-before-seen account is visible:
        // the blob written here is what makes hasStoredPrefs() true from now on.
        // So the module setup wizard's "this admin is new" verdict is recorded
        // now, as a flag — see shouldMarkModuleWizardPending.
        moduleWizardPending: shouldMarkModuleWizardPending(currentUser, legacyPrefs, {
          setupCompletedAt: integrationsConfig?.moduleSetupCompletedAt,
          otherUsers: users.filter(u => u.email !== currentUser.email)
        })
      }
    };
    updateUsersAndSync(prevUsers => prevUsers.map(u =>
      u.email === currentUser.email ? { ...u, metadata_json: nextMeta } : u
    ));
    setCurrentUser(prev => prev ? { ...prev, metadata_json: nextMeta } : prev);
    clearLegacyPrefs();
  }, [currentUser, users, isInitialSyncResolved, themeMode, userTheme]);

  // One-shot adoption of the finance trend anchors an existing install still has
  // in this browser, so moving them into the database does not throw away the
  // reconciliation someone already did.
  //
  // Only ever runs when the server holds NOTHING: once any anchor exists in the
  // shared dataset, a second browser's stale local copy must not overwrite it.
  // The local keys are cleared either way, so this cannot fire twice.
  const legacyTrendMigratedRef = useRef(false);
  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    if (legacyTrendMigratedRef.current) return;
    legacyTrendMigratedRef.current = true;

    const legacy = readLegacyFinancialTrend();
    if (legacy && isFinancialTrendEmpty(financialTrendRef.current)) {
      updateFinancialTrendAndSync(legacy);
    }
    clearLegacyFinancialTrend();
  }, [currentUser, isInitialSyncResolved]);

  // One-shot adoption of the Start Menu layout this browser still holds for the
  // signed-in user, so moving it into the row does not throw away the launcher
  // they arranged.
  //
  // It cannot ride along with readLegacyPrefs() above: that pass only runs for a
  // row with no preferences blob at all, and everyone migrated by an earlier
  // release already has one — their layout would have been dropped. So this
  // waits for the blob to exist instead of racing the pass that writes it (the
  // two would each overwrite the other's copy of `preferences`), and then adopts
  // only when the row holds no layout, so a second browser's stale copy cannot
  // replace what the account already saved elsewhere.
  //
  // The browser copy is dropped only once the server has confirmed the push that
  // carries it. The adoption push queues behind the one that first writes the
  // preferences blob, so a reload or a closed tab in that window used to lose the
  // layout for good: gone from the browser, never reached the row. Kept until
  // confirmed, the next load simply adopts it again.
  const legacyStartMenuMigratedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    if (!users.some(u => u.email === currentUser.email)) return;
    if (!hasStoredPrefs(currentUser)) return;
    if (legacyStartMenuMigratedForRef.current === currentUser.email) return;
    legacyStartMenuMigratedForRef.current = currentUser.email;

    const userId = currentUser.id;
    const legacy = readLegacyStartMenuLayout(userId);
    if (!legacy || readUserPrefs(currentUser).startMenuLayout) {
      clearLegacyStartMenuLayout(userId);
      return;
    }

    const nextMeta = {
      ...parseUserMetadata(currentUser),
      preferences: { ...readUserPrefs(currentUser), startMenuLayout: legacy }
    };
    const nextUsers = usersRef.current.map(u =>
      u.email === currentUser.email ? { ...u, metadata_json: nextMeta } : u
    );
    usersRef.current = nextUsers;
    setUsers(nextUsers);
    setCurrentUser(prev => prev ? { ...prev, metadata_json: nextMeta } : prev);

    // lastConfirmedPushSigRef only moves on a 2xx, so a change across exactly
    // this push (sampled once everything queued ahead of it has settled) means
    // the server accepted it.
    let confirmedBefore: string | null = null;
    void runInSyncOrder(() => {
      confirmedBefore = lastConfirmedPushSigRef.current;
    });
    pushStateToServer(undefined, undefined, undefined, undefined, nextUsers).then(() => {
      if (lastConfirmedPushSigRef.current !== confirmedBefore) {
        clearLegacyStartMenuLayout(userId);
      }
    });
  }, [currentUser, users, isInitialSyncResolved]);

  // ---------------------------------------------------------------------------
  // Module setup wizard. Opens by itself once per installation, for the first
  // admin only, and on demand from Settings -> Visible Modules. It reads and writes
  // the same workspace field as that page (integrationsConfig.disabledModules).
  // That the first-run setup happened is workspace data too
  // (integrationsConfig.moduleSetupCompletedAt), so a later admin never gets it.
  // ---------------------------------------------------------------------------
  const moduleCatalog = useModuleCatalog(userLanguage, customDashboards, unifiedEntries);
  const [moduleWizardOpen, setModuleWizardOpen] = useState(false);
  const moduleWizardAutoOpenedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    // The flag is only meaningful once the row's own preferences have loaded.
    if (!users.some(u => u.email === currentUser.email)) return;
    if (moduleWizardAutoOpenedForRef.current === currentUser.email) return;
    if (!shouldShowModuleWizard(currentUser, userPrefs, { setupCompletedAt: integrationsConfig?.moduleSetupCompletedAt })) return;
    moduleWizardAutoOpenedForRef.current = currentUser.email;
    setModuleWizardOpen(true);
  }, [currentUser, users, isInitialSyncResolved, userPrefs, integrationsConfig?.moduleSetupCompletedAt]);

  const announce = (message: string) => {
    if (typeof (window as any).showToast === "function") (window as any).showToast(message);
  };

  // Stamps the workspace (so no other admin is ever offered the first-run setup)
  // as well as this user. `nextDisabled` is omitted when the setup is only skipped.
  const finishModuleWizard = (nextDisabled?: string[]) => {
    setModuleWizardOpen(false);
    const completedAt = new Date().toISOString();
    setUserPref("moduleWizardCompletedAt", completedAt);
    updateIntegrationsConfigAndSync((prev: any) => ({
      ...prev,
      // Written exactly as Settings -> Visible Modules writes it.
      ...(nextDisabled ? { disabledModules: nextDisabled } : {}),
      moduleSetupCompletedAt: prev?.moduleSetupCompletedAt || completedAt
    }));
  };

  const handleModuleWizardConfirm = (nextDisabled: string[]) => {
    finishModuleWizard(nextDisabled);
    const active = countActive(nextDisabled, moduleCatalog.map(m => m.id));
    announce(t(
      `Module setup saved — ${active} of ${moduleCatalog.length} modules are visible.`,
      `Nastavenie modulov uložené – viditeľných je ${active} z ${moduleCatalog.length} modulov.`,
      `A modulok beállítása mentve – ${active} / ${moduleCatalog.length} modul látható.`
    ));
  };

  const handleModuleWizardSkip = () => {
    // Leaves disabledModules alone, but still counts as "done" for the whole
    // workspace so it does not come back for anyone.
    finishModuleWizard();
    announce(t(
      "Module setup skipped. You can run it again from Settings → Visible Modules.",
      "Nastavenie modulov preskočené. Sprievodcu môžete spustiť znova v Nastavenia → Viditeľnosť modulov.",
      "A modulok beállítása kihagyva. A varázslót bármikor újraindíthatja a Beállítások → Modulok láthatósága menüpontban."
    ));
  };

  const handleSaveUserLayout = (layout: string[], hidden?: string[], sidebarGroups?: SidebarGroup[]) => {
    if (!currentUser) return;
    let updatedMeta: any = null;
    updateUsersAndSync(prevUsers => prevUsers.map(u => {
      if (u.email === currentUser.email) {
        let existingMeta: any = {};
        try {
          existingMeta = typeof u.metadata_json === "string"
            ? JSON.parse(u.metadata_json || "{}")
            : (u.metadata_json || {});
        } catch (e) {
          console.error("Error parsing user metadata_json", e);
        }
        const nextMeta = {
          ...existingMeta,
          navLayout: layout,
          ...(hidden !== undefined ? { navHidden: hidden } : {}),
          ...(sidebarGroups !== undefined ? {
            preferences: {
              ...(existingMeta.preferences || {}),
              sidebarGroups: sidebarGroups
            }
          } : {})
        };
        updatedMeta = nextMeta;
        return { ...u, metadata_json: nextMeta };
      }
      return u;
    }));
    if (updatedMeta) {
      setCurrentUser(prev => prev ? { ...prev, metadata_json: updatedMeta } : prev);
    }
  };

  // Resolve the default landing page stored in a user's metadata (falls back to caller default)
  const getDefaultPageForUser = (user: UserProfile | null): string | null => {
    if (!user?.metadata_json) return null;
    try {
      const meta = typeof user.metadata_json === "string"
        ? JSON.parse(user.metadata_json || "{}")
        : (user.metadata_json || {});
      return meta?.preferences?.defaultPage || meta?.defaultPage || null;
    } catch (e) {
      return null;
    }
  };

  const handleSaveDefaultPage = (pageId: string) => {
    if (!currentUser) return;
    let updatedMeta: any = null;
    updateUsersAndSync(prevUsers => prevUsers.map(u => {
      if (u.email === currentUser.email) {
        let currentMeta: any = {};
        try {
          currentMeta = typeof u.metadata_json === "string"
            ? JSON.parse(u.metadata_json || "{}")
            : (u.metadata_json || {});
        } catch (e) {
          console.error("Error parsing user metadata_json", e);
        }
        const currentPrefs = currentMeta.preferences || {};
        const nextMeta = {
          ...currentMeta,
          defaultPage: pageId,
          preferences: { ...currentPrefs, defaultPage: pageId }
        };
        updatedMeta = nextMeta;
        return { ...u, metadata_json: nextMeta };
      }
      return u;
    }));
    if (updatedMeta) {
      setCurrentUser(prev => prev ? { ...prev, metadata_json: updatedMeta } : prev);
    }
    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t("Default landing page set.", "Predvolená úvodná stránka nastavená.", "Az alapértelmezett kezdőoldal beállítva."));
    }
  };

  // Expose leads state globally for markdown file name reference lookup
  useEffect(() => {
    (window as any).leads = leads;
  }, [leads]);

  // Warn before the page is unloaded while a save is still in flight, so a rename
  // (or any edit) is never lost by reloading/closing before it reaches the server.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      // Flush any debounced preference edit right away (keepalive push).
      flushPrefPushRef.current();
      // A debounced settings edit has not left the browser yet, so it counts as
      // unsaved just as much as a request already in flight.
      // An autosave still waiting inside a component (project, project type,
      // meeting note, category colour) is handed over now and counts too.
      const handedOver = flushPendingSaves();
      if (handedOver || isSyncing || settingsPushTimerRef.current !== null) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isSyncing]);

  usePendingPushReplay(currentUser, isInitialSyncResolved, () => (window as any).showToast?.(t(NOT_SAVED_TOAST.en, NOT_SAVED_TOAST.sk, NOT_SAVED_TOAST.hu), "warning"));

  // Sync settings when modified (only AFTER the initial database sync is resolved to prevent overwriting with defaults)
  useEffect(() => {
    if (!isInstalled || !isInitialSyncResolved) return;
    const currentSig = computeSettingsSig({
      leadStates, leadSources, leadCategories, divisions, divisionColors, leadSourceIds, leadCategoryIds,
      systemName: systemNameOverride, systemLanguage, systemCurrency,
      leadStateColors, leadSourceColors, leadCategoryColors, leadStageGroups,
      leadStateParents, leadStateFollowUp, leadStateSla, leadAssignment, leadAttributes, projectAutoCreate, taskStates, taskStateColors, taskStateTimerActions, taskSettings,
      projectStatuses,
      offerStatuses,
      invoiceStatuses,
      priceLevels,
      orderStatuses,
      ticketStatuses,
      ticketSettings,
      financialMode, financialSimplifiedTable,
    });
    // Before we have ever seen the server's settings, just record the current
    // signature — there is nothing to push yet, and pushing here would echo the
    // freshly-loaded data (the cause of the indicator flashing on every reload).
    if (lastSyncedSettingsSigRef.current === null) {
      lastSyncedSettingsSigRef.current = currentSig;
      settingsBaselineRef.current = takeSettingsBaseline(buildSettingsBlock(), settingsCtx().userId, settingsRenderEpoch);
      return;
    }
    // Identical to what the server last gave us → this change came from applying
    // server data, not a user edit. Do not echo it back.
    if (lastSyncedSettingsSigRef.current === currentSig) return;
    // A real divergence → persist it, and remember the new baseline.
    lastSyncedSettingsSigRef.current = currentSig;
    // Coalesce bursts before pushing. Every settings edit sends the WHOLE dataset
    // (all leads, tasks, unified rows — multi-MB on a real install), and an
    // <input type="color"> fires onChange for every step the user drags through the
    // picker. Undebounced, one drag queued dozens of full pushes that then drained
    // one-by-one through the serialized push chain: the save did complete, but
    // "Ukladá sa…" stayed up ~15s and the unload guard blocked a reload the whole time.
    if (settingsPushTimerRef.current) clearTimeout(settingsPushTimerRef.current);
    settingsPushTimerRef.current = setTimeout(() => {
      settingsPushTimerRef.current = null;
      // Safe to read from this closure: the effect re-runs on every settings change and
      // resets the timer, so the run that survives to fire is the one holding the
      // newest values.
      pushStateToServer();
    }, 700);
  }, [leadStates, leadSources, leadCategories, divisions, divisionColors, leadSourceIds, leadCategoryIds, systemNameOverride, systemLanguage, systemCurrency, leadStateColors, leadSourceColors, leadCategoryColors, leadStageGroups, leadStateParents, leadStateFollowUp, leadStateSla, leadAssignment, leadAttributes, projectAutoCreate, taskStates, taskStateColors, taskStateTimerActions, projectStatuses, offerStatuses, invoiceStatuses, priceLevels, orderStatuses, ticketStatuses, ticketSettings, financialMode, financialSimplifiedTable, isInitialSyncResolved, taskSettings, settingsPullTick]);

  // Layout Hash change listener (+ Service Worker notification-click navigation)
  useEffect(() => {
    const handleHashChange = () => {
      setActiveTab(getTabFromHash());
    };
    const handleSwNavigate = (ev: MessageEvent) => {
      if (ev.data?.type !== "ccrm-navigate" || typeof ev.data.url !== "string") return;
      try {
        const parsed = new URL(ev.data.url, window.location.origin);
        if (parsed.origin !== window.location.origin) return;
        const nextHash = parsed.hash.replace(/^#/, "");
        if (!nextHash) return;
        if (window.location.hash.replace(/^#/, "") !== nextHash) {
          window.location.hash = nextHash;
        }
        setActiveTab(getTabFromHash());
      } catch { /* ignore malformed URL */ }
    };
    window.addEventListener("hashchange", handleHashChange);
    navigator.serviceWorker?.addEventListener("message", handleSwNavigate);

    if (!window.location.hash) {
      if (typeof window !== "undefined" && (window.location.search.includes("embed=tasks") || window.location.search.includes("embed=true"))) {
        window.location.hash = "tasks?embed=tasks";
      } else {
        // On initial app load with no explicit route, open the user's chosen default landing page
        window.location.hash = getDefaultPageForUser(currentUser) || "dashboard";
      }
    }

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      navigator.serviceWorker?.removeEventListener("message", handleSwNavigate);
    };
  }, []);

  // Server data poller.
  //
  // The server exposes a cheap `?probe=1` endpoint that returns only the
  // current data version. We poll that on every tick while the tab is visible
  // (and re-probe immediately on visibilitychange), and only pull the full
  // (multi-MB) snapshot when the version actually moves or after a conflict.
  // The server session outlives the tab ("Remember me"), the per-tab
  // sessionStorage login does not. Only the first pull after the page loads may
  // sign the tab back in from the server's session; a later pull that finds a
  // session while the app shows the login screen must not (a logout in flight).
  const sessionAdoptionOpenRef = useRef(true);
  useEffect(() => {
    // Nothing to poll for until the app is installed, and polling through an
    // install is actively harmful: `setup.php` writes config.php as part of a
    // successful run, so the very next tick sees `installed: true` and one of
    // the branches below flips `isInstalled` back on. That unmounts the wizard
    // mid-flow — and on a fresh install step 3 is the only place the generated
    // admin password is ever shown, so it is lost before it can be read. The
    // wizard reloads the page itself once the user leaves step 3.
    if (!isInstalled) return;

    let lastDataVersion: string | null = null;

    /* The PHP session is a cookie shared by every tab, while the logged-in user
       here lives in per-tab sessionStorage. Logging in as a colleague in a
       second tab rebinds this tab's writes to them without any 401 firing: the
       header keeps showing the old name while sync.php files every change under
       the new one. The server now reports whose session it is, so treat a
       disagreement as "this tab is no longer logged in as who it thinks". */
    const sessionUserChanged = (data: any) => isDifferentSessionUser(data?.sessionUser, currentUser);

    // A pull hands back the same data as a brand-new object. Keep the old
    // identity when nothing changed: editors seed their drafts from these
    // stores in effects keyed on them, so a fresh object re-seeds the draft and
    // wipes what the user was still typing — a product card, the billing form,
    // invoicing credentials. Fast reference and array-length checks avoid
    // JSON.stringify when sizes differ or both collections are empty.
    const sameOr = <T,>(next: T) => (prev: T): T => {
      if (Object.is(prev, next)) return prev;
      if (Array.isArray(prev) && Array.isArray(next)) {
        if (prev.length !== next.length) return next;
        if (prev.length === 0) return prev;
      }
      return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    };

    const applyServerData = (rawData: any, adoptSession = false, pullStart?: number, versionsSince?: number) => {
      // The server still holds records the user just deleted and can undo; applying
      // its answer as-is would bring them back on screen for the undo window.
      // `rawData` stays untouched for the delta baseline below, which must keep
      // knowing the server has them.
      const data = withoutPendingDeletions(rawData, pullStart);
      setIsInstalled(true);
      setIsDemoMode(data.demoMode === true);
      // Not a real read: with DEMO_MODE on, an unauthenticated GET answers 200
      // with just the login picker instead of a 401, so a session that dies
      // mid-use lands here rather than in the 401 branch. Everything below would
      // treat that as "the server holds nothing" — blanking the dataset on screen
      // and re-anchoring the delta baseline to empty. Take only what the login
      // screen needs and stop.
      if (data.authenticated === false) {
        if (Array.isArray(data.users)) setUsers(data.users);
        const s = data.settings;
        if (s) {
          // An empty name is a real answer ("use the default"), so it is adopted too.
          if (s.systemName !== undefined) setSystemNameOverride(normalizeSystemTitleOverride(s.systemName));
          if (s.systemLanguage && s.systemLanguage !== systemLanguage) setSystemLanguage(s.systemLanguage);
          if (s.systemCurrency !== undefined && s.systemCurrency !== systemCurrency) setSystemCurrency(s.systemCurrency || "");
        }
        setCurrentUser(null);
        return;
      }
      // Someone else's login took over the browser session. Stop before this
      // pull hands their data to a screen still labelled with the old user.
      if (sessionUserChanged(data)) {
        setCurrentUser(null);
        if (typeof (window as any).showToast === "function") {
          (window as any).showToast(t(
            "You are now signed in as a different user in this browser. Please log in again.",
            "V tomto prehliadači ste teraz prihlásený ako iný používateľ. Prihláste sa znova.",
            "Ebben a böngészőben már más felhasználóként van bejelentkezve. Jelentkezzen be újra."
          ), "warning");
        }
        return;
      }
      if (data.serverTime != null && String(data.serverTime).trim() !== "" && String(data.serverTime) !== "[object Object]") {
        baseSyncedAtRef.current = String(data.serverTime);
      }
      // A collection the server withheld arrives as [] (never omitted), so the
      // state and delta baseline below already settle on "empty" and nothing
      // restricted is pushed back. This only records which empties are withheld.
      {
        const incomingScope = parseReadScope(data.readScope);
        setReadScope((prev) => (sameReadScope(prev, incomingScope) ? prev : incomingScope));
      }
      {
        const incomingWa = parseWhatsAppData(data.whatsappLinks, data.whatsappNumbers);
        setWhatsAppData((prev) => (sameWhatsAppData(prev, incomingWa) ? prev : incomingWa));
      }
      if (data.leads && Array.isArray(data.leads)) {
        setLeads(sameOr(data.leads));
      }
      if (data.tasks && Array.isArray(data.tasks)) {
        const hadTasks = tasksRef.current.length > 0;
        const incomingTasks = tasksFromServer<Task>(data.tasks);
        setTasks(sameOr(incomingTasks));
        if (hadTasks && typeof window !== "undefined") window.dispatchEvent(new Event("ccrm-task-chains-updated"));
      }
      if (data.recurringTasks && Array.isArray(data.recurringTasks)) {
        lastKnownRecurringTasksRef.current = data.recurringTasks;
        setRecurringTasks(sameOr(data.recurringTasks));
      }
      if (data.users && Array.isArray(data.users)) {
        setUsers(sameOr(data.users));
        // Compare against the CURRENT user via the updater, not the one captured
        // in this closure: the closure is only refreshed when the logged-in email
        // changes, so comparing against it kept reporting "changed" and handed
        // out a new object on every single pull. Anything keyed on the currentUser
        // identity (personal settings, the language effect, the mail poller) then
        // reset itself every few seconds — which wiped forms while typing.
        setCurrentUser((prev) => {
          if (!prev) return adoptSession ? (adoptableSessionUser(data) ?? prev) : prev;
          const updatedMe = findSelf(data.users as UserProfile[], prev);
          if (!updatedMe) return prev;
          const getNormUser = (u: UserProfile) => {
            const meta = typeof u.metadata_json === "string"
              ? JSON.parse(u.metadata_json || "{}")
              : (u.metadata_json || {});
            return { ...u, metadata_json: meta };
          };
          if (JSON.stringify(getNormUser(updatedMe)) === JSON.stringify(getNormUser(prev))) return prev;
          return updatedMe;
        });
      }
      if (data.db_info) {
        setDbInfo(sameOr(data.db_info));
      }
      if (data.roles && Array.isArray(data.roles)) {
        rolesSigRef.current = JSON.stringify(data.roles);
        setRoles(sameOr(data.roles));
      }
      if (data.meetingNotes && Array.isArray(data.meetingNotes)) {
        setMeetingNotes(sameOr(data.meetingNotes));
      }
      if (data.unifiedEntries && Array.isArray(data.unifiedEntries)) {
        unifiedEntriesSigRef.current = JSON.stringify(data.unifiedEntries);
        setUnifiedEntries(sameOr(data.unifiedEntries));
      }
      if (data.unifiedEntriesData) {
        setUnifiedEntriesData(sameOr(data.unifiedEntriesData));
      }
      if (data.customDashboards && Array.isArray(data.customDashboards)) {
        setCustomDashboards(sameOr(data.customDashboards));
      }
      if (data.projectTypes && Array.isArray(data.projectTypes)) {
        setProjectTypes(sameOr(data.projectTypes));
      }
      if (data.projects && Array.isArray(data.projects)) {
        setProjects(sameOr(data.projects));
      }
      if (data.warehouses && Array.isArray(data.warehouses)) {
        setWarehouses(sameOr(data.warehouses));
      }
      if (data.suppliers && Array.isArray(data.suppliers)) {
        setSuppliers(sameOr(data.suppliers));
      }
      if (data.warehouseItems && Array.isArray(data.warehouseItems)) {
        setWarehouseItems(sameOr(data.warehouseItems));
      }
      if (data.warehouseStock && Array.isArray(data.warehouseStock)) {
        setWarehouseStock(sameOr(data.warehouseStock));
      }
      if (data.warehouseBatches && Array.isArray(data.warehouseBatches)) {
        setWarehouseBatches(sameOr(data.warehouseBatches));
      }
      if (data.warehouseMovements && Array.isArray(data.warehouseMovements)) {
        setWarehouseMovements(sameOr(data.warehouseMovements));
      }
      if (data.financialCategories && Array.isArray(data.financialCategories)) {
        setFinancialCategories(sameOr(data.financialCategories));
      }
      if (data.financialRecords && Array.isArray(data.financialRecords)) {
        setFinancialRecords(sameOr(data.financialRecords));
      }
      if (data.invoicesOffers && Array.isArray(data.invoicesOffers)) {
        setInvoicesOffers(sameOr(data.invoicesOffers));
      }
      if (data.aiCustomTemplates && Array.isArray(data.aiCustomTemplates)) {
        setAiCustomTemplates(sameOr(data.aiCustomTemplates));
      }
      if (data.clientCategories && Array.isArray(data.clientCategories)) {
        setClientCategories(sameOr(data.clientCategories));
      }
      if (data.clientContacts && Array.isArray(data.clientContacts)) {
        setClientContacts(sameOr(data.clientContacts));
      }
      if (data.offerCategories && Array.isArray(data.offerCategories)) {
        setOfferCategories(sameOr(data.offerCategories));
      }
      if (data.employees && Array.isArray(data.employees)) {
        setEmployees(sameOr(data.employees));
      }
      if (data.employeeSalaries && Array.isArray(data.employeeSalaries)) {
        setEmployeeSalaries(sameOr(data.employeeSalaries));
      }
      if (data.employeeVacations && Array.isArray(data.employeeVacations)) {
        setEmployeeVacations(sameOr(data.employeeVacations));
      }
      if (data.orders && Array.isArray(data.orders)) {
        setOrders(sameOr(data.orders));
      }
      if (data.tickets && Array.isArray(data.tickets)) {
        setTickets(sameOr(data.tickets));
      }
      if (data.supportContracts && Array.isArray(data.supportContracts)) {
        setSupportContracts(sameOr(data.supportContracts));
      }
      if (data.employeeSettings !== undefined) {
        // sameOr keeps the old reference when nothing changed. A fresh object on
        // every sync poll re-ran the employee form's init effect and blanked a
        // half-typed "new employee" form at random.
        setEmployeeSettings(sameOr(data.employeeSettings));
        employeeSettingsSigRef.current = JSON.stringify(data.employeeSettings ?? null);
      }
      // Absent key = a sync.php that predates the trend anchors. Keep whatever
      // is in memory rather than blanking the chart back to the default curve.
      if (data.financialTrend !== undefined) {
        const incoming = normalizeFinancialTrend(data.financialTrend);
        financialBlobSigRef.current.financialTrend = JSON.stringify(incoming);
        setFinancialTrend((prev) =>
          JSON.stringify(incoming) !== JSON.stringify(prev) ? incoming : prev
        );
      }
      if (data.financialMode !== undefined || (data.settings && data.settings.financialMode !== undefined)) {
        const rawMode = data.financialMode ?? data.settings?.financialMode;
        const incomingMode: FinancialOperatingMode = rawMode === "simplified" ? "simplified" : "connected";
        financialModeRef.current = incomingMode;
        financialBlobSigRef.current.financialMode = JSON.stringify(incomingMode);
        setFinancialMode((prev) => prev !== incomingMode ? incomingMode : prev);
      }
      if (data.financialSimplifiedTable !== undefined || (data.settings && data.settings.financialSimplifiedTable !== undefined)) {
        const rawTable = data.financialSimplifiedTable ?? data.settings?.financialSimplifiedTable;
        const incomingTable: FinancialSimplifiedTable = (rawTable && typeof rawTable === "object") ? rawTable : {};
        financialSimplifiedTableRef.current = incomingTable;
        financialBlobSigRef.current.financialSimplifiedTable = JSON.stringify(incomingTable);
        setFinancialSimplifiedTable((prev) =>
          JSON.stringify(incomingTable) !== JSON.stringify(prev) ? incomingTable : prev
        );
      }
      if (data.settings) {
        const s = data.settings;
        if (s.systemName !== undefined) setSystemNameOverride(normalizeSystemTitleOverride(s.systemName));
        if (s.systemLanguage && s.systemLanguage !== systemLanguage) setSystemLanguage(s.systemLanguage);
        if (s.systemCurrency !== undefined && s.systemCurrency !== systemCurrency) setSystemCurrency(s.systemCurrency || "");
        if (s.companyBillingSettings) setCompanyBillingSettings(sameOr(s.companyBillingSettings));
        if (s.invoicingIntegrations) setInvoicingIntegrations(sameOr(s.invoicingIntegrations));
        // An empty stage list is never real data (it hides every lead), so keep the built-in stages instead of adopting it.
        setLeadStates((prev) => Array.isArray(s.leadStates) && s.leadStates.length > 0 && JSON.stringify(s.leadStates) !== JSON.stringify(prev) ? s.leadStates : prev);
        setLeadSources((prev) => s.leadSources && JSON.stringify(s.leadSources) !== JSON.stringify(prev) ? s.leadSources : prev);
        setLeadCategories((prev) => s.leadCategories && JSON.stringify(s.leadCategories) !== JSON.stringify(prev) ? s.leadCategories : prev);
        setDivisions((prev) => s.divisions && JSON.stringify(s.divisions) !== JSON.stringify(prev) ? s.divisions : prev);
        setDivisionColors((prev) => s.divisionColors && JSON.stringify(s.divisionColors) !== JSON.stringify(prev) ? s.divisionColors : prev);
        setLeadStateColors((prev) => s.leadStateColors && JSON.stringify(s.leadStateColors) !== JSON.stringify(prev) ? s.leadStateColors : prev);
        setLeadSourceColors((prev) => s.leadSourceColors && JSON.stringify(s.leadSourceColors) !== JSON.stringify(prev) ? s.leadSourceColors : prev);
        setLeadCategoryColors((prev) => s.leadCategoryColors && JSON.stringify(s.leadCategoryColors) !== JSON.stringify(prev) ? s.leadCategoryColors : prev);
        // Normalized against the list that arrived with them, so an install
        // upgrading from positional ids adopts the same 1..N map the backend
        // just froze instead of an empty one.
        setLeadSourceIds((prev) => {
          const next = normalizeListIds(s.leadSources ?? leadSources, s.leadSourceIds);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setLeadCategoryIds((prev) => {
          const next = normalizeListIds(s.leadCategories ?? leadCategories, s.leadCategoryIds);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setLeadStageGroups((prev) => s.leadStageGroups && JSON.stringify(s.leadStageGroups) !== JSON.stringify(prev) ? s.leadStageGroups : prev);
        setLeadStateParents((prev) => s.leadStateParents && JSON.stringify(s.leadStateParents) !== JSON.stringify(prev) ? s.leadStateParents : prev);
        setLeadStateFollowUp((prev) => s.leadStateFollowUp && JSON.stringify(s.leadStateFollowUp) !== JSON.stringify(prev) ? s.leadStateFollowUp : prev);
        setLeadStateSla((prev) => {
          const next = normalizeLeadStateSla(s.leadStateSla);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setLeadAssignment((prev) => {
          const next = normalizeLeadAssignment(s.leadAssignment);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setLeadAttributes((prev) => {
          const next = normalizeLeadAttributes(s.leadAttributes);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setProjectAutoCreate((prev) => {
          const next = normalizeProjectAutoCreate(s.projectAutoCreate);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setTaskStates((prev) => Array.isArray(s.taskStates) && s.taskStates.length > 0 && JSON.stringify(s.taskStates) !== JSON.stringify(prev) ? s.taskStates : prev);
        setTaskStateColors((prev) => s.taskStateColors && JSON.stringify(s.taskStateColors) !== JSON.stringify(prev) ? s.taskStateColors : prev);
        setTaskStateTimerActions((prev) => { const next = sanitizeTimerActions(s.taskStateTimerActions); return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev; });
        setTaskSettings((prev) => {
          const next = normalizeTaskSettings(s.taskSettings);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setClickupConnected(Boolean(s.clickupConnected));
        setProjectStatuses((prev) => {
          const next = normalizeProjectStatusDefs(s.projectStatuses);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setOfferStatuses((prev) => {
          const next = normalizeOfferStatusDefs(s.offerStatuses);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setInvoiceStatuses((prev) => {
          const next = normalizeInvoiceStatusDefs(s.invoiceStatuses);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setPriceLevels((prev) => {
          const next = normalizePriceLevels(s.priceLevels);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setOrderStatuses((prev) => {
          const next = normalizeOrderStatusDefs(s.orderStatuses);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setTicketStatuses((prev) => {
          const next = normalizeTicketStatuses(s.ticketStatuses);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        setTicketSettings((prev: TicketSystemSettings) => {
          const next = normalizeTicketSettings(s.ticketSettings);
          return JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
        });
        if (s.integrationsConfig) syncIntegrationsConfig(s.integrationsConfig);
        if (data.settingsVersions && typeof data.settingsVersions === "object") settingsVersionsRef.current = data.settingsVersions;
        const incomingSettingsJson = JSON.stringify(s);
        const settingsChanged = lastAppliedSettingsJsonRef.current !== incomingSettingsJson || pullAfterConflictRef.current;
        lastAppliedSettingsJsonRef.current = incomingSettingsJson;
        if (settingsChanged) {
          settingsEpochRef.current += 1; // renders and baselines from before this pull no longer count
          // The settings-sync effect adopts the state this pull leaves as the server's, so
          // applying it never echoes a push. Reading the sig off `s` guessed that state wrong
          // (lists kept when empty, finance blobs sent outside settings, blobs saved apart).
          lastSyncedSettingsSigRef.current = null;
          setSettingsPullTick((n) => n + 1);
        }
      }
      // Re-anchor the delta baseline on server truth. This is what makes the whole
      // scheme self-healing: however far local bookkeeping drifted — a lost
      // response, a rejected conflict, a record the server skipped — the next full
      // pull restores an accurate picture of what the server actually holds.
      const stagedRecords: Record<string, RecordBaseline> = {
        leads: baselineOf(rawData.leads ?? leadsRef.current),
        tasks: baselineOf(rawData.tasks ? tasksFromServer(rawData.tasks) : tasksRef.current),
        recurringTasks: baselineOf(rawData.recurringTasks ?? recurringTasksRef.current),
        users: baselineOf(rawData.users ?? usersRef.current),
        meetingNotes: baselineOf(rawData.meetingNotes ?? meetingNotesRef.current),
        customDashboards: baselineOf(rawData.customDashboards ?? customDashboardsRef.current),
        projectTypes: baselineOf(rawData.projectTypes ?? projectTypesRef.current),
        projects: baselineOf(rawData.projects ?? projectsRef.current),
        warehouses: baselineOf(rawData.warehouses ?? warehousesRef.current),
        suppliers: baselineOf(rawData.suppliers ?? suppliersRef.current),
        warehouseItems: baselineOf(rawData.warehouseItems ?? warehouseItemsRef.current),
        warehouseStock: baselineOf(withStockRowIds(rawData.warehouseStock ?? warehouseStockRef.current)),
        warehouseBatches: baselineOf(rawData.warehouseBatches ?? warehouseBatchesRef.current),
        warehouseMovements: baselineOf(rawData.warehouseMovements ?? warehouseMovementsRef.current),
        financialCategories: baselineOf(rawData.financialCategories ?? financialCategoriesRef.current),
        financialRecords: baselineOf(rawData.financialRecords ?? financialRecordsRef.current),
        invoicesOffers: baselineOf(rawData.invoicesOffers ?? invoicesOffersRef.current),
        aiCustomTemplates: baselineOf(rawData.aiCustomTemplates ?? aiCustomTemplatesRef.current),
        clientCategories: baselineOf(rawData.clientCategories ?? clientCategoriesRef.current),
        clientContacts: baselineOf(rawData.clientContacts ?? clientContactsRef.current),
        offerCategories: baselineOf(rawData.offerCategories ?? offerCategoriesRef.current),
        employees: baselineOf(rawData.employees ?? employeesRef.current),
        employeeSalaries: baselineOf(rawData.employeeSalaries ?? employeeSalariesRef.current),
        employeeVacations: baselineOf(rawData.employeeVacations ?? employeeVacationsRef.current),
        orders: baselineOf(rawData.orders ?? ordersRef.current),
        tickets: baselineOf(rawData.tickets ?? ticketsRef.current),
        supportContracts: baselineOf(rawData.supportContracts ?? supportContractsRef.current),
      };
      const ueData = rawData.unifiedEntriesData ?? unifiedEntriesDataRef.current ?? {};
      const nextUeBaselines: Record<string, RecordBaseline> = {};
      for (const [ueId, rows] of Object.entries(ueData)) {
        nextUeBaselines[ueId] = baselineOf(rows as any[]);
      }
      stagedBaselineRef.current = { records: stagedRecords, ue: nextUeBaselines, versions: adoptPulledVersions(rawData.recordVersions), since: versionsSince };
      // Seed the 401 unsaved-change baseline in O(1) so session expiry before the first 200 OK push never drops a real edit.
      lastConfirmedPushSigRef.current = computeEmptyDeltaPushSig(rawData.roles ?? rolesRef.current, rawData.unifiedEntries ?? unifiedEntriesRef.current, Object.keys(ueData));
    };

    const fetchFull = async (adoptSession = false) => {
      const pollStartTime = Date.now();
      const pullStart = beginPull(), versionsSince = versionDropMark();
      const res = await fetch(`/sync.php?t=${Date.now()}`, { signal: AbortSignal.timeout(SYNC_REQUEST_TIMEOUT_MS) });
      if (adoptSession && (res.ok || res.status === 401)) sessionAdoptionOpenRef.current = false;
      if (res.status === 401) {
        // Installed, but no valid session: show the login screen instead of
        // hanging on the loader forever.
        setIsInstalled(true);
        setCurrentUser(null);
        // The 401 body carries the company language, so a browser nobody has
        // customised shows the login screen in it (sync.php, publicSettings).
        try {
          const lang = (await res.json())?.publicSettings?.systemLanguage;
          if (isLang(lang)) setSystemLanguage(lang);
        } catch {
          // not our JSON (proxy error page, etc.): keep the language we have
        }
        return;
      }
      if (!res.ok) throw new Error(`sync.php answered ${res.status}`);
      const data = await res.json();
      if (activePushesRef.current > 0 || pollStartTime < lastPushTimeRef.current || Date.now() - lastPushTimeRef.current < 4000) {
        return;
      }
      if (data && data.installed === false) {
        setIsInstalled(false);
        return;
      }
      if (data && data.installed === true) {
        applyServerData(data, adoptSession, pullStart, versionsSince);
        pullAfterConflictRef.current = false;
        if (typeof data.dataVersion !== "undefined") lastDataVersion = data.dataVersion;
      }
    };

    // Initial bootstrap is always a full pull.
    (async () => {
      try {
        await fetchFull(sessionAdoptionOpenRef.current);
      } catch (err) {
        // A timeout is not a logout. The first pull of a large database, or one
        // stuck behind a session lock, used to fail once and then the loader
        // gave way to the login screen while the session was still valid.
        console.warn("Staging sync backend offline", err);
        try {
          await fetchFull(false);
        } catch (retryErr) {
          console.warn("Staging sync retry failed", retryErr);
        }
      } finally {
        // Always leave the boot loader, even on a 5xx or malformed response, so
        // the app never hangs forever on "Syncing…". Worst case the user sees the
        // login/app shell and the next poll recovers.
        setIsInitialSyncResolved(true);
      }
    })();

    // setInterval does not wait for the async body. A backend that takes longer
    // than the 5s period (a laptop under load, a cold database) would otherwise
    // be handed a new poll every tick on top of the ones still running, and the
    // pile-up is what turned "slow" into a wall of timeouts and resets.
    let pollInFlight = false;
    const runPoll = async () => {
      if (document.hidden || pollInFlight) return;
      pollInFlight = true;
      const pollStartTime = Date.now();
      try {
        const probeRes = await fetch(`/sync.php?probe=1&t=${Date.now()}`, { signal: AbortSignal.timeout(SYNC_REQUEST_TIMEOUT_MS) });
        if (probeRes.status === 401) {
          setIsInstalled(true);
          setCurrentUser(null);
          return;
        }
        if (!probeRes.ok) return;
        const probe = await probeRes.json();
        // Under DEMO_MODE a dead session answers 200, not 401 (see
        // applyServerData). Without this the logout only surfaces on the next
        // data-version change.
        if (probe && probe.authenticated === false) {
          setIsInstalled(true);
          setCurrentUser(null);
          return;
        }
        // Cheapest place to catch a session taken over by another tab: the
        // probe runs every 5s, the full pull only when data actually moves.
        if (probe && sessionUserChanged(probe)) {
          setIsInstalled(true);
          setCurrentUser(null);
          return;
        }
        if (activePushesRef.current > 0 || pollStartTime < lastPushTimeRef.current || Date.now() - lastPushTimeRef.current < 4000) {
          return;
        }
        if (probe && probe.installed === false) {
          setIsInstalled(false);
          return;
        }
        // Nothing changed since our last full pull — skip the heavy fetch.
        // Except after a conflicted push: our copy of the refused record is
        // stale even though the checksum has not moved since we last looked.
        if (lastDataVersion !== null && probe.dataVersion === lastDataVersion && !pullAfterConflictRef.current) {
          return;
        }
        await fetchFull();
      } catch (err) {
        // quiet fail on background polling
      } finally {
        pollInFlight = false;
      }
    };
    const poller = setInterval(runPoll, 5000);
    const onPollVisibility = () => {
      if (!document.hidden) void runPoll();
    };
    document.addEventListener("visibilitychange", onPollVisibility);

    const handleReloadEvent = () => {
      fetchFull();
    };
    window.addEventListener("ccrm:reload-data", handleReloadEvent);

    return () => {
      clearInterval(poller);
      document.removeEventListener("visibilitychange", onPollVisibility);
      window.removeEventListener("ccrm:reload-data", handleReloadEvent);
    };
    // Re-subscribe on login/logout so a fresh session immediately re-syncs
    // (the GET now requires auth) and the poller closure never holds a stale user.
  }, [isInstalled, currentUser?.email]);

  // Primitive boolean so filter-chip edits inside metadata_json.preferences never re-trigger IMAP polling.
  const isEmailValidated = useMemo(() => {
    if (!currentUserId || !currentUserEmail || !currentUserMetaJson) return false;
    try {
      const metadata = typeof currentUserMetaJson === "string"
        ? JSON.parse(currentUserMetaJson)
        : currentUserMetaJson;
      return Boolean(metadata?.emailSettings?.isValidated);
    } catch (e) {
      console.warn("Error parsing emailSettings for background fetching", e);
      return false;
    }
  }, [currentUserId, currentUserEmail, currentUserMetaJson]);

  // Background email fetching poller when the user is logged in
  useEffect(() => {
    if (!currentUserId || !currentUserEmail || !isEmailValidated) return;

    const fetchEmailsInBackground = async () => {
      try {
        await fetch(`/api/mail_broker.php?action=get_emails&folder=INBOX&page=1`, {
          headers: { "X-User-Email": currentUserEmail }
        });
      } catch (err) {
        console.warn("Background email fetching failed", err);
      }
    };

    // Run once on load/login
    fetchEmailsInBackground();

    // Poll every 2 minutes
    const interval = setInterval(fetchEmailsInBackground, 120000);
    return () => clearInterval(interval);
  }, [currentUserId, currentUserEmail, isEmailValidated]);

  // Track whether the current user is authorized to see at least one shared communication connector
  const [hasAuthorizedConnector, setHasAuthorizedConnector] = useState<boolean | null>(null);
  useEffect(() => {
    if (!currentUserId || !currentUserEmail) {
      setHasAuthorizedConnector(false);
      return;
    }
    const refreshConnectors = () => {
      listMyConnectors()
        .then((res) => {
          const list = res.mailboxes ?? res.connectors ?? [];
          setHasAuthorizedConnector(Array.isArray(list) && list.length > 0);
        })
        .catch(() => {
          setHasAuthorizedConnector(false);
        });
    };
    refreshConnectors();
    window.addEventListener("ccrm:connectors-updated", refreshConnectors);
    return () => window.removeEventListener("ccrm:connectors-updated", refreshConnectors);
  }, [currentUserId, currentUserEmail]);

  const sidebarBadges = useMemo(
    () => ({
      whatsapp: whatsappUnread,
      tickets: tickets.filter((tk) => !isClosedTicketStatus(tk.status, ticketStatuses)).length,
      tasks: tasks.filter((tk) => !tk.archived && !isDoneTaskState(tk.status, taskStates) && !!tk.deadline && tk.deadline.slice(0, 10) <= todayKey).length,
    }),
    [whatsappUnread, tickets, ticketStatuses, tasks, taskStates, todayKey],
  );

  const canOpenRouteWithComm = (route: string) =>
    (route.split("/")[0].toLowerCase() === "email" && Boolean(hasAuthorizedConnector)) || access.canOpenRoute(route);

  // Modules that stay in the navigation before their setup is done and open to
  // ModuleSetupRequired instead of the real view until it is.
  const isModuleSetupPending = (route: string) =>
    (route === "rag_ai" && !isVectorDbConfigured(integrationsConfig)) ||
    (route === "email" && hasAuthorizedConnector === false && !isPersonalMailboxConfigured(currentUser || users[0]));

  // What the RAG AI view and the Executive Copilot (same chat_rag.php backend) show
  // while the vector database is not connected. One source, so they never drift.
  const ragAiSetupCard = {
    description: t(
      `The assistant answers from a vector index of your ${PRODUCT_NAME} data, so it stays inactive until a vector database is connected.`,
      `Asistent odpovedá z vektorového indexu dát ${PRODUCT_NAME}, preto zostane neaktívny, kým nebude pripojená vektorová databáza.`,
      `Az asszisztens a ${PRODUCT_NAME}-adatok vektorindexéből válaszol, ezért inaktív marad, amíg nincs csatlakoztatott vektoradatbázis.`
    ),
    missing: [
      ...(hasOpenAiKey(integrationsConfig) ? [] : [t("OpenAI API key", "OpenAI API kľúč", "OpenAI API kulcs")]),
      t(
        "Vector database connection (MariaDB, Qdrant or Pinecone), verified with “Test Vector DB Connection”",
        "Pripojenie vektorovej databázy (MariaDB, Qdrant alebo Pinecone) overené tlačidlom „Otestovať pripojenie k vektorovej DB“",
        "Vektoradatbázis-kapcsolat (MariaDB, Qdrant vagy Pinecone), a „Vektoradatbázis-kapcsolat tesztelése” gombbal ellenőrizve"
      ),
    ],
    settingsLocation: t("Settings → AI integration", "Nastavenia → AI integrácia", "Beállítások → AI integráció"),
    onOpenSettings: getPermission("ai_config") === "edit" ? openAiSettings : undefined,
  };

  // Embedded Tasks Mode: the compact "My tasks" window (Pop out button, Picture-in-Picture
  // or popup), loaded as `#tasks?embed=tasks`.
  const isEmbeddedTasks = useMemo(() => {
    try {
      if (typeof window === "undefined") return false;
      const searchParams = new URLSearchParams(window.location.search);
      const hashParams = parseAppHash(window.location.hash || activeTab).params;
      return (
        searchParams.get("embed") === "tasks" ||
        searchParams.get("embed") === "true" ||
        hashParams.get("embed") === "tasks" ||
        hashParams.get("embed") === "true"
      );
    } catch {
      return false;
    }
  }, [activeTab]);

  const activeEntityHex = useMemo(
    () => resolveRouteEntityHex(activeTab, customDashboards, unifiedEntries),
    [activeTab, customDashboards, unifiedEntries]
  );

  // Badge on the installed app's icon: the user's unread notifications, the same
  // number as the bell, so reading one (or "Mark all read") lowers it at once.
  // Not set in the mini window, which has no notifications.
  useAppBadge(currentUser && !isEmbeddedTasks ? notificationsFeed.unreadCount : null);

  // View router
  const renderWorkspaceView = () => {
    // Raw currency code (or "" for "auto, follow region") — passed down so each
    // view can resolve the symbol AND its correct prefix/suffix position using
    // its own display language (see src/utils/currency.ts).
    const currencyCode = systemCurrency || "EUR";
    const activeUser = currentUser || users[0] || {
      id: "guest",
      name: t("Guest User", "Hosť", "Vendég"),
      email: "guest@example.com",
      role: "Viewer",
      color: "#6366f1",
      avatar: null,
      activityLog: [],
      metadata_json: "{}"
    };

    if (isEmbeddedTasks) {
      return (
        <TaskDashboardView 
          tasks={tasks}
          setTasks={updateTasksAndSync}
          recurringTasks={recurringTasks}
          setRecurringTasks={updateRecurringTasksAndSync}
          leads={leads}
          projects={projects}
          tickets={tickets}
          employees={employees}
          users={users}
          systemLanguage={userLanguage}
          currentUser={activeUser}
          taskStates={taskStates}
          taskStateColors={taskStateColors}
          taskAccess={taskAccess}
          mailConfigured={isSystemMailConfigured(integrationsConfig)}
          agencyEnabled={agencyEnabled}
          leadStageGroups={leadStageGroups}
          leadStateParents={leadStateParents}
          hubData={taskHubData}
        />
      );
    }

    const { route: activeRoute, params: routeParams } = parseAppHash(activeTab);

    if (activeRoute.startsWith("public-tickets/")) {
      const publicHash = decodeURIComponent(activeRoute.slice("public-tickets/".length));
      return <PublicProjectTicketsView hash={publicHash} language={userLanguage} />;
    }

    // Route guard: the sidebar hides what the role may not open, but a typed
    // hash, an old bookmark or a permission revoked mid-session still lands
    // here. Unknown routes fall through to the tasks board below, and
    // permissionKeyForRoute maps them to "tasks" so that case is covered too.
    const routeKey = permissionKeyForRoute(activeRoute);
    if (routeKey !== null && !canOpenRouteWithComm(activeRoute)) {
      return (
        <AccessDeniedView
          systemLanguage={userLanguage}
          fallbackRoute={firstAllowedRoute(access)}
          onNavigate={(route) => {
            setActiveTab(route);
            window.location.hash = route;
          }}
          roleName={currentUser?.role}
          hasKnownRole={access.hasKnownRole}
          onLogout={() => {
            commitPendingUndos().then(() => fetch("/api/logout.php", { method: "POST" }))
              .finally(() => {
                setCurrentUser(null);
                window.location.href = "/";
              });
          }}
        />
      );
    }

    if (activeRoute.startsWith("user-")) {
      const username = decodeURIComponent(activeRoute.replace("user-", ""));
      return (
        <SettingsView
          settingsRoute="settings/access/users" 
          employees={employeeRights.view ? employees : undefined}
          systemName={systemNameOverride} 
          setSystemName={setSystemNameOverride} 
          leadStates={orderedLeadStates}
          setLeadStates={setLeadStates}
          leadSources={leadSources}
          setLeadSources={setLeadSources}
          users={users}
          setUsers={updateUsersAndSync}
          roles={roles}
          setRoles={updateRolesAndSync}
          getPermission={getPermission}
          currentUser={activeUser}
          leadStateColors={leadStateColors}
          setLeadStateColors={setLeadStateColors}
          leadCategories={leadCategories}
          setLeadCategories={setLeadCategories}
          divisions={divisions}
          setDivisions={setDivisions}
          divisionColors={divisionColors}
          setDivisionColors={setDivisionColors}
          leadSourceIds={leadSourceIds}
          setLeadSourceIds={setLeadSourceIds}
          leadCategoryIds={leadCategoryIds}
          setLeadCategoryIds={setLeadCategoryIds}
          setProjectAutoCreate={setProjectAutoCreate}
          leadSourceColors={leadSourceColors}
          setLeadSourceColors={setLeadSourceColors}
          leadCategoryColors={leadCategoryColors}
          setLeadCategoryColors={setLeadCategoryColors}
          leadStageGroups={leadStageGroups}
          setLeadStageGroups={setLeadStageGroups}
          leadStateFollowUp={leadStateFollowUp}
          setLeadStateFollowUp={setLeadStateFollowUp}
          leadStateSla={leadStateSla}
          setLeadStateSla={setLeadStateSla}
          leadAssignment={leadAssignment}
          setLeadAssignment={setLeadAssignment}
          leadAttributes={leadAttributes}
          setLeadAttributes={setLeadAttributes}
          systemLanguage={systemLanguage}
          setSystemLanguage={setSystemLanguage}
          systemCurrency={systemCurrency}
          setSystemCurrency={setSystemCurrency}
          userLanguage={userLanguage}
          initialSelectedUserName={username}
          leadStateParents={leadStateParents}
          setLeadStateParents={setLeadStateParents}
          taskStates={taskStates}
          setTaskStates={setTaskStates}
          taskStateColors={taskStateColors}
          setTaskStateColors={setTaskStateColors}
          taskStateTimerActions={taskStateTimerActions}
          setTaskStateTimerActions={setTaskStateTimerActions}
          taskSettings={taskSettings}
          setTaskSettings={setTaskSettings}
          isDemoMode={isDemoMode}
          dbInfo={dbInfo || undefined}
          projectTypes={projectTypes}
          setProjectTypes={updateProjectTypesAndSync}
          leads={leads}
          priceLevels={priceLevels}
          setPriceLevels={setPriceLevels}
          warehouseItems={warehouseItems}
          projectStatuses={projectStatuses}
          setProjectStatuses={setProjectStatuses}
          orderStatuses={orderStatuses}
          setOrderStatuses={setOrderStatuses}
          orders={orders}
          setOrders={updateOrdersAndSync}
          projects={projects}
          setProjects={updateProjectsAndSync}
          ticketStatuses={ticketStatuses}
          setTicketStatuses={setTicketStatuses}
          ticketSettings={ticketSettings}
          setTicketSettings={setTicketSettings}
          companyBillingSettings={companyBillingSettings}
          setCompanyBillingSettings={updateCompanyBillingSettingsAndSync}
          licenseState={licenseState}
          onLicenseStateChange={setLicenseState}
          customDashboards={customDashboards}
          onClickUpConnectionChange={setClickupConnected}
        />
      );
    }

    if (activeRoute.startsWith("dash_")) {
      const dashId = activeRoute.replace("dash_", "");
      const dashboard = customDashboards.find(d => d.id === dashId);
      if (dashboard) {
        return (
          <DynamicDashboardView
            dashboard={dashboard}
            access={access.module("dashboard.custom")}
            sourceAccess={dashboardSourceAccess}
            onSaveDashboard={(updated: CustomDashboard) => {
              updateCustomDashboardsAndSync((prev) =>
                prev.map((d) => (d.id === updated.id ? updated : d))
              );
            }}
            systemLanguage={userLanguage}
            currencyCode={currencyCode}
            pipelineStages={orderedLeadStates}
            leadStateColors={leadStateColors}
            leadSourceColors={leadSourceColors}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            currentUserName={currentUser?.name || ""}
            onNavigate={(route) => { window.location.hash = route; }}
            leads={leads}
            projects={projects}
            projectTypes={projectTypes}
            financialRecords={financialRecords}
            invoicesOffers={invoicesOffers}
            invoiceStatuses={invoiceStatuses}
            leadStageGroups={leadStageGroups}
            leadStateParents={leadStateParents}
            companyBillingSettings={companyBillingSettings}
          />
        );
      }
    }

    if (activeRoute.startsWith("ue_")) {
      const parts = activeRoute.split("/");
      const ueId = parts[0].replace("ue_", "");
      const subPath = parts[1] || null;
      const ueRegistry = unifiedEntries.find(ue => ue.id === ueId);
      if (ueRegistry) {
        return (
          <UnifiedEntryView
            registry={ueRegistry}
            access={access.module("unified_entries")}
            rows={unifiedEntriesData[ueId] || []}
            setRows={(updater: any) => updateUnifiedEntriesDataAndSync(ueId, updater)}
            systemLanguage={userLanguage}
            leads={leads}
            subPath={subPath}
            systemCurrency={currencyCode}
          />
        );
      }
    }

    if (activeRoute.startsWith("employee-")) {
      return (
        <EmployeesView
          access={access.module("employees")}
          rights={employeeRights}
          users={users}
          roles={roles}
          selfService={access.hasSelfServiceAccess}
          systemLanguage={userLanguage}
          systemCurrency={currencyCode}
          currentUser={activeUser}
          employees={employees}
          setEmployees={updateEmployeesAndSync}
          salaries={employeeSalaries}
          setSalaries={updateEmployeeSalariesAndSync}
          vacations={employeeVacations}
          setVacations={updateEmployeeVacationsAndSync}
          employeeSettings={employeeSettings}
          setEmployeeSettings={updateEmployeeSettingsAndSync}
          financialCategories={financialCategories}
          isDemoMode={isDemoMode}
          integrationsConfig={integrationsConfig}
        />
      );
    }

    if (activeRoute.startsWith("client-") || (activeRoute.startsWith("clients/") && activeRoute.length > "clients/".length)) {
      const clientName = decodeURIComponent(
        activeRoute.startsWith("client-")
          ? activeRoute.slice("client-".length)
          : activeRoute.slice("clients/".length)
      );
      return (
        <ClientsView
          newsletterEnabled={newsletterEnabled}
          priceLevels={priceLevels} 
          leads={leads}
          setLeads={updateLeadsAndSync}
          orders={orders}
          setOrders={updateOrdersAndSync}
          orderAccess={access.module("orders")}
          companyBillingSettings={companyBillingSettings}
          warehouseItems={warehouseItems}
          warehouses={warehouses}
          warehouseMovements={warehouseMovements}
          setWarehouseMovements={updateWarehouseMovementsAndSync}
          invoicesOffers={invoicesOffers}
          setInvoicesOffers={updateInvoicesOffersAndSync}
          invoiceStatuses={invoiceStatuses}
          projectManagers={projectManagers}
          projectManagerColors={projectManagerColors}
          leadSources={leadSources}
          initialSelectedClient={clientName}
          access={access.module("clients")}
          financeAccess={access.module("financial")}
          taskAccess={taskAccess}
          clientCategories={clientCategories}
          setClientCategories={updateClientCategoriesAndSync}
          clientContacts={clientContacts}
          setClientContacts={updateClientContactsAndSync}
          systemLanguage={userLanguage}
          tasks={tasks}
          setTasks={updateTasksAndSync}
          leadCategories={leadCategories}
          integrationsConfig={integrationsConfig}
          taskStates={taskStates}
          systemName={systemName}
          currencyCode={currencyCode}
          financialRecords={financialRecords}
          setFinancialRecords={updateFinancialRecordsAndSync}
          financialCategories={financialCategories}
          setFinancialCategories={updateFinancialCategoriesAndSync}
          currentUser={currentUser}
          users={users}
          projects={projects}
          taskStateColors={taskStateColors}
          tickets={tickets}
          ticketStatuses={ticketStatuses}
          agencyEnabled={agencyEnabled}
          agencyRights={agencyRights}
        />
      );
    }

    if (activeRoute.startsWith("lead-") || (activeRoute.startsWith("leads/") && activeRoute.length > "leads/".length)) {
      const rawLeadId = decodeURIComponent(
        activeRoute.startsWith("leads/")
          ? activeRoute.slice("leads/".length)
          : activeRoute.slice("lead-".length)
      );
      const matchedLead =
        leads.find(l => l.id === rawLeadId) ||
        leads.find(l => l.id === `lead-${rawLeadId}`) ||
        leads.find(l => rawLeadId.startsWith("lead-") && l.id === rawLeadId.replace(/^lead-/, "")) ||
        leads.find(l => (l.name || "").trim().toLowerCase() === rawLeadId.toLowerCase()) ||
        null;
      const leadId = matchedLead ? matchedLead.id : rawLeadId;
      return (
        <LeadsDatagrid 
          leads={leads}
          setLeads={updateLeadsAndSync}
          leadStates={orderedLeadStates}
          leadSources={leadSources}
          projectManagers={projectManagers}
          leadStateColors={leadStateColors}
          leadStateParents={leadStateParents}
          initialSelectedLeadId={leadId}
          access={access.module("leads")}
          orderAccess={access.module("orders")}
          projectManagerColors={projectManagerColors}
          leadCategories={leadCategories}
          divisions={divisions}
          divisionColors={divisionColors}
          leadSourceColors={leadSourceColors}
          leadCategoryColors={leadCategoryColors}
          systemLanguage={userLanguage}
          tasks={tasks}
          setTasks={updateTasksAndSync}
          users={users}
          taskStates={taskStates}
          taskStateColors={taskStateColors}
          integrationsConfig={integrationsConfig}
          leadStageGroups={leadStageGroups}
          projectTypes={projectTypes}
          projects={projects}
          setProjects={updateProjectsAndSync}
          setActiveTab={setActiveTab}
          leadStateFollowUp={leadStateFollowUp}
          leadStateSla={leadStateSla}
          leadAssignment={leadAssignment}
          leadAttributes={leadAttributes}
          currencyCode={currencyCode}
          taskAccess={taskAccess}
        />
      );
    }
    if (activeRoute.startsWith("settings")) {
      return (
        <SettingsView 
          employees={employeeRights.view ? employees : undefined}
          systemName={systemNameOverride} 
          setSystemName={setSystemNameOverride} 
          leadStates={orderedLeadStates}
          setLeadStates={setLeadStates}
          leadSources={leadSources}
          setLeadSources={setLeadSources}
          users={users}
          setUsers={updateUsersAndSync}
          roles={roles}
          setRoles={updateRolesAndSync}
          getPermission={getPermission}
          currentUser={activeUser}
          leadStateColors={leadStateColors}
          setLeadStateColors={setLeadStateColors}
          leadCategories={leadCategories}
          setLeadCategories={setLeadCategories}
          divisions={divisions}
          setDivisions={setDivisions}
          divisionColors={divisionColors}
          setDivisionColors={setDivisionColors}
          leadSourceIds={leadSourceIds}
          setLeadSourceIds={setLeadSourceIds}
          leadCategoryIds={leadCategoryIds}
          setLeadCategoryIds={setLeadCategoryIds}
          setProjectAutoCreate={setProjectAutoCreate}
          leadSourceColors={leadSourceColors}
          setLeadSourceColors={setLeadSourceColors}
          leadCategoryColors={leadCategoryColors}
          setLeadCategoryColors={setLeadCategoryColors}
          leadStageGroups={leadStageGroups}
          setLeadStageGroups={setLeadStageGroups}
          leadStateFollowUp={leadStateFollowUp}
          setLeadStateFollowUp={setLeadStateFollowUp}
          leadStateSla={leadStateSla}
          setLeadStateSla={setLeadStateSla}
          leadAssignment={leadAssignment}
          setLeadAssignment={setLeadAssignment}
          leadAttributes={leadAttributes}
          setLeadAttributes={setLeadAttributes}
          systemLanguage={systemLanguage}
          setSystemLanguage={setSystemLanguage}
          systemCurrency={systemCurrency}
          setSystemCurrency={setSystemCurrency}
          userLanguage={userLanguage}
          leadStateParents={leadStateParents}
          setLeadStateParents={setLeadStateParents}
          isDemoMode={isDemoMode}
          integrationsConfig={integrationsConfig}
          updateIntegrationsConfig={updateIntegrationsConfigAndSync}
          // Admin only: the wizard writes workspace-wide settings, and a non-admin never sees it.
          onOpenModuleWizard={access.isAdmin ? () => setModuleWizardOpen(true) : undefined}
          dbInfo={dbInfo || undefined}
          taskStates={taskStates}
          setTaskStates={setTaskStates}
          taskStateColors={taskStateColors}
          setTaskStateColors={setTaskStateColors}
          taskStateTimerActions={taskStateTimerActions}
          setTaskStateTimerActions={setTaskStateTimerActions}
          taskSettings={taskSettings}
          setTaskSettings={setTaskSettings}
          setLeads={updateLeadsAndSync}
          setTasks={updateTasksAndSync}
          projectTypes={projectTypes}
          setProjectTypes={updateProjectTypesAndSync}
          leads={leads}
          priceLevels={priceLevels}
          setPriceLevels={setPriceLevels}
          warehouseItems={warehouseItems}
          projectStatuses={projectStatuses}
          setProjectStatuses={setProjectStatuses}
          orderStatuses={orderStatuses}
          setOrderStatuses={setOrderStatuses}
          orders={orders}
          setOrders={updateOrdersAndSync}
          projects={projects}
          setProjects={updateProjectsAndSync}
          ticketStatuses={ticketStatuses}
          setTicketStatuses={setTicketStatuses}
          ticketSettings={ticketSettings}
          setTicketSettings={setTicketSettings}
          tickets={tickets}
          setTickets={updateTicketsAndSync}
          financialCategories={financialCategories}
          setFinancialCategories={updateFinancialCategoriesAndSync}
          setFinancialRecords={updateFinancialRecordsAndSync}
          offerCategories={offerCategories}
          setOfferCategories={updateOfferCategoriesAndSync}
          invoicesOffers={invoicesOffers}
          setInvoicesOffers={updateInvoicesOffersAndSync}
          financialMode={financialMode}
          setFinancialMode={updateFinancialModeAndSync}
          companyBillingSettings={companyBillingSettings}
          setCompanyBillingSettings={updateCompanyBillingSettingsAndSync}
          unifiedEntries={unifiedEntries}
          setUnifiedEntries={updateUnifiedEntriesAndSync}
          unifiedEntriesData={unifiedEntriesData}
          settingsRoute={activeRoute}
          licenseState={licenseState}
          onLicenseStateChange={setLicenseState}
          customDashboards={customDashboards}
          onClickUpConnectionChange={setClickupConnected}
        />
      );
    }

    const rawBaseTab = activeRoute.split("/")[0];
    const sectionTab = rawBaseTab.startsWith("project-") ? "projects" : rawBaseTab.startsWith("ticket-") ? "tickets" : rawBaseTab.startsWith("task-") ? "tasks" : (rawBaseTab === "social_media" && !SOCIAL_MEDIA_ENABLED ? "dashboard" : rawBaseTab);
    // The Performance Dashboard (case "overview") took the widget board's place; see utils/dashboardSection.ts.
    const baseTab = sectionTab === "dashboard" && !LEGACY_WIDGET_DASHBOARD ? "overview" : sectionTab;
    switch (baseTab) {
      case "tickets": {
        const subTicketId = (activeRoute.startsWith("tickets/") && activeRoute.length > "tickets/".length)
          ? decodeURIComponent(activeRoute.slice("tickets/".length))
          : (activeRoute.startsWith("ticket-") && activeRoute.length > "ticket-".length)
          ? decodeURIComponent(activeRoute.slice("ticket-".length))
          : undefined;
        return (
          <TicketsView
            tickets={tickets}
            setTickets={updateTicketsAndSync}
            supportContracts={supportContracts}
            setSupportContracts={updateSupportContractsAndSync}
            ticketStatuses={ticketStatuses}
            ticketSettings={ticketSettings}
            projects={projects}
            projectTypes={projectTypes}
            leads={leads}
            setLeads={updateLeadsAndSync} leadStates={orderedLeadStates} leadSources={leadSources} canCreateLead={access.canEdit("leads")}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            taskStates={taskStates}
            users={users}
            employees={employees}
            currentUser={activeUser}
            userLanguage={userLanguage}
            access={access.module("tickets")}
            canSeeTicketTime={access.can("tickets.time")}
            canTrackTime={access.canEdit("time_tracking")}
            canManageDevSpecs={access.canEdit("files.dev_specs")}
            agencyEnabled={agencyEnabled}
            initialSelectedTicketId={subTicketId}
            onNavigate={(route: string) => {
              setActiveTab(route);
              window.location.hash = route;
            }}
          />
        );
      }
      case "leads": {
        const subLeadId = (activeRoute.startsWith("leads/") && activeRoute.length > "leads/".length)
          ? decodeURIComponent(activeRoute.slice("leads/".length))
          : undefined;
        return (
          <LeadsDatagrid 
            access={access.module("leads")}
            orderAccess={access.module("orders")}
            leads={leads}
            setLeads={updateLeadsAndSync}
            leadStates={orderedLeadStates}
            leadSources={leadSources}
            projectManagers={projectManagers}
            leadStateColors={leadStateColors}
            leadStateParents={leadStateParents}
            projectManagerColors={projectManagerColors}
            leadCategories={leadCategories}
            divisions={divisions}
            divisionColors={divisionColors}
            leadSourceColors={leadSourceColors}
            leadCategoryColors={leadCategoryColors}
            systemLanguage={userLanguage}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            users={users}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            integrationsConfig={integrationsConfig}
            leadStageGroups={leadStageGroups}
            projectTypes={projectTypes}
            projects={projects}
            setProjects={updateProjectsAndSync}
            setActiveTab={setActiveTab}
            leadStateFollowUp={leadStateFollowUp}
            leadStateSla={leadStateSla}
            leadAssignment={leadAssignment}
            leadAttributes={leadAttributes}
            currencyCode={currencyCode}
            taskAccess={taskAccess}
            initialSelectedLeadId={subLeadId}
          />
        );
      }
      case "projects": {
        const subProjectId = (activeRoute.startsWith("projects/") && activeRoute.length > "projects/".length)
          ? decodeURIComponent(activeRoute.slice("projects/".length))
          : (activeRoute.startsWith("project-") && activeRoute.length > "project-".length)
          ? decodeURIComponent(activeRoute.slice("project-".length))
          : undefined;
        return (
          <ProjectsView
            initialSelectedProjectId={subProjectId}
            projects={projects}
            setProjects={updateProjectsAndSync}
            projectTypes={projectTypes}
            setProjectTypes={updateProjectTypesAndSync}
            leads={leads}
            setLeads={updateLeadsAndSync}
            users={users}
            userLanguage={userLanguage}
            access={access.module("projects")}
            settingsAccess={access.module("general_config")}
            financeAccess={access.module("financial")}
            canManageDevSpecs={access.canEdit("files.dev_specs")}
            projectAutoCreate={projectAutoCreate}
            setProjectAutoCreate={setProjectAutoCreate}
            leadCategories={leadCategories}
            divisions={divisions}
            divisionColors={divisionColors}
            financialRecords={financialRecords}
            setFinancialRecords={updateFinancialRecordsAndSync}
            financialCategories={financialCategories}
            setFinancialCategories={updateFinancialCategoriesAndSync}
            currencyCode={currencyCode}
            companyBillingSettings={companyBillingSettings}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            taskAccess={taskAccess}
            currentUser={activeUser}
            mailConfigured={isSystemMailConfigured(integrationsConfig)}
            tickets={tickets}
            setTickets={updateTicketsAndSync}
            ticketStatuses={ticketStatuses}
            ticketSettings={ticketSettings}
            supportContracts={supportContracts}
            setSupportContracts={updateSupportContractsAndSync}
            employees={employeeRights.view ? employees : undefined}
            employeeSalaries={employeeRights.salaries ? employeeSalaries : undefined}
            employeeRights={employeeRights}
            orderLinks={ordersModuleEnabled ? { orders, setOrders: updateOrdersAndSync, canEdit: access.canEdit("orders") } : undefined}
            clickupConnected={clickupConnected}
          />
        );
      }
      case "clients": {
        const subClient = (activeRoute.startsWith("clients/") && activeRoute.length > "clients/".length)
          ? decodeURIComponent(activeRoute.slice("clients/".length))
          : undefined;
        return (
          <ClientsView
          newsletterEnabled={newsletterEnabled}
          priceLevels={priceLevels}
            leads={leads}
            orders={orders}
            setOrders={updateOrdersAndSync}
            orderAccess={access.module("orders")}
            companyBillingSettings={companyBillingSettings}
            warehouseItems={warehouseItems}
            warehouses={warehouses}
            warehouseMovements={warehouseMovements}
            setWarehouseMovements={updateWarehouseMovementsAndSync}
            invoicesOffers={invoicesOffers}
            setInvoicesOffers={updateInvoicesOffersAndSync}
            invoiceStatuses={invoiceStatuses}
            access={access.module("clients")}
            financeAccess={access.module("financial")}
            taskAccess={taskAccess}
            setLeads={updateLeadsAndSync}
            projectManagers={projectManagers}
            projectManagerColors={projectManagerColors}
            leadSources={leadSources}
            initialSelectedClient={subClient}
            systemLanguage={userLanguage}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            leadCategories={leadCategories}
            taskStates={taskStates}
            integrationsConfig={integrationsConfig}
            systemName={systemName}
            currencyCode={currencyCode}
            financialRecords={financialRecords}
            setFinancialRecords={updateFinancialRecordsAndSync}
            financialCategories={financialCategories}
            setFinancialCategories={updateFinancialCategoriesAndSync}
            clientCategories={clientCategories}
            setClientCategories={updateClientCategoriesAndSync}
            clientContacts={clientContacts}
            setClientContacts={updateClientContactsAndSync}
            currentUser={currentUser}
            users={users}
            projects={projects}
            taskStateColors={taskStateColors}
            tickets={tickets}
            ticketStatuses={ticketStatuses}
            agencyEnabled={agencyEnabled}
            agencyRights={agencyRights}
          />
        );
      }
      case "financial":
        return (
          <FinancialManagementView
            access={access.module("financial")}
            financialRecords={financialRecords}
            setFinancialRecords={updateFinancialRecordsAndSync}
            financialCategories={financialCategories}
            setFinancialCategories={updateFinancialCategoriesAndSync}
            financialTrend={financialTrend}
            setFinancialTrend={updateFinancialTrendAndSync}
            financialMode={financialMode}
            setFinancialMode={updateFinancialModeAndSync}
            financialSimplifiedTable={financialSimplifiedTable}
            setFinancialSimplifiedTable={updateFinancialSimplifiedTableAndSync}
            projects={projects}
            leads={leads}
            users={users}
            userLanguage={userLanguage}
            currencyCode={currencyCode}
            companyBillingSettings={companyBillingSettings}
            onOpenProject={(projId) => {
              window.location.hash = `projects/${projId}`;
              setActiveTab(`projects/${projId}`);
            }}
            onOpenClient={(clientId) => {
              const cl = leads.find(l => l.id === clientId);
              if (cl) {
                window.location.hash = `clients?name=${encodeURIComponent(cl.name)}`;
                setActiveTab("clients");
              }
            }}
          />
        );
      case "invoices":
        return (
          <PriceOffersView
            priceLevels={priceLevels}
            offerStatuses={offerStatuses}
            setOfferStatuses={setOfferStatuses}
            invoiceStatuses={invoiceStatuses}
            setInvoiceStatuses={setInvoiceStatuses}
            access={access.module("invoices")}
            canConfigure={access.canEdit("general_config")}
            openOnSettings={activeRoute.split("?")[0].split("/")[1] === "settings"}
            invoicesOffers={invoicesOffers}
            setInvoicesOffers={updateInvoicesOffersAndSync}
            offerCategories={offerCategories}
            leads={leads}
            setLeads={updateLeadsAndSync}
            warehouseItems={warehouseItems}
            companyBillingSettings={companyBillingSettings}
            setCompanyBillingSettings={updateCompanyBillingSettingsAndSync}
            aiCustomTemplates={aiCustomTemplates}
            setAiCustomTemplates={updateAiCustomTemplatesAndSync}
            invoicingIntegrations={invoicingIntegrations}
            setInvoicingIntegrations={updateInvoicingIntegrationsAndSync}
            integrationsConfig={integrationsConfig}
            currentUser={activeUser}
            systemLanguage={userLanguage}
            systemCurrency={currencyCode}
            onOpenSettings={() => {
              window.location.hash = "settings/company/billing";
              setActiveTab("settings/company/billing");
            }}
          />
        );
      case "orders": {
        const subOrder = (activeRoute.startsWith("orders/") && activeRoute.length > "orders/".length)
          ? decodeURIComponent(activeRoute.slice("orders/".length))
          : undefined;
        // `orders/new?customer=<leads row id>&from=<page to return to>` opens a prefilled draft.
        const subOrderId = subOrder === "new" ? undefined : subOrder;
        const newOrderRequest = subOrder === "new"
          ? { customerId: routeParams.get("customer"), projectId: routeParams.get("project"), from: routeParams.get("from"), key: activeTab }
          : undefined;
        return (
          <OrdersView
            priceLevels={priceLevels}
            orders={orders}
            setOrders={updateOrdersAndSync}
            leads={leads}
            setLeads={updateLeadsAndSync}
            warehouseItems={warehouseItems}
            warehouses={warehouses}
            warehouseMovements={warehouseMovements}
            setWarehouseMovements={updateWarehouseMovementsAndSync}
            invoicesOffers={invoicesOffers}
            setInvoicesOffers={updateInvoicesOffersAndSync}
            invoiceStatuses={invoiceStatuses}
            financialRecords={financialRecords}
            setFinancialRecords={updateFinancialRecordsAndSync}
            onAddTimelineEvent={(leadId, event) => {
              setLeads(prev => prev.map(l => {
                if (l.id === leadId) {
                  return {
                    ...l,
                    timeline: [event, ...(l.timeline || [])]
                  };
                }
                return l;
              }));
              pushStateToServer();
            }}
            systemCurrency={currencyCode}
            userLanguage={userLanguage}
            currentUser={activeUser}
            getPermission={getPermission}
            companyBillingSettings={companyBillingSettings}
            initialSelectedOrderId={subOrderId}
            newOrderRequest={newOrderRequest}
            projects={projects}
            onOpenSettings={() => {
              window.location.hash = "settings/orders";
              setActiveTab("settings/orders");
            }}
            onOpenClient={(clientId) => {
              const cl = leads.find(l => l.id === clientId);
              if (!cl) return;
              // An order attached to a plain lead opens that lead, not an empty client page.
              if (!isClientRecord(cl)) {
                window.location.hash = recordHref(cl);
                return;
              }
              window.location.hash = `clients/${encodeURIComponent(cl.name)}`;
              setActiveTab(`clients/${encodeURIComponent(cl.name)}`);
            }}
          />
        );
      }
      case "files": {
        const filesSubRoute = activeTab.startsWith("files/") ? activeTab.slice("files/".length) : "";
        return <FilesView leads={leads} setLeads={updateLeadsAndSync} projects={projects} setProjects={updateProjectsAndSync} projectTypes={projectTypes} systemLanguage={userLanguage} currencyCode={currencyCode} access={access.module("files")} devSpecsAccess={access.module("files.dev_specs")} initialSubRoute={filesSubRoute} invoicesOffers={invoicesOffers} setInvoicesOffers={updateInvoicesOffersAndSync} invoiceStatuses={invoiceStatuses} companyBillingSettings={companyBillingSettings} aiCustomTemplates={aiCustomTemplates} />;
      }
      case "personal-settings":
        return (
          <PersonalSettingsView
            canChangeAccount={access.can("self.account")}
            currentUser={activeUser}
            users={users}
            setUsers={updateUsersAndSync}
            systemLanguage={userLanguage}
            userLanguage={userLanguage}
            setUserLanguage={changeUserLanguage}
            userTheme={userTheme}
            setUserTheme={changeThemePalette}
            themeMode={themeMode}
            setThemeMode={changeThemeMode}
            appearance={appearance}
            onSync={() => {}}
            errorSidebarEnabled={errorSidebarEnabled}
            setErrorSidebarEnabled={(enabled: boolean) => setUserPref("errorSidebarEnabled", enabled)}
            initialSubTab={activeRoute.split("/")[1]}
          />
        );
      case "email":
        if (isModuleSetupPending("email")) {
          return (
            <ModuleSetupRequired
              language={userLanguage}
              icon={Mail}
              moduleName={t("Mail Client", "Pošta", "Levelezés")}
              description={t(
                "The mail client works with your own mailbox. Connect it once and your inbox appears here.",
                "Pošta pracuje s vašou vlastnou schránkou. Pripojte ju raz a doručená pošta sa zobrazí tu.",
                "A levelezőkliens a saját postafiókjával működik. Csatlakoztassa egyszer, és a beérkezett levelek itt jelennek meg."
              )}
              missing={[
                t(
                  "Your mailbox connection (IMAP / SMTP server, login and password), verified with the connection test",
                  "Pripojenie vašej schránky (IMAP / SMTP server, prihlasovacie meno a heslo) overené testom pripojenia",
                  "A postafiók kapcsolata (IMAP / SMTP szerver, felhasználónév és jelszó), a kapcsolatteszttel ellenőrizve"
                ),
              ]}
              settingsLocation={
                access.hasSettingsAccess
                  ? t("Settings → Email → Connectors & mailboxes", "Nastavenia → E-mail → Konektory a schránky", "Beállítások → E-mail → Konektorok és postafiókok")
                  : t("Personal settings → Email", "Osobné nastavenia → E-mail", "Személyes beállítások → E-mail")
              }
              onOpenSettings={() => {
                window.location.hash = access.hasSettingsAccess ? "settings/email/mailboxes" : "personal-settings/email";
              }}
            />
          );
        }
        return (
          <EmailView
            access={access.module("email")}
            currentUser={activeUser}
            leads={leads}
            setLeads={updateLeadsAndSync}
            systemLanguage={userLanguage}
            projectManagerColors={projectManagerColors}
            integrationsConfig={integrationsConfig}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            users={users}
            taskStates={taskStates}
            tickets={tickets} setTickets={updateTicketsAndSync} ticketStatuses={ticketStatuses}
          />
        );

      case "dashboard":
        return (
          <DynamicDashboardView
            dashboard={homeDashboard}
            variant="home"
            access={access.module("dashboard")}
            sourceAccess={dashboardSourceAccess}
            onSaveDashboard={(updated: CustomDashboard) => {
              updateCustomDashboardsAndSync((prev) =>
                prev.some(d => d.id === HOME_DASHBOARD_ID)
                  ? prev.map(d => (d.id === HOME_DASHBOARD_ID ? updated : d))
                  : [...prev, updated]
              );
            }}
            systemLanguage={userLanguage}
            currencyCode={currencyCode}
            pipelineStages={orderedLeadStates}
            leadStateColors={leadStateColors}
            leadSourceColors={leadSourceColors}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            currentUserName={currentUser?.name || ""}
            onNavigate={(route) => { window.location.hash = route; }}
            leads={leads}
            projects={projects}
            projectTypes={projectTypes}
            financialRecords={financialRecords}
            invoicesOffers={invoicesOffers}
            invoiceStatuses={invoiceStatuses}
            leadStageGroups={leadStageGroups}
            leadStateParents={leadStateParents}
            companyBillingSettings={companyBillingSettings}
          />
        );
      case "whatsapp":
        // The frame itself is the persistent host in the workspace (see whatsappHost); the route only reveals it.
        return whatsappEnabled ? null : (
          <AccessDeniedView
            systemLanguage={userLanguage}
            fallbackRoute={firstAllowedRoute(access)}
            onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }}
            roleName={currentUser?.role}
            hasKnownRole={access.hasKnownRole}
            onLogout={() => { setCurrentUser(null); window.location.href = "/"; }}
          />
        );
      case "newsletter":
        return newsletterEnabled && currentUser ? (
            <NewsletterView
              language={userLanguage}
              route={activeRoute}
              onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }}
              canEdit={access.canEdit("newsletter")}
              canSend={access.canEdit("newsletter_send")}
              leads={leads}
              clientCategories={clientCategories}
              leadStates={orderedLeadStates}
              leadCategories={leadCategories}
              userEmail={currentUser.email || ""}
              companyBilling={companyBillingSettings}
            />
        ) : (
          <AccessDeniedView
            systemLanguage={userLanguage}
            fallbackRoute={firstAllowedRoute(access)}
            onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }}
            roleName={currentUser?.role}
            hasKnownRole={access.hasKnownRole}
            onLogout={() => { setCurrentUser(null); window.location.href = "/"; }}
          />
        );
      case "time-tracking":
        return timeDeps && timeEnabled ? (
          <TimeTrackingView
            deps={timeDeps}
            route={activeRoute}
            onNavigate={(route) => {
              setActiveTab(route);
              window.location.hash = route;
            }}
          />
        ) : (
          <AccessDeniedView
            systemLanguage={userLanguage}
            fallbackRoute={firstAllowedRoute(access)}
            onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }}
            roleName={currentUser?.role}
            hasKnownRole={access.hasKnownRole}
            onLogout={() => { setCurrentUser(null); window.location.href = "/"; }}
          />
        );
      case "overview":
        return (
          <Dashboard 
            systemName={systemName}
            leads={leads}
            leadSourceColors={leadSourceColors}
            leadCategoryColors={leadCategoryColors}
            leadStageGroups={leadStageGroups}
            leadStates={orderedLeadStates}
            leadStateColors={leadStateColors}
            systemLanguage={userLanguage}
            leadStateParents={leadStateParents}
            campaigns={integrationsConfig.campaigns}
            currencyCode={currencyCode}
            projects={projects}
            projectTypes={projectTypes}
            financialRecords={financialRecords}
            financialCategories={financialCategories} financialMode={financialMode} financialSimplifiedTable={financialSimplifiedTable}
            invoicesOffers={invoicesOffers}
            invoiceStatuses={invoiceStatuses}
            companyBillingSettings={companyBillingSettings}
            tasks={tasks} taskStates={taskStates} employees={employees} tickets={tickets} ticketStatuses={ticketStatuses} ticketSettings={ticketSettings} offerStatuses={offerStatuses} canSeeFinancials={access.module("financial").view}
          />
        );
      case "rag_ai":
        if (isModuleSetupPending("rag_ai")) {
          return (
            <ModuleSetupRequired
              language={userLanguage}
              icon={Brain}
              moduleName={t("RAG AI Assistant", "RAG AI Asistent", "RAG AI Asszisztens")}
              {...ragAiSetupCard}
            />
          );
        }
        return (
          <RagAiView systemLanguage={userLanguage} currentUser={activeUser} leads={leads} />
        );
      case "sai":
        return (
          <SaiModule isDemoMode={isDemoMode} unifiedEntries={unifiedEntries} systemLanguage={userLanguage} />
        );
      case "meetings":
        return (
          <MeetingRoomView 
            access={access.module("meetings")}
            leads={leads}
            users={users}
            currentUser={activeUser}
            systemLanguage={userLanguage}
            meetingNotes={meetingNotes}
            setMeetingNotes={updateMeetingNotesAndSync}
            initialView={meetingsAction}
            onClearInitialView={() => setMeetingsAction("list")}
            integrationsConfig={integrationsConfig}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
          />
        );
      case "automation":
        return (
          <AutomationView
            access={access.module("automation")}
            systemLanguage={userLanguage}
            users={users}
            leads={leads}
            taskStates={taskStates}
            leadStates={orderedLeadStates}
            leadStateColors={leadStateColors}
            leadSources={leadSources}
            projectTypes={projectTypes}
            setAppTab={setActiveTab}
          />
        );
      case "social_media":
        return (
          <SocialMediaView systemLanguage={userLanguage} integrationsConfig={integrationsConfig} isDemoMode={isDemoMode} access={access.module("social_media")} />
        );
      case "updates":
        return (
          <UpdateNotesView systemLanguage={userLanguage} />
        );
      case "warehouse":
        return (
          <WarehouseView
            priceLevels={priceLevels}
            companyBillingSettings={companyBillingSettings}
            access={access.module("warehouse")}
            systemLanguage={userLanguage}
            systemCurrency={currencyCode}
            currentUser={activeUser}
            warehouses={warehouses}
            setWarehouses={updateWarehousesAndSync}
            suppliers={suppliers}
            setSuppliers={updateSuppliersAndSync}
            warehouseItems={warehouseItems}
            setWarehouseItems={updateWarehouseItemsAndSync}
            warehouseStock={warehouseStock}
            setWarehouseStock={updateWarehouseStockAndSync}
            warehouseBatches={warehouseBatches}
            setWarehouseBatches={updateWarehouseBatchesAndSync}
            warehouseMovements={warehouseMovements}
            setWarehouseMovements={updateWarehouseMovementsAndSync}
            leads={leads}
            users={users}
            onAddTimelineEvent={(leadId, event) => {
              setLeads(prev => prev.map(l => {
                if (l.id === leadId) {
                  return {
                    ...l,
                    timeline: [event, ...(l.timeline || [])]
                  };
                }
                return l;
              }));
              pushStateToServer();
            }}
          />
        );
      case "employees":
        return (
          <EmployeesView
            access={access.module("employees")}
          rights={employeeRights}
          users={users}
          roles={roles}
            selfService={access.hasSelfServiceAccess}
            systemLanguage={userLanguage}
            systemCurrency={currencyCode}
            currentUser={activeUser}
            employees={employees}
            setEmployees={updateEmployeesAndSync}
            salaries={employeeSalaries}
            setSalaries={updateEmployeeSalariesAndSync}
            vacations={employeeVacations}
            setVacations={updateEmployeeVacationsAndSync}
            employeeSettings={employeeSettings}
            setEmployeeSettings={updateEmployeeSettingsAndSync}
            financialCategories={financialCategories}
            isDemoMode={isDemoMode}
            integrationsConfig={integrationsConfig}
          />
        );
      case "rooms":
        return roomsEnabled ? <RoomsPage route={activeRoute} lang={userLanguage} people={users} onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }} /> : null;
      case "devices":
        return devicesEnabled ? <DevicesPage route={activeRoute} lang={userLanguage} onNavigate={(route) => { setActiveTab(route); window.location.hash = route; }} /> : null;
      case "agency":
        return agencyEnabled ? (
          <AgencyView
            route={activeRoute}
            onNavigate={(route) => {
              setActiveTab(route);
              window.location.hash = route;
            }}
            lang={userLanguage}
            rights={agencyRights}
            isAdmin={access.isAdmin}
            currentUser={activeUser}
            leads={leads}
            tasks={tasks}
            setTasks={updateTasksAndSync}
            projects={projects}
            users={users}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            taskAccess={taskAccess}
            tickets={tickets}
            setTickets={updateTicketsAndSync}
            ticketStatuses={ticketStatuses}
            financialCategories={financialCategories}
            mailConfigured={isSystemMailConfigured(integrationsConfig)}
            integrationsConfig={integrationsConfig}
          />
        ) : (
          <AccessDeniedView
            systemLanguage={userLanguage}
            fallbackRoute={firstAllowedRoute(access)}
            onNavigate={(route) => {
              setActiveTab(route);
              window.location.hash = route;
            }}
            roleName={currentUser?.role}
            hasKnownRole={access.hasKnownRole}
            onLogout={() => {
              flushPrefPush();
              commitPendingUndos().then(() => fetch("/api/logout.php", { method: "POST" }))
                .finally(() => {
                  setCurrentUser(null);
                  window.location.href = "/";
                });
            }}
          />
        );
      default: {
        const sharedTaskProps = {
          tasks, setTasks: updateTasksAndSync, leads, projects, tickets, users,
          taskStates, taskStateColors, systemLanguage: userLanguage, currentUser: activeUser,
          taskAccess, mailConfigured: isSystemMailConfigured(integrationsConfig),
          agencyEnabled, leadStageGroups, leadStateParents,
          recurringTasks, setRecurringTasks: updateRecurringTasksAndSync,
        };
        const routeTaskId = activeRoute.startsWith("tasks/")
          ? decodeURIComponent(activeRoute.slice("tasks/".length))
          : activeRoute.startsWith("task-")
            ? decodeURIComponent(activeRoute.slice("task-".length))
            : (routeParams.get("task") || "");
        if (activeRoute.startsWith("tasks/advanced/")) {
          const advParam = decodeURIComponent(activeRoute.slice("tasks/advanced/".length)) || "new";
          return <AdvancedTaskView taskIdParam={advParam} tasks={tasks} leads={leads} projects={projects} projectTypes={projectTypes} tickets={tickets} users={users} taskStates={taskStates} taskStateColors={taskStateColors} agencyEnabled={agencyEnabled} leadStageGroups={leadStageGroups} leadStateParents={leadStateParents} currentUserName={activeUser?.name || ""} canManageSpecs={access.canEdit("files.dev_specs")} systemLanguage={userLanguage} onSaved={() => { fetch(`/sync.php?t=${Date.now()}`, { signal: AbortSignal.timeout(SYNC_REQUEST_TIMEOUT_MS) }).then(r => (r.ok ? r.json() : null)).then(d => { if (d && Array.isArray(d.tasks)) { setTasks(d.tasks); window.dispatchEvent(new Event("ccrm-task-chains-updated")); } }).catch(() => {}); }} onNavigate={(route: string) => { setActiveTab(route); window.location.hash = route; }} />;
        }
        return routeTaskId ? (
          <TaskDetailView {...sharedTaskProps} taskId={routeTaskId} timeDeps={timeEnabled ? timeDeps : null} canManageDevSpecs={access.canEdit("files.dev_specs")} onBackToTasks={() => { setActiveTab("tasks"); window.location.hash = "tasks"; }} />
        ) : (
          <TaskDashboardView {...sharedTaskProps} recurringTasks={recurringTasks} setRecurringTasks={updateRecurringTasksAndSync} employees={employees} hubData={taskHubData} />
        );
      }
    }
  };

  // Time-tracking picker lists. Hooks: they must stay above the early returns below.
  // Without the projects module the list arrives empty, but anyone who tracks time may pick any
  // active project and create one: the server sends a slim list in readScope.timePicker.
  const canSeeProjects = access.can("projects");
  const pickerDefaultStatus = defaultProjectStatus(projectStatuses);
  const workableProjects = useMemo(
    () => (canSeeProjects ? [] : workableProjectStubs(readScope, pickerDefaultStatus, timeCreatedProjects)),
    [canSeeProjects, readScope, pickerDefaultStatus, timeCreatedProjects],
  );
  // Projects view without edit creates through the server too: show the new one until a sync lists it.
  const pickerProjects = useMemo(
    () => (canSeeProjects ? [...projects, ...timeCreatedProjects.filter((c) => !projects.some((p) => p.id === c.id))] : workableProjects),
    [canSeeProjects, projects, timeCreatedProjects, workableProjects],
  );
  const pickerTypes = useMemo(() => (canSeeProjects ? projectTypes : pickerProjectTypes(readScope)), [canSeeProjects, projectTypes, readScope]);
  const pickerLeads = useMemo(() => (canSeeProjects ? leads : withPickerClients(readScope, leads)), [canSeeProjects, leads, readScope]);
  const favoriteSources = useMemo(() => ({ leads, projects }), [leads, projects]);

  if (activeTab.startsWith("public-tickets/")) {
    const publicHash = decodeURIComponent(activeTab.slice("public-tickets/".length));
    return (
      <Suspense fallback={<div className="w-full min-h-screen flex items-center justify-center bg-slate-50"><RefreshCw className="w-6 h-6 text-indigo-400 animate-spin" /></div>}>
        <PublicProjectTicketsView hash={publicHash} language={userLanguage} />
      </Suspense>
    );
  }

  // Redirect to InstallerWizard if not configured
  if (!isInstalled) {
    return (
      <Suspense fallback={<AppLoadingScreen systemName={systemName} label={t("Loading...", "Načítavam...", "Betöltés...")} />}><InstallerWizard 
        onInstallSuccess={() => {
          setIsInstalled(true);
          window.location.reload();
        }}
        systemLanguage={userLanguage}
      /></Suspense>
    );
  }

  // While loading initial sync data from the database, show a clean theme-aware loader
  if (isInstalled && !isInitialSyncResolved) {
    return (
      <AppLoadingScreen
        systemName={systemName}
        label={t("Syncing database connection...", "Pripájam sa k databáze...", "Kapcsolódás az adatbázishoz...")}
      />
    );
  }

  const displayUser = currentUser || users[0] || {
    id: "guest",
    name: t("Guest User", "Hosť", "Vendég"),
    email: "guest@example.com",
    role: "Viewer",
    color: "#6366f1",
    avatar: null,
    activityLog: [],
    metadata_json: "{}"
  };

  if (!currentUser) {
    return (
      <Suspense fallback={<AppLoadingScreen systemName={systemName} label={t("Loading...", "Načítavam...", "Betöltés...")} />}><LoginView 
        users={users}
        systemName={systemName}
        onLoginSuccess={(user, method) => {
          setLoginMethod(method ?? null);
          setCurrentUser(user);
          // If a mutation was lost to an expired session, replay the latest
          // state now that we are authenticated again so the change is not lost.
          if (pendingPushRef.current) {
            pendingPushRef.current = false;
            setTimeout(() => {
              pushStateToServer(
                // 24 positional "next…" slots precede the options object. Keep this
                // padding in step with the pushStateToServer signature: when the
                // invoices/AI-template/orders slots were added the options object silently
                // slid into payload arguments, corrupting the replayed payload.
                undefined, undefined, undefined, undefined, undefined, undefined,
                undefined, undefined, undefined, undefined, undefined, undefined,
                undefined, undefined, undefined, undefined, undefined, undefined,
                undefined, undefined, undefined, undefined, undefined, undefined,
                { showIndicator: false }
              );
            }, 0);
          }
          // Route the user to their chosen default landing page right after
          // login - unless the role may not open it, in which case the first
          // permitted module wins (the route guard would only show a wall).
          const userAccess = buildAccess(user, roles);
          // A deep link the user arrived with (installed-app shortcut, share, "New
          // task" link) outranks the default landing page: signing in is the
          // detour, not the destination. The Tasks view picks the params up.
          const incomingTab = getTabFromHash();
          const isEntityDeepLink = /^(task-|tasks\/|tasks\?.*task=|ticket-|tickets\/|project-|projects\/|client-|lead-)/i.test(incomingTab);
          if ((hasLaunchIntent(window.location.hash) && userAccess.canOpenRoute("tasks")) || (isEntityDeepLink && userAccess.canOpenRoute(incomingTab))) {
            setActiveTab(incomingTab);
            return;
          }
          const preferred = getDefaultPageForUser(user) || "dashboard";
          const dp = userAccess.canOpenRoute(preferred) ? preferred : (firstAllowedRoute(userAccess) ?? preferred);
          setActiveTab(dp);
          window.location.hash = dp;
        }}
        systemLanguage={userLanguage}
        isDemoMode={isDemoMode}
        isModal={false}
      /></Suspense>
    );
  }

  // Everything the Time Tracking module needs from the rest of the app (see components/timeTracking/shared.tsx).
  const timeEnabled = !!currentUser?.id && access.can("time_tracking") && !(integrationsConfig?.disabledModules || []).includes("time-tracking");
  const whatsappEnabled = !!currentUser?.id && access.can("whatsapp") && !(integrationsConfig?.disabledModules || []).includes("whatsapp");
  const newsletterEnabled = !!currentUser?.id && access.can("newsletter") && !(integrationsConfig?.disabledModules || []).includes("newsletter");
  const ordersModuleEnabled = !!currentUser?.id && access.can("orders") && !(integrationsConfig?.disabledModules || []).includes("orders");
  const roomsEnabled = !!currentUser?.id && access.can("rooms") && !(integrationsConfig?.disabledModules || []).includes("rooms");
  const devicesEnabled = !!currentUser?.id && access.can("devices") && !(integrationsConfig?.disabledModules || []).includes("devices");
  const whatsappRoute = parseAppHash(activeTab);
  const whatsappActive = whatsappRoute.route.split("/")[0].toLowerCase() === "whatsapp";
  const whatsappHost = whatsappEnabled && currentUser && (whatsappOpened || whatsappActive) ? (
    <Suspense fallback={null}><WhatsAppModule
      active={whatsappActive}
      route={whatsappRoute.route}
      params={whatsappRoute.params}
      language={userLanguage}
      currentUserId={String(currentUser.id)}
      isDemoMode={isDemoMode}
      demoDirectory={whatsappDemoDirectory}
      onUnread={setWhatsappUnread}
      onOpenRecord={(kind, id) => {
        window.location.hash = crmHashForRecord(kind, id, (leadId) => leads.find((l) => l.id === leadId));
      }}
    /></Suspense>
  ) : null;
  const timeDeps: TimeDeps | null = currentUser ? {
    language: userLanguage,
    currency: systemCurrency || "EUR",
    currentUser,
    users,
    employees,
    projects: pickerProjects,
    projectTypes: pickerTypes,
    leads: pickerLeads,
    tasks,
    tickets,
    canLinkTicket: access.can("tickets"),
    canSeeTicketTime: access.can("tickets.time"),
    canEditTicket: () => access.canEdit("tickets"),
    onRenameTicket: (ticketId, title) =>
      updateTicketsAndSync((prev) => prev.map((tk) => (tk.id === ticketId ? { ...tk, title, subject: title } : tk))),
    isTaskDone: (task) => isDoneTaskState(task.status, taskStates),
    canPickProject: canSeeProjects || workableProjects.length > 0 || canCreateProjectFromTime(access),
    onCreateProject: access.canEdit("projects")
      ? ({ name, clientId, projectTypeId }) => {
          const record = clientId ? leads.find((l) => l.id === clientId) : undefined;
          const created: Project = {
            id: "proj-" + Date.now(),
            projectTypeId,
            name,
            leadId: record && !isClientRecord(record) ? record.id : null,
            clientId: record && isClientRecord(record) ? record.id : null,
            status: defaultProjectStatus(projectStatuses),
            managers: [],
            data: {},
            timeline: [],
            gantt: [],
            archived: false,
          };
          updateProjectsAndSync((prev) => [created, ...prev]);
          return created;
        }
      : canCreateProjectFromTime(access)
        ? (input) => createPickerProject(input, (p) => setTimeCreatedProjects((prev) => [...prev, p]), userLanguage)
        : undefined,
    canEditTask: (task) => task.externalSource !== "clickup" && userMayEditTask(task, currentUser, taskAccess),
    onRenameTask: (taskId, title) =>
      updateTasksAndSync((prev) =>
        prev.map((tk) => (tk.id === taskId && tk.externalSource !== "clickup" ? { ...tk, title } : tk)),
      ),
    vacations: employeeVacations,
    salaries: employeeSalaries,
    canSalaryReport: access.can("time_tracking_salary_report"),
  } : null;

  return (
    <UserPrefsContext.Provider value={userPrefsApi}>
    <ReadScopeContext.Provider value={readScope}>
    <WhatsAppLinksContext.Provider value={whatsAppContext}>
    <ProjectStatusesProvider value={projectStatuses}>
    <OrderStatusesProvider value={orderStatuses}>
    <TaskSettingsProvider value={taskSettings}>
    <RecurringTemplatesProvider value={recurringTasks}>
    <TimeTrackingProvider enabled={timeEnabled} language={userLanguage} userId={currentUser?.id ?? null}>
    {/* One "new lead / client" form for every picker in the app — see QuickAddClient. */}
    <QuickAddClientProvider
      setLeads={updateLeadsAndSync}
      currentUser={currentUser}
      leadStates={orderedLeadStates}
      leadSources={leadSources}
      canCreate={access.canEdit("leads") || access.canEdit("clients")}
    >
    {timeDeps && timeEnabled && <><ProjectRequestDialog deps={timeDeps} /><PresenceDialog /><TaskStatusTimerBridge deps={timeDeps} actions={taskStateTimerActions} /></>}
    <div className="flex h-screen overflow-hidden relative font-sans antialiased text-slate-800 bg-slate-50/50 transition-colors duration-[230ms]">
      {/* Dynamic Aurora Ambient Background Blobs (Themed per active view) */}
      <AuroraBackground
        activeTab={activeTab}
        customDashboards={customDashboards}
        unifiedEntries={unifiedEntries}
      />

      {/* Blurred application background layout if not logged in */}
      <div className={`flex flex-1 overflow-hidden transition-all duration-500 relative z-10 ${!currentUser ? "filter blur-md pointer-events-none select-none" : ""}`}>
        {isEmbeddedTasks ? (
          <EntityScope color={activeEntityHex} className="flex-1 flex flex-col min-w-0 h-full bg-gray-50/40 overflow-hidden">
            {/* Minimal extension header bar */}
            <header className="h-10 px-3 bg-white/95 backdrop-blur-md border-b border-gray-200 flex items-center justify-between shrink-0 select-none z-20">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-entity-solid animate-pulse" />
                <span className="font-heading font-extrabold text-body text-gray-900 tracking-tight flex items-center gap-1.5">
                  <span>{systemName}</span>
                  <span className="text-micro font-bold uppercase px-1.5 py-0.5 rounded-md bg-entity-subtle text-entity-text border border-entity-border">
                    Tasks
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-2">
                {currentUser && (
                  <span className="text-caption font-semibold text-gray-600 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    {currentUser.name}
                  </span>
                )}
                {taskAccess.create && (
                  <button
                    type="button"
                    onClick={(e) => openQuickTask(e)}
                    className="px-2.5 py-1 rounded-md text-micro font-semibold bg-entity-solid text-white hover:bg-entity-solid-hover transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t("New Task", "Nová úloha", "Új feladat")}</span>
                  </button>
                )}
                <a
                  href="/#tasks"
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-md text-micro font-semibold text-gray-700 hover:text-entity-text hover:bg-gray-50 transition-colors flex items-center gap-1 border border-gray-300 bg-white shadow-2xs"
                  title={t(`Open full ${systemName}`, `Otvoriť plné ${systemName}`, `Teljes ${systemName} megnyitása`)}
                >
                  <ArrowUpRight className="w-3 h-3" />
                  <span>{t("Open App", "Otvoriť aplikáciu", "Alkalmazás")}</span>
                </a>
              </div>
            </header>

            {quickTaskOpen && taskAccess.create && (
              <Suspense fallback={null}><QuickTaskModal
                tasks={tasks}
                leads={leads}
                projects={projects}
                users={users}
                taskStates={taskStates}
                systemLanguage={userLanguage}
                currentUserName={displayUser.name}
                mailConfigured={isSystemMailConfigured(integrationsConfig)}
                agencyEnabled={agencyEnabled}
                leadStageGroups={leadStageGroups}
                leadStateParents={leadStateParents}
                onCreate={(created) => updateTasksAndSync((prev) => [...created, ...prev])}
                onCreateRecurring={(template) => updateRecurringTasksAndSync((prev) => [template, ...(prev || [])])}
                origin={quickTaskOrigin}
                onClose={() => setQuickTaskOpen(false)}
              /></Suspense>
            )}

            {/* Embedded Workspace main */}
            <main className="workspace flex-1 overflow-y-auto [scrollbar-gutter:stable] relative flex flex-col p-2 ws-sm:p-3">
              <ErrorBoundary contained resetKey="embedded-tasks">
                <Suspense fallback={<div className="w-full flex items-center justify-center py-24"><RefreshCw className="w-6 h-6 text-entity-text animate-spin" /></div>}>
                  {renderWorkspaceView()}
                </Suspense>
              </ErrorBoundary>
            </main>
          </EntityScope>
        ) : (
          <ShellWidgetsProvider
            systemLanguage={userLanguage}
            currentUser={displayUser}
            activeTab={activeTab}
            setActiveTab={(tab) => { if (canOpenRouteWithComm(tab)) window.location.hash = tab; }}
            canOpenRoute={canOpenRouteWithComm}
            canEditNav={access.can("nav_edit")}
            canCreateTask={access.canEdit("tasks")}
            canCreateMeeting={access.canEdit("meetings")}
            canRunWorkflows={access.canEdit("automation")}
            releaseNotifications={!isDemoMode && access.canOpenRoute("updates") && !(integrationsConfig?.disabledModules || []).includes("updates")}
            quickAddItems={allowedQuickAdd({ canOpenRoute: canOpenRouteWithComm, canEdit: access.canEdit }, integrationsConfig?.disabledModules || [])}
            timeDeps={timeEnabled ? timeDeps : null}
            unreadNotifications={notificationsFeed.unreadCount}
            isNotificationSidebarOpen={isNotificationSidebarOpen}
            onToggleNotificationSidebar={() => setNotificationSidebarOpen(!isNotificationSidebarOpen)}
            onNavigateMeetings={(action) => { const h = action === "record" ? "meetings/new?record=true" : action === "new" ? "meetings/new" : "meetings"; setMeetingsAction(action); setActiveTab(h); window.location.hash = h; }}
            onAddTask={(e, anchor) => openQuickTask(e, anchor)}
            roomsEnabled={roomsEnabled}
            favoriteSources={favoriteSources}
            badges={sidebarBadges}
          >
            {/* Sidebar navigation with role-gated settings visibility */}
            <Sidebar 
              activeTab={activeTab} 
              setActiveTab={(tab) => { 
                if (!canOpenRouteWithComm(tab)) return;
                window.location.hash = tab; 
              }} 
              showSettings={access.hasSettingsAccess}
              canOpenRoute={canOpenRouteWithComm}
              onLogout={() => {
                commitPendingUndos().then(() => fetch("/api/logout.php", { method: "POST" }))
                  .finally(() => {
                    setCurrentUser(null);
                    window.location.href = "/";
                  });
              }}
              systemLanguage={userLanguage}
              showRagAi={access.can("rag_ai")}
              currentUser={currentUser}
              roles={roles}
              canEditNav={access.can("nav_edit")}
              onSaveUserLayout={handleSaveUserLayout}
              unifiedEntries={unifiedEntries}
              customDashboards={customDashboards}
              onSaveCustomDashboards={updateCustomDashboardsAndSync}
              defaultPage={getDefaultPageForUser(currentUser) || "dashboard"}
              onSaveDefaultPage={handleSaveDefaultPage}
              disabledModules={integrationsConfig?.disabledModules || []}
              badges={sidebarBadges}
            />
        
        {/* Workspace Area - Add bottom safe-area padding on mobile viewports so the bottom navigation bar never overlaps content */}
        <StickyBackProvider>
        <EntityScope color={activeEntityHex} className="flex-1 flex flex-col min-w-0 relative">
          <Header
            systemName={systemName}
            currentUser={displayUser}
            onLogout={() => {
              flushPrefPush();
              commitPendingUndos().then(() => fetch("/api/logout.php", { method: "POST" }))
                .finally(() => { setCurrentUser(null); window.location.href = "/"; });
            }}
            systemLanguage={userLanguage}
            setSystemLanguage={changeUserLanguage}
            isDemoMode={isDemoMode}
            onOpenPersonalSettings={() => { setActiveTab("personal-settings"); window.location.hash = "personal-settings"; }}
          />
          <RoomsDialogHost enabled={roomsEnabled} lang={userLanguage} people={users} meetings={access.can("meetings") ? meetingNotes : []} />
          {quickTaskOpen && taskAccess.create && (
            <Suspense fallback={null}><QuickTaskModal
              tasks={tasks}
              leads={leads}
              projects={projects}
              users={users}
              taskStates={taskStates}
              systemLanguage={userLanguage}
              currentUserName={displayUser.name}
              mailConfigured={isSystemMailConfigured(integrationsConfig)}
              agencyEnabled={agencyEnabled}
              leadStageGroups={leadStageGroups}
              leadStateParents={leadStateParents}
              onCreate={(created) => updateTasksAndSync((prev) => [...created, ...prev])}
                onCreateRecurring={(template) => updateRecurringTasksAndSync((prev) => [template, ...(prev || [])])}
              origin={quickTaskOrigin}
              onClose={() => setQuickTaskOpen(false)}
            /></Suspense>
          )}
          
          <main className="workspace flex-1 overflow-y-auto [scrollbar-gutter:stable] relative flex flex-col justify-between pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] shell-rail:pb-0">
            <div className="shrink-0 w-full">
              <div className="block mobile-workspace-top-spacer shrink-0" aria-hidden="true" />
              {currentUser && <PwaInstallBanner language={userLanguage} userKey={currentUser.email || currentUser.name || "anon"} />}
              {showNotifBanner && currentUser && getBrowserNotificationPermission() === "default" && (
                <div className="mb-4 rounded-lg border border-entity-border bg-white px-4 py-3 flex items-center justify-between gap-3 shadow-xs animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-entity-subtle text-entity-text border border-entity-border rounded-md shrink-0">
                      <Bell className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-ui font-bold text-gray-900">
                        {t("Enable Desktop Notifications", "Zapnúť upozornenia na ploche", "Asztali értesítések engedélyezése")}
                      </p>
                      <p className="text-caption text-gray-500 font-medium">
                        {t(
                          "Get instant alerts when tasks are assigned to you or marked as completed.",
                          "Dostávajte okamžité hlásenia pri priradení novej úlohy alebo jej dokončení.",
                          "Értesüljön azonnal az új feladatok kijelöléséről és a feladatok befejezéséről."
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        const granted = await requestBrowserNotificationPermission(currentUser);
                        setShowNotifBanner(false);
                        if (granted) {
                          sendTaskPushNotification({
                            title: t("Notifications Active", "Upozornenia aktívne", "Értesítések bekapcsolva"),
                            body: t("You will now receive task alerts.", "Budete dostávať hlásenia o úlohách.", "Mostantól kapni fog értesítéseket a feladatokról."),
                            type: "info",
                          });
                        }
                      }}
                      className="px-3.5 py-1.5 bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md shadow-2xs transition active:scale-95 cursor-pointer"
                    >
                      {t("Enable", "Povoliť", "Engedélyezés")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNotifBanner(false);
                        sessionStorage.setItem("ccrm_notif_banner_dismissed", "1");
                      }}
                      className="p-1.5 hover:bg-gray-100 rounded-md text-gray-400 hover:text-gray-700 transition cursor-pointer"
                      title={t("Dismiss", "Zavrieť", "Bezárás")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
              {/* Advance warning that the licence is lapsing. Above the workspace
                  rather than over it: nothing here justifies interrupting work,
                  and it stays out of the per-view ErrorBoundary so a crash in one
                  module cannot take the notice down with it. */}
              <LicenseBanner
                state={licenseState}
                language={userLanguage}
                isAdmin={access.isAdmin}
                onOpenLicenseSettings={() => {
                  window.location.hash = "settings/system/license";
                }}
              />
              {/* Whole views (RAG assistant, automations, meeting summaries, the
                  email assistant) are inert without an OpenAI key, and used to give
                  no hint of it until a button failed. One banner above the view
                  covers all of them; sections inside a mixed view (e.g. the client
                  financial report tab) mount their own. */}
              {AI_DEPENDENT_TABS.includes(parseAppHash(activeTab).route.split("/")[0]) && !isModuleSetupPending(parseAppHash(activeTab).route.split("/")[0]) && (
                <AiKeyBanner
                  integrationsConfig={integrationsConfig}
                  language={userLanguage}
                  className="mb-4"
                />
              )}
              {/* Per-view boundary: a render error in one module (a single CRM tab)
                  used to escape to the root boundary and take the whole app down,
                  leaving a reload as the only way back. Contained here, the sidebar,
                  header and every other tab keep working, and switching tabs clears
                  the error via resetKey. */}
              <ErrorBoundary contained resetKey={workspaceResetKey(activeTab)}>
                <Suspense fallback={<div className="w-full flex items-center justify-center py-24"><RefreshCw className="w-6 h-6 text-indigo-400 animate-spin" /></div>}>
                  {renderWorkspaceView()}
                </Suspense>
              </ErrorBoundary>
            </div>
            <TableFullscreenEnhancer userLanguage={userLanguage} />
            <PerfDiagnosticsGate getEntityCounts={() => ({ leads: leads.length, clients: leads.filter(isClientRecord).length, projects: projects.length, tasks: tasks.length, financialRecords: financialRecords.length, invoicesOffers: invoicesOffers.length, tickets: tickets.length, warehouseItems: warehouseItems.length })} />
            {whatsappHost}
            <footer className={`mt-12 pt-4 border-t border-gray-200/70 flex justify-end items-center type-overline text-gray-400 select-none${whatsappActive ? " hidden" : ""}`}>
              <span>
                v{VERSION}
                {cerpVersion ? ` with ${cerpVersion.startsWith("v") ? cerpVersion : `v${cerpVersion}`}` : ""}
              </span>
            </footer>
          </main>
        </EntityScope>
        </StickyBackProvider>
        </ShellWidgetsProvider>
        )}

        {/* Global Executive Copilot Sidebar (contracts workspace side-by-side on desktop) */}
        {currentUser && !isEmbeddedTasks && access.can("rag_ai") && isCopilotOpen && (
          <Suspense fallback={null}><CopilotSidebar
            isOpen={isCopilotOpen}
            onClose={() => setIsCopilotOpen(false)}
            systemLanguage={userLanguage}
            screenContext={currentScreenContext}
            currentUser={currentUser}
            setupRequired={isModuleSetupPending("rag_ai") ? ragAiSetupCard : undefined}
          /></Suspense>
        )}

        {/* Persistent Right Notification Sidebar */}
        {currentUser && !isEmbeddedTasks && (
          <NotificationSidebar
            isOpen={isNotificationSidebarOpen}
            onClose={() => setNotificationSidebarOpen(false)}
            items={notificationsFeed.items}
            unreadCount={notificationsFeed.unreadCount}
            loading={notificationsFeed.loading}
            unreadOnly={notificationsFeed.unreadOnly}
            onSetUnreadOnly={notificationsFeed.setUnreadOnly}
            onMarkRead={notificationsFeed.markRead}
            onMarkAllRead={notificationsFeed.markAllRead}
            language={userLanguage}
            currentUser={currentUser}
          />
        )}
      </div>

      {/* Global Floating Copilot Orb (Draggable to any of the 4 corners) */}
      {currentUser && !isEmbeddedTasks && access.can("rag_ai") && (
        <Suspense fallback={null}><FloatingCopilotOrb
          isOpen={isCopilotOpen}
          onOpen={() => {
            setNotificationSidebarOpen(false);
            setIsCopilotOpen(true);
          }}
          systemLanguage={userLanguage}
          screenTitle={currentScreenContext.title}
          corner={copilotCorner}
          onCornerChange={(newCorner) => {
            setCopilotCorner(newCorner);
            if (typeof window !== "undefined") {
              localStorage.setItem("ccrm_copilot_corner", newCorner);
            }
          }}
        /></Suspense>
      )}
      {/* Module setup wizard — portaled to <body>, so its place in the tree is immaterial. */}
      <Suspense fallback={null}><ModuleSetupWizard
        open={moduleWizardOpen && access.isAdmin}
        language={userLanguage}
        catalog={moduleCatalog}
        disabledModules={integrationsConfig?.disabledModules || []}
        onConfirm={handleModuleWizardConfirm}
        onSkip={handleModuleWizardSkip}
        users={users.map((u) => ({
          id: (u.id || u.email || "").trim(),
          name: (u.name || u.email || "").trim(),
          role: u.role || "",
        })).filter((u) => u.id)}
        roles={roles}
        onTrackingRoles={updateRolesAndSync}
      /></Suspense>

      {/* Bottom-right notification stack. The save indicator and the toast share one
          column so they can never land on top of each other — they used to be two
          independently positioned "fixed" banners 4px apart, which read as a single
          garbled banner whenever both were up. */}
      {/* Above every app layer, including the Start menu and its edit-mode menus
          (z 99999–100070): an Undo toast hidden behind a dialog cannot be used. */}
      <div data-app-notifications="" className="fixed bottom-20 right-6 z-[100090] flex flex-col items-end gap-2 pointer-events-none lg:bottom-6">
        {/* Global save indicator — reassures the user their change is being saved
            and, together with the beforeunload guard, that they should not leave or
            reload the page until it disappears. */}
        {isSyncIndicatorVisible && (
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/90 text-white shadow-lg backdrop-blur-sm animate-in fade-in slide-in-from-bottom duration-200 select-none">
            <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" aria-hidden="true" />
            <span className="type-overline">
              {userLanguage === "sk" ? "Ukladá sa…" : userLanguage === "hu" ? "Mentés…" : "Saving…"}
            </span>
          </div>
        )}
        {undoToast && (
          <UndoToast
            key={undoToast.actionId}
            message={undoToast.message}
            undoLabel={undoToast.undoLabel}
            closeLabel={t("Close", "Zavrieť", "Bezárás")}
            durationMs={undoToast.durationMs}
            onUndo={() => {
              undoQueueRef.current.undo(undoToast.actionId);
              setUndoToast(null);
            }}
            onClose={() => {
              undoQueueRef.current.commit(undoToast.actionId);
              setUndoToast(null);
            }}
            onExpire={() => {
              undoQueueRef.current.commit(undoToast.actionId);
              setUndoToast((curr) => (curr?.actionId === undoToast.actionId ? null : curr));
            }}
          />
        )}
        <PasskeySetupOffer systemLanguage={userLanguage} loginMethod={loginMethod} />
        {toast && (
          <div role="status" aria-live="polite" className="pointer-events-auto animate-in slide-in-from-bottom duration-300">
            <div className={`bg-gray-900 text-white px-4 py-3 rounded-lg shadow-xl flex items-center gap-4 text-ui font-semibold border ${
              toast.variant === "error" ? "border-rose-500/70" : toast.variant === "warning" ? "border-amber-500/70" : "border-gray-800"
            }`}>
              <span>{toast.message}</span>
              {toast.action && (
                <button
                  onClick={() => {
                    toast.action?.onClick();
                    setToast(null);
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md font-semibold cursor-pointer transition-all active:scale-95 text-micro"
                >
                  {toast.action.label}
                </button>
              )}
              <button
                onClick={() => setToast(null)}
                className="text-gray-400 hover:text-white font-bold ml-2 cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        )}
      </div>
      {/* Global File Preview Modal overlay */}
      {previewFile && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div 
            className="fixed inset-0" 
            onClick={() => setPreviewFile(null)} 
          />
          <div className="w-full max-w-5xl h-[85vh] bg-white rounded-lg border border-gray-200 shadow-2xl p-5 flex flex-col justify-between text-left relative z-10 animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-200 pb-3 shrink-0">
              <div className="min-w-0 pr-4">
                <span className="type-overline text-amber-700">{t("File Preview", "Náhľad súboru", "Fájl előnézet")}</span>
                <h3 className="text-body font-heading font-bold text-gray-900 truncate">{previewFile.name}</h3>
              </div>
              <div className="flex items-center gap-2">
                {/* The browser's own viewer reports why a document failed to open,
                    which the embedded frame cannot, so keep an escape hatch to it. */}
                <a
                  href={previewFile.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-md bg-white hover:bg-gray-50 border border-gray-300 text-gray-700 type-overline flex items-center gap-1 transition-all shadow-2xs"
                >
                  {t("Open in a new tab", "Otvoriť na novej karte", "Megnyitás új lapon")}
                </a>
                <a
                  href={previewFile.url}
                  download={previewFile.name}
                  className="px-3 py-1.5 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white type-overline flex items-center gap-1 transition-all shadow-2xs"
                >
                  {t("Download", "Stiahnuť", "Letöltés")}
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="text-gray-400 hover:text-gray-700 p-1.5 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Content preview pane */}
            <div className="flex-1 mt-4 border border-gray-200 rounded-md overflow-hidden bg-gray-50 flex items-center justify-center">
              <Suspense fallback={<RefreshCw className="w-6 h-6 text-amber-500 animate-spin" />}><FilePreviewPane
                key={previewFile.url}
                url={previewFile.url}
                name={previewFile.name}
                t={t}
              /></Suspense>
            </div>
          </div>
        </div>
      )}

      {/* Right Error Sidebar */}
      {errorSidebarEnabled && (
        <div className="w-75 bg-white border-l border-slate-200 flex flex-col h-full shrink-0 animate-in slide-in-from-right duration-300 text-left">
          <div className="p-4.5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-1.5 text-red-600">
              <AlertOctagon className="h-4.5 w-4.5 text-red-500 animate-pulse" />
              <span className="font-heading text-slate-900 type-overline">
                {t("Background Errors", "Chyby na pozadí", "Háttérhibák")}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={fetchErrorLogs}
                className="p-1.5 hover:bg-slate-200 text-slate-500 hover:text-slate-800 rounded-xl transition-all cursor-pointer"
                title={t("Refresh", "Obnoviť", "Frissítés")}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
              </button>
              <HoldToConfirmButton
                  tone="danger"
                  lang={asLang(userLanguage)}
                  what={t("error logs", "chybové záznamy", "hibanaplók")}
                  onConfirm={clearErrorLogs}
                  className="p-1.5 hover:bg-red-50 text-red-600 hover:text-red-800 rounded-xl transition-all"
                  title={t("Clear All", "Vymazať všetko", "Összes törlése")}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </HoldToConfirmButton>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/40 scrollbar-thin">
            {isLoadingLogs ? (
              <div className="flex justify-center py-8">
                <RefreshCw className="h-5 w-5 animate-spin text-slate-400" />
              </div>
            ) : errorLogs.length === 0 ? (
              <div className="text-center py-12 text-slate-400 font-bold text-micro">
                {t("No background errors", "Žiadne chyby na pozadí", "Nincsenek háttérhibák")}
              </div>
            ) : (
              errorLogs.map((log: any) => (
                <div
                  key={log.id}
                  onClick={() => setSelectedLog(log)}
                  className="p-3 bg-white hover:bg-red-50/10 rounded-2xl border border-slate-200 hover:border-red-200/60 transition-all cursor-pointer shadow-sm flex flex-col gap-1.5 text-micro"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-micro text-slate-400">{formatTimestampLocalized(log.created_at, userLanguage)}</span>
                    <span className={`px-1.5 py-0.5 rounded-md type-overline ${
                      log.request_method === 'POST' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-700'
                    }`}>
                      {log.request_method}
                    </span>
                  </div>
                  <div className="font-mono text-micro text-slate-500 truncate">
                    {log.request_uri}
                  </div>
                  <div className="font-bold text-red-600 line-clamp-2 leading-relaxed">
                    {log.message}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Exception Detail Popup Modal */}
      {selectedLog && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" {...backdropDismiss(() => setSelectedLog(null))}>
          <div className="glass-panel w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh] text-left">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2 text-red-600">
                <AlertOctagon className="h-5 w-5 shrink-0" />
                <h3 className="font-heading font-extrabold text-slate-900 text-ui">
                  {t("Exception / Error Details", "Detail výnimky / chyby", "Kivétel / hiba részletei")}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyLogDetails(selectedLog)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl type-overline flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {t("Copy", "Kopírovať", "Másolás")}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="text-slate-400 hover:text-slate-800 p-1.5 hover:bg-slate-100 rounded-xl transition-all cursor-pointer font-bold text-body"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 font-medium text-slate-700 text-ui">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-b border-slate-100 pb-4">
                <div>
                  <span className="type-overline text-slate-400 block">{t("Date & Time", "Dátum a čas", "Dátum és idő")}</span>
                  <span className="font-mono text-micro text-slate-700 font-bold">{formatTimestampLocalized(selectedLog.created_at, userLanguage)}</span>
                </div>
                <div>
                  <span className="type-overline text-slate-400 block">{t("Method & URI", "Metóda a URI", "Metódus és URI")}</span>
                  <span className="font-mono text-micro text-slate-700 font-bold">{selectedLog.request_method} {selectedLog.request_uri}</span>
                </div>
                <div>
                  <span className="type-overline text-slate-400 block">{t("File & Line", "Súbor a riadok", "Fájl és sor")}</span>
                  <span className="font-mono text-micro text-slate-700 font-bold">{selectedLog.file ? `${selectedLog.file.split('/').pop()}:${selectedLog.line}` : 'N/A'}</span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="type-overline text-slate-400 block">{t("Error Message", "Chybová správa", "Hibaüzenet")}</span>
                <div className="p-3 bg-red-50 text-red-800 rounded-xl font-mono text-caption font-bold border border-red-100 whitespace-pre-wrap leading-relaxed">
                  {selectedLog.message}
                </div>
              </div>

              {selectedLog.file && (
                <div className="space-y-1">
                  <span className="type-overline text-slate-400 block">{t("Full File Path", "Úplná cesta k súboru", "Teljes fájlútvonal")}</span>
                  <div className="p-2.5 bg-slate-50 text-slate-600 rounded-xl font-mono text-micro border border-slate-100">
                    {selectedLog.file} (Line {selectedLog.line})
                  </div>
                </div>
              )}

              {selectedLog.trace && (
                <div className="space-y-1">
                  <span className="type-overline text-slate-400 block">{t("Stack Trace", "Výpis zásobníka", "Hívási verem")}</span>
                  <pre className="p-4 bg-slate-900 text-slate-100 rounded-2xl font-mono text-micro overflow-x-auto whitespace-pre leading-relaxed border border-slate-800 max-h-64">
                    {selectedLog.trace}
                  </pre>
                </div>
              )}

              {selectedLog.payload && (
                <div className="space-y-1">
                  <span className="type-overline text-slate-400 block">{t("Request Payload", "Telo požiadavky", "Kérés tartalma")}</span>
                  <pre className="p-4 bg-slate-900 text-slate-100 rounded-2xl font-mono text-micro overflow-x-auto whitespace-pre leading-relaxed border border-slate-800 max-h-48">
                    {selectedLog.payload}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </QuickAddClientProvider>
    </TimeTrackingProvider>
    </RecurringTemplatesProvider>
    </TaskSettingsProvider>
    </OrderStatusesProvider>
    </ProjectStatusesProvider>
    </WhatsAppLinksContext.Provider>
    </ReadScopeContext.Provider>
    </UserPrefsContext.Provider>
  );
}

export default App;
