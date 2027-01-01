import { expect, test } from "@playwright/test";
import { gotoView, startSession } from "./helpers/appDriver";
import { buildSyncPayload } from "./helpers/fixture";

test.describe("Lead list sticky actions, quick add task, quick slideout & extra columns", () => {
  test("Sticky right actions, Services/Interest/Projects columns, locked quick task modal & quick slideout", async ({ page }) => {
    const seededLeads = [
      {
        id: "lead-act-1",
        name: "Helios Energy s.r.o.",
        city: "Bratislava",
        clientType: "business",
        status: "new",
        source: "website",
        owner: "Erik",
        value: 28000,
        rating: 5,
        phone: "+421 900 333 444",
        email: "sales@helios.sk",
        description: "Enterprise rooftop solar prospect.\nNeeds full feasibility study.",
        interestNote: "Interested in 120kWp industrial installation.\nWants battery storage proposal and grant guidance.\nThird line truncated in column.",
        categories: ["Solar Panels", "Battery Storage"],
        createdAt: "2027-01-01",
      },
    ];
    const seededProjects = [
      {
        id: "proj-from-lead-1",
        name: "Helios Rooftop Phase 1",
        leadId: "lead-act-1",
        projectTypeId: "pt-1",
        status: "active",
        managers: [],
        data: {},
      },
    ];

    const syncedTasks: any[] = [];
    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() || {};
        if (Array.isArray(body.tasks)) syncedTasks.push(...body.tasks);
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2027-01-01 17:20:00" } });
      }
      if (route.request().url().includes("probe=1")) {
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2027-01-01 17:20:00" } });
      }
      const base = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...base,
          leads: seededLeads,
          projects: [...(base.projects || []), ...seededProjects],
          settings: {
            ...base.settings,
            leadCategories: ["Solar Panels", "Battery Storage"],
            leadCategoryColors: { "Solar Panels": "#f59e0b", "Battery Storage": "#0ea5e9" },
          },
        }),
      });
    });

    await page.setViewportSize({ width: 1200, height: 800 });
    await gotoView(page, "leads");
    await expect(page.getByText("Helios Energy s.r.o.", { exact: true })).toBeVisible();

    // 1. Enable Description, Services, Interest, and Projects columns
    await page.getByRole("button", { name: /^(View|Pohľad|Zobrazenie|Nézet)$/i }).click();
    for (const label of [
      /^(Description|Popis|Leírás)$/i,
      /^(Services|Služby|Szolgáltatások)$/i,
      /^(Interest|Záujem|Érdeklődés)$/i,
      /^(Projects|Projekty|Projektek)$/i,
    ]) {
      await page.getByRole("dialog").getByText(label).first().click();
    }
    await page.keyboard.press("Escape");

    await expect(page.getByTestId("lead-categories-cell").first()).toContainText("Solar Panels");
    await expect(page.getByTestId("lead-categories-cell").first()).toContainText("Battery Storage");
    await expect(page.getByTestId("lead-interest-note-cell").first()).toContainText("120kWp industrial installation");
    await expect(page.getByTestId("lead-projects-cell").first()).toContainText("Helios Rooftop Phase 1");

    // 2. Verify Actions column stays sticky-right when table scrolls horizontally
    const wrapMetrics = await page.evaluate(() => {
      const wrap = document.querySelector(".table-page-wrap") as HTMLElement | null;
      const th = document.querySelector("[data-testid='leads-actions-th']") as HTMLElement | null;
      const td = document.querySelector("[data-testid='lead-actions-cell-lead-act-1']") as HTMLElement | null;
      if (!wrap || !th || !td) return null;
      wrap.scrollLeft = 0;
      const wRect = wrap.getBoundingClientRect();
      const thRect0 = th.getBoundingClientRect();
      const tdRect0 = td.getBoundingClientRect();
      wrap.scrollLeft = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
      const tdRectEnd = td.getBoundingClientRect();
      return {
        canScroll: wrap.scrollWidth > wrap.clientWidth,
        thPos: getComputedStyle(th).position,
        tdPos: getComputedStyle(td).position,
        diffStart: Math.abs(tdRect0.right - wRect.right),
        diffThStart: Math.abs(thRect0.right - wRect.right),
        diffEnd: Math.abs(tdRectEnd.right - wRect.right),
      };
    });
    expect(wrapMetrics).not.toBeNull();
    expect(wrapMetrics!.thPos).toBe("sticky");
    expect(wrapMetrics!.tdPos).toBe("sticky");
    if (wrapMetrics!.canScroll) {
      expect(wrapMetrics!.diffStart).toBeLessThanOrEqual(2);
      expect(wrapMetrics!.diffThStart).toBeLessThanOrEqual(2);
      expect(wrapMetrics!.diffEnd).toBeLessThanOrEqual(2);
    }

    // 3. Quick Add Task slideout: right-docked animated drawer, Tasks entity theme, clear assigned lead
    await page.getByTestId("lead-quick-task-btn-lead-act-1").click();
    const modal = page.getByTestId("lead-quick-task-modal");
    const taskPanel = modal.getByTestId("lead-quick-task-panel");
    await expect(modal).toBeVisible();
    await expect(taskPanel).toHaveClass(/animate-slide-in-right/);

    const taskAccentSolid = await page.evaluate(() => {
      const root = document.querySelector("[data-testid='lead-quick-task-modal']") as HTMLElement | null;
      return root ? getComputedStyle(root).getPropertyValue("--entity-accent-solid").trim() : "";
    });
    expect(taskAccentSolid.length).toBeGreaterThan(0);
    expect(taskAccentSolid.toLowerCase()).not.toContain("#2563eb");

    // Wait for the slide-in animation to settle docked against the right edge of the viewport
    await expect
      .poll(async () => {
        return page.evaluate(() => {
          const panel = document.querySelector("[data-testid='lead-quick-task-panel']") as HTMLElement | null;
          if (!panel) return 9999;
          return Math.abs(panel.getBoundingClientRect().right - window.innerWidth);
        });
      })
      .toBeLessThanOrEqual(2);

    const lockedLead = modal.getByTestId("quick-task-locked-lead");
    await expect(lockedLead).toContainText(/(Assigned to lead|Priradené k leadu|Leadhez rendelve)/i);
    await expect(lockedLead).toContainText("Helios Energy s.r.o.");
    await modal.getByTestId("quick-task-title").fill("Send site survey checklist");
    await modal.getByTestId("quick-task-description").fill("Confirm roof load rating before quote.");
    await modal.getByTestId("quick-task-deadline").fill("2027-01-10");
    await modal.getByTestId("quick-task-submit").click();
    await expect(modal).toHaveCount(0);

    await expect.poll(() => syncedTasks.find((tk) => tk.title === "Send site survey checklist")?.relatedLeadId).toBe("lead-act-1");

    // 4. Quick Open slideout animates in and shows lead info, project, categories, description, interest & newly created task
    await page.getByTestId("lead-quick-open-btn-lead-act-1").click();
    const slideout = page.getByTestId("lead-quick-slideout");
    const slideoutPanel = slideout.getByTestId("lead-quick-slideout-panel");
    await expect(slideout).toBeVisible();
    await expect(slideoutPanel).toHaveClass(/animate-slide-in-right/);
    await expect(slideout).toContainText("Helios Energy s.r.o.");
    await expect(slideout).toContainText("Enterprise rooftop solar prospect.");
    await expect(slideout).toContainText("120kWp industrial installation");
    await expect(slideout).toContainText("Solar Panels");
    await expect(slideout).toContainText("Helios Rooftop Phase 1");
    await expect(slideout).toContainText("Send site survey checklist");

    // Opening Quick Add Task from inside LeadQuickSlideout stacks cleanly; Escape closes only the task drawer
    await slideout.getByRole("button", { name: /(Quick add task|Rýchlo pridať úlohu|Gyors feladat)/i }).click();
    await expect(modal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(slideout).toBeVisible();

    // Clicking "Open full page" navigates to #lead-lead-act-1
    await slideout.getByTestId("lead-quick-slideout-full-btn").click();
    await expect(slideout).toHaveCount(0);
    await expect(page).toHaveURL(/#lead-lead-act-1/);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });
});
