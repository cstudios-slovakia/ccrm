import { expect, test } from "@playwright/test";
import { gotoView, startSession } from "./helpers/appDriver";
import { buildSyncPayload } from "./helpers/fixture";

test.describe("Advanced Tasks & Developer Specifications", () => {
  test("Admin: Documents -> Developer Specifications create/version/diff lifecycle", async ({ page }) => {
    const specs: any[] = [];
    const versionsBySpec: Record<string, any[]> = {};

    const consoleErrors = await startSession(page);
    await page.route("**/api/dev_specs.php*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "GET") {
        const action = url.searchParams.get("action") || "list";
        if (action === "list") {
          return route.fulfill({ json: { ok: true, items: specs, total: specs.length } });
        }
        if (action === "get") {
          const id = url.searchParams.get("id") || "";
          const found = specs.find((s) => s.id === id);
          return route.fulfill({ status: found ? 200 : 404, json: found ? { ok: true, spec: found } : { ok: false, error: "Not found" } });
        }
        if (action === "versions") {
          const id = url.searchParams.get("id") || "";
          return route.fulfill({ json: { ok: true, versions: versionsBySpec[id] || [] } });
        }
        return route.fulfill({ json: { ok: true, items: [] } });
      }

      const body = req.postDataJSON() || {};
      if (body.action === "create") {
        const id = "spec-e2e-1";
        const spec = {
          id,
          code: "SPEC-2026-0001",
          title: body.title,
          content: body.content || "",
          status: body.status || "active",
          current_version: 1,
          updated_at: "2026-12-30 22:00",
          attachments: [],
          links: [],
          link_counts: { projects: 0, tickets: 0, tasks: 0, total: 0 },
        };
        specs.push(spec);
        versionsBySpec[id] = [
          { id: "v1", spec_id: id, version: 1, title: spec.title, content: spec.content, change_note: "Initial draft", changed_by: "Erik", created_at: "2026-12-30 22:00" },
        ];
        return route.fulfill({ status: 201, json: { ok: true, spec } });
      }
      if (body.action === "update") {
        const spec = specs.find((s) => s.id === body.id);
        spec.title = body.title ?? spec.title;
        spec.content = body.content ?? spec.content;
        spec.current_version += 1;
        versionsBySpec[spec.id].unshift({
          id: `v${spec.current_version}`,
          spec_id: spec.id,
          version: spec.current_version,
          title: spec.title,
          content: spec.content,
          change_note: body.change_note || null,
          changed_by: "Erik",
          created_at: "2026-12-30 22:05",
        });
        return route.fulfill({ json: { ok: true, spec } });
      }
      return route.fulfill({ json: { ok: true } });
    });

    await gotoView(page, "files/specs");
    await expect(page.getByTestId("files-specs-tab")).toBeVisible();
    await expect(page.getByTestId("dev-specs-view")).toBeVisible();

    await page.getByTestId("new-dev-spec-button").click();
    await page.getByPlaceholder(/Payment gateway|Integrácia platobnej|Fizetési átjáró/i).fill("API Webhook Spec");
    await page.getByRole("button", { name: /^(Save|Uložiť|Mentés)$/i }).click();

    await expect(page.getByText("SPEC-2026-0001", { exact: true })).toBeVisible();
    await expect(page.getByText("v1", { exact: true })).toBeVisible();

    await page.getByPlaceholder(/What changed|Čo sa v tejto verzii|Mi változott/i).fill("Added retry policy");
    await page.locator("textarea").fill("## Goal\nRetry webhooks 3 times with backoff.");
    await page.getByRole("button", { name: /^(Save|Uložiť|Mentés)$/i }).click();

    await expect(page.getByText("v2", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Version history|História verzií|Verzióelőzmények/i }).click();
    await expect(page.getByText("v1 → v2")).toBeVisible();
    await expect(page.getByText("Added retry policy")).toBeVisible();

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("New task popup -> Advanced task handoff preserves draft and builds flow", async ({ page }) => {
    let savedPayload: any = null;
    const consoleErrors = await startSession(page);
    await page.route("**/api/dev_specs.php*", (route) =>
      route.fulfill({ json: { ok: true, items: [], total: 0 } }),
    );
    await page.route("**/api/advanced_tasks.php*", async (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "save_advanced") {
        savedPayload = body;
        return route.fulfill({
          json: {
            ok: true,
            saved_task_id: "task-adv-1",
            id_map: {},
            spawned_tasks: [],
            root: { ...body.root, id: "task-adv-1", dev_specs: [] },
            ancestors: [],
            subtasks: (body.subtasks || []).map((s: any, idx: number) => ({ ...s, id: `task-sub-${idx + 1}`, dev_specs: [] })),
            prerequisites: (body.prerequisites || []).map((p: any, idx: number) => ({ ...p, id: p.id?.startsWith("tmp-") ? `task-pre-${idx + 1}` : p.id, dev_specs: [] })),
            dependents: [],
            queued_followups: body.queued_followups || [],
            dev_specs: [],
          },
        });
      }
      return route.fulfill({ json: { ok: true, meta: {} } });
    });

    await gotoView(page, "tasks");
    await page.goto("/?qa=adv#tasks/advanced/new", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("advanced-task-view")).toBeVisible();

    // 1. Center Root task card matches basic task creation form
    await page.getByTestId("flow-root-card").locator("textarea").first().fill("Launch Billing Engine");
    const rootEditor = page.getByTestId("root-description-editor").locator("[contenteditable='true']").first();
    await rootEditor.click();
    await rootEditor.fill("Main billing rollout");

    // 2. Recursive subtasks: add L1 -> L2 -> L3 -> L4, confirm L4 has NO add-subtask button (max level 4)
    await page.getByTestId("add-root-subtask-button").click();
    const l1Card = page.locator("[data-testid^='flow-subtask-']").nth(0);
    const l1Id = ((await l1Card.getAttribute("data-testid")) || "").replace("flow-subtask-", "");
    await l1Card.locator("textarea").first().fill("Implement invoices");
    await page.getByTestId(`add-subtask-button-${l1Id}`).click();
    const l2Card = page.locator("[data-testid^='flow-subtask-']").nth(1);
    const l2Id = ((await l2Card.getAttribute("data-testid")) || "").replace("flow-subtask-", "");
    await l2Card.locator("textarea").first().fill("Invoice PDF layout");
    await page.getByTestId(`add-subtask-button-${l2Id}`).click();
    const l3Card = page.locator("[data-testid^='flow-subtask-']").nth(2);
    const l3Id = ((await l3Card.getAttribute("data-testid")) || "").replace("flow-subtask-", "");
    await l3Card.locator("textarea").first().fill("PDF header template");
    await page.getByTestId(`add-subtask-button-${l3Id}`).click();
    const l4Card = page.locator("[data-testid^='flow-subtask-']").nth(3);
    const l4Id = ((await l4Card.getAttribute("data-testid")) || "").replace("flow-subtask-", "");
    await l4Card.locator("textarea").first().fill("Logo SVG embed");
    await expect(page.getByTestId(`add-subtask-button-${l4Id}`)).toHaveCount(0);

    // 3. Left column: create prerequisite on spot -> opens slideout -> fill title & description
    await page.getByTestId("create-prerequisite-button").click();
    const slideout = page.getByTestId("task-node-slideout");
    await expect(slideout).toBeVisible();
    await slideout.locator("textarea").first().fill("Stripe webhook setup");
    const preDesc = slideout.getByTestId("slideout-description-editor").locator("[contenteditable='true']").first();
    await preDesc.click();
    await preDesc.fill("Configure signing secret first");
    await slideout.getByRole("button", { name: /^(Done|Hotovo|Kész)$/i }).click();
    await expect(slideout).toBeHidden();
    await expect(page.getByTestId("prerequisites-column").getByText("Stripe webhook setup")).toBeVisible();
    await expect(page.getByTestId("prerequisites-column").getByText(/Configure signing secret first/)).toBeVisible();

    // 4. Right column: add On-Done Chain 1 (Step 1 -> Step 2) and Parallel Chain 2 (Step 1)
    await page.getByTestId("add-followup-button").click();
    await expect(slideout).toBeVisible();
    await slideout.locator("textarea").first().fill("QA & Release");
    const s1Desc = slideout.getByTestId("slideout-description-editor").locator("[contenteditable='true']").first();
    await s1Desc.click();
    await s1Desc.fill("Run full regression suite");
    await page.getByTestId("slideout-next-in-chain-button").click();
    await slideout.locator("textarea").first().fill("Client Sign-Off");
    await slideout.getByRole("button", { name: /^(Done|Hotovo|Kész)$/i }).click();
    await expect(slideout).toBeHidden();

    // Add second parallel chain on Root
    await page.getByTestId("add-parallel-chain-button").click();
    await expect(slideout).toBeVisible();
    await slideout.locator("textarea").first().fill("Update Billing Docs");
    await slideout.getByRole("button", { name: /^(Done|Hotovo|Kész)$/i }).click();
    await expect(slideout).toBeHidden();

    // 5. Add On-Done chain anchored to Subtask L1 (Step 1 -> Step 2)
    await page.getByTestId(`add-subtask-followup-${l1Id}`).click();
    await expect(slideout).toBeVisible();
    await slideout.locator("textarea").first().fill("Invoice Unit Tests");
    await page.getByTestId("slideout-next-in-chain-button").click();
    await slideout.locator("textarea").first().fill("Deploy Invoice Worker");
    await slideout.getByRole("button", { name: /^(Done|Hotovo|Kész)$/i }).click();
    await expect(slideout).toBeHidden();

    await expect(page.getByTestId("on-done-column").getByText("QA & Release")).toBeVisible();
    await expect(page.getByTestId("on-done-column").getByText("Client Sign-Off")).toBeVisible();
    await expect(page.getByTestId("on-done-column").getByText("Update Billing Docs")).toBeVisible();
    await expect(page.getByTestId(`subtask-chains-group-${l1Id}`).getByText("Invoice Unit Tests")).toBeVisible();
    await expect(page.getByTestId(`subtask-chains-group-${l1Id}`).getByText("Deploy Invoice Worker")).toBeVisible();

    await page.getByTestId("save-advanced-task-button").click();
    await expect(page.getByText(/saved|uložené|mentve/i)).toBeVisible();

    expect(savedPayload?.root?.title).toBe("Launch Billing Engine");
    expect(savedPayload?.subtasks?.length).toBe(4);
    expect(savedPayload?.subtasks?.[1]?.parent_task_id).toBe(savedPayload?.subtasks?.[0]?.id);
    expect(savedPayload?.subtasks?.[2]?.parent_task_id).toBe(savedPayload?.subtasks?.[1]?.id);
    expect(savedPayload?.subtasks?.[3]?.parent_task_id).toBe(savedPayload?.subtasks?.[2]?.id);
    expect(savedPayload?.prerequisites?.length).toBe(1);
    expect(savedPayload?.prerequisites?.[0]?.id).toMatch(/^tmp-pre-/);
    expect(savedPayload?.prerequisites?.[0]?.title).toBe("Stripe webhook setup");
    expect(savedPayload?.queued_followups?.length).toBe(3);
    expect(savedPayload?.queued_followups?.[0]?.title).toBe("QA & Release");
    expect(savedPayload?.queued_followups?.[0]?.next_rules_blueprint?.length).toBe(1);
    expect(savedPayload?.queued_followups?.[0]?.next_rules_blueprint?.[0]?.title).toBe("Client Sign-Off");
    expect(savedPayload?.queued_followups?.[1]?.title).toBe("Update Billing Docs");
    expect(savedPayload?.queued_followups?.[2]?.title).toBe("Invoice Unit Tests");
    expect(savedPayload?.queued_followups?.[2]?.trigger_task_id).toBe(savedPayload?.subtasks?.[0]?.id);
    expect(savedPayload?.queued_followups?.[2]?.next_rules_blueprint?.[0]?.title).toBe("Deploy Invoice Worker");

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Hard lock: task detail view locks editing and completion while prerequisite is open", async ({ page }) => {
    const consoleErrors = await startSession(page);
    await page.route("**/api/dev_specs.php*", (route) =>
      route.fulfill({ json: { ok: true, items: [] } }),
    );
    await page.route("**/api/advanced_tasks.php*", (route) =>
      route.fulfill({
        json: {
          ok: true,
          root: { id: "task-1", title: "Zavolať klientke Silvii", description: "", priority: "high", status: "New", deadline: "2026-12-31", assignees: ["Erik"], dev_specs: [] },
          ancestors: [],
          subtasks: [],
          prerequisites: [
            { id: "task-2", title: "Pripraviť cenovú ponuku", description: "", priority: "medium", status: "In progress", deadline: "2026-12-31", assignees: ["Mária"], dev_specs: [] },
          ],
          open_prerequisites: [
            { id: "task-2", title: "Pripraviť cenovú ponuku", status: "In progress" },
          ],
          locked_by_prerequisites: true,
          dependents: [],
          queued_followups: [],
          dev_specs: [],
        },
      }),
    );

    await gotoView(page, "task-task-1");
    await expect(page.getByTestId("task-locked-banner")).toBeVisible();
    await expect(page.getByTestId("task-locked-banner").getByText("Pripraviť cenovú ponuku")).toBeVisible();
    await expect(page.getByTestId("task-detail-complete-btn")).toBeDisabled();
    await expect(page.getByTestId("task-detail-save-btn")).toBeDisabled();

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Employee: Specs tab hidden, assigned task shows Spec updated badge and reader clears it", async ({ page }) => {
    let seenVersion = 1;
    const consoleErrors = await startSession(page, {
      user: { id: "user-2", name: "Mária", email: "maria@crm.com", role: "Employee", color: "#6366f1", activityLog: [], metadata_json: "{}" },
      roles: [{ name: "Employee", permissions: { tasks: "edit", "tasks.view_all": "nothing", files: "nothing", "files.dev_specs": "nothing", "files.dev_specs.delete": "nothing", leads: "nothing", clients: "nothing" } }],
    });
    await page.route("**/api/advanced_tasks.php*", (route) =>
      route.fulfill({
        json: {
          ok: true,
          root: { id: "task-2", title: "Pripraviť cenovú ponuku", description: "", priority: "medium", status: "In progress", deadline: "2026-12-31", assignees: ["Mária"], dev_specs: [] },
          ancestors: [], subtasks: [], prerequisites: [], dependents: [], queued_followups: [], dev_specs: [],
        },
      }),
    );
    await page.route("**/api/dev_specs.php*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "GET") {
        const action = url.searchParams.get("action");
        if (action === "for_entity") {
          return route.fulfill({
            json: {
              ok: true,
              items: [{
                id: "spec-emp-1", code: "SPEC-2026-0099", title: "Webhook Spec", status: "active",
                current_version: 2, last_seen_version: seenVersion, has_update: seenVersion < 2, updated_at: "2026-12-30 22:00",
              }],
            },
          });
        }
        if (action === "get") {
          return route.fulfill({
            json: {
              ok: true,
              spec: {
                id: "spec-emp-1", code: "SPEC-2026-0099", title: "Webhook Spec", content: "## Goal\nUpdated spec v2",
                status: "active", current_version: 2, viewed_version: 2, attachments: [], links: [],
              },
            },
          });
        }
        if (action === "versions") return route.fulfill({ json: { ok: true, versions: [] } });
        return route.fulfill({ status: 403, json: { ok: false, error: "Forbidden" } });
      }
      const body = req.postDataJSON() || {};
      if (body.action === "mark_read") {
        seenVersion = body.version || 2;
        return route.fulfill({ json: { ok: true, spec_id: "spec-emp-1", last_seen_version: seenVersion } });
      }
      return route.fulfill({ status: 403, json: { ok: false, error: "Forbidden" } });
    });

    await gotoView(page, "files/specs");
    await expect(page.getByTestId("files-specs-tab")).toHaveCount(0);

    await gotoView(page, "task-task-2");
    await expect(page.getByTestId("spec-updated-badge")).toBeVisible();
    await page.getByTestId("spec-updated-badge").click();
    await expect(page.getByText("Updated spec v2")).toBeVisible();
    await page.getByRole("button", { name: /^(Close|Zavrieť|Bezárás)$/i }).click();
    await expect(page.getByTestId("spec-updated-badge")).toHaveCount(0);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Task View: Advanced card shows Blocked by, Blocking, inline expandable subtasks & ClickUp-style slideout tree", async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    const seededTasks = [
      {
        id: "t-pre",
        title: "Stripe setup",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "12:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-root",
        title: "Launch Billing",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "16:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-sub1",
        parentTaskId: "t-root",
        title: "Invoice API",
        description: "",
        priority: "medium",
        status: "Done",
        deadline: today,
        deadlineTime: "14:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-sub2",
        parentTaskId: "t-sub1",
        title: "Webhook handler",
        description: "",
        priority: "medium",
        status: "New",
        deadline: today,
        deadlineTime: "15:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
    ];

    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", (route) => {
      if (route.request().method() !== "GET" || route.request().url().includes("probe=1")) {
        return route.fallback();
      }
      const payload = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...payload, tasks: seededTasks }),
      });
    });
    await page.route("**/api/advanced_tasks.php*", (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "batch_meta") {
        return route.fulfill({
          json: {
            ok: true,
            meta: {
              "t-pre": {
                totalSubtasks: 0,
                openSubtasks: 0,
                totalPrerequisites: 0,
                openPrerequisites: 0,
                openPrerequisiteTitles: [],
                prerequisites: [],
                blockingTasks: [{ id: "t-root", title: "Launch Billing", status: "New", isDone: false }],
                queuedFollowups: 0,
                queuedFollowupTitles: [],
                devSpecsCount: 0,
                hasSpecUpdate: false,
              },
              "t-root": {
                totalSubtasks: 1,
                openSubtasks: 0,
                totalPrerequisites: 1,
                openPrerequisites: 1,
                openPrerequisiteTitles: ["Stripe setup"],
                prerequisites: [{ id: "t-pre", title: "Stripe setup", status: "New", isDone: false }],
                blockingTasks: [],
                queuedFollowups: 1,
                queuedFollowupTitles: ["QA & Release"],
                devSpecsCount: 0,
                hasSpecUpdate: false,
              },
            },
          },
        });
      }
      return route.fulfill({ json: { ok: true, meta: {} } });
    });

    await gotoView(page, "tasks");
    // Prerequisite card shows what task it is blocking
    await expect(page.getByTestId("task-blocking-strip")).toBeVisible();
    await expect(page.getByTestId("task-blocking-strip").getByText("Launch Billing")).toBeVisible();

    // Root advanced card shows Locked badge + Blocked by + 1/2 subtasks progress pill
    await expect(page.getByTestId("task-locked-badge").first()).toBeVisible();
    await expect(page.getByTestId("task-blocked-by-strip")).toBeVisible();
    await expect(page.getByTestId("task-blocked-by-strip").getByText("Stripe setup")).toBeVisible();
    await expect(page.getByTestId("subtask-progress-pill-t-root")).toContainText("1/2");

    // Subtasks are hidden at top level until expanded; open subtask inherits lock
    await expect(page.getByTestId("inline-subtasks-t-root")).toHaveCount(0);
    await page.getByTestId("expand-subtasks-btn-t-root").click();
    await expect(page.getByTestId("inline-subtasks-t-root")).toBeVisible();
    await expect(page.getByTestId("inline-subtask-row-t-sub1").getByText("Invoice API")).toBeVisible();
    await expect(page.getByTestId("inline-subtask-row-t-sub2").getByText("Webhook handler")).toBeVisible();
    await expect(page.getByTestId("subtask-locked-badge-t-sub2")).toBeVisible();

    // Click root card -> right slideout opens locked with ClickUp-style left subtask tree
    await page.getByTestId("subtask-progress-pill-t-root").locator("xpath=ancestor::div[@data-testid='advanced-task-card']").getByText("Launch Billing").first().click();
    await expect(page.getByTestId("task-locked-banner")).toBeVisible();
    await expect(page.getByTestId("task-drawer-save-btn")).toBeDisabled();
    const sidebar = page.getByTestId("task-subtree-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId("subtree-item-t-root")).toBeVisible();
    await expect(sidebar.getByTestId("subtree-item-t-sub1")).toBeVisible();
    await expect(sidebar.getByTestId("subtree-item-t-sub2")).toBeVisible();

    // Switch to subtask in left rail -> slideout updates to Invoice API
    await sidebar.getByTestId("subtree-item-t-sub1").click();
    await expect(page.getByTestId("task-panel-header").locator("input").first()).toHaveValue("Invoice API");

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Specs, files & acceptance criteria: upload, checklist & copy from project persist on save", async ({ page }) => {
    let savedPayload: any = null;
    const uploadedFiles: any[] = [];
    const consoleErrors = await startSession(page);
    await page.route("**/sync.php*", async (route) => {
      if (route.request().method() === "GET") {
        const base = buildSyncPayload();
        return route.fulfill({
          json: {
            ...base,
            projects: [
              ...(base.projects || []),
              {
                id: "proj-ac-1",
                name: "Website Redesign",
                projectTypeId: "pt-1",
                status: "active",
                managers: [],
                data: {},
                acceptanceCriteria: [
                  { id: "pc-1", title: "Responsive mobile layout", done: false, createdAt: "2026-12-01T10:00:00Z", createdBy: "Erik", removedAt: null, removedBy: null },
                  { id: "pc-2", title: "Lighthouse score > 90", done: false, createdAt: "2026-12-01T10:00:00Z", createdBy: "Erik", removedAt: null, removedBy: null },
                ],
              },
            ],
          },
        });
      }
      return route.fulfill({ json: { success: true, dataVersion: 2 } });
    });
    await page.route("**/api/dev_specs.php*", (route) =>
      route.fulfill({ json: { ok: true, items: [], total: 0 } }),
    );
    await page.route("**/api/task_files.php*", async (route) => {
      const req = route.request();
      if (req.method() === "GET") {
        return route.fulfill({ json: { success: true, files: uploadedFiles, fileCount: uploadedFiles.length } });
      }
      const created = {
        id: "tf-e2e-1",
        taskId: "task-ac-1",
        fileName: "wireframe.md",
        mimeType: "text/markdown",
        sizeBytes: 24,
        isImage: false,
        isCodePreviewable: true,
        language: "markdown",
        uploadedBy: "Erik",
        createdAt: "2026-12-31 18:00:00",
        url: "api/task_files.php?action=download&id=tf-e2e-1",
        downloadUrl: "api/task_files.php?action=download&id=tf-e2e-1&download=1",
      };
      uploadedFiles.push(created);
      return route.fulfill({ json: { success: true, file: created, fileCount: uploadedFiles.length } });
    });
    await page.route("**/api/advanced_tasks.php*", async (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "save_advanced") {
        savedPayload = body;
        return route.fulfill({
          json: {
            ok: true,
            saved_task_id: "task-ac-1",
            id_map: { [body.root.id]: "task-ac-1" },
            spawned_tasks: [],
            root: { ...body.root, id: "task-ac-1", dev_specs: [] },
            ancestors: [],
            subtasks: [],
            prerequisites: [],
            dependents: [],
            queued_followups: [],
            dev_specs: [],
          },
        });
      }
      return route.fulfill({ json: { ok: true, meta: {} } });
    });

    await gotoView(page, "tasks");
    await page.goto("/?qa=ac#tasks/advanced/new", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("advanced-task-view")).toBeVisible();

    await page.getByTestId("flow-root-card").locator("textarea").first().fill("Homepage QA");

    // 1. Copy acceptance criteria from project
    await page.getByTestId("task-attach-copy-project-btn").click();
    await expect(page.getByTestId("task-copy-project-select")).toBeVisible();
    await page.getByTestId("task-copy-project-select").selectOption("proj-ac-1");
    await expect(page.getByText("Responsive mobile layout")).toBeVisible();
    await page.getByTestId("task-copy-project-confirm-btn").click();

    // 2. Add one custom checklist item
    await page.getByTestId("task-ac-input").fill("Cross-browser check");
    await page.getByTestId("task-ac-add-btn").click();
    await expect(page.getByTestId("task-ac-item")).toHaveCount(3);

    // 3. Stage a file upload on the unsaved root task
    await page.getByTestId("task-attach-upload-input").setInputFiles({
      name: "wireframe.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Homepage wireframe\n"),
    });
    await expect(page.getByText("wireframe.md", { exact: true })).toBeVisible();

    // 4. Save -> sends acceptance_criteria and flushes staged file upload
    await page.getByTestId("save-advanced-task-button").click();
    await expect(page.getByText(/saved|uložené|mentve/i)).toBeVisible();

    expect(savedPayload?.root?.acceptance_criteria?.map((c: any) => c.title)).toEqual([
      "Responsive mobile layout",
      "Lighthouse score > 90",
      "Cross-browser check",
    ]);
    expect(uploadedFiles.length).toBe(1);
    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Live unlock: finishing a prerequisite unlocks main task & subtask without page refresh", async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    const seededTasks = [
      {
        id: "t-pre",
        title: "Stripe setup",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "12:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-root",
        title: "Launch Billing",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "16:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-sub1",
        parentTaskId: "t-root",
        title: "Webhook handler",
        description: "",
        priority: "medium",
        status: "New",
        deadline: today,
        deadlineTime: "15:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
    ];

    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", (route) => {
      if (route.request().method() !== "GET" || route.request().url().includes("probe=1")) {
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2026-12-31 18:00:00" } });
      }
      const payload = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...payload, tasks: seededTasks }),
      });
    });
    // Intentionally return a STALE batch_meta snapshot (isDone: false, openPrerequisites: 1)
    // to prove the UI reacts immediately to the live prerequisite status without a refresh.
    let batchMetaCalls = 0;
    await page.route("**/api/advanced_tasks.php*", (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "batch_meta") {
        batchMetaCalls++;
        return route.fulfill({
          json: {
            ok: true,
            meta: {
              "t-pre": {
                totalSubtasks: 0,
                openSubtasks: 0,
                totalPrerequisites: 0,
                openPrerequisites: 0,
                openPrerequisiteTitles: [],
                prerequisites: [],
                blockingTasks: [{ id: "t-root", title: "Launch Billing", status: "New", isDone: false }],
                queuedFollowups: 0,
                queuedFollowupTitles: [],
                devSpecsCount: 0,
                hasSpecUpdate: false,
              },
              "t-root": {
                totalSubtasks: 1,
                openSubtasks: 1,
                totalPrerequisites: 1,
                openPrerequisites: 1,
                openPrerequisiteTitles: ["Stripe setup"],
                prerequisites: [{ id: "t-pre", title: "Stripe setup", status: "New", isDone: false }],
                blockingTasks: [],
                queuedFollowups: 0,
                queuedFollowupTitles: [],
                devSpecsCount: 0,
                hasSpecUpdate: false,
              },
            },
          },
        });
      }
      return route.fulfill({ json: { ok: true, meta: {} } });
    });

    await gotoView(page, "tasks");
    // Wait for initial batch_meta load and verify locked state
    const rootCard = page.locator("[data-testid='advanced-task-card']").filter({ hasText: "Launch Billing" }).filter({ has: page.getByTestId("task-blocked-by-strip") });
    await expect(rootCard).toBeVisible();
    await expect(rootCard.getByTestId("task-locked-badge")).toBeVisible();
    const statusBtnPattern = /Task status|Stav úlohy|Feladat állapota/i;
    await expect(rootCard.getByRole("button", { name: statusBtnPattern }).first()).toBeDisabled();

    // Expand subtask and verify it is also locked
    await page.getByTestId("expand-subtasks-btn-t-root").click();
    await expect(page.getByTestId("subtask-locked-badge-t-sub1")).toBeVisible();

    // Complete the prerequisite task "Stripe setup" in place
    const preCard = page.locator("[data-testid='advanced-task-card']").filter({ hasText: "Stripe setup" }).filter({ has: page.getByTestId("task-blocking-strip") });
    await expect(preCard).toBeVisible();
    const callsBefore = batchMetaCalls;
    await preCard.getByRole("button", { name: statusBtnPattern }).click();
    await page.getByRole("option", { name: /^(Done|Hotová|Hotovo|Dokončené|Kész)$/i }).click();

    // Without reloading the page: main task and subtask unlock immediately, pill turns emerald/strikethrough
    await expect(rootCard.getByTestId("task-locked-badge")).toHaveCount(0);
    await expect(rootCard.getByRole("button", { name: statusBtnPattern }).first()).toBeEnabled();
    await expect(page.getByTestId("subtask-locked-badge-t-sub1")).toHaveCount(0);
    await expect(rootCard.getByTestId("task-blocked-by-strip").getByRole("button", { name: "Stripe setup" })).toHaveClass(/line-through/);

    // Post-sync event also triggers a refresh of batch_meta (not skipped forever)
    await expect.poll(() => batchMetaCalls).toBeGreaterThan(callsBefore);

    // Clicking Launch Billing opens the drawer unlocked with Save enabled
    await rootCard.getByText("Launch Billing").first().click();
    await expect(page.getByTestId("task-locked-banner")).toHaveCount(0);
    await expect(page.getByTestId("task-drawer-save-btn")).toBeEnabled();

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Time rollup: sums subtasks, prerequisites & On-Done tasks with breakdown, fallback estimate & unlocked timer", async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    const seededTasks = [
      {
        id: "t-pre",
        title: "Stripe setup",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "12:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        createdAt: today,
      },
      {
        id: "t-root",
        title: "Launch Billing",
        description: "",
        priority: "high",
        status: "New",
        deadline: today,
        deadlineTime: "16:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        estimateMinutes: null,
        createdAt: today,
      },
      {
        id: "t-sub1",
        parentTaskId: "t-root",
        title: "Webhook handler",
        description: "",
        priority: "medium",
        status: "New",
        deadline: today,
        deadlineTime: "15:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        estimateMinutes: 60,
        createdAt: today,
      },
      {
        id: "t-fol1",
        title: "QA & Release",
        description: "",
        priority: "medium",
        status: "New",
        deadline: today,
        deadlineTime: "18:00",
        owner: "Erik",
        assignedUsers: ["Erik"],
        estimateMinutes: 90,
        createdAt: today,
      },
    ];

    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", (route) => {
      if (route.request().method() !== "GET" || route.request().url().includes("probe=1")) {
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2026-12-31 18:00:00" } });
      }
      const payload = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...payload, tasks: seededTasks }),
      });
    });

    await page.route("**/api/advanced_tasks.php*", (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "batch_meta") {
        return route.fulfill({
          json: {
            ok: true,
            meta: {
              "t-root": {
                totalSubtasks: 1,
                openSubtasks: 1,
                totalPrerequisites: 1,
                openPrerequisites: 1,
                openPrerequisiteTitles: ["Stripe setup"],
                prerequisites: [{ id: "t-pre", title: "Stripe setup", status: "New", isDone: false }],
                blockingTasks: [],
                queuedFollowups: 0,
                queuedFollowupTitles: [],
                devSpecsCount: 0,
                hasSpecUpdate: false,
              },
            },
          },
        });
      }
      if (body.action === "get_graph") {
        return route.fulfill({
          json: {
            ok: true,
            root: { id: "t-root", title: "Launch Billing", description: "", priority: "high", status: "New", deadline: today, assignees: ["Erik"], dev_specs: [] },
            ancestors: [],
            subtasks: [{ id: "t-sub1", parent_task_id: "t-root", title: "Webhook handler", description: "", priority: "medium", status: "New", deadline: today, assignees: ["Erik"], dev_specs: [] }],
            prerequisites: [{ id: "t-pre", title: "Stripe setup", description: "", priority: "high", status: "New", deadline: today, assignees: ["Erik"], dev_specs: [] }],
            open_prerequisites: [{ id: "t-pre", title: "Stripe setup", status: "New" }],
            open_prerequisites_total: 1,
            locked_by_prerequisites: true,
            dependents: [],
            queued_followups: [],
            dev_specs: [],
          },
        });
      }
      return route.fulfill({ json: { ok: true, meta: {} } });
    });

    const mockUserId = String(buildSyncPayload().users?.[0]?.id || "user-1");
    let sawIncludeRelated = false;
    await page.route("**/api/time_entries.php**", async (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get("action") || "";
      if (action === "settings") {
        return route.fulfill({
          json: {
            success: true,
            settings: {
              rounding: "none",
              hoursPerDay: 8,
              requireTask: false,
              requireProject: false,
              parallel: { enabled: true, maxConcurrent: 4, blockSameProject: false },
              presence: { intervalMinutes: 50, confirmWindowMinutes: 10, resumeWindowMinutes: 10 },
              holidayOverrides: [],
            },
            defaultCountry: "SK",
            me: { userId: mockUserId, employeeId: null, workCountry: "SK", startWhileRunning: "ask", presenceSound: {} },
            viewer: { canEdit: true, canTeam: true, canCosts: true },
          },
        });
      }
      if (url.searchParams.has("running")) {
        // Simulate a live running timer on subtask `t-sub1` started 5 minutes ago
        const startAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        return route.fulfill({
          json: {
            success: true,
            running: [{
              id: "te-run-sub1",
              userId: mockUserId,
              recordedByUserId: mockUserId,
              employeeId: null,
              projectId: null,
              projectName: null,
              clientId: null,
              clientName: null,
              taskId: "t-sub1",
              ticketId: null,
              title: "Webhook handler",
              titleSource: "task",
              startAt,
              endAt: null,
              durationSec: null,
              entryDate: today,
              billable: true,
              cost: null,
              running: true,
            }],
            paused: [],
            presence: { phase: "idle" },
            serverNow: new Date().toISOString(),
            entry: null,
          },
        });
      }
      if (action === "totals") {
        return route.fulfill({
          json: {
            success: true,
            byTask: {
              "t-root": 600,  // 10m direct
              "t-sub1": 1800, // 30m subtask
              "t-pre": 900,   // 15m prereq
              "t-fol1": 1200, // 20m On-Done
            },
            byTicket: {},
            byProject: {},
            byClient: {},
            workedByUserDay: {},
            taskRollups: {
              "t-root": {
                totalSeconds: 4500, // 1h 15m closed + 5m live = 1h 20m
                directSeconds: 600,
                subtasksSeconds: 1800,
                prerequisitesSeconds: 900,
                followupsSeconds: 1200,
                relatedTaskIds: {
                  subtasks: ["t-sub1"],
                  prerequisites: ["t-pre"],
                  followups: ["t-fol1"],
                },
                relatedEstimateMinutes: 150, // 2h 30m fallback estimate
              },
            },
          },
        });
      }
      if (action === "taskPeople") {
        if (url.searchParams.get("includeRelated") === "1") sawIncludeRelated = true;
        return route.fulfill({
          json: {
            success: true,
            people: [
              { userId: mockUserId, seconds: 4500, cost: 125.0 },
            ],
          },
        });
      }
      return route.fulfill({ json: { success: true, entries: [] } });
    });

    await gotoView(page, "tasks");
    // 1. Advanced task card pill displays live rolled-up total (1:20:xx)
    const pill = page.getByTestId("task-time-pill-t-root");
    await expect(pill).toBeVisible();
    await expect(pill).toContainText(/1:20/);

    // 2. Open drawer for locked root task -> timer start remains enabled, breakdown & fallback estimate visible
    const rootCard = page.locator("[data-testid='advanced-task-card']").filter({ hasText: "Launch Billing" }).filter({ has: page.getByTestId("task-blocked-by-strip") });
    await rootCard.getByText("Launch Billing").first().click();
    await expect(page.getByTestId("task-locked-banner")).toBeVisible();
    await expect(page.getByTestId("task-time-start")).toBeEnabled();
    await expect(page.getByTestId("task-time-chip")).toContainText(/1:20/);
    const breakdown = page.getByTestId("task-time-rollup-breakdown");
    await expect(breakdown).toBeVisible();
    await expect(breakdown).toContainText("0:10"); // Direct 10m
    await expect(breakdown).toContainText("0:35"); // Subtasks 30m + 5m live
    await expect(breakdown).toContainText("0:15"); // Prerequisites 15m
    await expect(breakdown).toContainText("0:20"); // On-Done 20m
    await expect(page.getByTestId("task-time-breakdown")).toContainText("1:20"); // Per-person includes live subtask timer
    expect(sawIncludeRelated).toBe(true);

    // 3. Detail view also shows rolled-up total, fallback estimate & unlocked timer button
    await gotoView(page, "task-t-root");
    await expect(page.getByTestId("task-detail-timer")).toBeEnabled();
    await expect(page.getByTestId("task-detail-timer")).toContainText(/1:20/);
    await expect(page.getByTestId("task-time-rollup-breakdown")).toBeVisible();
    await expect(page.getByTestId("task-estimate-edit")).toContainText("2:30");

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });
});
