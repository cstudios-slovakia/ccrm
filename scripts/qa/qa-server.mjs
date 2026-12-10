#!/usr/bin/env node
/**
 * The web server the QA suite runs against: a built bundle served by `vite preview`.
 *
 * A Vite dev server transforms and caches every module on demand and held ~1.85 GB for the
 * whole run on the owner's 16 GB laptop; the browser then loaded hundreds of separate modules.
 * A build takes ~5 s (peak ~2 GB, released when the build process exits), after which a small
 * static server serves a few bundles for the rest of the run.
 *
 * The bundle is built with React's development runtime (`NODE_ENV=development`, unminified),
 * so the run sees exactly what the dev server showed it: React's console warnings (a missing
 * `key`, a bad hook call) stay findings, and a page error keeps a readable function name.
 * `QA_BUILD_MODE=production` builds the real minified production bundle instead.
 * `QA_SERVER=dev` falls back to the old dev server.
 *
 * The build is skipped when nothing it reads changed since the last one (a stamp of paths,
 * sizes and modification times), so a re-run on unchanged code starts at once.
 *
 * Usage (playwright.config.ts starts it): node scripts/qa/qa-server.mjs --port 5273
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const portArg = process.argv.indexOf('--port');
const port = Number(portArg > -1 ? process.argv[portArg + 1] : process.env.QA_PORT ?? 5273);
// One folder per port: a second server in the same checkout (a probe on another port) would
// otherwise rebuild, and empty, the folder a running suite is serving from.
const OUT_DIR = path.join(ROOT, 'test-results', `qa-build-${port}`);
const STAMP_FILE = path.join(OUT_DIR, '.qa-build-stamp');
const mode = process.env.QA_BUILD_MODE === 'production' ? 'production' : 'development';

/** Everything `vite build` reads. A change to any of these invalidates the bundle. */
const INPUTS = ['src', 'public', 'index.html', 'vite.config.ts', 'package-lock.json', 'tsconfig.json', 'tsconfig.app.json', 'postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs'];

function inputStamp() {
  const hash = createHash('sha1').update(`mode=${mode}\n`);
  for (const input of INPUTS) {
    const abs = path.join(ROOT, input);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    const files = stat.isDirectory()
      ? fs.readdirSync(abs, { recursive: true, withFileTypes: true })
          .filter((d) => d.isFile())
          .map((d) => path.join(d.parentPath, d.name))
      : [abs];
    for (const file of files.sort()) {
      const s = fs.statSync(file);
      hash.update(`${path.relative(ROOT, file)}|${s.size}|${s.mtimeMs}\n`);
    }
  }
  return hash.digest('hex');
}

function build() {
  const stamp = inputStamp();
  const previous = fs.existsSync(STAMP_FILE) ? fs.readFileSync(STAMP_FILE, 'utf8').trim() : '';
  if (stamp === previous && fs.existsSync(path.join(OUT_DIR, 'index.html'))) {
    console.log('[qa-server] sources unchanged, reusing the last build');
    return;
  }
  fs.rmSync(STAMP_FILE, { force: true });
  const args = [VITE_BIN, 'build', '--mode', mode, '--outDir', OUT_DIR, '--emptyOutDir', '--logLevel', 'warn'];
  if (mode === 'development') args.push('--minify', 'false');
  // A child process, not vite's JS API: node rarely returns heap to the OS, so a build run in
  // this process would leave the preview server holding the build's ~2 GB for the whole run.
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: mode },
  });
  if (result.status !== 0) {
    console.error(`[qa-server] vite build failed (exit ${result.status})`);
    process.exit(result.status || 1);
  }
  fs.writeFileSync(STAMP_FILE, `${stamp}\n`);
}

if (process.env.QA_SERVER === 'dev') {
  // In this process, so it stays in playwright's process tree and dies with the run.
  const { createServer } = await import('vite');
  const dev = await createServer({ root: ROOT, server: { port, strictPort: true }, logLevel: 'warn' });
  await dev.listen();
  console.log(`[qa-server] dev server on ${dev.resolvedUrls?.local?.[0] ?? port}`);
} else {
  await startPreview();
}

async function startPreview() {
  build();
  const { preview } = await import('vite');
  const server = await preview({
    root: ROOT,
    mode,
    build: { outDir: OUT_DIR },
    preview: { port, strictPort: true, open: false },
    logLevel: 'warn',
  });
  console.log(`[qa-server] serving ${path.relative(ROOT, OUT_DIR)} (${mode}) on ${server.resolvedUrls?.local?.[0] ?? port}`);
}
