/**
 * Deterministic high-volume CRM dataset generator for Playwright + CDP
 * framerate profiling. Never touches any real database or user data.
 *
 * Tiers match the /grill-me decisions:
 *   - control  (~500 rows)
 *   - target   (~2,000 rows, 15-30 timeline events/record + 5 mega-leads)
 *   - headroom (~5,000 rows)
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * DAY_MS);
  const tz = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - tz).toISOString().split("T")[0];
}

function isoStamp(offsetDays = 0, hour = 9, minute = 30) {
  return `${isoDate(offsetDays)} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export const TIER_CONFIGS = {
  control: {
    leads: 500,
    clientRatio: 0.35,
    timelineMin: 6,
    timelineMax: 12,
    megaLeads: 1,
    megaTimeline: 60,
    projects: 200,
    tasks: 500,
    financialRecords: 500,
    invoicesOffers: 300,
    tickets: 300,
    timeEntries: 500,
    warehouseItems: 300,
  },
  target: {
    leads: 2000,
    clientRatio: 0.4,
    timelineMin: 15,
    timelineMax: 30,
    megaLeads: 5,
    megaTimeline: 200,
    projects: 1000,
    tasks: 2500,
    financialRecords: 2500,
    invoicesOffers: 1500,
    tickets: 1500,
    timeEntries: 2500,
    warehouseItems: 1500,
  },
  headroom: {
    leads: 5000,
    clientRatio: 0.4,
    timelineMin: 10,
    timelineMax: 20,
    megaLeads: 5,
    megaTimeline: 250,
    projects: 2000,
    tasks: 5000,
    financialRecords: 5000,
    invoicesOffers: 2500,
    tickets: 3000,
    timeEntries: 5000,
    warehouseItems: 3000,
  },
};

const LEAD_STATES = ["new", "contacted", "offer sent", "accepted", "rejected"];
const LEAD_SOURCES = ["showroom", "facebook", "instagram", "website"];
const LEAD_CATEGORIES = ["Products", "Services"];
const TASK_STATES = ["New", "In progress", "Blocked", "Done"];
const TASK_PRIORITIES = ["low", "medium", "high", "urgent"];
const PROJECT_STATUSES = ["active", "on_hold", "done", "waiting"];
const TICKET_STATUSES = ["open", "in_progress", "waiting", "resolved", "closed"];
const TICKET_PRIORITIES = ["low", "medium", "high", "critical"];
const CITIES = ["Bratislava", "Košice", "Žilina", "Nitra", "Trnava", "Prešov", "Banská Bystrica", "Trenčín"];
const NAMES_A = ["Studio", "Apex", "Nova", "Solar", "Delta", "Vega", "Kováč", "Novák", "Orion", "Tatra"];
const NAMES_B = ["Stavby", "Media", "Design", "Tech", "Group", "Systems", "Reality", "Trade", "Build", "Labs"];

const PERF_USERS = [
  {
    id: "user-erik",
    name: "Erik",
    email: "erik@crm.test",
    role: "Admin",
    color: "#4f46e5",
    password: "password",
    activityLog: [{ id: "act-1", action: "Login", timestamp: isoStamp(0, 8, 0), type: "login", details: "Perf session" }],
    metadata_json: JSON.stringify({
      leadTableViews: {},
      leadFilters: {},
      emailSettings: { isValidated: true },
      preferences: {
        themeMode: "light",
        theme: "basic",
        moduleWizardCompletedAt: "2026-01-01T00:00:00.000Z",
      },
    }),
  },
  { id: "user-maria", name: "Mária", email: "maria@crm.test", role: "Manager", color: "#0ea5e9", activityLog: [], metadata_json: "{}" },
  { id: "user-peter", name: "Peter", email: "peter@crm.test", role: "Manager", color: "#10b981", activityLog: [], metadata_json: "{}" },
  { id: "user-anna", name: "Anna", email: "anna@crm.test", role: "Manager", color: "#f59e0b", activityLog: [], metadata_json: "{}" },
];

const ROLES = [
  {
    name: "Admin",
    permissions: {
      general_config: "edit",
      pm_managers: "edit",
      pipeline_stages: "edit",
      traffic_sources: "edit",
      system_reset: "edit",
      time_tracking: "edit",
      time_tracking_team: "edit",
      time_tracking_costs: "edit",
      leads: "edit",
      clients: "edit",
      projects: "edit",
      tasks: "edit",
      tickets: "edit",
      financial: "edit",
      invoices: "edit",
      warehouse: "edit",
      employees: "edit",
      devices: "edit",
    },
  },
  {
    name: "Manager",
    permissions: {
      general_config: "view",
      pm_managers: "view",
      pipeline_stages: "view",
      traffic_sources: "view",
      system_reset: "nothing",
    },
  },
];

export function buildHighVolumeDataset(tierName = "target") {
  const cfg = TIER_CONFIGS[tierName] ?? TIER_CONFIGS.target;
  const rng = mulberry32(tierName === "control" ? 101 : tierName === "headroom" ? 303 : 202);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const intBetween = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

  const ownerNames = PERF_USERS.map((u) => u.name);

  // Leads & Clients + deep timelines
  const leads = [];
  for (let i = 0; i < cfg.leads; i++) {
    const id = `lead-${i + 1}`;
    const isClient = i < Math.floor(cfg.leads * cfg.clientRatio);
    const isMega = i < cfg.megaLeads;
    const tlCount = isMega ? cfg.megaTimeline : intBetween(cfg.timelineMin, cfg.timelineMax);
    const timeline = [];
    for (let t = 0; t < tlCount; t++) {
      timeline.push({
        id: `ev-${i + 1}-${t + 1}`,
        type: t % 5 === 0 ? "offer" : t % 3 === 0 ? "appointment" : "note",
        timestamp: isoStamp(-intBetween(0, 180), intBetween(8, 18), intBetween(0, 59)),
        title: `Event ${t + 1} for ${id}`,
        content: `Follow-up note #${t + 1} regarding project scope, quotation details and delivery timeline.`,
        author: pick(ownerNames),
        ...(t % 5 === 0 ? { amount: intBetween(500, 15000) } : {}),
      });
    }
    const status = isClient ? "accepted" : pick(LEAD_STATES);
    leads.push({
      id,
      name: `${pick(NAMES_A)} ${pick(NAMES_B)} #${i + 1}`,
      city: pick(CITIES),
      clientType: rng() > 0.3 ? "business" : "person",
      isClient,
      status,
      source: pick(LEAD_SOURCES),
      owner: pick(ownerNames),
      value: intBetween(800, 45000),
      createdAt: isoStamp(-intBetween(1, 365), intBetween(8, 17), intBetween(0, 59)),
      rating: intBetween(1, 5),
      phone: `+421 900 ${String(i % 999).padStart(3, "0")} ${String((i * 7) % 999).padStart(3, "0")}`,
      email: `contact${i + 1}@example.test`,
      address: { street: `Main ${i + 1}`, city: pick(CITIES), postalCode: "81101", country: "Slovakia" },
      categories: [pick(LEAD_CATEGORIES)],
      interestNote: `Lead summary note #${i + 1} for studio campaign performance evaluation.`,
      timeline,
    });
  }

  const projectTypes = [
    {
      id: "ptype-roof",
      name: "Roof Renovation",
      description: "Full roof renovation project.",
      icon: "Home",
      color: "#4f46e5",
      hasTimeline: true,
      hasGantt: true,
      hasDeadline: true,
      hasInvoiceDate: true,
      deadlineWarningDays: 7,
      hasFiles: true,
      fileFields: [{ id: "file_contract", name: "Contract", required: false }],
      attributes: [
        { id: "attr-area", name: "Area (m²)", type: "number", required: true },
        { id: "attr-budget", name: "Budget", type: "money", required: false },
      ],
      timelineEventTypes: [{ id: "pet-visit", name: "Site visit", color: "#0ea5e9", icon: "Eye", attributes: [] }],
    },
    {
      id: "ptype-studio",
      name: "Studio Build",
      description: "Commercial studio fit-out.",
      icon: "Layers",
      color: "#0ea5e9",
      hasTimeline: true,
      hasGantt: true,
      hasDeadline: true,
      deadlineWarningDays: 5,
      attributes: [{ id: "attr-count", name: "Rooms", type: "number", required: false }],
      timelineEventTypes: [],
    },
  ];

  // Projects
  const projects = [];
  for (let i = 0; i < cfg.projects; i++) {
    const lead = leads[i % leads.length];
    const pType = projectTypes[i % projectTypes.length];
    projects.push({
      id: `project-${i + 1}`,
      projectTypeId: pType.id,
      name: `${pType.id === "ptype-studio" ? "Studio" : "Project"} #${i + 1} — ${lead.city}`,
      leadId: lead.id,
      clientId: lead.isClient ? lead.id : null,
      status: pick(PROJECT_STATUSES),
      rating: intBetween(1, 5),
      completionDeadline: isoDate(intBetween(-30, 120)),
      invoiceDate: isoDate(intBetween(-15, 90)),
      managers: [pick(ownerNames)],
      employees: [pick(ownerNames)],
      data: {
        "attr-area": intBetween(40, 600),
        "attr-budget": { amount: intBetween(2500, 80000), currency: "EUR" },
        "attr-count": intBetween(1, 15),
      },
      timeline: [
        {
          id: `pev-${i + 1}`,
          type: "event",
          eventType: "pet-visit",
          timestamp: isoStamp(-intBetween(1, 60), 10, 0),
          title: `Update #${i + 1}`,
          content: "Progress recorded.",
          data: {},
        },
      ],
      gantt: [],
    });
  }

  // Tasks
  const tasks = [];
  for (let i = 0; i < cfg.tasks; i++) {
    const proj = projects[i % projects.length];
    const status = pick(TASK_STATES);
    tasks.push({
      id: `task-${i + 1}`,
      title: `Task #${i + 1} — ${i % 5 === 0 ? "Studio review" : "Follow-up item"}`,
      description: `Execution details for task #${i + 1} tied to ${proj.name}.`,
      status,
      priority: pick(TASK_PRIORITIES),
      startDate: isoDate(-intBetween(0, 20)),
      deadline: isoDate(intBetween(-10, 45)),
      deadlineTime: "16:00",
      owner: pick(ownerNames),
      createdBy: pick(ownerNames),
      assignedUsers: [pick(ownerNames)],
      relatedProjectId: proj.id,
      relatedLeadId: proj.leadId,
      ...(status === "Done" ? { completedBy: "Erik", completedAt: isoStamp(-1, 15, 0) } : {}),
    });
  }

  // Financial Categories & Records
  const financialCategories = [
    { id: "fc-income", type: "income", name: "Revenue", level: 1, color: "#16a34a", icon: "TrendingUp", createdAt: isoStamp(-180) },
    { id: "fc-expense", type: "expense", name: "Operations", level: 1, color: "#dc2626", icon: "Package", createdAt: isoStamp(-180) },
  ];
  const financialRecords = [];
  for (let i = 0; i < cfg.financialRecords; i++) {
    const isIncome = i % 2 === 0;
    const proj = projects[i % projects.length];
    const amount = intBetween(200, 12000);
    const paid = rng() > 0.3;
    financialRecords.push({
      id: `fr-${i + 1}`,
      type: isIncome ? "income" : "expense",
      subtype: isIncome ? "invoice" : "expense",
      title: `${isIncome ? "Invoice" : "Expense"} #${i + 1} — ${proj.name}`,
      description: "Automated benchmark financial movement",
      categoryId: isIncome ? "fc-income" : "fc-expense",
      categoryPath: isIncome ? "Revenue" : "Operations",
      amountPlanned: amount,
      amountReal: paid ? amount : 0,
      currency: "EUR",
      status: paid ? "paid" : "planned",
      issueDate: isoDate(-intBetween(0, 300)),
      dueDate: isoDate(intBetween(-45, 90)),
      paidDate: paid ? isoDate(-intBetween(0, 180)) : null,
      paymentMethod: "bank_transfer",
      isRecurring: false,
      projectId: proj.id,
      clientId: proj.clientId,
      invoiceNumber: `FA-2026-${String(i + 1).padStart(5, "0")}`,
      taxRate: 20,
      createdBy: "Erik",
    });
  }

  // Invoices & Offers
  const invoicesOffers = [];
  for (let i = 0; i < cfg.invoicesOffers; i++) {
    const lead = leads[i % leads.length];
    const isInvoice = i % 2 === 0;
    const total = intBetween(500, 20000);
    invoicesOffers.push({
      id: `inv-${i + 1}`,
      documentNumber: `${isInvoice ? "FA" : "CP"}-2026-${String(i + 1).padStart(5, "0")}`,
      type: isInvoice ? "invoice" : "offer",
      mode: "standard",
      leadId: lead.id,
      clientId: lead.isClient ? lead.id : null,
      clientName: lead.name,
      clientCity: lead.city,
      title: `${isInvoice ? "Invoice" : "Offer"} #${i + 1}`,
      subject: `${isInvoice ? "Studio service invoice" : "Price offer"} #${i + 1}`,
      totalPrice: total,
      currency: "EUR",
      status: pick(["draft", "sent", "paid", "overdue", "accepted"]),
      issuedAt: isoDate(-intBetween(0, 240)),
      dueDate: isoDate(intBetween(-30, 60)),
      items: [{ id: `ii-${i + 1}`, title: "Service line", quantity: 1, unitPrice: total, taxRate: 20 }],
    });
  }

  // Tickets
  const tickets = [];
  for (let i = 0; i < cfg.tickets; i++) {
    const proj = projects[i % projects.length];
    tickets.push({
      id: `tk-${i + 1}`,
      ticketNumber: `TK-${String(i + 1).padStart(5, "0")}`,
      subject: `Support request #${i + 1} (${i % 4 === 0 ? "Studio" : "Portal"})`,
      title: `Support request #${i + 1}`,
      description: "Customer ticket description for performance benchmark.",
      status: pick(TICKET_STATUSES),
      priority: pick(TICKET_PRIORITIES),
      type: "support",
      channel: "email",
      projectId: proj.id,
      leadId: proj.leadId,
      clientId: proj.clientId,
      reporterName: `Reporter ${i + 1}`,
      reporterEmail: `rep${i + 1}@example.test`,
      assignedUser: pick(ownerNames),
      assignedUsers: [pick(ownerNames)],
      tags: ["perf"],
      createdAt: isoStamp(-intBetween(0, 120), 10, 0),
      updatedAt: isoStamp(-intBetween(0, 30), 14, 0),
    });
  }

  // Warehouse
  const warehouses = [
    { id: "wh-main", name: "Main Warehouse", code: "MW", address: "Bratislava", managerUserId: "user-erik", isDefault: true, createdAt: isoStamp(-180) },
  ];
  const suppliers = [
    { id: "sup-1", name: "Default Supplier s.r.o.", city: "Trnava", country: "Slovakia", paymentDueDays: 30, contacts: [], createdAt: isoStamp(-180) },
  ];
  const warehouseItems = [];
  const warehouseStock = [];
  for (let i = 0; i < cfg.warehouseItems; i++) {
    const itemId = `item-${i + 1}`;
    warehouseItems.push({
      id: itemId,
      sku: `SKU-${String(i + 1).padStart(5, "0")}`,
      name: `${i % 6 === 0 ? "Studio Panel" : "Material Item"} #${i + 1}`,
      category: i % 2 === 0 ? "Panels" : "Hardware",
      categories: [i % 2 === 0 ? "Panels" : "Hardware"],
      unit: "pcs",
      minStock: 10,
      optimalStock: 100,
      defaultLocation: `A-${(i % 40) + 1}`,
      hasExpiration: false,
      defaultSellPrice: intBetween(10, 800),
      avgPurchasePrice: intBetween(5, 500),
      lastPurchasePrice: intBetween(5, 500),
      createdAt: isoStamp(-120),
    });
    warehouseStock.push({
      warehouseId: "wh-main",
      itemId,
      quantity: intBetween(0, 250),
      reservedQuantity: intBetween(0, 15),
      location: `A-${(i % 40) + 1}`,
    });
  }

  // Time Entries (served by /api/time_entries.php mock)
  const timeEntries = [];
  for (let i = 0; i < cfg.timeEntries; i++) {
    const proj = projects[i % projects.length];
    const task = tasks[i % tasks.length];
    const d = isoDate(-intBetween(0, 90));
    timeEntries.push({
      id: `te-${i + 1}`,
      userId: PERF_USERS[i % PERF_USERS.length].id,
      recordedByUserId: "user-erik",
      employeeId: null,
      projectId: proj.id,
      projectName: proj.name,
      taskId: task.id,
      ticketId: null,
      title: task.title,
      titleSource: "task",
      titleDeleted: false,
      description: null,
      legacyNote: null,
      note: "Logged benchmark work",
      entryDate: d,
      startAt: `${d}T09:00:00.000Z`,
      endAt: `${d}T10:30:00.000Z`,
      durationSec: 5400,
      workedMs: 5400000,
      running: false,
      state: "stopped",
      billable: true,
      source: "timer",
      tags: [],
      createdAt: `${d} 09:00:00`,
    });
  }

  const clientCategories = [
    { id: "cc-1", name: "Enterprise", level: 1, sortOrder: 0, color: "#0ea5e9", icon: "Layers", createdAt: isoStamp(-180) },
  ];

  const syncPayload = {
    installed: true,
    authenticated: true,
    dataVersion: 1,
    syncProtocol: 1,
    serverTime: new Date().toISOString(),
    leads,
    tasks,
    recurringTasks: [],
    users: PERF_USERS,
    roles: ROLES,
    meetingNotes: [],
    unifiedEntries: [],
    unifiedEntriesData: {},
    customDashboards: [],
    projectTypes,
    projects,
    warehouses,
    suppliers,
    warehouseItems,
    warehouseStock,
    warehouseBatches: [],
    warehouseMovements: [],
    financialCategories,
    clientCategories,
    clientContacts: [],
    offerCategories: [],
    financialRecords,
    invoicesOffers,
    tickets,
    orders: [],
    employees: [],
    employeeSalaries: [],
    employeeVacations: [],
    supportContracts: [],
    aiCustomTemplates: [],
    settings: {
      systemName: "Perf Audit",
      systemLanguage: "en",
      systemCurrency: "EUR",
      leadStates: LEAD_STATES,
      leadSources: LEAD_SOURCES,
      leadCategories: LEAD_CATEGORIES,
      leadStateColors: { new: "#3b82f6", contacted: "#0ea5e9", "offer sent": "#f59e0b", accepted: "#16a34a", rejected: "#ef4444" },
      leadSourceColors: { showroom: "#8b5cf6", facebook: "#1d4ed8", instagram: "#db2777", website: "#0d9488" },
      leadCategoryColors: { Products: "#6366f1", Services: "#14b8a6" },
      leadStageGroups: {},
      leadStateParents: {},
      leadStateFollowUp: { contacted: true },
      leadStateSla: { "offer sent": 5 },
      taskStates: TASK_STATES,
      taskStateColors: { New: "#3b82f6", "In progress": "#f59e0b", Blocked: "#ef4444", Done: "#10b981" },
      integrationsConfig: { emailProvider: "smtp", smtpHost: "smtp.crm.test", smtpPort: "465", smtpSecure: "ssl" },
    },
  };

  return {
    tier: tierName,
    counts: {
      leads: leads.length,
      clients: leads.filter((l) => l.isClient).length,
      projects: projects.length,
      tasks: tasks.length,
      financialRecords: financialRecords.length,
      invoicesOffers: invoicesOffers.length,
      tickets: tickets.length,
      warehouseItems: warehouseItems.length,
      timeEntries: timeEntries.length,
    },
    signedInUser: PERF_USERS[0],
    syncPayload,
    timeEntries,
  };
}

export function buildRunningTimerEntry() {
  const startedAt = new Date(Date.now() - 12 * 60 * 1000).toISOString();
  return {
    id: "te-running-1",
    userId: "user-erik",
    recordedByUserId: "user-erik",
    employeeId: null,
    projectId: "project-1",
    projectName: "Project #1",
    taskId: "task-1",
    ticketId: null,
    title: "Task #1 — Studio review",
    titleSource: "task",
    titleDeleted: false,
    description: null,
    legacyNote: null,
    note: null,
    entryDate: isoDate(0),
    startAt: startedAt,
    endAt: null,
    durationSec: null,
    workedMs: null,
    running: true,
    state: "ongoing",
    billable: true,
    source: "timer",
    tags: [],
    createdAt: isoStamp(0, 9, 0),
  };
}
