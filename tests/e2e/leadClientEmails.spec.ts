import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * A lead with no e-mail address of its own shows the received and sent mail of the client
 * it is linked to: what is filed on the client, plus what the viewer's mailbox holds.
 * Those entries belong to the client, so the lead offers no edit or delete on them.
 */
test.describe('Lead client mail', () => {
  for (const ownEmail of ['', 'vlastny@lead.sk']) {
    test(ownEmail ? 'a lead with its own e-mail shows no client mail' : 'a lead without an e-mail shows its client\'s mail, read-only', async ({ page }) => {
      await startSession(page);
      const asked = new Set<string>();
      await page.route('**/sync.php**', async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const base = buildSyncPayload();
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            ...base,
            leads: base.leads.map((l: Record<string, unknown>) => {
              if (l.id === 'lead-silvia') return { ...l, email: ownEmail, clientId: 'client-kovac', timeline: [] };
              if (l.id !== 'client-kovac') return l;
              return {
                ...l, email: 'obchod@kovacreality.sk',
                timeline: [{ id: 'email-inbox-aaaaaaaaaaaa-11', type: 'email', timestamp: '2026-10-20 09:15', title: 'Dopyt na krytinu', content: 'From: Kováč', isOutgoing: false, mailAccount: 'Info', hasStoredBody: true }],
              };
            }),
          }),
        });
      });
      await page.route('**/api/mail_broker.php**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const email = params.get('email') ?? '';
        if (params.get('action') === 'get_emails' && email) asked.add(email);
        const emails = params.get('folder') === 'Sent' && email === 'obchod@kovacreality.sk'
          ? [{ uid: 7, event_id: 'email-sent-bbbbbbbbbbbb-7', subject: 'Naša ponuka', from: { name: 'Erik', address: 'erik@crm.com' }, to: { name: '', address: email }, date: '2026-10-21 08:00:00', is_outgoing: true, seen: true }]
          : [];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, emails, pagination: { total: emails.length } }) });
      });
      await gotoView(page, '#leads/lead-silvia');

      if (ownEmail) {
        await expect.poll(() => [...asked], { timeout: 10_000 }).toEqual([ownEmail]);
        await expect(page.getByTestId('client-mail-badge')).toHaveCount(0);
        return;
      }
      await expect(page.getByText('Dopyt na krytinu', { exact: true })).toBeVisible();
      await expect(page.getByText('Naša ponuka', { exact: true })).toBeVisible();
      await expect(page.getByTestId('client-mail-badge')).toHaveCount(2);
      await expect(page.getByTestId('filed-mail-body')).toHaveCount(1);
      await expect(page.getByTitle('Upraviť udalosť')).toHaveCount(0);
      await expect(page.getByTitle('Odstrániť udalosť')).toHaveCount(0);
      expect([...asked]).toEqual(['obchod@kovacreality.sk']);
      await page.screenshot({ path: 'test-results/lead-client-emails.png' });
    });
  }
});
