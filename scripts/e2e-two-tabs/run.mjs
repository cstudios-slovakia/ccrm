#!/usr/bin/env node
/**
 * Two-tab end-to-end test: the REAL client in two browser contexts against the REAL sync.php and a REAL MariaDB.
 * Docs: docs/TESTING.md ("Two-tab end-to-end test").
 *
 *   node scripts/e2e-two-tabs/run.mjs --tag k7q2            run everything, tear down, exit 0 / 1
 *   node scripts/e2e-two-tabs/run.mjs --tag k7q2 --keep     leave the stack up afterwards (prints how to remove it)
 *   node scripts/e2e-two-tabs/run.mjs --tag k7q2 --no-browser   stack + seed + HTTP checks only (no Chromium)
 *   options: --only 1,5   --headed   --web-port 18085   --app-port 15273
 *
 * Needs: Docker (images `ccrm-web` and `mariadb:11.4`), Chromium for Playwright (`npm run test:qa:setup`), a linked
 * node_modules, ~3 GB of RAM while the frontend builds, ~2-4 minutes. Nothing of the dev stack is touched; the mocked
 * QA suite (:5273) is unaffected. Exit codes: 0 all passed, 1 a scenario failed, 2 the stack could not be set up.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createStack, ROOT } from './stack.mjs';
import { seed, seedCounts, USERS, PASSWORD, Client } from './seed.mjs';
import { makeWorld, scenarios } from './scenarios.mjs';
import { preflight } from './preflight.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i > -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };

const tag = opt('tag');
if (!tag || !/^[a-z0-9]{2,12}$/.test(tag)) {
  console.error('usage: node scripts/e2e-two-tabs/run.mjs --tag <2-12 lowercase letters or digits> [--keep] [--no-browser] [--only 1,5] [--headed] [--web-port N] [--app-port N]');
  process.exit(2);
}
const webPort = Number(opt('web-port', '18085'));
const appPort = Number(opt('app-port', '15273'));
if ([8085, 5173, 5180, 5273, 3308].includes(webPort) || [8085, 5173, 5180, 5273].includes(appPort)) {
  console.error('refusing: those ports belong to the dev stack or the mocked QA suite');
  process.exit(2);
}
const only = opt('only') ? new Set(opt('only').split(',').map(Number)) : null;
const keep = flag('keep');
const log = (m) => console.log(`[e2e ${tag}] ${m}`);

const stack = createStack({ tag, webPort, appPort });
const shots = path.join(ROOT, 'test-results', 'e2e-two-tabs', tag);
let tornDown = false;
const finish = (code) => {
  if (!tornDown && !keep) { tornDown = true; stack.teardown(log); }
  process.exit(code);
};
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => finish(2));

const results = [];
let exit = 0;
try {
  await stack.start(log);
  const { admin, editor, ids } = await seed(stack, log);
  await stack.startApp(log);

  // ---- Non-browser checks: what the harness itself must get right before any scenario means anything.
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  setup: ${name}${ok ? '' : ` -- ${detail}`}`); if (!ok) exit = 2; };
  const index = await fetch(`${stack.appUrl}/`).then((r) => r.text()).catch(() => '');
  check('the frontend answers on its port with the app shell', /<div id="root"/.test(index), index.slice(0, 120));
  const viaApp = await fetch(`${stack.appUrl}/sync.php?probe=1`).then((r) => r.text()).catch((e) => String(e));
  check('/sync.php?probe=1 through the frontend reaches the scratch backend', viaApp.startsWith('{'), viaApp.slice(0, 120));
  const viaWeb = await fetch(`${stack.webUrl}/sync.php?probe=1`).then((r) => r.text()).catch((e) => String(e));
  check('/sync.php?probe=1 on the backend port answers JSON', viaWeb.startsWith('{'), viaWeb.slice(0, 120));
  const viaAppLogin = new Client(stack.appUrl);
  const l = await viaAppLogin.login(USERS.editor.email, PASSWORD).then(() => true).catch((e) => String(e.message));
  check('login works through the frontend port (what the browser will use)', l === true, String(l));
  const c = seedCounts(stack, ids);
  check('the seed is in the database', c.users === 2 && c.project === 1 && c.lead === 1 && c.invoice === 1 && c.invoiceLines === 2 && c.ticket === 1 && c.order === 1 && c.employee === 1, JSON.stringify(c));
  const pulled = await admin.pull();
  check('a pull carries record versions', !!pulled.recordVersions?.projects?.[ids.project], JSON.stringify(Object.keys(pulled.recordVersions || {})));
  const verCol = stack.sql("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'version' AND table_name IN ('leads','projects','employees','employee_salaries','financial_records','invoices_offers','meeting_notes','warehouse_movements','orders','tickets')");
  check('the ten versioned tables have their version column', verCol === '10', verCol);
  await preflight({ stack, admin, editor, check });
  if (exit === 2) throw new Error('the setup checks failed; the scenarios were not run');

  if (!flag('no-browser')) {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: !flag('headed') });
    try {
      fs.mkdirSync(shots, { recursive: true });
      for (const sc of scenarios) {
        if (only && !only.has(sc.id)) continue;
        const world = makeWorld({ stack, browser, admin, editor, tag, headed: flag('headed') });
        const t0 = Date.now();
        try {
          await sc.run(world);
          results.push({ sc, ok: true, ms: Date.now() - t0 });
        } catch (e) {
          results.push({ sc, ok: false, ms: Date.now() - t0, error: e });
          for (const [i, tab] of world.tabs.entries()) await tab.page.screenshot({ path: path.join(shots, `scenario-${sc.id}-tab-${i + 1}.png`) }).catch(() => {});
        } finally {
          await world.closeAll();
        }
        const r = results[results.length - 1];
        console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${sc.id}. ${sc.title} (${(r.ms / 1000).toFixed(1)} s)${r.ok ? '' : `\n        ${String(r.error?.message || r.error).split('\n').join('\n        ')}`}`);
      }
    } finally {
      await browser.close().catch(() => {});
    }
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} scenarios passed${failed.length ? `; screenshots of the failed ones: ${path.relative(ROOT, shots)}` : ''}`);
    if (failed.length) exit = 1;
  } else {
    console.log('\n--no-browser: the scenarios were not run');
  }
  if (keep) {
    console.log(`\nStack kept. Frontend ${stack.appUrl}  backend ${stack.webUrl}  users ${USERS.admin.email} / ${USERS.editor.email}  password ${PASSWORD}`);
    console.log(`Remove it with: docker rm -f -v ${stack.names.web} ${stack.names.db} && docker network rm ${stack.names.net}  (and stop the node process serving :${appPort}, then delete ${stack.tmp})`);
  }
} catch (e) {
  console.error(`\n[e2e ${tag}] ${e.message}`);
  exit = exit || 2;
} finally {
  if (!keep && !tornDown) { tornDown = true; stack.teardown(log); }
}
// With --keep the preview server keeps this process alive on purpose; otherwise leave now.
if (!keep) process.exit(exit);
