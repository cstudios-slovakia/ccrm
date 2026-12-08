import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { inferSuiteKindFromArgv, persistSuiteKind } from './tests/e2e/helpers/reportCollector';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

persistSuiteKind(inferSuiteKindFromArgv());

/**
 * CCRM automated QA suite.
 *
 * Three kinds of test live here:
 *   - `crawler.spec.ts` / `navigation.spec.ts` — autonomous discovery.
 *   - `recorder.spec.ts` — replays Chrome DevTools Recorder exports.
 *   - `darkmode.spec.ts` / `license.spec.ts` — one declared invariant each,
 *     asserted directly: nothing illegible in dark mode, and nothing taken away
 *     by a lapsed licence.
 *
 * See https://playwright.dev/docs/test-configuration.
 */

/**
 * The audit gets its own port, separate from the 5173 you develop on.
 *
 * This repo is worked on through several git worktrees at once. Sharing 5173
 * and reusing whatever already listens there meant the suite could silently
 * audit a *different branch's* dev server — and fail every test the moment that
 * server went away. Its own port on `--strictPort` makes a run either audit
 * this checkout or refuse to start.
 *
 * 5273 rather than 5174 on purpose: when 5173 is busy Vite walks upward
 * (5174, 5175, …), so anything adjacent is exactly where a second checkout's
 * dev server lands.
 *
 * Set QA_REUSE_SERVER=1 to reuse an already-running server on the QA port when
 * you are iterating and want to skip the build and server startup.
 */
const QA_PORT = Number(process.env.QA_PORT ?? 5273);
const QA_URL = `http://localhost:${QA_PORT}`;

/** Auditing a deployed environment: use it as-is, do not start anything local. */
const EXTERNAL_TARGET = process.env.BASE_URL;

/**
 * The server is `scripts/qa/qa-server.mjs`: it builds the app (skipped when the sources did not
 * change) and serves the bundle with `vite preview`. A Vite dev server held ~1.85 GB for the whole
 * run; the preview server is a small static server. The bundle keeps React's development runtime,
 * so its console warnings still surface as findings. `QA_BUILD_MODE=production` tests the real
 * minified bundle, `QA_SERVER=dev` the old dev server.
 *
 * It is started directly with node, not through `npm run`. Through npm the server is a
 * great-grandchild (npm -> shell -> node), and playwright's kill at the end of a run does not
 * always reach it on Windows: a leftover server was found still burning a full core hours after
 * its run had ended, and the port it held made the next run refuse to start. Spawned directly it
 * is in playwright's own process tree and dies with the run (the script builds in a child that
 * has exited before the server starts, and serves from its own process).
 */
const QA_SERVER_SCRIPT = path.join(ROOT, 'scripts', 'qa', 'qa-server.mjs');
const QA_SERVER_COMMAND = `"${process.execPath}" "${QA_SERVER_SCRIPT}" --port ${QA_PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/artifacts',

  globalSetup: './tests/e2e/globalSetup.ts',
  globalTeardown: './tests/e2e/globalTeardown.ts',

  /* A deep audit of one module opens drawers, fills forms and walks every
     dropdown, so it needs far longer than a conventional assertion test. */
  timeout: Number(process.env.QA_TEST_TIMEOUT_MS ?? 4 * 60 * 1000),
  expect: { timeout: 5000 },

  /* A ceiling on the whole run. A run on a memory-starved machine does not
     fail, it crawls: one was found 24 minutes in with every test still pending
     and nothing written. `scripts/qa/run-qa.mjs` sets this to 15 minutes for a
     scoped run and 45 for a full one; the value here is what a bare
     `npx playwright test` gets. */
  globalTimeout: Number(process.env.QA_GLOBAL_TIMEOUT_MS ?? 45 * 60 * 1000),

  /* Each test gets its own browser context with its own mocked backend, so
     modules are safe to audit concurrently.

     One worker is one Chromium instance, and each of those is a handful of
     `chrome-headless-shell` processes. Three of them measured 63% of a 12-core
     machine and made the desktop unusable, which is the whole reason this
     default came down to two. `scripts/qa/run-qa.mjs` derives a worker count
     from the machine's core count and passes it explicitly; this value is what
     a bare `npx playwright test` gets. */
  fullyParallel: true,
  workers: Number(process.env.QA_WORKERS ?? 2),

  forbidOnly: !!process.env.CI,
  retries: Number(process.env.QA_RETRIES ?? 0),

  /* QA_BLOB=1 (CI shards): each shard writes a blob; `playwright merge-reports` turns the
     blobs of all shards into the one JSON + HTML report the known-failing register is
     applied to. See .github/workflows/qa.yml. */
  reporter: process.env.QA_BLOB === '1'
    ? [['list'], ['blob', { outputDir: 'blob-report' }]]
    : [
        ['list'],
        ['json', { outputFile: 'test-results/qa-results.json' }],
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
      ],

  use: {
    baseURL: EXTERNAL_TARGET || QA_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    /* `retain-on-failure` reads as "only on failure", but playwright has to
       record every test to be able to keep the ones that fail: it ran an
       `ffmpeg` per worker throughout, ~7% of a 12-core machine, to encode video
       that passing tests then deleted. Traces and failure screenshots already
       show what a defect looked like, so video is opt-in for the rare case
       where watching the sequence is the only way to understand a flake. */
    video: process.env.QA_VIDEO === '1' ? 'retain-on-failure' : 'off',
    /* Wide enough for the desktop shell: the sidebar is `hidden lg:flex`, so a
       narrower viewport would hide the navigation the suite needs to click. */
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    /* The crawler clicks "copy" buttons it discovers; without this the browser
       raises a permission error that would be reported as an app defect. */
    permissions: ['clipboard-read', 'clipboard-write'],
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],

  /* BASE_URL means "audit that deployment"; starting a local server then
     would be pointless and would make the run wait on a port nobody uses. */
  webServer: EXTERNAL_TARGET ? undefined : {
    command: QA_SERVER_COMMAND,
    url: QA_URL,
    reuseExistingServer: process.env.QA_REUSE_SERVER === '1',
    /* Includes the build: ~5 s warm, longer on a starved machine or a cold CI runner. */
    timeout: 180 * 1000,
    stdout: 'ignore',
    /* Vite forwards every browser console warning here (THREE deprecations and
       friends), which buries the run's own output. Playwright still fails
       loudly if the server never comes up. Set QA_SERVER_LOGS=1 when you need
       to debug the server or a failing build. */
    stderr: process.env.QA_SERVER_LOGS === '1' ? 'pipe' : 'ignore',
  },
});
