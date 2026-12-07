import { test, expect } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { SECOND_USER } from './helpers/fixture';

test.describe('Notifications — Persistent Right Sidebar & Task Following', () => {
  const seededNotifications = [
    {
      id: 101,
      actorName: 'Jana',
      kind: 'task_comment',
      entityType: 'task',
      entityId: 'task-1',
      title: 'Prepare architecture offer',
      body: '@Erik check the attached specs before noon.',
      url: '/#task-task-1',
      isRead: false,
      createdAt: '2026-11-30 07:45:00.000',
    },
    {
      id: 102,
      actorName: 'Jana',
      kind: 'mention',
      entityType: 'lead',
      entityId: 'lead-novak',
      title: 'Novak Development s.r.o.',
      body: '@Erik please follow up on proposal.',
      url: '/#lead-novak',
      isRead: false,
      createdAt: '2026-11-30 07:40:00.000',
    },
    {
      id: 103,
      actorName: 'Jana',
      kind: 'chat_mention',
      entityType: 'ticket',
      entityId: 'tck-1',
      title: 'TCK-0001 Login issue',
      body: 'Internal note mentioning @Erik',
      url: '/#ticket-tck-1',
      isRead: true,
      createdAt: '2026-11-30 07:10:00.000',
    },
    {
      id: 104,
      actorName: 'Jana',
      kind: 'task_completed',
      entityType: 'project',
      entityId: 'proj-alpha',
      title: 'Villa Sunset Build',
      body: 'Final inspection approved',
      url: '/#project-proj-alpha',
      isRead: true,
      createdAt: '2026-11-30 06:50:00.000',
    },
  ];

  test('persistent docked sidebar, entity color-coded titles, mark read & deep-link, and task follow toggle', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, { notifications: seededNotifications });
    await gotoView(page, 'tasks');

    // 1. Unread badge renders on header Bell
    await expect(page.getByTestId('notification-bell-badge')).toHaveText('2');

    // 2. Open persistent right Notification Sidebar; desktop main + aside sit side-by-side without overlapping
    await page.getByTestId('notification-sidebar-toggle').click();
    const aside = page.getByTestId('notification-sidebar');
    await expect(aside).toBeVisible();

    const mainBox = await page.locator('main.workspace').boundingBox();
    const asideBox = await aside.boundingBox();
    expect(mainBox).not.toBeNull();
    expect(asideBox).not.toBeNull();
    if (mainBox && asideBox) {
      expect(mainBox.x + mainBox.width).toBeLessThanOrEqual(asideBox.x + 2);
    }

    // 3. Entity color-coded titles resolve distinct accent colors for task vs lead vs ticket vs project
    const taskTitleColor = await page.getByTestId('notif-title-101').evaluate((el) => getComputedStyle(el).color);
    const leadTitleColor = await page.getByTestId('notif-title-102').evaluate((el) => getComputedStyle(el).color);
    const ticketTitleColor = await page.getByTestId('notif-title-103').evaluate((el) => getComputedStyle(el).color);
    const projectTitleColor = await page.getByTestId('notif-title-104').evaluate((el) => getComputedStyle(el).color);
    expect(new Set([taskTitleColor, leadTitleColor, ticketTitleColor, projectTitleColor]).size).toBe(4);

    // 4. Persists open across route navigation AND full page reload
    await gotoView(page, 'leads');
    await expect(page.getByTestId('notification-sidebar')).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('notification-sidebar')).toBeVisible();

    // 5. Unread filter hides already-read ticket/project notifications
    await page.getByTestId('notif-filter-unread').click();
    await expect(page.getByTestId('notif-item-101')).toBeVisible();
    await expect(page.getByTestId('notif-item-103')).toHaveCount(0);

    // 6. Clicking task notification marks read, navigates to #task-task-1, and keeps sidebar open
    await page.getByTestId('notif-filter-all').click();
    await page.getByTestId('notif-item-101').click();
    await expect(page).toHaveURL(/#task-task-1/);
    await expect(page.getByTestId('notification-sidebar')).toBeVisible();
    await expect(page.getByTestId('notification-bell-badge')).toHaveText('1');

    // 7. The Following menu in the task's Activity & Chat header: own switch, adding and removing a follower
    const followersBtn = page.getByTestId('task-followers-button');
    await expect(followersBtn).toBeVisible();
    await followersBtn.click();
    const followBtn = page.getByTestId('task-follow-toggle');
    await expect(followBtn).toHaveAttribute('aria-checked', 'true');
    await followBtn.click();
    await expect(followBtn).toHaveAttribute('aria-checked', 'false');
    await followBtn.click();
    await expect(followBtn).toHaveAttribute('aria-checked', 'true');
    const menu = page.getByTestId('task-followers-menu');
    await expect(menu.getByTestId('task-follower-row')).toHaveCount(1);
    await menu.getByTestId('task-follower-add').filter({ hasText: SECOND_USER.name }).click();
    await expect(menu.getByTestId('task-follower-row')).toHaveCount(2);
    await expect(followersBtn).toContainText('2');
    await menu.getByTestId('task-follower-remove').click();
    await expect(menu.getByTestId('task-follower-row')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // A task the server does not have yet: the menu says why, and the switch cannot be flipped
    const isFollowersList = (url: URL) => url.pathname.endsWith('/api/notifications.php') && url.searchParams.get('action') === 'task_followers';
    const notSaved = (route: import('@playwright/test').Route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Task not found.' }) });
    await page.route(isFollowersList, notSaved);
    await followersBtn.click();
    await expect(menu.getByTestId('task-followers-unavailable')).toContainText(/not saved on the server|nie je uložená na serveri|nincs elmentve a szerveren/);
    await expect(followBtn).toBeDisabled();
    await expect(menu.getByTestId('task-follower-row')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/task-followers-unavailable.png' });
    await page.keyboard.press('Escape');
    await page.unroute(isFollowersList, notSaved);

    // 8. Mark all read clears remaining unread count
    await page.getByTestId('notif-mark-all-read').click();
    await expect(page.getByTestId('notification-bell-badge')).toHaveCount(0);
  });
});
