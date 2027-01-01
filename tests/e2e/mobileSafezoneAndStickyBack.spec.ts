import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

test.describe('iPhone top safezone & sticky back button', () => {
  test('mobile dashboard shows top safezone curtain and detail views pin back button under CRM title', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startSession(page);

    // 1. Dashboard safezone curtain check
    await gotoView(page, '#dashboard');
    const safezone = page.getByTestId('mobile-top-safezone');
    await expect(safezone).toBeVisible();
    await expect(safezone).toHaveCSS('pointer-events', 'none');

    // Scroll dashboard slightly so cards sit underneath the frosted safezone curtain
    await page.evaluate(() => {
      const main = document.querySelector('main.workspace');
      if (main) main.scrollTop = 260;
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'test-results/iphone-safezone-dashboard.png', fullPage: false });

    // 2. Open Project detail view on iPhone
    await gotoView(page, '#projects');
    await page.getByText('Strecha Silvia — etapa 1').first().click();

    const titleAnchor = page.locator('[data-shell-title-anchor="true"]').first();
    const stickyBack = page.getByTestId('sticky-back-button');
    await expect(titleAnchor).toBeVisible();

    // At scrollTop = 0, sticky back button should NOT be rendered
    await expect(stickyBack).toHaveCount(0);

    // Scroll down past the inline back button
    await page.evaluate(() => {
      const main = document.querySelector('main.workspace');
      if (main) main.scrollTop = 420;
    });
    await expect(stickyBack).toBeVisible();

    const anchorBox = (await titleAnchor.boundingBox())!;
    const backBox = (await stickyBack.boundingBox())!;
    expect(Math.abs(backBox.x - anchorBox.x)).toBeLessThanOrEqual(2);
    const gap = backBox.y - (anchorBox.y + anchorBox.height);
    expect(gap).toBeGreaterThanOrEqual(4);
    expect(gap).toBeLessThanOrEqual(16);

    // Exactly one accessible back button exposed while stuck
    await expect(page.getByRole('button', { name: /Back to list|Späť na zoznam|Vissza a listához/ })).toHaveCount(1);

    await page.waitForTimeout(200);
    await page.screenshot({ path: 'test-results/iphone-sticky-back.png', fullPage: false });

    // Clicking the sticky back pill navigates back to the list and clears the sticky button
    await stickyBack.click();
    await expect(stickyBack).toHaveCount(0);
    await expect(page.getByText('Strecha Silvia — etapa 1').first()).toBeVisible();
  });

  test('desktop project detail also pins back button cleanly below top-left search anchor', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await startSession(page);
    await gotoView(page, '#projects');
    await page.getByText('Strecha Silvia — etapa 1').first().click();

    const stickyBack = page.getByTestId('sticky-back-button');
    await expect(stickyBack).toHaveCount(0);

    await page.evaluate(() => {
      const main = document.querySelector('main.workspace');
      if (main) main.scrollTop = 420;
    });
    await expect(stickyBack).toBeVisible();

    await stickyBack.click();
    await expect(stickyBack).toHaveCount(0);
  });
});
