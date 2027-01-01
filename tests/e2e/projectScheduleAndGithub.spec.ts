import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

const PROJECT_NAME = 'Strecha Silvia — etapa 1';

function recordSyncedProjects(page: Page) {
  const pushed = new Map<string, Record<string, unknown>>();
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { projects?: Record<string, unknown>[] };
        for (const project of body?.projects ?? []) pushed.set(String(project.id), project);
      } catch {
        /* ignore non-JSON */
      }
    }
    await route.fallback();
  });
  return pushed;
}

test.describe('Project detail collapsible schedule & GitHub', () => {
  test('schedule starts open in a 2x2 grid, GitHub starts collapsed, and both toggle & persist cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    const pushed = recordSyncedProjects(page);
    await gotoView(page, '#projects');
    await page.getByText(PROJECT_NAME).first().click();

    const scheduleToggle = page.getByTestId('project-schedule-toggle');
    const githubToggle = page.getByTestId('project-github-toggle');

    await expect(scheduleToggle).toBeVisible();
    await expect(githubToggle).toBeVisible();

    // Fixture project has dates so Schedule starts open; GitHub has no repo so it starts collapsed.
    await expect(scheduleToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(githubToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(githubToggle).toContainText(/Not connected|Nepripojené|Nincs csatlakoztatva/);

    const repoInput = page.getByLabel(/Repository|Repozitár|Repozitórium/);
    const branchInput = page.getByLabel(/Branch|Vetva|Ág/);
    await expect(repoInput).toBeHidden();
    await expect(branchInput).toBeHidden();

    // All 4 date fields are visible inside the expanded schedule section.
    const invoiceInput = page.getByLabel(/Invoice date|Termín fakturácie|Számlázási határidő/);
    const deadlineInput = page.getByLabel(/Deadline|Termín dokončenia|Határidő/);
    const startInput = page.getByLabel(/Start|Začiatok|Kezdés/);
    const finishInput = page.getByLabel(/Finish|Koniec|Befejezés/);
    await expect(invoiceInput).toBeVisible();
    await expect(deadlineInput).toBeVisible();
    await expect(startInput).toBeVisible();
    await expect(finishInput).toBeVisible();

    // Verify balanced 2x2 alignment (Invoice & Deadline share row 1; Start & Finish share row 2).
    const invBox = (await invoiceInput.boundingBox())!;
    const dlBox = (await deadlineInput.boundingBox())!;
    const startBox = (await startInput.boundingBox())!;
    const finishBox = (await finishInput.boundingBox())!;
    expect(Math.abs(invBox.y - dlBox.y)).toBeLessThanOrEqual(4);
    expect(Math.abs(startBox.y - finishBox.y)).toBeLessThanOrEqual(4);
    expect(startBox.y).toBeGreaterThan(invBox.y + invBox.height);

    // Capture desktop view with Schedule expanded and GitHub collapsed.
    await scheduleToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/project-schedule-github-desktop-collapsed.png', fullPage: false });

    // Contract and re-expand Schedule.
    await scheduleToggle.click();
    await expect(scheduleToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(invoiceInput).toBeHidden();
    await scheduleToggle.click();
    await expect(scheduleToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(invoiceInput).toBeVisible();

    // Expand GitHub, enter repo and branch, blur to trigger autosave.
    await githubToggle.click();
    await expect(githubToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(repoInput).toBeVisible();
    await expect(branchInput).toBeVisible();
    await repoInput.fill('cstudios/koperniq');
    await repoInput.blur();
    await branchInput.fill('main');
    await branchInput.blur();

    await expect.poll(() => pushed.get('project-1')?.githubRepo, { timeout: 10_000 }).toBe('cstudios/koperniq');
    await expect.poll(() => pushed.get('project-1')?.githubBranch, { timeout: 10_000 }).toBe('main');

    // Capture desktop view with both Schedule and GitHub expanded.
    await githubToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(260);
    await page.screenshot({ path: 'test-results/project-schedule-github-desktop-expanded.png', fullPage: false });

    // Collapse GitHub and confirm compact summary shows repo · branch.
    await githubToggle.click();
    await expect(githubToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(githubToggle).toContainText('cstudios/koperniq · main');

    // Check mobile viewport (390x844): no horizontal overflow, clean layout.
    await page.setViewportSize({ width: 390, height: 844 });
    await githubToggle.click();
    await scheduleToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(260);
    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(hasOverflow).toBe(false);
    await page.screenshot({ path: 'test-results/project-schedule-github-mobile.png', fullPage: false });
  });
});
