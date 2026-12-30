import type { RolePermission, UserProfile } from "../types";
import { LEGACY_WIDGET_DASHBOARD } from "./dashboardSection.ts";

/**
 * Role-based access control — the single registry of every permission the app
 * enforces, plus the resolver that turns a role record into concrete answers.
 *
 * Two kinds of permission exist:
 *
 * - `access`  — the tri-state `nothing | view | edit` that guards a module and
 *               its data. `view` opens the module read-only; `edit` also allows
 *               creating and changing records.
 * - `toggle`  — a plain on/off switch for a single action (delete, send, ...)
 *               or for a module that has nothing to edit (analytics, updates).
 *               Stored as `edit` (on) or `nothing` (off) so the role blob keeps
 *               one value type. A toggle may `require` an access permission at
 *               a given level — `leads.delete` means nothing for a role that
 *               cannot edit leads — and `can()` honours that dependency.
 *
 * Stored role records are sparse: an absent key resolves to the definition's
 * `legacyDefault` — the behaviour the app had before the key existed, so an
 * upgrade never silently locks a working role out of a module it could use
 * yesterday. A role created in the new matrix starts from `newRoleDefault`
 * (everything off) and is written out in full.
 *
 * The Admin role is not stored in a matrix at all: it always resolves to
 * `edit`/on for every key, on the client and in `sync.php` alike.
 *
 * `api/permissions.php` is a port of the resolver in this file; keep the two in
 * step whenever the registry changes.
 */

export type PermissionValue = "edit" | "view" | "nothing";
export type PermissionKind = "access" | "toggle";
export type AccessLevel = "view" | "edit";

export interface PermissionDef {
  key: string;
  kind: PermissionKind;
  /** Value an existing role resolves to when the key is absent (pre-1.9.45 behaviour). */
  legacyDefault: PermissionValue;
  /** Value a role created in the matrix starts with. */
  newRoleDefault: PermissionValue;
  /** Toggles only: the access permission (and level) this action depends on. */
  requires?: { key: string; level: AccessLevel };
  /**
   * Keys from the pre-1.9.45 matrix folded into this one. For an `access`
   * permission the legacy keys are read as `[view-ish..., edit-ish...]` via
   * `legacyEdit` — any legacy key listed there being granted means `edit`, any
   * other listed key being granted means `view`.
   */
  legacyKeys?: string[];
  /** Subset of `legacyKeys` that used to grant a write, not just a read. */
  legacyEdit?: string[];
}

export interface PermissionSection {
  id: string;
  permissions: PermissionDef[];
}

const access = (
  key: string,
  legacyDefault: PermissionValue = "edit",
  newRoleDefault: PermissionValue = "nothing",
  legacy?: { keys: string[]; edit: string[] },
  requires?: { key: string; level: AccessLevel },
): PermissionDef => ({
  key,
  kind: "access",
  legacyDefault,
  newRoleDefault,
  requires,
  legacyKeys: legacy?.keys,
  legacyEdit: legacy?.edit,
});

const toggle = (
  key: string,
  legacyDefault: PermissionValue,
  newRoleDefault: PermissionValue = "nothing",
  requires?: { key: string; level: AccessLevel },
  legacyKeys?: string[],
): PermissionDef => ({ key, kind: "toggle", legacyDefault, newRoleDefault, requires, legacyKeys });

const deleteToggle = (moduleKey: string, legacyDefault: PermissionValue = "edit") =>
  toggle(`${moduleKey}.delete`, legacyDefault, "nothing", { key: moduleKey, level: "edit" });

/**
 * Every section of the matrix, in display order. Section ids double as the
 * sidebar / route ids they protect (see `sectionForRoute`).
 */
export const PERMISSION_SECTIONS: PermissionSection[] = [
  {
    id: "dashboard",
    permissions: [
      access("dashboard", "edit", "view"),
      access("dashboard.custom", "edit", "nothing"),
    ],
  },
  {
    id: "tasks",
    permissions: [
      access("tasks", "edit", "nothing", { keys: ["tasks.view", "tasks.create", "tasks.edit"], edit: ["tasks.create", "tasks.edit"] }),
      // Deleting was already enforced (and off) before the rebuild — keep it so.
      deleteToggle("tasks", "nothing"),
      // On for every role until revoked — see resolveTaskViewAll in taskSelectors.
      toggle("tasks.view_all", "edit", "edit", { key: "tasks", level: "view" }),
      // Standalone Weekly Plan board view inside Tasks.
      access(
        "tasks.weekly_plan",
        "edit",
        "nothing",
        { keys: ["tasks.view", "tasks.create", "tasks.edit"], edit: ["tasks.create", "tasks.edit"] },
        { key: "tasks", level: "view" },
      ),
    ],
  },
  {
    id: "leads",
    permissions: [
      access("leads", "edit", "nothing", { keys: ["leads.view", "leads.create", "leads.edit"], edit: ["leads.create", "leads.edit"] }),
      toggle("leads.delete", "edit", "nothing", { key: "leads", level: "edit" }, ["leads.delete"]),
    ],
  },
  {
    id: "clients",
    permissions: [access("clients"), deleteToggle("clients")],
  },
  {
    id: "projects",
    permissions: [
      access("projects"),
      deleteToggle("projects"),
      toggle("projects.view_all", "edit", "edit", { key: "projects", level: "view" }),
    ],
  },
  {
    id: "tickets",
    permissions: [
      access("tickets"),
      deleteToggle("tickets"),
      toggle("tickets.view_all", "edit", "edit", { key: "tickets", level: "view" }),
      // Who may see time logged on a ticket. Off until granted; Project Manager is
      // turned on by the schema migration, Admin by the admin role itself.
      toggle("tickets.time", "nothing", "nothing", { key: "tickets", level: "view" }),
    ],
  },
  {
    id: "invoices",
    permissions: [access("invoices"), deleteToggle("invoices")],
  },
  {
    id: "orders",
    permissions: [access("orders"), deleteToggle("orders")],
  },
  {
    id: "warehouse",
    permissions: [access("warehouse"), deleteToggle("warehouse")],
  },
  {
    id: "financial",
    permissions: [access("financial"), deleteToggle("financial")],
  },
  {
    id: "employees",
    permissions: [
      access("employees"),
      deleteToggle("employees"),
      toggle("employees.salaries", "edit", "nothing", { key: "employees", level: "view" }),
      toggle("employees.vacations", "edit", "nothing", { key: "employees", level: "view" }),
      toggle("employees.files", "edit", "nothing", { key: "employees", level: "view" }),
      toggle("employees.personal", "edit", "nothing", { key: "employees", level: "view" }),
    ],
  },
  {
    id: "agency",
    permissions: [
      // Added after roles existed: a stored role without these keys gets nothing until an admin grants it.
      access("agency", "nothing", "nothing"),
      deleteToggle("agency", "nothing"),
      toggle("agency.personal", "nothing", "nothing", { key: "agency", level: "view" }),
      toggle("agency.payments", "nothing", "nothing", { key: "agency", level: "view" }),
    ],
  },
  {
    id: "self_service",
    permissions: [
      access("self.profile", "nothing", "nothing"),
      toggle("self.payroll", "nothing", "nothing"),
      access("self.vacations", "nothing", "nothing"),
      toggle("self.files", "nothing", "nothing"),
      toggle("self.hours", "nothing", "nothing"),
      toggle("self.account", "edit", "nothing"),
    ],
  },
  {
    id: "meetings",
    permissions: [access("meetings"), deleteToggle("meetings")],
  },
  {
    // Meeting rooms ("Zasadačky", api/rooms.php). Not the Meetings module above. Existing roles may see
    // the schedule and book (edit); changing other people's bookings and managing rooms are granted.
    id: "rooms",
    permissions: [
      access("rooms", "edit", "nothing"),
      toggle("rooms.others", "nothing", "nothing", { key: "rooms", level: "edit" }),
      toggle("rooms.manage", "nothing", "nothing", { key: "rooms", level: "view" }),
    ],
  },
  {
    // Everyone who may use the module tracks their own time, in parallel too (C4: on by default);
    // team, costs and the salary report are what a manager adds.
    id: "time_tracking",
    permissions: [
      access("time_tracking", "edit", "nothing"),
      toggle("time_tracking_team", "nothing", "nothing", { key: "time_tracking", level: "view" }),
      toggle("time_tracking_costs", "nothing", "nothing", { key: "time_tracking", level: "view" }),
      toggle("time_tracking_salary_report", "nothing", "nothing", { key: "time_tracking", level: "view" }),
      toggle("time_tracking_parallel", "edit", "edit", { key: "time_tracking", level: "edit" }),
      toggle("time_tracking_create_projects", "edit", "edit", { key: "time_tracking", level: "edit" }),
    ],
  },
  {
    // WAAI (WhatsApp) shown inside the CRM. Nobody has it until an administrator grants it; admins always do.
    id: "whatsapp",
    permissions: [access("whatsapp", "nothing", "nothing")],
  },
  {
    // Newsletter: nobody until an administrator grants it (same intent as whatsapp); admins always do.
    id: "newsletter",
    permissions: [
      access("newsletter", "nothing", "nothing"),
      toggle("newsletter_send", "nothing", "nothing", { key: "newsletter", level: "edit" }),
      toggle("newsletter_settings", "nothing", "nothing", { key: "newsletter", level: "edit" }),
    ],
  },
  {
    // External Devices: admin-only until granted by an administrator.
    id: "devices",
    permissions: [
      access("devices", "nothing", "nothing"),
      deleteToggle("devices", "nothing"),
    ],
  },
  {
    id: "files",
    permissions: [
      access("files", "edit", "nothing", { keys: ["files.view", "files.create"], edit: ["files.create"] }),
      toggle("files.delete", "edit", "nothing", { key: "files", level: "edit" }, ["files.delete"]),
      access("files.dev_specs", "edit", "nothing", undefined, { key: "files", level: "view" }),
      deleteToggle("files.dev_specs", "edit"),
    ],
  },
  {
    id: "email",
    permissions: [access("email")],
  },
  {
    id: "unified_entries",
    permissions: [access("unified_entries"), deleteToggle("unified_entries")],
  },
  {
    id: "automation",
    permissions: [access("automation")],
  },
  {
    id: "social_media",
    permissions: [access("social_media")],
  },
  {
    id: "overview",
    permissions: [toggle("overview", "edit", "nothing")],
  },
  {
    id: "updates",
    permissions: [toggle("updates", "edit", "edit")],
  },
  {
    id: "rag_ai",
    permissions: [toggle("rag_ai", "nothing", "nothing", undefined, ["rag_view"])],
  },
  {
    id: "settings",
    permissions: [
      access("general_config", "nothing"),
      access("pm_managers", "nothing"),
      access("pipeline_stages", "nothing"),
      access("traffic_sources", "nothing"),
      access("ai_config", "nothing"),
      toggle("system_reset", "nothing"),
      toggle("nav_edit", "nothing"),
    ],
  },
];

/**
 * Keys of the settings section — any of them at `view` or better opens Settings.
 * `newsletter_settings` lives in the newsletter section but its only screen is Settings > Newsletter.
 */
export const SETTINGS_PERMISSION_KEYS = [
  ...PERMISSION_SECTIONS.find((s) => s.id === "settings")!.permissions.map((p) => p.key),
  "newsletter_settings",
];

export const PERMISSION_DEFS: Record<string, PermissionDef> = Object.fromEntries(
  PERMISSION_SECTIONS.flatMap((s) => s.permissions.map((p) => [p.key, p])),
);

export const ALL_PERMISSION_KEYS: string[] = Object.keys(PERMISSION_DEFS);

/** Role names that the matrix will not let anyone delete. */
export const PROTECTED_ROLE_NAMES = ["Admin", "Project Manager", "Employee"];

export const ADMIN_ROLE_NAME = "Admin";
export const EMPLOYEE_ROLE_NAME = "Employee";

export const isAdminRoleName = (roleName: string | null | undefined): boolean =>
  (roleName || "").trim().toLowerCase() === "admin";

export const isProtectedRoleName = (roleName: string): boolean =>
  PROTECTED_ROLE_NAMES.some((n) => n.toLowerCase() === roleName.trim().toLowerCase());

/** Case-insensitive lookup so a stored `admin` and a registry `Admin` still meet. */
export const findRole = (roles: RolePermission[] | undefined, roleName: string | null | undefined): RolePermission | undefined => {
  const wanted = (roleName || "").trim().toLowerCase();
  if (!wanted) return undefined;
  return (roles || []).find((r) => (r.name || "").trim().toLowerCase() === wanted);
};

const isGranted = (value: unknown): boolean => value === "edit" || value === "view";

const normalizeValue = (value: unknown): PermissionValue | undefined =>
  value === "edit" || value === "view" || value === "nothing" ? value : undefined;

/**
 * Resolve one permission of a stored role record: the stored value if present,
 * else whatever the legacy keys say, else the definition's legacy default.
 * Unknown keys resolve to `nothing`.
 */
export const resolvePermissionValue = (
  permissions: Record<string, unknown> | undefined,
  key: string,
): PermissionValue => {
  const def = PERMISSION_DEFS[key];
  if (!def) return "nothing";
  const stored = normalizeValue(permissions?.[key]);
  if (stored) return stored;
  if (def.legacyKeys && permissions) {
    const present = def.legacyKeys.filter((k) => Object.prototype.hasOwnProperty.call(permissions, k));
    if (present.length > 0) {
      if (def.kind === "toggle") {
        return present.some((k) => isGranted(permissions[k])) ? "edit" : "nothing";
      }
      const editKeys = def.legacyEdit || [];
      if (present.some((k) => editKeys.includes(k) && isGranted(permissions[k]))) return "edit";
      if (present.some((k) => isGranted(permissions[k]))) return "view";
      return "nothing";
    }
  }
  return def.legacyDefault;
};

/** Every defined key, resolved. `undefined` role → everything `nothing`. */
export const resolveRolePermissions = (role: RolePermission | undefined): Record<string, PermissionValue> => {
  const out: Record<string, PermissionValue> = {};
  for (const key of ALL_PERMISSION_KEYS) {
    out[key] = role ? resolvePermissionValue(role.permissions as Record<string, unknown>, key) : "nothing";
  }
  return out;
};

/** The full map a role created in the matrix starts with. */
export const newRolePermissions = (): Record<string, PermissionValue> =>
  Object.fromEntries(ALL_PERMISSION_KEYS.map((k) => [k, PERMISSION_DEFS[k].newRoleDefault]));

/** The full map the Admin role always has. */
export const adminRolePermissions = (): Record<string, PermissionValue> =>
  Object.fromEntries(ALL_PERMISSION_KEYS.map((k) => [k, "edit"]));

/** The safe default map for the native Employee role. */
export const employeeRolePermissions = (): Record<string, PermissionValue> => ({
  dashboard: "nothing",
  "dashboard.custom": "nothing",
  tasks: "edit",
  "tasks.delete": "nothing",
  "tasks.view_all": "nothing",
  "tasks.weekly_plan": "view",
  leads: "nothing",
  "leads.delete": "nothing",
  clients: "nothing",
  "clients.delete": "nothing",
  projects: "nothing",
  "projects.delete": "nothing",
  "projects.view_all": "nothing",
  invoices: "nothing",
  "invoices.delete": "nothing",
  orders: "nothing",
  "orders.delete": "nothing",
  tickets: "nothing",
  "tickets.delete": "nothing",
  "tickets.view_all": "nothing",
  "tickets.time": "nothing",
  warehouse: "nothing",
  "warehouse.delete": "nothing",
  financial: "nothing",
  "financial.delete": "nothing",
  employees: "nothing",
  "employees.delete": "nothing",
  "employees.salaries": "nothing",
  "employees.vacations": "nothing",
  "employees.files": "nothing",
  "employees.personal": "nothing",
  agency: "nothing",
  "agency.delete": "nothing",
  "agency.personal": "nothing",
  "agency.payments": "nothing",
  meetings: "nothing",
  "meetings.delete": "nothing",
  rooms: "edit",
  "rooms.others": "nothing",
  "rooms.manage": "nothing",
  time_tracking: "edit",
  time_tracking_team: "nothing",
  time_tracking_costs: "nothing",
  time_tracking_salary_report: "nothing",
  time_tracking_parallel: "edit",
  time_tracking_create_projects: "edit",
  whatsapp: "nothing",
  newsletter: "nothing",
  newsletter_send: "nothing",
  newsletter_settings: "nothing",
  devices: "nothing",
  "devices.delete": "nothing",
  files: "nothing",
  "files.delete": "nothing",
  "files.dev_specs": "nothing",
  "files.dev_specs.delete": "nothing",
  email: "nothing",
  unified_entries: "nothing",
  "unified_entries.delete": "nothing",
  automation: "nothing",
  social_media: "nothing",
  overview: "nothing",
  updates: "edit",
  rag_ai: "nothing",
  general_config: "nothing",
  pm_managers: "nothing",
  pipeline_stages: "nothing",
  traffic_sources: "nothing",
  ai_config: "nothing",
  system_reset: "nothing",
  nav_edit: "nothing",
  "self.account": "nothing",
  "self.profile": "view",
  "self.payroll": "edit",
  "self.vacations": "edit",
  "self.files": "edit",
  "self.hours": "edit",
});

/**
 * Write one value into a role and return the role with every key materialised
 * (legacy keys dropped), so a record touched in the new matrix is never half
 * old, half new.
 */
export const withPermission = (role: RolePermission, key: string, value: PermissionValue): RolePermission => ({
  ...role,
  permissions: { ...resolveRolePermissions(role), [key]: value },
});

/** True when every permission of the section is at its maximum (`edit` / on). */
/**
 * The sections as the role matrix shows them. While the Performance Dashboard holds the first menu
 * slot as "Overview" (utils/dashboardSection.ts), the `dashboard` key guards only the hidden widget
 * board, so its row is left out. The Overview section (`overview`, which opens that slot) moves to
 * the top, and the rest of the old Dashboard section becomes "Custom dashboards". Each role keeps
 * its stored `dashboard` value untouched for a revert.
 */
export const ROLE_MATRIX_SECTIONS: PermissionSection[] = LEGACY_WIDGET_DASHBOARD
  ? PERMISSION_SECTIONS
  : [
      ...PERMISSION_SECTIONS.filter((section) => section.id === "overview"),
      ...PERMISSION_SECTIONS.filter((section) => section.id !== "overview").map((section) =>
        section.id === "dashboard"
          ? { ...section, permissions: section.permissions.filter((p) => p.key !== "dashboard") }
          : section,
      ),
    ];

const ROLE_MATRIX_PERM_TEXT: Record<string, string> = LEGACY_WIDGET_DASHBOARD
  ? {}
  : { overview: "overview_statistics", "dashboard.custom": "custom_widget_dashboards" };
const ROLE_MATRIX_SECTION_TEXT: Record<string, string> = LEGACY_WIDGET_DASHBOARD
  ? {}
  : { overview: "overview_statistics", dashboard: "custom_dashboards" };

/** Translation key stem of a matrix row (`settings.rbac.perm.<stem>.label` / `.desc`). */
export const roleMatrixTextKey = (key: string): string => ROLE_MATRIX_PERM_TEXT[key] ?? key;

/** Translation key stem of a matrix section heading (`settings.rbac.section.<stem>`). */
export const roleMatrixSectionTextKey = (id: string): string => ROLE_MATRIX_SECTION_TEXT[id] ?? id;

export const isSectionFullyGranted = (resolved: Record<string, PermissionValue>, section: PermissionSection): boolean =>
  section.permissions.every((p) => resolved[p.key] === "edit");

/** True when every permission of the section is off. */
export const isSectionFullyDenied = (resolved: Record<string, PermissionValue>, section: PermissionSection): boolean =>
  section.permissions.every((p) => resolved[p.key] === "nothing");

/** The role with a whole section switched on (everything `edit`) or off. */
export const withSectionGranted = (role: RolePermission, section: PermissionSection, granted: boolean): RolePermission => {
  const next = resolveRolePermissions(role);
  for (const p of section.permissions) next[p.key] = granted ? "edit" : "nothing";
  return { ...role, permissions: next };
};

/** Read/edit/delete answers for one content module. */
export interface ModuleAccess {
  view: boolean;
  edit: boolean;
  delete: boolean;
}

export const FULL_MODULE_ACCESS: ModuleAccess = { view: true, edit: true, delete: true };
export const NO_MODULE_ACCESS: ModuleAccess = { view: false, edit: false, delete: false };

export interface AccessResolver {
  isAdmin: boolean;
  /** Whether the user's role exists in the registry at all (admins always do). */
  hasKnownRole: boolean;
  /** Resolved value of a key (`edit` for every key when admin). */
  value: (key: string) => PermissionValue;
  /** Toggle on, or access at `view` or better — with `requires` honoured. */
  can: (key: string) => boolean;
  /** Access at `edit` (or toggle on with its requirement met). */
  canEdit: (key: string) => boolean;
  /** view/edit/delete for a module whose access key is `moduleKey`. */
  module: (moduleKey: string) => ModuleAccess;
  /** Any settings category open at `view` or better. */
  hasSettingsAccess: boolean;
  /** Any self-service (own employment data) key open at `view` or better. */
  hasSelfServiceAccess: boolean;
  /** Whether the sidebar / router may open a route id (see `sectionForRoute`). */
  canOpenRoute: (routeId: string) => boolean;
}

/** Keys of the self-service section — any of them granted opens the My employment tab of People. */
export const SELF_SERVICE_PERMISSION_KEYS = [
  "self.profile",
  "self.payroll",
  "self.vacations",
  "self.files",
  "self.hours",
];

/**
 * Map a route id (`activeTab` base, before any `/sub` path) to the permission
 * key that guards it. `null` means the route is open to everyone logged in
 * (personal settings). Unknown routes are treated as the tasks board, which is
 * what the router renders for them.
 */
export const permissionKeyForRoute = (routeId: string): string | null => {
  const base = routeId.split("/")[0].split("?")[0];
  if (base === "personal-settings") return null;
  if (base === "settings") return "settings";
  // People (employees) is one section: the directory / payroll tabs need the employees module,
  // the My employment tab needs a self.* key. Either opens the section; `my-employment` is the
  // old address of that tab.
  if (base === "employees" || base === "my-employment") return "people";
  if (base === "agency") return "agency";
  if (base === "time-tracking") return "time_tracking";
  if (base === "whatsapp") return "whatsapp";
  if (base === "newsletter") return "newsletter";
  if (base === "rooms") return "rooms";
  if (base === "devices") return "devices";
  // SAI rehearses sales conversations against the lead / client base. It has no permission key of
  // its own; it follows leads so a role with no sales access (Employee) is not offered it.
  if (base === "sai") return "leads";
  if (base.startsWith("user-")) return "pm_managers";
  if (base.startsWith("dash_")) return "dashboard.custom";
  // The Dashboard section shows the Performance Dashboard, so it keeps that screen's permission.
  if (base === "dashboard" && !LEGACY_WIDGET_DASHBOARD) return "overview";
  if (base.startsWith("ue_")) return "unified_entries";
  if (base.startsWith("lead-")) return "leads";
  if (base.startsWith("client-")) return "clients";
  if (base.startsWith("project-")) return "projects";
  if (base.startsWith("ticket-")) return "tickets";
  if (base.startsWith("task-") || base === "" || base === "tasks") return "tasks";
  if (PERMISSION_DEFS[base]) return base;
  return "tasks";
};

const requirementMet = (def: PermissionDef, value: (key: string) => PermissionValue): boolean => {
  if (!def.requires) return true;
  const v = value(def.requires.key);
  return def.requires.level === "edit" ? v === "edit" : v === "edit" || v === "view";
};

export const buildAccess = (user: UserProfile | null | undefined, roles: RolePermission[] | undefined): AccessResolver => {
  const isAdmin = Boolean(user && isAdminRoleName(user.role));
  const role = user ? findRole(roles, user.role) : undefined;
  const resolved = isAdmin ? adminRolePermissions() : resolveRolePermissions(role);
  const value = (key: string): PermissionValue => (isAdmin ? "edit" : resolved[key] || "nothing");

  const can = (key: string): boolean => {
    if (isAdmin) return true;
    const def = PERMISSION_DEFS[key];
    if (!def) return false;
    const v = value(key);
    if (v === "nothing") return false;
    return requirementMet(def, value);
  };

  const canEdit = (key: string): boolean => {
    if (isAdmin) return true;
    const def = PERMISSION_DEFS[key];
    if (!def) return false;
    if (value(key) !== "edit") return false;
    return requirementMet(def, value);
  };

  const module = (moduleKey: string): ModuleAccess => {
    if (isAdmin) return FULL_MODULE_ACCESS;
    const view = can(moduleKey);
    const edit = canEdit(moduleKey);
    const deleteKey = `${moduleKey}.delete`;
    const del = edit && (PERMISSION_DEFS[deleteKey] ? can(deleteKey) : true);
    return { view, edit, delete: del };
  };

  const hasSettingsAccess = isAdmin || SETTINGS_PERMISSION_KEYS.some((k) => can(k));
  const hasSelfServiceAccess = isAdmin || SELF_SERVICE_PERMISSION_KEYS.some((k) => can(k));

  const canOpenRoute = (routeId: string): boolean => {
    if (isAdmin) return true;
    const key = permissionKeyForRoute(routeId);
    if (key === null) return true;
    if (key === "settings") return hasSettingsAccess;
    if (key === "people") return can("employees") || hasSelfServiceAccess;
    return can(key);
  };

  return {
    isAdmin,
    hasKnownRole: isAdmin || Boolean(role),
    value,
    can,
    canEdit,
    module,
    hasSettingsAccess,
    hasSelfServiceAccess,
    canOpenRoute,
  };
};

/** The first route the user may open, for a landing page or a denied redirect. */
export const firstAllowedRoute = (accessResolver: AccessResolver): string | null => {
  const candidates = ["dashboard", "tasks", "leads", "clients", "projects", "tickets", "invoices", "orders", "warehouse", "financial", "employees", "meetings", "rooms", "files", "email", "automation", "overview", "updates", "settings", "personal-settings"];
  return candidates.find((r) => accessResolver.canOpenRoute(r)) ?? null;
};
