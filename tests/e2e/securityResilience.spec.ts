import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

function buildSecurityMock() {
  let sudoActive = false;
  let lockdownActive = false;
  let lockdownReason = '';
  let auditOk = false;
  let fileOk = false;
  let canaryRun = false;
  let totpEnabled = false;

  let policies = {
    requireAdminMfa: false,
    lockdownActive: false,
    lockdownReason: null as string | null,
    lockdownByEmail: null as string | null,
    lockdownAt: null as string | null,
    ssrfBlockPrivate: true,
    exportAlarmEnabled: true,
    exportAlarmThreshold: 200,
    fileWatchdogEnabled: true,
  };

  let mySessions = [
    {
      id: 'sess-cur',
      deviceLabel: 'Chrome on macOS',
      ip: '127.0.0.1',
      authMethod: 'password',
      createdAt: '2026-12-28T09:00:00Z',
      lastSeenAt: '2026-12-28T12:00:00Z',
      isCurrent: true,
    },
    {
      id: 'sess-other',
      deviceLabel: 'Safari on iPhone',
      ip: '192.0.2.15',
      authMethod: 'totp',
      createdAt: '2026-12-27T14:00:00Z',
      lastSeenAt: '2026-12-28T10:30:00Z',
      isCurrent: false,
    },
  ];

  let orgSessions = [
    { ...mySessions[0], userName: 'Erik', userEmail: 'erik@crm.com', userRole: 'Admin' },
    { ...mySessions[1], userName: 'Eva', userEmail: 'eva@crm.com', userRole: 'Employee' },
  ];

  const getStatus = () => ({
    success: true,
    sudoActive,
    sudoUntil: sudoActive ? '2026-12-28T12:15:00Z' : null,
    policies: {
      ...policies,
      lockdownActive,
      lockdownReason: lockdownActive ? lockdownReason : null,
      lockdownByEmail: lockdownActive ? 'erik@crm.com' : null,
      lockdownAt: lockdownActive ? '2026-12-28T12:05:00Z' : null,
    },
    adminMfaCoverage: [
      { id: 'u-1', name: 'Erik', email: 'erik@crm.com', hasTotp: totpEnabled, hasPasskey: false, ready: totpEnabled },
    ],
    currentAdminHasMfa: totpEnabled,
    auditChain: {
      ok: auditOk,
      checkedCount: 128,
      legacyUnchainedCount: 12,
      firstBrokenId: auditOk ? null : 42,
      reason: auditOk ? null : 'Hash mismatch at row 42',
    },
    fileIntegrity: {
      ok: fileOk,
      status: fileOk ? 'ok' : 'modified',
      checkedCount: 94,
      modified: fileOk ? [] : ['public/api/index.php'],
      added: [],
      missing: [],
      uploadsSuspect: [],
      scannedAt: '2026-12-28T12:00:00Z',
    },
    latestCanary: canaryRun
      ? {
          ok: true,
          status: 'ok',
          tableCount: 44,
          rowCount: 2010,
          detail: null,
          durationMs: 280,
          checkedAt: '2026-12-28T12:06:00Z',
        }
      : null,
    recentExports: [
      {
        id: 'exp-1',
        userEmail: 'eva@crm.com',
        surface: 'leads_csv',
        itemCount: 45,
        ip: '192.0.2.15',
        createdAt: '2026-12-28T11:45:00Z',
      },
    ],
  });

  const getBadge = () => {
    const securityAlerts: Array<{ kind: string; severity: string; message: string; href: string }> = [];
    if (lockdownActive) {
      securityAlerts.push({
        kind: 'lockdown',
        severity: 'error',
        message: 'Emergency lockdown active',
        href: '#settings/system/security',
      });
    }
    if (!fileOk) {
      securityAlerts.push({
        kind: 'file_integrity',
        severity: 'error',
        message: 'File integrity drift detected',
        href: '#settings/system/security',
      });
    }
    if (!auditOk) {
      securityAlerts.push({
        kind: 'audit_chain',
        severity: 'error',
        message: 'Audit chain broken',
        href: '#settings/system/security',
      });
    }
    return {
      success: true,
      isAdmin: true,
      unhealthyCount: 0,
      worstStatus: securityAlerts.length > 0 ? 'error' : 'ok',
      targets: [],
      securityAlerts,
      lockdownActive,
    };
  };

  const installRoutes = async (page: Page) => {
    await page.route('**/api/backups.php**', (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('action') === 'badge') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(getBadge()) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.route('**/api/sudo.php**', (route) => {
      const body = route.request().postDataJSON() as { password?: string; code?: string };
      if (body.password === 'secret123' || body.code === '123456') {
        sudoActive = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, sudoUntil: '2026-12-28T12:15:00Z' }),
        });
      }
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid credentials' }),
      });
    });

    await page.route('**/api/security.php**', (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get('action');

      if (action === 'status') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(getStatus()) });
      }
      if (action === 'set_lockdown') {
        if (!sudoActive) {
          return route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ success: false, code: 'SUDO_REQUIRED', message: 'Re-authentication required' }),
          });
        }
        const body = route.request().postDataJSON() as { active: boolean; reason?: string };
        lockdownActive = Boolean(body.active);
        lockdownReason = body.reason || '';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      if (action === 'save_policies') {
        const body = route.request().postDataJSON() as Partial<typeof policies>;
        policies = { ...policies, ...body };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      if (action === 'verify_audit_chain') {
        auditOk = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, auditChain: getStatus().auditChain }),
        });
      }
      if (action === 'scan_files') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, fileIntegrity: getStatus().fileIntegrity }),
        });
      }
      if (action === 'seal_files') {
        fileOk = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, fileIntegrity: getStatus().fileIntegrity }),
        });
      }
      if (action === 'run_canary') {
        canaryRun = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, latestCanary: getStatus().latestCanary }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.route('**/api/sessions.php**', (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get('action');
      if (action === 'list_mine') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, sessions: mySessions }) });
      }
      if (action === 'list_all') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, sessions: orgSessions }) });
      }
      if (action === 'revoke_mine') {
        const body = route.request().postDataJSON() as { id: string };
        mySessions = mySessions.filter((s) => s.id !== body.id);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      if (action === 'revoke_other_mine') {
        mySessions = mySessions.filter((s) => s.isCurrent);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      if (action === 'revoke_any') {
        const body = route.request().postDataJSON() as { id: string };
        orgSessions = orgSessions.filter((s) => s.id !== body.id);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.route('**/api/totp.php**', (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get('action');
      if (action === 'status') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, enabled: totpEnabled, recoveryRemaining: totpEnabled ? 8 : 0 }),
        });
      }
      if (action === 'begin_setup') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            secret: 'JBSWY3DPEHPK3PXP',
            otpauthUrl: 'otpauth://totp/CCRM:erik%40crm.com?secret=JBSWY3DPEHPK3PXP&issuer=CCRM',
          }),
        });
      }
      if (action === 'confirm_setup') {
        totpEnabled = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            recoveryCodes: [
              'AAAA-1111',
              'BBBB-2222',
              'CCCC-3333',
              'DDDD-4444',
              'EEEE-5555',
              'FFFF-6666',
              'GGGG-7777',
              'HHHH-8888',
            ],
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });
  };

  return { installRoutes };
}

test.describe('Security Center, Sudo Step-Up, 2FA & Sessions', () => {
  test('Security Center renders in light/dark mode, handles Sudo auto-retry on Lockdown, verifies chain/files/canary, and updates header badge', async ({ page }) => {
    const mock = buildSecurityMock();
    const consoleErrors = await startSession(page);
    await mock.installRoutes(page);

    await gotoView(page, '#settings/system/security');
    await expect(page.getByTestId('security-lockdown-card')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('security-mfa-sessions-card')).toBeVisible();
    await expect(page.getByTestId('security-defense-card')).toBeVisible();
    await expect(page.getByTestId('security-integrity-card')).toBeVisible();

    // Non-lockdown security alerts show on the unified header alert badge
    await expect(page.getByTestId('header-backup-alert-badge')).toBeVisible();
    await expect(page.getByTestId('header-backup-alert-badge')).toHaveAttribute('href', '#settings/system/security');

    // Dark mode check
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(page.getByTestId('security-lockdown-card')).toBeVisible();
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));

    // Lockdown toggle triggers Sudo modal -> verify -> automatic retry activates lockdown
    await page.getByTestId('security-lockdown-reason').fill('Incident drill');
    await page.getByTestId('security-lockdown-toggle-btn').click();
    await expect(page.getByTestId('sudo-modal')).toBeVisible();
    await page.getByTestId('sudo-password-input').fill('secret123');
    await page.getByTestId('sudo-submit-btn').click();

    await expect(page.getByTestId('sudo-modal')).toBeHidden();
    await expect(page.getByTestId('security-lockdown-banner')).toContainText(/LOCKDOWN ACTIVE|UZAMKNUTIE AKTÍVNE|ZÁROLÁS AKTÍV/);
    await expect(page.getByTestId('security-lockdown-banner')).toContainText('Incident drill');
    await expect(page.getByTestId('header-lockdown-banner')).toBeVisible();

    // Verify Audit Chain, Re-seal Baseline, Run Canary
    await page.getByTestId('security-verify-chain-btn').click();
    await expect(page.getByTestId('security-audit-status')).toContainText('128');

    await page.getByTestId('security-seal-files-btn').click();
    await expect(page.getByTestId('security-file-status')).toContainText('94');

    await page.getByTestId('security-run-canary-btn').click();
    await expect(page.getByTestId('security-canary-status')).toContainText('44');

    // Lift lockdown -> header lockdown banner clears cleanly
    await page.getByTestId('security-lockdown-toggle-btn').click();
    await expect(page.getByTestId('security-lockdown-banner')).toContainText(/Normal operations|Normálna prevádzka|Normál működés/);
    await expect(page.getByTestId('header-lockdown-banner')).toHaveCount(0);
    await expect(page.getByTestId('header-backup-alert-badge')).toHaveCount(0);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test('Personal Settings TOTP QR SVG setup, recovery codes, and Active Sessions revoke', async ({ page }) => {
    const mock = buildSecurityMock();
    const consoleErrors = await startSession(page);
    await mock.installRoutes(page);

    await gotoView(page, '#personal-settings');
    await expect(page.getByTestId('totp-settings')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('active-sessions-card')).toBeVisible();

    // Start TOTP setup -> local <svg> QR rendered (no external QR URLs)
    await page.getByTestId('totp-begin-btn').click();
    await expect(page.getByTestId('totp-qr-svg')).toBeVisible();
    await expect(page.getByTestId('totp-secret-key')).toContainText('JBSWY3DPEHPK3PXP');

    await page.getByTestId('totp-confirm-input').fill('123456');
    await page.getByTestId('totp-confirm-btn').click();
    await expect(page.getByTestId('totp-recovery-codes')).toBeVisible();
    await expect(page.getByTestId('totp-recovery-codes')).toContainText('AAAA-1111');
    await expect(page.getByTestId('totp-recovery-codes')).toContainText('HHHH-8888');
    await page.getByTestId('totp-recovery-done-btn').click();
    await expect(page.getByTestId('totp-status-badge')).toContainText(/Enabled|Zapnuté|Bekapcsolva/);

    // Revoke other session
    await expect(page.getByTestId('session-row-sess-other')).toBeVisible();
    await page.getByTestId('session-revoke-sess-other').click();
    await expect(page.getByTestId('session-row-sess-other')).toHaveCount(0);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });

  test('Login handles 503 lockdown, 2FA step, and forced admin MFA enrollment', async ({ page }) => {
    await startSession(page);
    await page.addInitScript(() => {
      window.sessionStorage.clear();
      window.localStorage.clear();
    });

    let loginPhase: 'lockdown' | 'totp' | 'enroll' = 'lockdown';

    await page.route('**/api/login.php**', (route) => {
      if (loginPhase === 'lockdown') {
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, code: 'SYSTEM_LOCKDOWN', message: 'Maintenance lockdown active' }),
        });
      }
      if (loginPhase === 'totp') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, requires2fa: true, email: 'erik@crm.com', methods: ['totp', 'recovery'] }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          user: { id: 'user-erik', name: 'Erik', email: 'erik@crm.com', role: 'Admin', color: '#4f46e5' },
          mfaEnrollmentRequired: true,
        }),
      });
    });

    await page.route('**/api/totp.php**', (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get('action');
      if (action === 'verify_login') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            user: { id: 'user-erik', name: 'Erik', email: 'erik@crm.com', role: 'Admin', color: '#4f46e5' },
          }),
        });
      }
      if (action === 'status') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, enabled: false, recoveryRemaining: 0 }),
        });
      }
      if (action === 'begin_setup') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            secret: 'JBSWY3DPEHPK3PXP',
            otpauthUrl: 'otpauth://totp/CCRM:erik%40crm.com?secret=JBSWY3DPEHPK3PXP&issuer=CCRM',
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.goto('/');
    await page.locator('input[type="email"]').first().fill('erik@crm.com');
    await page.locator('input[type="password"]').first().fill('password');
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.getByTestId('login-lockdown-banner')).toContainText('Maintenance lockdown active');

    // Switch to 2FA challenge
    loginPhase = 'totp';
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.getByTestId('login-2fa-form')).toBeVisible();
    await page.getByTestId('login-2fa-input').fill('123456');
    await page.getByTestId('login-2fa-submit').click();
    await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });

    // Forced inline MFA enrollment on login
    await page.evaluate(() => {
      window.sessionStorage.clear();
      window.localStorage.clear();
    });
    loginPhase = 'enroll';
    await page.goto('/');
    await page.locator('input[type="email"]').first().fill('erik@crm.com');
    await page.locator('input[type="password"]').first().fill('password');
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.getByTestId('login-mfa-enrollment')).toBeVisible();
    await expect(page.getByTestId('totp-qr-svg')).toBeVisible();
  });
});
