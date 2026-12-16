// The scratch stack of the two-tab end-to-end test: a MariaDB container, a web container (image `ccrm-web`) that
// serves THIS checkout's backend, and the real frontend built from this checkout and served by the QA preview
// server with its proxy pointed at the scratch web container. Everything carries the caller's tag; nothing of the
// dev stack (`crm`, `ccrm-db-1`, their ports, their config.php) is read or touched.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DB_NAME = 'ccrm_e2e';

const docker = (args, opts = {}) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...opts });

/** True when something already listens on this port (any interface we could collide on). */
export async function portBusy(port) {
  for (const host of ['127.0.0.1', '0.0.0.0', '::1']) {
    const busy = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', (e) => resolve(e.code === 'EADDRINUSE' || e.code === 'EACCES'));
      srv.once('listening', () => srv.close(() => resolve(false)));
      srv.listen(port, host);
    });
    if (busy) return true;
  }
  return false;
}

const exists = (kind, name) => {
  const out = kind === 'net'
    ? docker(['network', 'ls', '--filter', `name=^${name}$`, '--format', '{{.Name}}'])
    : docker(['ps', '-a', '--filter', `name=^${name}$`, '--format', '{{.Names}}']);
  return out.split('\n').map((s) => s.trim()).includes(name);
};

export function createStack({ tag, webPort, appPort }) {
  const prefix = `ccrm-e2e-${tag}`;
  const names = { net: `${prefix}-net`, db: `${prefix}-db`, web: `${prefix}-web` };
  const tmp = path.join(os.tmpdir(), prefix);
  const dbPassword = randomBytes(12).toString('hex');
  const state = { appProcess: null, appLog: path.join(tmp, 'app-server.log'), built: path.join(ROOT, 'test-results', `qa-build-${appPort}`) };

  const sql = (query) =>
    docker(['exec', '-e', `MYSQL_PWD=${dbPassword}`, names.db, 'mariadb', '-uroot', DB_NAME, '-N', '-B', '--default-character-set=utf8mb4', '-e', query]).trim();

  /** Runs PHP inside the scratch web container (config.php of the scratch database is already there). */
  const php = (name, code) => {
    const local = path.join(tmp, name);
    fs.writeFileSync(local, code);
    docker(['cp', local, `${names.web}:/tmp/${name}`]);
    return docker(['exec', names.web, 'php', `/tmp/${name}`]).trim();
  };

  async function start(log) {
    for (const [kind, name] of [['net', names.net], ['c', names.db], ['c', names.web]]) {
      if (exists(kind, name)) throw new Error(`${name} already exists: pick another --tag, or remove it with: docker ${kind === 'net' ? 'network rm' : 'rm -f'} ${name}`);
    }
    for (const port of [webPort, appPort]) {
      if (await portBusy(port)) throw new Error(`port ${port} is busy: choose another with --web-port / --app-port`);
    }
    if (!fs.existsSync(path.join(ROOT, 'node_modules', 'vite'))) throw new Error('node_modules is missing: run node scripts/agent/link-deps.mjs');
    fs.mkdirSync(path.join(tmp, 'uploads'), { recursive: true });

    // config.php of the scratch database, from the repo's sample (never the real config).
    const sample = fs.readFileSync(path.join(ROOT, 'config.sample.php'), 'utf8');
    const config = sample
      .replace(/define\('DB_HOST',[^)]*\);/, `define('DB_HOST', '${names.db}');`)
      .replace(/define\('DB_NAME',[^)]*\);/, `define('DB_NAME', '${DB_NAME}');`)
      .replace(/define\('DB_USER',[^)]*\);/, `define('DB_USER', 'root');`)
      .replace(/define\('DB_PASS',[^)]*\);/, `define('DB_PASS', '${dbPassword}');`);
    fs.writeFileSync(path.join(tmp, 'config.php'), config);
    // The persistence probe dies after ~100 requests against Apache keep-alive: off for the scratch server.
    fs.writeFileSync(path.join(tmp, 'e2e-keepalive.conf'), 'KeepAlive Off\n');

    log(`network ${names.net}`);
    docker(['network', 'create', names.net]);
    log(`database ${names.db} (mariadb:11.4)`);
    docker(['run', '-d', '--name', names.db, '--network', names.net, '-e', `MARIADB_ROOT_PASSWORD=${dbPassword}`, '-e', `MARIADB_DATABASE=${DB_NAME}`,
      '--tmpfs', '/var/lib/mysql', 'mariadb:11.4', '--character-set-server=utf8mb4', '--collation-server=utf8mb4_unicode_ci']);
    const mount = (src, dest, mode = 'ro') => ['-v', `${src.replace(/\\/g, '/')}:${dest}:${mode}`];
    log(`web ${names.web} (ccrm-web, this checkout's backend) on 127.0.0.1:${webPort}`);
    docker(['run', '-d', '--name', names.web, '--network', names.net, '-p', `127.0.0.1:${webPort}:80`,
      ...mount(path.join(ROOT, 'sync.php'), '/var/www/html/sync.php'),
      ...mount(path.join(ROOT, 'upload.php'), '/var/www/html/upload.php'),
      ...mount(path.join(ROOT, 'api'), '/var/www/html/api'),
      ...mount(path.join(ROOT, 'public', '.htaccess'), '/var/www/html/.htaccess'),
      ...mount(path.join(tmp, 'config.php'), '/var/www/html/config.php'),
      ...mount(path.join(tmp, 'e2e-keepalive.conf'), '/etc/apache2/conf-enabled/e2e-keepalive.conf'),
      ...mount(path.join(tmp, 'uploads'), '/var/www/html/uploads', 'rw'),
      'ccrm-web']);

    log('waiting for the database (up to 90 s)');
    const t0 = Date.now();
    for (;;) {
      try { sql('SELECT 1'); break; } catch { /* not up yet */ }
      if (Date.now() - t0 > 90_000) throw new Error('the database did not become ready within 90 s');
      await new Promise((r) => setTimeout(r, 2000));
    }
    log('waiting for the web server and the schema (the first request installs it)');
    const t1 = Date.now();
    for (;;) {
      try {
        const res = await fetch(`http://127.0.0.1:${webPort}/sync.php?probe=1`);
        const text = await res.text();
        if (res.status < 500 && text.startsWith('{')) break;
      } catch { /* not up yet */ }
      if (Date.now() - t1 > 120_000) throw new Error('the web server did not answer within 120 s');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  /** The real frontend of this checkout: built once (a few seconds) and served by the QA preview server; /sync.php, /api and /upload.php go to the scratch web container. */
  async function startApp(log) {
    log(`frontend: building and serving this checkout on 127.0.0.1:${appPort} (proxy -> :${webPort})`);
    const out = fs.openSync(state.appLog, 'w');
    state.appProcess = spawn(process.execPath, [path.join(ROOT, 'scripts', 'qa', 'qa-server.mjs'), '--port', String(appPort)], {
      cwd: ROOT, stdio: ['ignore', out, out], windowsHide: true,
      env: { ...process.env, CCRM_DEV_BACKEND_PORT: String(webPort), QA_PORT: String(appPort) },
    });
    const t0 = Date.now();
    for (;;) {
      if (state.appProcess.exitCode !== null) throw new Error(`the frontend server exited (${state.appProcess.exitCode}); see ${state.appLog}`);
      try {
        const res = await fetch(`http://localhost:${appPort}/`);
        if (res.ok) break;
      } catch { /* not up yet */ }
      if (Date.now() - t0 > 300_000) throw new Error(`the frontend did not come up within 300 s; see ${state.appLog}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  /** Removes exactly what this tag created, whatever state it is in. Returns what could not be removed. */
  function teardown(log) {
    const left = [];
    const attempt = (what, fn) => { try { fn(); } catch (e) { left.push(`${what}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); } };
    if (state.appProcess && state.appProcess.exitCode === null && state.appProcess.pid) {
      attempt('frontend server', () => {
        if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(state.appProcess.pid), '/T', '/F'], { stdio: 'ignore' });
        else process.kill(state.appProcess.pid, 'SIGTERM');
      });
    }
    for (const name of [names.web, names.db]) {
      if (exists('c', name)) attempt(`container ${name}`, () => docker(['rm', '-f', '-v', name]));
    }
    if (exists('net', names.net)) attempt(`network ${names.net}`, () => docker(['network', 'rm', names.net]));
    // Only paths this run created, by exact name.
    if (path.basename(tmp) === prefix && tmp.startsWith(os.tmpdir())) attempt('temp folder', () => fs.rmSync(tmp, { recursive: true, force: true }));
    if (path.basename(state.built) === `qa-build-${appPort}` && fs.existsSync(state.built)) attempt('frontend build', () => fs.rmSync(state.built, { recursive: true, force: true }));
    log(left.length ? `teardown left: ${left.join('; ')}` : 'teardown: nothing left behind');
    return left;
  }

  return { names, tmp, dbPassword, sql, php, start, startApp, teardown, webUrl: `http://127.0.0.1:${webPort}`, appUrl: `http://localhost:${appPort}`, state };
}
