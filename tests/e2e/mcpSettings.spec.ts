import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { holdToConfirm } from './helpers/hold';

/**
 * Settings → AI Assistant (MCP): the guided "connect an AI app" flow.
 *
 * `/api/mcp_keys.php` is mocked with a small in-memory key store that behaves like
 * the real endpoint: one active key per user, the full key is returned only by the
 * POST that creates it, and generating a new one replaces the old one.
 */

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const FULL_KEY = 'ccrm_mcp_0123456789abcdef0123456789abcdef';
const PREFIX = 'ccrm_mcp_0123';
const ROTATED_KEY = 'ccrm_mcp_fedcba9876543210fedcba9876543210';

const COPY_BUTTON = /^(Copy|Kopírovať|Másolás):/;
const COPIED = /Copied!|Skopírované!|Másolva!/;

interface KeyStore {
  hasKey: boolean;
  nextToken: string;
  posts: number;
  deletes: number;
}

async function mockKeys(page: Page, initial: { hasKey: boolean }): Promise<KeyStore> {
  const store: KeyStore = { hasKey: initial.hasKey, nextToken: FULL_KEY, posts: 0, deletes: 0 };
  await page.route('**/api/mcp_keys.php', (route) => {
    const method = route.request().method();
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (method === 'POST') {
      store.posts++;
      store.hasKey = true;
      return json({
        success: true,
        token: store.nextToken,
        prefix: store.nextToken.slice(0, 13),
        name: "Erik's MCP Key",
        created_at: '2026-10-20 09:30:00',
      });
    }
    if (method === 'DELETE') {
      store.deletes++;
      store.hasKey = false;
      return json({ success: true });
    }
    return json({
      success: true,
      has_key: store.hasKey,
      key: store.hasKey
        ? { id: 1, prefix: PREFIX, name: "Erik's MCP Key", created_at: '2026-10-19 08:00:00', last_used_at: null }
        : undefined,
    });
  });
  return store;
}

async function openMcp(page: Page) {
  await gotoView(page, '#personal-settings/mcp');
  await expect(page.getByTestId('mcp-step-key')).toBeVisible();
}

const copyButton = (scope: Locator) => scope.getByRole('button', { name: COPY_BUTTON });
const field = (page: Page, id: string) => page.getByTestId(id);
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

async function copyField(page: Page, id: string): Promise<string> {
  await copyButton(field(page, id)).click();
  // Said twice: on the button and again in a screen-reader live region. The button's is the one seen.
  await expect(field(page, id).getByText(COPIED).first()).toBeVisible();
  return clipboard(page);
}

/** The four transport tabs. The web tab holds its own two-tab strip (setup prompt / manual), kept apart here. */
const tabs = (page: Page) =>
  page.getByRole('tablist', { name: /How your AI app connects|Ako sa AI aplikácia pripája|Az MI alkalmazás csatlakozási módja/ }).getByRole('tab');
const webModes = (page: Page) =>
  page.getByRole('tablist', { name: /Setup method|Spôsob nastavenia|Beállítás módja/ }).getByRole('tab');
const openManual = (page: Page) => webModes(page).nth(1).click();

async function generate(page: Page) {
  // Scoped to step 1: the setup prompt has its own "Generate a key and fill it in" button.
  await page.getByTestId('mcp-step-key').getByRole('button', { name: /Generate key|Vygenerovať kľúč|Kulcs létrehozása/ }).click();
  await expect(field(page, 'mcp-full-key')).toBeVisible();
}

test.describe('AI Assistant (MCP) settings', () => {
  test('no key → generate → the full key is shown once, with a warning, and can be copied', async ({ page }) => {
    await startSession(page);
    const store = await mockKeys(page, { hasKey: false });
    await openMcp(page);

    await generate(page);
    expect(store.posts).toBe(1);
    await expect(field(page, 'mcp-full-key')).toContainText(FULL_KEY);
    await expect(page.getByRole('alert')).toContainText(/only once|iba raz|csak egyszer/);
    expect(await copyField(page, 'mcp-full-key')).toBe(FULL_KEY);

    // Hide masks the shown value but the Copy button still carries the real key.
    await page.getByRole('button', { name: /Hide key|Skryť kľúč|Kulcs elrejtése/ }).click();
    await expect(field(page, 'mcp-full-key')).not.toContainText(FULL_KEY);
    expect(await copyField(page, 'mcp-full-key')).toBe(FULL_KEY);
  });

  test('after a reload only the prefix is left, and the key-bound Copy buttons are disabled', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: true });
    await openMcp(page);

    const saved = page.getByTestId('mcp-key-saved');
    await expect(saved).toContainText(PREFIX);
    await expect(saved).toContainText(/Never|Nikdy|Soha/);
    await expect(saved).not.toContainText(/encrypt|šifrov|titkosít/i);
    await expect(saved).toContainText(/one-way hash|jednosmerný hash|Egyirányú hash/);
    await expect(field(page, 'mcp-full-key')).toHaveCount(0);

    // Web tab, setup prompt (the default): it would carry a placeholder, so it cannot be copied.
    await expect(webModes(page).nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(copyButton(field(page, 'mcp-field-setup-prompt'))).toBeDisabled();
    await expect(page.getByTestId('mcp-setup-prompt-generate')).toBeVisible();

    // Web tab, manual: URL and header name stay copyable, the header value (the key) does not.
    await openManual(page);
    await expect(copyButton(field(page, 'mcp-field-url'))).toBeEnabled();
    await expect(copyButton(field(page, 'mcp-field-header-name'))).toBeEnabled();
    await expect(copyButton(field(page, 'mcp-field-header-value'))).toBeDisabled();
    await expect(field(page, 'mcp-field-header-value')).toContainText('<your key>');
    await expect(field(page, 'mcp-field-header-value')).toContainText(
      /Generate a new key to copy it here|Vygenerujte nový kľúč|Hozzon létre új kulcsot/,
    );
  });

  test('each tab shows its fields and Copy puts the expected text on the clipboard', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await openMcp(page);
    await generate(page);
    const origin = new URL(page.url()).origin;
    const url = `${origin}/api/mcp.php`;

    // 1. Web app / connector (the default)
    await expect(tabs(page)).toHaveCount(4);
    await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
    // 1a. Setup prompt (the default sub-tab): the whole message with the real key in it.
    await expect(webModes(page)).toHaveCount(2);
    await expect(webModes(page).nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('mcp-setup-prompt-warning')).toBeVisible();
    const setup = await copyField(page, 'mcp-field-setup-prompt');
    expect(setup).toContain(`Server URL: ${url}`);
    expect(setup).toContain(`X-API-Key: ${FULL_KEY}`);
    expect(setup).toContain(`claude mcp add --transport http --scope user ccrm ${url} --header "X-API-Key: ${FULL_KEY}"`);
    expect(setup).not.toContain('<your key>');

    // 1b. Manual setup
    await openManual(page);
    expect(await copyField(page, 'mcp-field-url')).toBe(url);
    expect(await copyField(page, 'mcp-field-header-name')).toBe('X-API-Key');
    expect(await copyField(page, 'mcp-field-header-value')).toBe(FULL_KEY);

    // The Bearer variant sits in a collapsed disclosure.
    await page.getByText(/only accepts a Bearer token|iba Bearer token|csak Bearer tokent/).click();
    expect(await copyField(page, 'mcp-field-bearer-name')).toBe('Authorization');
    expect(await copyField(page, 'mcp-field-bearer-value')).toBe(`Bearer ${FULL_KEY}`);

    // 2. Code editors & config files
    await tabs(page).nth(1).click();
    // One snippet per editor: each reads the URL from its own field.
    const headers = { 'X-API-Key': FULL_KEY };
    const editorApps = page.getByTestId('mcp-editor-apps');
    expect(JSON.parse(await copyField(page, 'mcp-field-editor'))).toEqual({ mcpServers: { ccrm: { url, headers } } });
    await editorApps.getByRole('button', { name: 'VS Code' }).click();
    expect(JSON.parse(await copyField(page, 'mcp-field-editor'))).toEqual({ servers: { ccrm: { type: 'http', url, headers } } });
    await editorApps.getByRole('button', { name: 'Windsurf' }).click();
    expect(JSON.parse(await copyField(page, 'mcp-field-editor'))).toEqual({ mcpServers: { ccrm: { serverUrl: url, headers } } });
    await editorApps.getByRole('button', { name: 'Antigravity' }).click();
    await expect(editorApps.getByRole('button', { name: 'Antigravity' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('~/.gemini/config/mcp_config.json')).toBeVisible();
    expect(JSON.parse(await copyField(page, 'mcp-field-editor'))).toEqual({ mcpServers: { ccrm: { serverUrl: url, headers } } });

    // 3. Command line
    await tabs(page).nth(2).click();
    expect(await copyField(page, 'mcp-field-cli')).toBe(
      `claude mcp add --transport http ccrm ${url} --header "X-API-Key: ${FULL_KEY}"`,
    );

    // 4. Local bridge
    await tabs(page).nth(3).click();
    const bridge = JSON.parse(await copyField(page, 'mcp-field-bridge'));
    expect(bridge.mcpServers.ccrm).toEqual({
      command: 'node',
      args: ['/path/to/ccrm-app/mcp-server/dist/index.js'],
      env: { CCRM_API_URL: `${origin}/api`, CCRM_MCP_KEY: FULL_KEY },
    });

    // The optional prompt carries the user and the role they really have (the
    // fixture's Erik is an admin), and never an undefined one.
    const prompt = await copyField(page, 'mcp-field-prompt');
    expect(prompt).toContain('erik@crm.com, Role: Admin)');
    expect(prompt).not.toMatch(/Role: undefined/);
  });

  test('without the full key, snippets stay copyable but carry a visible placeholder and a warning', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: true });
    await openMcp(page);

    await tabs(page).nth(1).click();
    const snippet = field(page, 'mcp-field-editor');
    await expect(snippet).toContainText('<your key>');
    await expect(snippet).toContainText(/Replace|Nahraďte|Cserélje le/);
    await expect(copyButton(snippet)).toBeEnabled();
    expect(await copyField(page, 'mcp-field-editor')).toContain('"X-API-Key": "<your key>"');

    await tabs(page).nth(2).click();
    expect(await copyField(page, 'mcp-field-cli')).toContain('--header "X-API-Key: <your key>"');
  });

  test('no screen advertises the legacy header or a query token', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await openMcp(page);
    await generate(page);

    const section = page.getByTestId('mcp-step-connect');
    const check = async () => {
      for (const text of [await section.innerText(), await clipboardOfAllFields(page)]) {
        expect(text).not.toMatch(/x-ccrm-mcp-key/i);
        expect(text).not.toContain('token=');
      }
    };
    for (let i = 0; i < 4; i++) {
      await tabs(page).nth(i).click();
      await check();
      if (i === 0) {
        await openManual(page);
        await check();
      }
    }
  });

  test('a refused clipboard shows no "Copied!" and says so', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
      });
    });
    await openMcp(page);
    await openManual(page);

    await copyButton(field(page, 'mcp-field-url')).click();
    await expect(page.getByText(/Could not copy|Kopírovanie sa nepodarilo|A másolás nem sikerült/)).toBeVisible();
    await expect(field(page, 'mcp-field-url').getByText(COPIED)).toHaveCount(0);
  });

  test('regenerating asks first, and the old key is replaced', async ({ page }) => {
    await startSession(page);
    const store = await mockKeys(page, { hasKey: true });
    await openMcp(page);

    const regenerate = page.getByRole('button', { name: /Regenerate key|Pregenerovať kľúč|Kulcs újragenerálása/ });
    await regenerate.click();
    await page.getByTestId('confirm-dialog-cancel').click();
    expect(store.posts).toBe(0);

    store.nextToken = ROTATED_KEY;
    await regenerate.click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(field(page, 'mcp-full-key')).toContainText(ROTATED_KEY);
    expect(store.posts).toBe(1);
  });

  test('revoking needs a hold, then the key is gone', async ({ page }) => {
    await startSession(page);
    const store = await mockKeys(page, { hasKey: true });
    await openMcp(page);

    const revoke = page.getByRole('button', { name: /Revoke access key|Odvolať prístupový kľúč|Hozzáférési kulcs visszavonása/ });
    await revoke.click(); // a plain click does nothing
    await holdToConfirm(revoke, 150);
    expect(store.deletes).toBe(0);

    await holdToConfirm(revoke);
    await expect(
      page.getByTestId('mcp-step-key').getByRole('button', { name: /Generate key|Vygenerovať kľúč|Kulcs létrehozása/ }),
    ).toBeVisible();
    expect(store.deletes).toBe(1);
  });

  test('setup prompt: with no key, its button generates one and fills it in', async ({ page }) => {
    await startSession(page);
    const store = await mockKeys(page, { hasKey: false });
    await openMcp(page);

    await page.getByTestId('mcp-setup-prompt-generate').click();
    await expect(field(page, 'mcp-full-key')).toBeVisible();
    expect(store.posts).toBe(1);
    await expect(page.getByTestId('mcp-setup-prompt-generate')).toHaveCount(0);
    expect(await copyField(page, 'mcp-field-setup-prompt')).toContain(`X-API-Key: ${FULL_KEY}`);
  });

  test('setup prompt: with a saved key, filling it in asks first because the old key stops working', async ({ page }) => {
    await startSession(page);
    const store = await mockKeys(page, { hasKey: true });
    await openMcp(page);

    const fill = page.getByTestId('mcp-setup-prompt-generate');
    await fill.click();
    await page.getByTestId('confirm-dialog-cancel').click();
    expect(store.posts).toBe(0);

    store.nextToken = ROTATED_KEY;
    await fill.click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(field(page, 'mcp-full-key')).toContainText(ROTATED_KEY);
    expect(await copyField(page, 'mcp-field-setup-prompt')).toContain(`X-API-Key: ${ROTATED_KEY}`);
  });

  test('the setup method sub-tabs work from the keyboard', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await openMcp(page);

    await webModes(page).nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(webModes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(webModes(page).nth(1)).toBeFocused();
    await expect(field(page, 'mcp-field-url')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(webModes(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  });

  test('the chosen tab is remembered after a reload', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await openMcp(page);

    await tabs(page).nth(2).click();
    await expect(field(page, 'mcp-field-cli')).toBeVisible();
    await openMcp(page);
    await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(field(page, 'mcp-field-cli')).toBeVisible();
  });

  test('tabs work from the keyboard', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await openMcp(page);

    await tabs(page).nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs(page).nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(tabs(page).nth(3)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  });

  for (const width of [390, 1440]) {
    test(`no horizontal overflow at ${width}px, with a key shown and on every tab`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await startSession(page);
      await mockKeys(page, { hasKey: false });
      await openMcp(page);
      await generate(page);

      for (let i = 0; i < 5; i++) {
        // 0 = web tab, setup prompt expanded; 1 = web tab, manual; 2..4 = the other tabs.
        if (i === 0) await page.getByRole('button', { name: /Show whole prompt|Zobraziť celý prompt|Teljes prompt megjelenítése/ }).first().click();
        else if (i === 1) await openManual(page);
        else await tabs(page).nth(i - 1).click();
        const overflow = await page.evaluate(() => {
          const root = document.documentElement;
          const main = document.querySelector('main');
          const wide = Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="mcp-"]'))
            .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
            .map((el) => el.dataset.testid);
          return {
            page: root.scrollWidth - root.clientWidth,
            main: main ? main.scrollWidth - main.clientWidth : 0,
            wide,
          };
        });
        expect(overflow.page, `page scroll on tab ${i}`).toBeLessThanOrEqual(0);
        expect(overflow.main, `main scroll on tab ${i}`).toBeLessThanOrEqual(0);
        expect(overflow.wide, `fields past the viewport on tab ${i}`).toEqual([]);
      }
    });
  }
});

/** Every value Copy would put on the clipboard, joined, for the tab that is showing. */
async function clipboardOfAllFields(page: Page): Promise<string> {
  const ids = await page
    .locator('[data-testid^="mcp-field-"]')
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.testid ?? ''));
  const values: string[] = [];
  for (const id of ids) {
    const button = copyButton(field(page, id));
    if (!(await button.isVisible()) || (await button.isDisabled())) continue;
    await button.click();
    values.push(await clipboard(page));
  }
  return values.join('\n');
}

/** `/api/oauth_grants.php`: the apps connected by sign-in, as the real endpoint answers. */
async function mockGrants(page: Page, initial: Array<{ id: string; client_name: string }>) {
  const store = { grants: initial.map((g) => ({ ...g, client_host: null, created_at: '2026-12-01 10:00:00', last_used_at: null })), deletes: [] as string[] };
  await page.route('**/api/oauth_grants.php**', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      store.deletes.push(id);
      store.grants = store.grants.filter((g) => g.id !== id);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, enabled: true, grants: store.grants }) });
  });
  return store;
}

test.describe('AI Assistant (MCP): connect by signing in', () => {
  test('the sign-in card comes first: the URL, a prefilled Claude link, no key anywhere', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: false });
    await mockGrants(page, []);
    await openMcp(page);

    const card = page.getByTestId('mcp-signin');
    await expect(card).toBeVisible();
    // Above the key steps.
    const [cardBox, keyBox] = [await card.boundingBox(), await page.getByTestId('mcp-step-key').boundingBox()];
    expect(cardBox!.y).toBeLessThan(keyBox!.y);

    const origin = new URL(page.url()).origin;
    expect(await copyField(page, 'mcp-signin-url')).toBe(`${origin}/api/mcp.php`);
    const link = new URL((await card.getByTestId('mcp-signin-claude').getAttribute('href'))!);
    expect(link.origin + link.pathname).toBe('https://claude.ai/customize/connectors');
    expect(link.searchParams.get('modal')).toBe('add-custom-connector');
    expect(link.searchParams.get('connectorUrl')).toBe(`${origin}/api/mcp.php`);
    expect(await card.getByTestId('mcp-signin-claude').getAttribute('target')).toBe('_blank');
    await expect(card).not.toContainText('ccrm_mcp_');
    await expect(card.getByTestId('mcp-connected-apps')).toContainText(/None yet|Zatiaľ žiadne|Még nincs/);
  });

  test('a connected app is listed and disconnecting needs a hold', async ({ page }) => {
    await startSession(page);
    await mockKeys(page, { hasKey: true });
    const store = await mockGrants(page, [{ id: 'oag_1', client_name: 'Claude' }]);
    await openMcp(page);

    const row = page.getByTestId('mcp-connected-app');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Claude');
    const disconnect = row.getByRole('button', { name: /Disconnect Claude|Odpojiť Claude|Claude leválasztása/ });
    await disconnect.click(); // a plain click does nothing
    expect(store.deletes).toEqual([]);
    await holdToConfirm(disconnect);
    await expect(row).toHaveCount(0);
    expect(store.deletes).toEqual(['oag_1']);
    // The personal key is untouched.
    await expect(page.getByTestId('mcp-step-key')).toContainText(PREFIX);
  });
});
