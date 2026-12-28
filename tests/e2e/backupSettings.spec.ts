import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

function buildBackupMocks() {
  let healthy = false;
  let destinations: any[] = [
    {
      id: 'dest-nas-1',
      name: 'Existing Synology',
      driver: 'webdav',
      format: 'sqlite',
      includeUploads: true,
      isEnabled: true,
      intervalMinutes: 360,
      preferredTime: null,
      preferredWeekday: null,
      skipUnchanged: true,
      encryptionMode: 'public_key',
      redactSecrets: true,
      retentionMode: 'append_only',
      keepRemoteDays: null,
      config: {
        url: 'https://nas.example.com:5006',
        remotePath: '/koperniq',
        username: 'backup',
        hasPassword: true,
        verifySsl: true,
        publicKeyFingerprint: 'aa:bb:cc:dd:ee:ff:00:11',
      },
      syncedFilesCount: 14,
      lastRunAt: '2026-12-28T10:00:00Z',
      lastOkAt: '2026-12-28T04:00:00Z',
      lastStatus: 'error',
      lastError: 'HTTP 503 Service Unavailable',
      healthStatus: 'error',
    },
  ];
  let runs: any[] = [
    {
      id: 'run-1',
      destinationId: 'dest-nas-1',
      destinationName: 'Existing Synology',
      driver: 'webdav',
      triggerSource: 'cron',
      format: 'sqlite',
      status: 'error',
      filename: 'koperniq-20261228.sqlite.gz.kpbkp',
      remoteRef: null,
      tableCount: 42,
      rowCount: 1850,
      filesSynced: 0,
      filesBytes: 0,
      rawBytes: 512000,
      uploadedBytes: 0,
      sha256: 'deadbeef1234567890abcdef',
      durationMs: 420,
      errorMessage: 'HTTP 503 Service Unavailable',
      startedAt: '2026-12-28T10:00:00Z',
      finishedAt: '2026-12-28T10:00:01Z',
    },
  ];

  const getStatus = () => ({
    success: true,
    capabilities: {
      pdoSqlite: true,
      zlib: true,
      openssl: true,
      sodium: true,
      sftp: false,
      ftps: true,
      m365AppConfigured: true,
      oauthRedirectUri: 'https://crm.example.com/api/backup_oauth.php?action=callback',
    },
    alerts: { enabled: true, emails: 'ops@example.com' },
    health: {
      overall: healthy ? 'ok' : 'error',
      lastOkAt: '2026-12-28T12:00:00Z',
      lastRowCount: 1850,
      lastTableCount: 42,
      lastBytes: 245760,
    },
    destinations,
    runs,
  });

  const getBadge = () => ({
    success: true,
    isAdmin: true,
    unhealthyCount: healthy ? 0 : 1,
    worstStatus: healthy ? 'ok' : 'error',
    targets: healthy
      ? []
      : [{ id: 'dest-nas-1', name: 'Existing Synology', status: 'error', message: 'HTTP 503' }],
  });

  return {
    getStatus,
    getBadge,
    addDestination(dest: any) {
      const saved = {
        ...dest,
        id: dest.id || `dest-${destinations.length + 1}`,
        syncedFilesCount: 0,
        lastRunAt: null,
        lastOkAt: null,
        lastStatus: null,
        lastError: null,
        healthStatus: 'idle',
      };
      destinations = [...destinations, saved];
      return saved;
    },
    markRunOk() {
      healthy = true;
      destinations = destinations.map((d) => ({ ...d, lastStatus: 'ok', lastError: null, healthStatus: 'ok' }));
      runs = [
        {
          id: `run-${runs.length + 1}`,
          destinationId: 'dest-nas-1',
          destinationName: 'Existing Synology',
          driver: 'webdav',
          triggerSource: 'manual',
          format: 'sqlite',
          status: 'ok',
          filename: 'koperniq-now.sqlite.gz.kpbkp',
          remoteRef: '/koperniq/koperniq-now.sqlite.gz.kpbkp',
          tableCount: 42,
          rowCount: 1920,
          filesSynced: 7,
          filesBytes: 204800,
          rawBytes: 600000,
          uploadedBytes: 210000,
          sha256: 'abc123def4567890fedcba',
          durationMs: 310,
          errorMessage: null,
          startedAt: '2026-12-28T12:00:00Z',
          finishedAt: '2026-12-28T12:00:01Z',
        },
        ...runs,
      ];
    },
  };
}

test.describe('Backup Settings UI & Admin Header Badge', () => {
  test('renders in light & dark mode, configures target with all 8 drivers, runs backup, and updates header badge', async ({ page }) => {
    const mock = buildBackupMocks();
    const consoleErrors = await startSession(page);

    await page.route('**/api/backups.php**', async (route) => {
      const url = new URL(route.request().url());
      const action = url.searchParams.get('action');

      if (action === 'badge') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock.getBadge()) });
      }
      if (action === 'status') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock.getStatus()) });
      }
      if (action === 'test_destination') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, latencyMs: 42, message: 'WebDAV reachable' }),
        });
      }
      if (action === 'save_destination') {
        const body = route.request().postDataJSON() as { destination: any };
        const saved = mock.addDestination(body.destination);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            destination: saved,
            generatedPullToken: body.destination.driver === 'pull_token' ? 'kpt_secret_test_token' : null,
          }),
        });
      }
      if (action === 'run_now') {
        mock.markRunOk();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, results: [], message: 'Backup complete' }),
        });
      }
      if (action === 'save_alerts') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    // 1. Navigate to #settings/system/backups in light mode
    await gotoView(page, '#settings/system/backups');
    await expect(page.getByTestId('backup-health-card')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('backup-destinations-card')).toBeVisible();
    await expect(page.getByTestId('backup-history-card')).toBeVisible();

    // Header badge visible when unhealthyCount > 0
    await expect(page.getByTestId('header-backup-alert-badge')).toBeVisible();
    await expect(page.getByTestId('header-backup-alert-badge')).toContainText('1');

    // Toggle dark mode and confirm cards remain visible
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(page.getByTestId('backup-health-card')).toBeVisible();
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));

    // 2. Open Add Destination modal and switch through all 8 drivers
    await page.getByTestId('backup-add-dest-btn').click();
    await expect(page.getByTestId('backup-destination-modal')).toBeVisible();
    for (const driver of ['webdav', 'sftp', 's3', 'pull_token', 'gdrive', 'onedrive', 'dropbox', 'local']) {
      await page.getByTestId(`backup-driver-${driver}`).click();
    }

    // Switch back to webdav, configure Daily + HH:MM + GFS + includeUploads + P-256 keygen + Test + Save
    await page.getByTestId('backup-driver-webdav').click();
    await page.getByTestId('backup-dest-name').fill('Primary Office NAS');
    await page.getByTestId('backup-webdav-url').fill('https://office-nas.example.com:5006');
    await page.getByTestId('backup-freq-1440').click();
    await page.getByTestId('backup-preferred-time').fill('02:30');
    await page.getByTestId('backup-include-uploads').check();
    await page.getByTestId('backup-retention-select').selectOption('gfs');

    // In-browser WebCrypto P-256 keypair generation
    await page.getByTestId('backup-keygen-btn').click();
    await expect(page.getByTestId('backup-key-fingerprint')).toBeVisible();
    const pubKey = await page.getByTestId('backup-pubkey-input').inputValue();
    expect(pubKey.length).toBeGreaterThan(40);

    await page.getByTestId('backup-modal-test-btn').click();
    await expect(page.getByTestId('backup-test-result')).toContainText('WebDAV reachable');
    await expect(page.getByTestId('backup-test-result')).toContainText('42 ms');

    await page.getByTestId('backup-modal-save-btn').click();
    await expect(page.getByTestId('backup-destination-modal')).toBeHidden();
    await expect(page.getByTestId('backup-destinations-card')).toContainText('Primary Office NAS');

    // 3. Expand existing run error message in history table
    await page.getByText('deadbeef1234').click();
    await expect(page.getByTestId('backup-history-card')).toContainText('HTTP 503 Service Unavailable');

    // 4. Click "Back Up Now" -> run history shows synced files & SHA-256, header badge disappears
    await page.getByTestId('backup-run-now-btn').click();
    await expect(page.getByTestId('backup-history-card')).toContainText('abc123def456');
    await expect(page.getByTestId('backup-history-card')).toContainText('7 (200 KB)');
    await expect(page.getByTestId('header-backup-alert-badge')).toHaveCount(0);

    expect(consoleErrors.errors).toEqual([]);
    expect(consoleErrors.exceptions).toEqual([]);
  });
});
