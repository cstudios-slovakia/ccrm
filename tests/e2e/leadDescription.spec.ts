import { expect, test } from "@playwright/test";
import { gotoView, startSession } from "./helpers/appDriver";
import { buildSyncPayload } from "./helpers/fixture";

test.describe("Lead description field, hover popover & optional 2-line column", () => {
  test("Detail/edit below phone & email, list hover icon popover, and toggleable 2-line column", async ({ page }) => {
    const longDesc =
      "First line summary of this lead.\nSecond line with project scope details.\nThird line that must be truncated in the 2-line list column.";
    const seededLeads = [
      {
        id: "lead-desc-1",
        name: "Acme Solar s.r.o.",
        city: "Bratislava",
        clientType: "business",
        status: "new",
        source: "website",
        owner: "Erik",
        value: 15000,
        rating: 4,
        phone: "+421 900 111 222",
        email: "info@acmesolar.sk",
        description: longDesc,
        createdAt: "2027-01-01",
      },
      {
        id: "lead-desc-2",
        name: "Plain Lead Corp",
        city: "Košice",
        clientType: "business",
        status: "new",
        source: "website",
        owner: "Erik",
        value: 5000,
        rating: 3,
        createdAt: "2027-01-01",
      },
    ];

    const consoleErrors = await startSession(page);
    await page.route("**/sync.php**", (route) => {
      if (route.request().method() !== "GET" || route.request().url().includes("probe=1")) {
        return route.fulfill({ json: { success: true, dataVersion: 2, serverTime: "2027-01-01 17:00:00" } });
      }
      const base = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...base, leads: seededLeads }),
      });
    });

    // 1. Lead list view: hover icon renders only for the lead with a description
    await gotoView(page, "leads");
    await expect(page.getByText("Acme Solar s.r.o.", { exact: true })).toBeVisible();
    await expect(page.getByText("Plain Lead Corp", { exact: true })).toBeVisible();
    const marks = page.getByTestId("lead-description-mark");
    await expect(marks).toHaveCount(1);

    // Hovering the icon opens the full description popover
    await marks.first().hover();
    const popover = page.getByTestId("lead-description-popover");
    await expect(popover).toBeVisible();
    await expect(popover).toContainText("First line summary of this lead.");
    await expect(popover).toContainText("Third line that must be truncated in the 2-line list column.");

    // Move pointer away and dismiss popover
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);

    // 2. Description column is hidden by default; enable it via View menu
    await expect(page.getByTestId("lead-description-cell")).toHaveCount(0);
    await page.getByRole("button", { name: /^(View|Pohľad|Zobrazenie|Nézet)$/i }).click();
    await page.getByRole("button", { name: /^(Description|Popis|Leírás)$/i }).or(page.getByText(/^(Description|Popis|Leírás)$/i)).first().click();
    await page.keyboard.press("Escape");

    const cells = page.getByTestId("lead-description-cell");
    await expect(cells.first()).toBeVisible();
    await expect(cells.first()).toContainText("First line summary of this lead.");
    const clampStyle = await cells.first().locator("div.line-clamp-2").evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        display: cs.display,
        webkitLineClamp: (cs as any).webkitLineClamp,
        overflow: cs.overflow,
      };
    });
    expect(clampStyle.webkitLineClamp).toBe("2");
    expect(clampStyle.overflow).toBe("hidden");

    // 3. Open lead detail view: description sits directly below Phone Number & Email
    await page.getByText("Acme Solar s.r.o.").first().click();
    const detailDesc = page.getByTestId("lead-detail-description");
    await expect(detailDesc).toBeVisible();
    await expect(detailDesc).toContainText("First line summary of this lead.");
    await expect(detailDesc).toContainText("Third line that must be truncated in the 2-line list column.");

    // Verify visual vertical order: below Phone & Email
    const emailBox = await page.getByText("info@acmesolar.sk").first().boundingBox();
    const descBox = await detailDesc.boundingBox();
    expect(emailBox && descBox && descBox.y > emailBox.y).toBe(true);

    // Enter edit mode, update description, save, and confirm updated value renders
    await page.getByRole("button", { name: /Edit Lead details|Upraviť detaily leadu|Lead részleteinek szerkesztése/i }).click();
    const descInput = page.getByTestId("lead-detail-description-input");
    await expect(descInput).toBeVisible();
    await descInput.fill("Updated lead description line 1\nLine 2 details");
    await page.getByRole("button", { name: /Save|Uložiť|Mentés/i }).first().click();
    await expect(detailDesc).toContainText("Updated lead description line 1");
    await expect(detailDesc).toContainText("Line 2 details");

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });
});
