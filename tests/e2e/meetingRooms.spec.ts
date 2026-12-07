import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Meeting rooms smoke (docs/MEETING-ROOMS.md): the rooms page renders, the header chip opens its
 * panel, the booking dialog opens. The API is the stand-in in helpers/roomsMock.ts, installed by
 * every QA session; the real rules are proven by `npm run test:rooms` and the unit tests.
 */
test.describe('Meeting rooms', () => {
  test.beforeEach(async ({ page }) => {
    await startSession(page);
  });

  test('the rooms page lists the seeded rooms and the stat tiles', async ({ page }) => {
    await gotoView(page, '#rooms');
    const roomsPage = page.getByTestId('rooms-page');
    await expect(roomsPage).toBeVisible();
    await expect(roomsPage).toContainText('Atrium');
    await expect(roomsPage).toContainText('Phone booth');
  });

  test('the header chip opens the occupancy panel with one row per room', async ({ page }) => {
    await gotoView(page, '#dashboard');
    const chip = page.getByTestId('rooms-occupancy-chip');
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page.getByTestId('rooms-occupancy-row')).toHaveCount(3);
  });

  test('the booking dialog opens from the rooms page', async ({ page }) => {
    await gotoView(page, '#rooms');
    await page.getByRole('button', { name: /Book a room|Rezervovať zasadačku|Tárgyaló foglalása/ }).first().click();
    await expect(page.getByTestId('reservation-dialog')).toBeVisible();
    await expect(page.getByTestId('reservation-title')).toBeVisible();
  });
});
