---
name: "ccrm-qa-audit"
description: "Automated browser QA for CCRM: autonomous UI crawler that proves every action produces its expected result, plus Chrome DevTools Recorder replay. Use when asked to test the app, audit buttons/forms/dropdowns, hunt for UI regressions, or verify recent changes."
---

# CCRM Automated QA Audit

Drives the real app in a real browser and reports every action whose **actual**
result differed from its **expected** result, with a proposed fix.

This is **not** "click every pixel". Coverage is a declared ladder (below). If a
surface is not on the ladder, it is a suite gap, not a silent pass.

---

## 1. Running it

Human-facing guide (setup, results, how to add a test): **`docs/TESTING.md`**.
This file is the deep reference: coverage ladder, categories, severity.

```powershell
npm run test:qa:setup     # once per machine - downloads the Chromium build
node scripts/qa/run-qa.mjs --files <files you changed>   # only the tests covering them
npm run test:qa:full      # the whole audit - ask for this on purpose
npm run test:qa:pending   # batch run for commits made with a "QA: pending" line
```

**A run is scoped, not full.** `npm run test:qa` asks git what changed (against
the nearest of `origin/<branch>`, `origin/main`, `origin/dev`), maps those
files to the tests covering them (`scripts/qa/run-qa.mjs`), and runs only those.
Editing `EmailView.tsx` runs two tests instead of twenty-seven. Editing
`App.tsx`, `src/utils/` or anything under `src/components/ui/` cannot be
attributed to one module, so it runs the shell tests - navigation, header,
recordings - rather than the whole crawler. Changing the harness
itself (`tests/e2e/helpers/`, `playwright.config.ts`, `scripts/qa/`) escalates to
a full run, since the code choosing the subset is the code that changed - but the
runner then refuses with exit code 3 unless `--full`, `QA_ALLOW_FULL=1` or `CI`
is set. Changing only
PHP or docs runs nothing and starts no browser at all.

The slow autonomous crawler ("Deep UI audit") is a separate tier: scoped runs leave
it out, so `--files src/components/EmailView.tsx` runs that module's deterministic
specs only. Add `--with-audit` (or `QA_AUDIT=1`) to include it; `--full`, `--module`,
a harness change and an edit to `crawler.spec.ts` include it by themselves.

A scoped run is a filter, never a verdict on the rest of the app. Before a
release, a deploy, or any "is everything still fine?" question, run
`npm run test:qa:full`.

`node scripts/qa/run-qa.mjs --files src/components/EmailView.tsx -- --list`
prints what a given change would run, without opening a browser.

The run builds the app (`scripts/qa/qa-server.mjs`: `vite build` into
`test-results/qa-build-<port>/`, skipped when the sources did not change, then `vite preview`;
~170 MB instead of a ~1.85 GB dev server) and serves it on **port 5273** - deliberately not 5173, and
not adjacent to it. Vite walks upward (5174, 5175, ...) when 5173 is busy, so a
second checkout's dev server lands exactly there. `--strictPort` plus no implicit
reuse means a run either audits *this* checkout or refuses to start, instead of
silently auditing another branch. Set `QA_REUSE_SERVER=1` to reuse a server
already on the QA port.

**One run per machine.** The runner takes a machine-wide lock
(`%TEMP%\ccrm-qa-run.lock`), needs 1.5 GB of free RAM and its port, sizes
its workers to what is free (1, or 2 above 4 GB), and caps the whole run at 15
minutes scoped / 45 full. If any of that is missing the run is skipped at once
with exit 2 (`QA run skipped: …`) - it never waits. Never kill the other run, sweep by port, or take another `QA_PORT`
to run beside it — several concurrent runs on one 16 GB machine is exactly what
produced hung runs and phantom findings. In a shared worktree prefer
`--files <your files>` or `--module`, since the automatic diff scopes to every
session's changes.

A full run takes a few minutes.

| Command | Scope |
|---|---|
| `npm run test:qa` | **Only what changed** (see above) |
| `npm run test:qa:full` | Everything (updates `qa-audit-report-latest-full.md`) |
| `npm run test:qa:module Warehouse` | One named module |
| `npm run test:qa:nav` | Shell navigation and header controls only |
| `npm run test:qa:crawler` | Per-module deep audit only |
| `npm run test:qa:recorder` | Chrome Recorder replays only |
| `npm run test:qa:headed` | Same as full, with a visible browser |
| `npm run test:qa:report` | Open the latest report (`-- --list` lists saved runs) |
| `npm run test:qa:report:html` | Playwright traces / video |
| `npm run test:qa:typecheck` | Type-check the suite itself |

Environment switches:

- `QA_FAIL_ON=CRITICAL|HIGH|MEDIUM|LOW|NEVER` - severity that fails the run (default `HIGH`).
- `QA_WORKERS=n` - parallel workers (default 1, or 2 when at least 4 GB of RAM is free).
- `QA_MIN_FREE_MB=n` - free RAM a run needs to start, else it is skipped (default 1536; 0 in CI).
- `QA_WAIT_MIN=n` - minutes to queue behind another run, low memory or a busy port (default 0: skip at once).
- `QA_GLOBAL_TIMEOUT_MS=n` - ceiling on the whole run (default 15 min scoped, 45 min full).
- `QA_MAX_CORES=n` - hard CPU ceiling; browsers are pinned to `n` cores (default: half the machine, `0` disables).
- `QA_VIDEO=1` - record video. Off by default: playwright records *every* test to
  keep the ones that fail, one `ffmpeg` per worker, and traces already show what
  a defect looked like.
- `QA_KEEP_RUNS=n` - how many past run folders to keep (default 10).
- `QA_OPEN=1` - open the report automatically when defects are found.
- `QA_PORT=n` / `QA_REUSE_SERVER=1` - server port, and reuse an existing one.
- `QA_BUILD_MODE=production` - test the minified production bundle instead of the development-runtime one.
- `QA_SERVER=dev` - run against a Vite dev server instead of a built bundle.
- `QA_SERVER_LOGS=1` - un-silence the server and build output.
- `QA_RECORDING=path.json` - replay a single recording.
- `BASE_URL=...` - audit a deployed environment (no local dev server is started).

**A defect fails the run.** Findings at `QA_FAIL_ON` or above throw in the test
that found them (except canaries, which *pass* when they find their known bug).
A green full run means nothing at HIGH or above was found.

Canaries are inverted: they **fail the harness** if their known bug is missed.
When the product bug is genuinely fixed, **delete the canary** rather than
weakening it. None are active at present: the two that pinned Čas termínu
occlusion and the Silvia `?tab=` parser were removed once those bugs were
fixed. `assertKnownBugDetected()` in `tests/e2e/helpers/gate.ts` remains for
the next one.

It also runs without being asked: `npm run deploy` gates on it, and
`.github/workflows/qa.yml` runs it on every push and pull request (scoped, no crawler; runs
over 80 tests are split in 4 shards and merged) and nightly in full with the crawler.
Details: docs/TESTING.md section 8.

---

## 2. Output

Every run gets its own folder. Nothing is silently overwritten, and old folders
are pruned to `QA_KEEP_RUNS`.

```
test-results/
  qa-audit-report.md                <- the latest run, always here
  qa-findings.json                  <- same data, for tooling
  qa-audit-report-latest-full.md    <- last COMPLETE run; a partial run never overwrites it
  runs/
    2026-08-27_22-16-24-full/       <- self-contained
      report.md                     <- screenshot links relative to this folder
      findings.json
      screenshots/                  <- only this run's evidence
  artifacts/                        <- Playwright traces and video
playwright-report/                  <- Playwright HTML report
```

A run folder can be zipped, attached to a ticket or downloaded from CI and its
screenshots still resolve. The verdict (`RESULT: PASSED` / `RESULT: FAILED`,
counts, top findings) prints in the terminal the moment the run ends.

Defect IDs are stable across runs (derived from module + target + action +
category), so `DDOC-9992FBC0` refers to the same defect tomorrow.

---

## 3. Coverage map

Every full run must exercise these surfaces. Anything else is out of scope
until it is added here.

| Layer | What is clicked | Spec |
|---|---|---|
| Shell | Every sidebar nav button (by click, not by URL). Re-clicking the open item is a no-op. | `navigation.spec.ts` |
| Header | Every header control; something visible must happen (panel, overlay, or view change). | `navigation.spec.ts` |
| Module landing | Each crawled hash: content rendered, no error screen, no blank view. | `crawler.spec.ts` |
| Tabs | Every tab strip on the landing view, including the already-open tab (this app rewrites `?tab=` on re-click). | `crawler.spec.ts` |
| First-row detail | First register row → detail view → its sub-tabs → `#record?tab=` deep link. | `crawler.spec.ts` (`drilldown`) |
| Create form | Labeled create buttons (header + main) before Plus-icon-only. Fill every field. **Every** dropdown in the form (no cap). Submit. | `crawler.spec.ts` |
| Edit drawer | One edit control per module (pencil / "Upraviť"). Dropdowns inside, no submit. | `crawler.spec.ts` |
| Page filters | Filter / status dropdowns on the landing view, capped (they mutate the view). | `crawler.spec.ts` |
| Pinned journeys | Chrome Recorder JSON in `tests/recordings/`. | `recorder.spec.ts` |
| View size | Every module at the four reference screens (390 Compact, 1440 Compact, 1920 Normal, 2560 Big) with the size forced through `localStorage.ccrm_view_size`. Reports `TEXT_BELOW_FLOOR`, `HORIZONTAL_OVERFLOW`, `UNUSED_WIDTH`, `CONTROL_TRUNCATED` and `ASIDE_CHANGED`. Report-only unless `VIEW_SIZE_BLOCKING=1`; see `docs/VIEW-SIZE.md` §9.2. | `viewSize.spec.ts` |
| Module setup wizard | Opens by itself for the first admin of a fresh workspace only (never an existing admin, a non-admin, or a new admin on a workspace already in use); the draft starts from the workspace's current `disabledModules`; Confirm hides modules from the Sidebar and Start menu and survives a reload; "Decide later" / Escape leave them untouched and the wizard does not return; the Settings button opens it pre-filled; keyboard (Tab stays inside, Space/Enter toggle); Confirm refused when every module is off; 1 column at 390 / 2 at 1440 with no horizontal scroll. Also opened in the dark-mode overlay audit. | `moduleSetupWizard.spec.ts`, `darkmode.spec.ts` |
| Dark mode | Every module, plus the client drawer and the new-lead modal, opened with the appearance forced to dark. Every run of text is measured against the surface actually behind it; anything under 3:1 is a defect. | `darkmode.spec.ts` |

`#dashboard` and `#tasks` are the same view. Only `#dashboard` is crawled;
navigation still clicks both sidebar items.

Modules crawled: Dashboard, Leads, Clients, Projects, Warehouse, Financial,
Meetings, Files, Email, Automation, Updates, Settings.

---

## 4. What each check asserts

Every check is written as an expectation, never as a bare symptom.

**Dropdowns** get the deepest treatment, because "looks opened but it's not
visible" is the bug class this suite was built for. For each one: does the
panel mount, does it have real dimensions, is it painted, is it inside the
viewport, is any part of it covered by another layer, is it cropped by an
overflow ancestor, does it have options, and does choosing one apply it.
Geometry is only read after the enter animation has settled.

Occlusion is diagnosed by resolving **both** the panel and the covering element
to their nearest *stacking context* (`tests/e2e/helpers/diagnostics.ts`), so the
report names the layer whose z-index has to change rather than whichever button
happened to be under the probe point.

`INTERACTION_FAILED` at **LOW** after a sticky search/filter bar intercepts a
click is a harness scroll artefact. `UNCAUGHT_EXCEPTION` from `shadergradient`
(and other `node_modules` throws) is **LOW** third-party noise. Do not treat
those as product defects.

---

## 5. Chrome DevTools Recorder

Recording and crawling do different jobs. The crawler **discovers** bugs nobody
thought to look for. A recording **pins** a known journey so it can be re-checked
cheaply forever — and lets a non-engineer contribute a test case without writing
code.

To add one:

1. Chrome → DevTools → ⋮ → More tools → **Recorder** → *Create a new recording*.
2. Perform the journey, stop, then **Export** → *JSON*.
3. Save it into `tests/recordings/`.
4. `npm run test:qa:recorder`.

Target controls **by field label**, not by "first listbox". The bundled
`add-task-deadline-time.json` starts on the dashboard, fills every create-task
field, and clicks **Čas termínu** by its label.

Real Chrome exports are supported, including all of Chrome's selector dialects
(`aria/`, `text/`, `pierce/`, `xpath/`, plain CSS) and step types (`navigate`,
`click`, `doubleClick`, `hover`, `change`, `keyDown`/`keyUp`, `scroll`,
`waitForElement`, `waitForExpression`, `setViewport`). Recorded absolute URLs are
rewritten onto the base URL under test.

Replays are not just selector checks: after **every** step the runner re-applies
the error-screen and dropdown-visibility analysis.

---

## 6. Test data

The suite never touches a real backend. `tests/e2e/helpers/fixture.ts` mocks
`/sync.php`, `/api/*` and `/upload.php` and seeds a full dataset — clients,
leads, tasks, projects, warehouse items, movements, invoices, documents — so
every register has rows and every detail view is reachable. Writes are
acknowledged and discarded, which is why the crawler is free to submit forms.

Two things to know when editing it:

- `installed: true` is **mandatory**. `App.tsx` gates `applyServerData()` behind
  that flag, so a payload without it leaves every collection empty and the whole
  suite silently audits empty states.
- If a module reports `VIEW_RENDERED_EMPTY` for its register, add a record for it
  here rather than accepting the gap.

---

## 7. Instructions for AI agents

When asked to test the app, audit buttons, or check for UI errors:

0. **Pick the scope deliberately, and say which you ran.**
   `node scripts/qa/run-qa.mjs --files <files you changed>` covers your change
   and is the right answer for "does my change work?".
   `npm run test:qa:full` is for "is the whole app still fine?" — a release, a
   deploy, or an explicit request for a full audit.

   A full run is ~27 tests driving parallel Chromium instances; measured on a
   12-core machine it took 87% of the CPU for several minutes and made the
   desktop unusable. Do not start one to check a one-module edit, and do not
   start one unprompted after every change. If you think a full run is
   warranted and the user did not ask for one, say so and let them decide.

1. Run `node scripts/qa/run-qa.mjs --files <files you changed>`
   (add `npm run test:qa:setup` first if Chromium is missing). Exit 2 (not
   admitted) means commit with a `QA: pending` line instead of waiting; exit 3
   means you forgot `--files`. See `.agents/rules/qa-before-ship.md`.
2. Read `test-results/qa-audit-report.md` — start with the summary table.
   If this was a partial run, also read `qa-audit-report-latest-full.md`.
3. For each defect, open the screenshot and trace the finding to the component in
   `src/`. The report's proposed fix is a starting hypothesis, not a verdict:
   confirm it against the source before acting.
4. Report back as **observed symptom → root cause → proposed fix**, grouped by
   root cause rather than by defect, since one cause usually produces several
   findings (a single z-index mismatch surfaces as every dropdown in that drawer).
5. Distinguish app defects from suite gaps. `INTERACTION_FAILED` at LOW severity
   and `VIEW_RENDERED_EMPTY` on a register usually mean the harness needs work,
   not the app. Third-party `shadergradient` throws are LOW noise.
6. Do not "fix" a defect by loosening the check.
