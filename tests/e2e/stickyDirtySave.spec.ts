import { expect, test } from "@playwright/test";
import { gotoView, startSession } from "./helpers/appDriver";
import { buildSyncPayload } from "./helpers/fixture";

test.describe("Sticky pulsating save buttons on explicit-save entity forms", () => {
  test("Leads, Tasks (drawer & detail), and Clients show sticky save bars that pulse only when dirty", async ({ page }) => {
    const seededLead = {
      id: "lead-sticky-1",
      name: "Aurora Solar s.r.o.",
      city: "Bratislava",
      clientType: "business",
      status: "new",
      source: "website",
      owner: "Erik",
      value: 15000,
      rating: 4,
      phone: "+421 900 111 222",
      email: "hello@aurora.sk",
      description: "Initial rooftop assessment.",
      createdAt: "2027-01-01",
    };
    const seededClient = {
      id: "client-sticky-1",
      name: "Danube Tech a.s.",
      isClient: true,
      clientType: "business",
      status: "accepted",
      source: "website",
      owner: "Erik",
      city: "Košice",
      phone: "+421 905 222 333",
      email: "info@danubetech.sk",
      value: 42000,
      rating: 5,
      createdAt: "2027-01-01",
    };
    const syncedLeads: any[] = [];
    const syncedTasks: any[] = [];

    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() || {};
        if (Array.isArray(body.leads)) syncedLeads.push(...body.leads);
        if (Array.isArray(body.tasks)) syncedTasks.push(...body.tasks);
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2027-01-01 17:35:00" } });
      }
      if (route.request().url().includes("probe=1")) {
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2027-01-01 17:35:00" } });
      }
      const base = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...base,
          leads: [seededLead, seededClient],
          tasks: base.tasks,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 720 });

    // 1. Lead Detail sticky save bar + dirty pulse
    await gotoView(page, "#lead-lead-sticky-1");
    await expect(page.getByText("Aurora Solar s.r.o.").first()).toBeVisible();
    await page
      .locator("button[title='Edit Lead details'], button[title='Upraviť detaily leadu'], button[title='Lead részleteinek szerkesztése']")
      .click();

    const leadBar = page.getByTestId("lead-detail-sticky-save-bar");
    const leadBtn = page.getByTestId("lead-detail-save-btn");
    await expect(leadBar).toBeVisible();
    await expect(leadBar).toHaveCSS("position", "sticky");
    await expect(leadBtn).toHaveAttribute("data-dirty", "false");
    await expect(leadBtn).not.toHaveClass(/save-dirty-pulse/);

    const leadDesc = page.getByTestId("lead-detail-description-input");
    await leadDesc.fill("Updated rooftop description for sticky save check.");
    await expect(leadBtn).toHaveAttribute("data-dirty", "true");
    await expect(leadBtn).toHaveClass(/save-dirty-pulse/);
    await expect(leadBar.getByTestId("unsaved-changes-indicator")).toBeVisible();

    // Ensure sticky bar stays inside viewport when scrolling workspace
    await page.evaluate(() => {
      const main = document.querySelector("main.workspace");
      if (main) main.scrollTop = 260;
    });
    const leadBarBox = await leadBar.boundingBox();
    expect(leadBarBox).not.toBeNull();
    expect(leadBarBox!.y + leadBarBox!.height).toBeLessThanOrEqual(722);

    await leadBtn.click();
    await expect.poll(() => syncedLeads.find((l) => l.id === "lead-sticky-1")?.description).toBe(
      "Updated rooftop description for sticky save check.",
    );

    // 2. Task Edit Drawer dirty pulse
    const baseTask = buildSyncPayload().tasks[0];
    await gotoView(page, "tasks");
    await expect(page.getByText(baseTask.title).first()).toBeVisible();
    await page.getByText(baseTask.title).first().click();

    const drawerBtn = page.getByTestId("task-drawer-save-btn");
    await expect(drawerBtn).toBeVisible();
    await expect(drawerBtn).toHaveAttribute("data-dirty", "false");
    await expect(drawerBtn).not.toHaveClass(/save-dirty-pulse/);

    const drawerTitle = page.getByLabel(/Task title|Názov úlohy|Feladat címe/i).first();
    await drawerTitle.fill(`${baseTask.title} — edited`);
    await expect(drawerBtn).toHaveAttribute("data-dirty", "true");
    await expect(drawerBtn).toHaveClass(/save-dirty-pulse/);

    // 3. Task Full Detail View sticky save bar + dirty pulse (header + sticky footer synced)
    await gotoView(page, `#task-${baseTask.id}`);
    const taskHeaderBtn = page.getByTestId("task-detail-save-btn");
    const taskStickyBar = page.getByTestId("task-detail-sticky-save-bar");
    const taskStickyBtn = page.getByTestId("task-detail-sticky-save-btn");
    await expect(taskStickyBar).toBeVisible();
    await expect(taskStickyBar).toHaveCSS("position", "sticky");
    await expect(taskHeaderBtn).toHaveAttribute("data-dirty", "false");
    await expect(taskStickyBtn).toHaveAttribute("data-dirty", "false");
    await expect(taskStickyBtn).not.toHaveClass(/save-dirty-pulse/);

    const detailTitle = page.getByLabel(/Task title|Názov úlohy|Feladat címe/i).first();
    await detailTitle.fill(`${baseTask.title} — saved`);
    await expect(taskHeaderBtn).toHaveAttribute("data-dirty", "true");
    await expect(taskHeaderBtn).toHaveClass(/save-dirty-pulse/);
    await expect(taskStickyBtn).toHaveAttribute("data-dirty", "true");
    await expect(taskStickyBtn).toHaveClass(/save-dirty-pulse/);

    await taskStickyBtn.click();
    await expect.poll(() => syncedTasks.find((tk) => tk.id === baseTask.id)?.title).toBe(`${baseTask.title} — saved`);

    // 4. Client Profile sticky save bar + dirty pulse
    await gotoView(page, "#client-client-sticky-1");
    await expect(page.getByText("Danube Tech a.s.").first()).toBeVisible();
    await page
      .locator("button[title='Edit Profile details'], button[title='Upraviť údaje profilu'], button[title='Profiladatok szerkesztése']")
      .click();

    const clientBar = page.getByTestId("client-detail-sticky-save-bar");
    const clientBtn = page.getByTestId("client-detail-save-btn");
    await expect(clientBar).toBeVisible();
    await expect(clientBar).toHaveCSS("position", "sticky");
    await expect(clientBtn).toHaveAttribute("data-dirty", "false");
    await expect(clientBtn).not.toHaveClass(/save-dirty-pulse/);

    const cityInput = page.locator("input[value='Košice']").first();
    await cityInput.fill("Žilina");
    await expect(clientBtn).toHaveAttribute("data-dirty", "true");
    await expect(clientBtn).toHaveClass(/save-dirty-pulse/);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });
});
