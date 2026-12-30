import { expect, test } from "@playwright/test";
import { gotoView, startSession } from "./helpers/appDriver";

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

    await expect(page.getByText("SPEC-2026-0001")).toBeVisible();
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
            prerequisites: [],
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
    await page.getByTestId("inspector-title-input").fill("Launch Billing Engine");

    await page.getByTestId("add-root-subtask-button").click();
    await page.getByTestId("inspector-title-input").fill("Implement invoices");
    await page.getByTestId("add-followup-button").click();
    await page.getByTestId("flow-inspector-rule").locator("input[type='text']").first().fill("QA & Release");

    await page.getByTestId("save-advanced-task-button").click();
    await expect(page.getByText(/saved|uložené|mentve/i)).toBeVisible();
    expect(savedPayload?.root?.title).toBe("Launch Billing Engine");
    expect(savedPayload?.subtasks?.length).toBe(1);
    expect(savedPayload?.queued_followups?.length).toBe(1);
    expect(savedPayload?.queued_followups?.[0]?.deadline_mode).toBe("after_completion_workdays");

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test("Soft completion guard modal triggers on open prerequisite", async ({ page }) => {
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
          dependents: [],
          queued_followups: [],
          dev_specs: [],
        },
      }),
    );

    await gotoView(page, "task-task-1");
    await page.getByTestId("task-detail-complete-btn").click();
    await expect(page.getByTestId("task-completion-guard-modal")).toBeVisible();
    await page.getByTestId("guard-mark-done-anyway").click();
    await expect(page.getByTestId("task-completion-guard-modal")).toBeHidden();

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
});
