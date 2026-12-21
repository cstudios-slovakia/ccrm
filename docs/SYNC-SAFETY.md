# Sync safety: no browser can delete or silently overwrite data

One file owns this work: the reason, the decisions, the phases and their status.
When asked to "make sync-safety phase N", follow Part A.

## Why

On 2026-12-15 one browser tab deleted almost every record of an install (crm.cstudios.sk); the same
wipe had happened on 2026-07-06 and 2026-07-10. The cause is the design the app has had since its
first version: **each tab's copy of the data is the master copy, and a record missing from a save
counts as deleted.** Every incident so far was answered with a guard (a threshold) on one code path.
This plan removes the mechanism and makes any future accident cheap to undo.

Incident report: https://claude.ai/artifact/83Bjh6DxD5kqWm925HNPBS

## Status

| Phase | What | Status |
| --- | --- | --- |
| 0 | Guards: server caps on named deletes, client wipe breaker (v1.14.37) | done 2026-12-16 |
| 1 | Backups we control: hourly dump, `php kprnq backup`, update warns | built, cron per install pending |
| 2 | Recycle bin: full snapshot of every deleted record, Restore in Settings | built |
| 3 | Alarm: e-mail when a request deletes many records or a mass delete is refused | built |
| 4 | Explicit deletes: one request per deleted record; a save can never delete (and never resets a setting) | built 2026-12-16 |
| 5 | Incident replay tests and a guard check in `npm run check` | built 2026-12-16 (probe written and run on a scratch stack, not on the dev stack) |
| 6 | Record versions: a save based on an old version is refused, not applied | built 2026-12-17 for 10 tables (tasks, templates and the unguarded collections follow); needs a browser pass |

Phases 1, 2 and 3 touch disjoint files and run in parallel. Phase 4 follows them (it writes through
the recycle bin). Phase 6 followed phase 4 (same files).

## Part A: how a phase is made

1. The session orchestrates; `ccrm-implementer` agents (own worktree, at most 3 at once) do the
   work from a self-contained prompt (`docs/prompts/_TEMPLATE.md`).
2. The orchestrator merges one branch at a time, runs `npm run check` and one scoped QA run on the
   merged result, has `ccrm-reviewer` read any schema or sync diff, then updates the table above.
3. No build and no deploy without the owner saying so.

## Part B: decisions

- **Retention of the recycle bin:** 30 days, then pruned.
- **Who may restore, and who gets the alarm:** the same people, by *permission*: edit on
  `pm_managers` (Admin always), exactly what `api/deleted_records_admin.php` checks, so nobody is
  e-mailed a link that answers 403. Never by role name: roles are custom per install.
- **Alarm threshold:** more than 20 records deleted by one request, or any refused mass delete.
  At most one e-mail per 10 minutes per install.
- **Backups:** hourly, kept 7 days (daily ones 14 days as before), in `~/db_backups`. An off-site
  copy is a per-install setting, off by default.
- **A deletion is an action, never an inference.** After phase 4 the server ignores `deleted`
  blocks and omitted rows in saves from current clients, and refuses them from old tabs with a
  "reload the page" answer.
- **People are referenced by id** (`.agents/rules/identify-by-id.md`); a name is stored only as a
  label beside the id.

## Part C: phases

### Phase 1: backups

- `scripts/backup/db_backup.php` grows an hourly tier (`ccrm_hourly_*`, 7 days) beside the daily one.
- `php kprnq backup` runs one now; `php kprnq backup status` shows the newest dump and its age.
- `php kprnq update` warns (never blocks) when the newest dump is older than 26 hours, and prints
  the cron line to install.
- README section "Backups": cron lines, restore steps, the off-site option.
- Per install, by hand after the release: add the cron line (shared hosting has no API for it).

### Phase 2: recycle bin

- `deleted_records` gains `snapshot` (the whole row plus its dependent rows, JSON), `batch_id`
  (one per request) and `deleted_by_id`. The 4-place rule applies.
- Every hard delete that leaves a tombstone stores the snapshot first.
- `ccrm_restore_deleted()` puts a record back with its dependent rows, in one transaction, and
  refuses when the id exists again.
- Settings gets "Deleted records": list, search, who and when, Restore for one record or for a
  whole batch. Three languages.
- Rows older than 30 days are pruned (not on the poll path).

Built, then hardened after an independent review (2026-12-16):

- **Bounded snapshots:** children are streamed row by row with a byte budget of
  `min(4 MB, max_allowed_packet - 64 KB)`; rows over it are left out and the summary says
  `children_omitted` (the list shows "Incomplete copy" and the confirm dialog says so). Cascades are
  followed down several levels; the foreign keys are read once per request; the per-record cost is a
  handful of queries. The counts the list shows live in `deleted_records.summary`, so the list never
  reads a snapshot.
- **Restore in chunks:** `restore_batch` restores ~100 tombstones per request (own transaction, safe to
  repeat, cursor `after_id`), the screen shows progress, and a final `relink_batch` pass puts back the
  "set NULL" references of children restored in a later chunk. A missing parent that waits in the same
  batch is restored first, so "Restore all" keeps the links; a link that stays empty, a row that could
  not come back and an incomplete copy are counted and shown.
- **Not closed here:** a stale tab can still delete a restored record again through a NAMED delete (a
  delete-by-id in its save). Only phase 4 (explicit deletes, no deletes inside a save) closes that.

### Phase 3: alarm

- A request that deletes more than 20 records, or a mass delete the breaker refused, sends one
  e-mail to the people in Part B: who, when, which tables, how many, and where to restore.
- Sent after the response (shutdown function), fail-soft, rate-limited. It releases the session lock
  first, ends the response (FPM `fastcgi_finish_request`; mod_php `Content-Length` + `Connection:
  close` when the output is still plainly buffered) and starts no new e-mail after 20 seconds.
- A setting turns it off or adds an address.

Built: `public/api/delete_alarm.php` (counting, shutdown function, rate limit, recipients by permission, texts in en/sk/hu), settings block
`DeleteAlarmSettings.tsx` in Settings → Audit log (`api/delete_alarm_settings.php`, administrators only; keys in `entities_overview.md`), check
`npm run test:delete-alarm` (scratch database). A refusal of fewer than 2 rows is the breaker's everyday work and does not alarm.

### Phase 4: explicit deletes (built)

What now holds, on the server and in the app:

- **A save never deletes a business record.** `sync.php` has no delete-by-omission, no `deleted` block, no
  breaker around them, no user-delete block. The `DELETE FROM` calls left in it are child rewrites only (table
  below). A `deleted` block, or the omissions of a legacy (v1) full snapshot, is ignored and reported back
  (`api/sync_deletes_ignored.php`): the ids go into `conflicts` and `deleteBlocked`, and the response carries
  `deletesIgnored: true` and `reloadRequired: true`.
- **A deletion is its own request**: `POST api/record_delete.php` with `{items: [{entity, id, registry?}]}`, answered
  per item (`deleted`, `not_found`, `refused`, `failed`). The permission is checked per record (same rules as the
  MCP, see `docs/MCP-DELETES.md`), every delete is one savepoint, and each writes its recycle-bin snapshot. No
  threshold applies: the person named the record. The mass-delete caps of phase 0 (`ccrm_filter_mass_delete`,
  `CCRM_MASS_DELETE_*`, `CCRM_NAMED_WIPE_*`) now only guard the other callers (the MCP tools).
- **The app** deletes through `src/utils/recordDeleteApi.ts`. The Undo window stays (`undoable.ts`): the request leaves
  when it closes. If every item is refused the delete reverts and a toast says so; if only some are, the rest stay
  deleted, a toast names the failure and the tab pulls. `syncDiff.ts` computes no deletions, and the client wipe breaker
  (`isLikelyWipe`) is gone with them. `payload.syncProtocol` is always 2.
- **What an old tab sees.** An old bundle still sends `deleted` ids. It gets `conflicts` (it pulls and shows its
  "Some changes were not saved on the server" toast) and `deleteBlocked` (it keeps the old baseline, the pull
  re-baselines from the server, no loop). `reloadRequired` and `deletesIgnored` are unknown to it and ignored. The
  record it tried to delete is back after the pull, and the person deletes it again with the new bundle. This was
  reasoned from the old client code, not run against a real old bundle. A tab that still holds an old bundle cannot
  delete anything until it reloads; that is the intended failure.
- **Orders** keep their own explicit `DELETE api/orders.php` (permission-checked, one id). Tasks keep `api/task.php`.

#### Inventory: every collection a save carries

| Collection | Delete path | Status |
| --- | --- | --- |
| leads (clients too) | `lead` | switched |
| projects | `project` | switched |
| projectTypes | `project_type` | switched |
| tasks | `api/task.php` (own endpoint, unchanged) | already explicit |
| recurringTasks | `recurring_task` | switched |
| meetingNotes | `meeting` | server entity only: the UI archives a note, it has no hard delete |
| customDashboards | `custom_dashboard` | server entity only: no delete in the UI |
| warehouses / suppliers | `warehouse` / `supplier` | switched |
| warehouseItems | `inventory_item` | switched |
| warehouseBatches / Movements | `warehouse_batch` / `warehouse_movement` | server entities only: no delete in the UI |
| warehouseStock | no delete in the UI; rows go with their item or warehouse (DB cascade) | not applicable |
| financialCategories / Records | `financial_category` / `financial_movement` | switched; the movement an invoice owns (`fr-inv-<id>`) is removed with the invoice by the server, and by a `financial_movement` delete when the invoice is cancelled, rejected or retyped (see below) |
| clientCategories / clientContacts | `client_category` / `client_contact` | switched |
| offerCategories / invoicesOffers / aiCustomTemplates | `offer_category` / `invoice_offer` / `offer_template` | switched |
| employees / employeeSalaries / employeeVacations | `employee` / `employee_salary` / `vacation` | switched |
| orders | `api/orders.php` | already explicit |
| supportContracts / tickets | `support_contract` / `ticket` | switched in review (2026-12-16): deleting a ticket or a contract, and turning a project's retainer off, only removed the record from the screen before; now `deleteListRecordNow` (`utils/deleteListRecord.ts`) sends the request |
| unifiedEntriesData rows | `unified_entry_row` (with `registry`) | switched |
| users | `user` | switched; a user row without an id cannot be deleted by name |

Any collection a deletion names must be in `RECORD_DELETE_ENTITY` (`utils/recordDeleteApi.ts`) or in `OWN_ENDPOINT_COLLECTIONS` (tasks: `api/task.php`;
warehouse stock: the database cascades it). A deletion that would send nothing (unmapped collection, record without an id) is refused up front
with a console error naming the key, and a unit test scans `src/` so a new collection cannot be forgotten.

Review sweep of every UI removal of a top-level record (2026-12-16): all go through `record_delete.php`, `api/task.php` or `api/orders.php`
except the three above and the invoice ledger movements. Not covered by this phase and unchanged: **orders** are deleted by
`DELETE api/orders.php` (own endpoint, no Undo; its result is not checked in `ClientsView` / `OrdersView`); removing a **role** in
Settings edits the roles registry, which the roles guard below protects; deleting an **employee** does not remove its salary and leave rows
and deleting a **salary** does not remove its `fr-sal-<id>` movement (as before phase 4); deleting a **lead or client** keeps the company
contacts that point at it.

**Derived records.** The invoice bridge (`utils/invoiceFinanceBridge.ts`) used to remove an invoice's `fr-inv-<id>` movement from the tab's
state only, and the old save deleted it by omission. Now the server deletes it with the invoice (`ccrm_app_delete_invoice_movement`, tombstone
and snapshot like any delete, unsettled movements only), and `updateInvoicesOffersAndSync` sends a `financial_movement` delete for every
movement the bridge removed (cancel, reject, retype; refused: it comes back with a toast). The catch-up after the Undo window of a deleted
invoice (`ledgerHeldRef`) now has the deleted invoice to compare against; it never did before.

**Order.** Saves and delete requests share one lane (`utils/syncOrder.ts`): a delete leaves after the saves already queued, saves queued
later wait for it, and logout (`commitPendingUndos`) waits for every delete whose window just closed. A tab that is closing skips the wait and
sends every chunk at once with keepalive (within the browser's 64 KB budget; what does not fit is sent plainly and, if cut off, the record
comes back: the failure is safe).

**Second review (2026-12-17).**

- **Timeouts.** A save is aborted after 60 s (`SYNC_WRITE_TIMEOUT_MS`; a slow big install answers in ~15 s), a delete chunk after 45 s, and logout
  waits at most 20 s for the lane (`whenWritesSettled`). An abort is a network failure with an unknown outcome: the tab keeps what it was sending
  and retries (a delete is reverted and the pull settles what the server did). A closing page sends no signal.
- **Only a closing page skips the lane.** `visibilityState` is not used for it: browsers differ in whether it turns `hidden` before or after
  `pagehide`. App.tsx sets the flag (`setPageClosing`) in its `pagehide` handler BEFORE it commits the pending Undo windows; a delete that is
  queued behind a save starts at that moment (`onPageClosing`), and the lane finds it already running. A merely hidden tab keeps the lane, and
  its requests still go out with keepalive. A commit that precedes the flag (where `visibilitychange` fires before `pagehide`) is queued, then started by the flag.
- **Settings versions are read when the save runs.** `payload.settingsBase` is read inside `doPush`, in the lane, after the answer of the save
  before it was adopted, with no `await` before the body is built; two role edits (or two edits of the simplified table) queued back to back
  therefore carry consecutive versions (`syncPushOrder.test.ts` pins the order of the statements in App.tsx and the client functions).
- **Roles travel only when changed.** A save carries `roles` only when they differ from what the server last gave this tab (or this tab last
  saved: `rolesSigRef`); a registry echoed back byte-identical to the version in `settingsBase` is skipped quietly by the server (no write, no
  conflict) even when the stored registry has moved on. A real edit against a moved registry is still refused visibly.
- **Older bundles.** A save with no `settingsBase` that echoes the default (or an empty value) of a key the install never stored is skipped
  quietly (`ccrm_settings_default_echo`). Any other change it sends is refused, as before. The older bundle (`d049b935`) shows only a fixed
  local toast for a refused setting (server text is displayed for non-2xx answers only, and a refusal is a 200), so no "reload the page" text
  can reach it; this was checked in its `App.tsx`, not guessed.
- **A settled ledger entry is kept.** The `financial_movement` delete the invoice bridge sends carries `onlyIfUnsettled`; the server applies the
  settlement test of `ccrm_app_delete_invoice_movement` (paid, partly paid, or money received) and answers `status: kept`, `code: settled`.
  The app treats it as "leave it": no toast, a pull brings the entry back. A deliberate delete of the entry by name has no flag and is unchanged.
- **Refused invoices keep their ledger entries.** `notifyDeletionRefused` (pendingDeletions.ts) tells App.tsx which records the server did not
  delete; the invoice ids leave `ledgerHeldRef`, so the catch-up after the Undo window no longer deletes the movement of an invoice that stayed.
- **A pull in flight cannot undo a delete.** A released id stays hidden from pulls that began before the delete was answered (`beginPull`).
- **Early delete in the lead Undo test (investigated).** No code path was found that sends a delete before its window closes, other than the
  by-design commits (a newer Undo toast, logout, `pagehide`, and the page turning `hidden`, which commits every pending window since
  v1.11.164). The test measured its margin from when Playwright saw the toast, not from when it mounted: the 1.2 s hold completes at ~0.6 s,
  so on a loaded runner the hold, two polling expects and a fixed wait used up the 2.5 s margin. The spec now asks the page for the toast's age.

**What remained after phase 4 (closed by phase 6 for ten tables).** Child rewrites (a project's timeline, Gantt rows and managers, a meeting
note's action items, an invoice's lines) could still erase another tab's edits when a stale tab saved that parent: the parent is upserted, its
children are replaced from the tab's copy. Phase 6 refuses the whole record, children included, when the tab's copy is out of date.

Child rows still rewritten by `sync.php` (the guard `scripts/agent/sync-delete-guard.mjs`, allow-list `CHILD_REWRITES`,
fails `npm run check` for any other `DELETE FROM`). None can remove a parent, because the parent row is upserted and
never deleted there; an empty or half-loaded tab can at worst empty the children of a record it itself sends:

| Table | Why it cannot wipe a parent |
| --- | --- |
| project_managers, project_employees | links of one project, rewritten from that project only when it is in the save |
| lead_categories, task_tags | links of one lead or task, same |
| meeting_tasks, warehouse_movement_items, invoice_offer_items, order_items | lines of one parent, replaced from that parent |
| ticket_messages | only the ids the tab names in `removedMessageIds` (the agent removed the entry); a message merely missing from the tab's list is never deleted (phase 6, second review) |
| ticket_task_links | links of one ticket |
| project timeline / Gantt tables | replaced from the project, inside a savepoint |

#### Settings are not reset by a save

The 2026-12-14 and 2026-12-15 pushes also reset stored settings (lead states, sources, categories, divisions, statuses,
integrations configuration, finance mode, the simplified table, bank balances) to the install defaults. Two layers:

- **The tab sends a setting only when it changed it** (`src/utils/settingsDelta.ts`). After each pull the tab takes a
  per-key baseline; a save carries only the keys that differ from it, and none before a pull for the signed-in user
  (the epoch check also drops a push built from a render that predates the last pull). The finance blobs and the
  employee settings follow the same rule, and a missing signature no longer means "send".
- **The server refuses a reset** (`api/settings_write_guard.php`). A write that empties a stored value, replaces it with
  an install default (in any of the three languages), or keeps fewer than half of its filled leaves, is applied only when
  the request echoes the version it was based on (`settingsBase`, the keyed hash the GET returned in `settingsVersions`).
  Otherwise the key is skipped (`permissionSkipped: settings:KEY`, `conflicts.settings`, audit `settings.reset_refused`)
  and the tab pulls. Emptying a list on purpose still works, because the tab then holds the matching version. What counts as
  reset-like is a heuristic; a stored value that is itself a default is never a reset.
- **A save with no `settingsBase` changes nothing** (review, 2026-12-16). The heuristic misses non-empty default-ish maps (task state
  colours, the language), so an older bundle, which sends no `settingsBase`, is refused for every setting it would change; a value the key
  already holds is no change. It is told through the usual channel (`permissionSkipped`, `conflicts.settings`: its "not saved" toast and a
  pull). A current tab always sends the map (empty = "nothing stored"); a key missing from it means "absent", accepted while the key is absent.
- **The employee settings and the roles registry are under the same guard.** The employee settings follow the reset rule (judged on the
  blob the tab sent as well as on the stored result, because the time tracking defaults merged in would make an emptied blob look filled).
  The roles registry (`ROLES_RBAC`) is written only when the save carries the version of the stored registry: a stale admin tab's echo
  can no longer overwrite roles a colleague saved (audit `roles.write_refused`); an identical registry is no write and no audit line.
- **The tab adopts the versions of what it wrote.** Every answer carries `settingsWritten` (version of each key that save wrote or found
  already holding the value) and the tab merges exactly those into its `settingsBase` (`adoptWrittenVersions`), whichever block carried
  them. Before, only a save that carried the settings block refreshed it, so the second edit of a finance blob or the employee settings
  echoed an old version and was refused as a reset. The full `settingsVersions` stays in the answer for the previous build.
- **Who is told which versions.** `settingsVersions` lists only the keys the person may write (`ccrm_settings_keys_by_permission`, the one
  list the save also checks; finance keys, employee settings and roles by their permission), never `VAPID_KEYS`, `GITHUB_WEBHOOK_SECRET` or any
  other row that is no setting of the app. A version is an HMAC of the stored text under a key derived from the install's secret key, so
  a stored blob that holds a secret in the clear (the time tracking credentials) cannot be used to confirm a guessed secret; after a
  legitimate edit the tab holds the new version from `settingsWritten`, so the echo matches.

### Phase 5: tests (built)

- `npm run test:unit`: `syncNeverDeletes.test.ts`, `recordDeleteApi.test.ts`, `settingsDelta.test.ts`, updated
  `syncDiff` and `pendingDeletions` tests.
- `npm run test:record-delete:db` (scratch database): permissions, cascades, per-item results, batches, the alarm.
  `npm run test:settings-guard`: the reset heuristic, no database.
- `scripts/agent/sync-delete-guard.mjs` inside `npm run check` (step "sync never deletes"): fails on a `DELETE FROM` of a
  business table in `sync.php`, on one outside the child allow-list, and on a call to the library delete helpers. On the
  old `sync.php` it reported 29 problems.
- `scripts/probe-persistence.mjs` deletes through the endpoint and replays the incidents against the live `sync.php`:
  (a) an empty v2 state naming every record, (b) a legacy full snapshot with empty collections, (c) a users block
  naming every account and a legacy snapshot with no users, (d) a post-login push with empty refs and default settings
  over seeded non-default settings, (e) a reset with and without the proof of load. Each asserts zero rows lost across
  17 tables, zero passkeys and remember tokens lost, and that the response tells the tab. A sentinel runs first and
  stops the replays if the server still deletes through a save.
  Review additions: an old bundle's save with no `settingsBase`, two consecutive edits of every guarded key (settings, mode, table,
  bank anchors, employee settings) including emptying, stale roles refused / current roles written twice, the versions list.
  The probe serves the dev stack on :8085 (the main checkout), which a worktree cannot reach: it was run (118 checks, 0
  failed) against a scratch MariaDB with the worktree's PHP mounted in a container, not on the dev stack.

### Phase 6: record versions (built)

A stale tab can no longer overwrite a newer edit of a record, or erase the child lists another tab wrote under it.

**Design in five lines**

1. **Where the version lives.** `version INT UNSIGNED NOT NULL DEFAULT 0` on ten tables (below), added by the four-place rule (`CREATE TABLE`,
   migration, healing in `sync.php` before the transaction, `entities_overview.md`). Code: `public/api/record_versions.php`; client:
   `src/utils/recordVersions.ts`.
2. **How it is bumped.** `sync.php` bumps a record it really wrote (its stored content changed, it is new, or a child list of it changed; a carried
   project counts as written). A record it skipped (no permission, outside the scope, refused by the clock guard) or re-wrote with the same content is
   not bumped and is not in the answer. Every other writer calls `ccrm_bump_version($pdo, $table, $id)` after its write. The bump is
   `version = version + 1, updated_at = updated_at`, so the clock guard and the change feed behave as before. No trigger exists in this code base
   and the PDO is created in `config.php`, so a mechanical guard stands in (below).
3. **What the client sends.** The pull returns `recordVersions[collection][id]` for the records it returns. A save carries
   `recordBase[collection][id]` for each changed record the tab holds a version for. The tab keeps versions beside its baseline (never inside the
   records), reads them when the request is built inside the ordered lane and adopts the `recordVersions` of the answer before the lane releases the
   next save.
4. **What a conflict does.** After `beginTransaction()` the server locks the named rows that EXIST (`SELECT ... FOR UPDATE`, ids sorted; which exist
   was read before the transaction opened, `ccrm_rv_probe()`, because a locking read of a missing id takes a gap lock and two creators deadlock) and
   compares each base with the stored version. A deadlock or lock wait (1213 / 1205) in that step is retried up to three times. A mismatch removes the record from the payload (so no loop writes it and none rewrites its children) and reports
   its id in the existing `conflicts` channel: the tab keeps the old baseline, re-pulls and shows the existing "not saved" toast. The rest of the
   save is applied. A record whose version was proved skips the clock guard.
5. **Rollout.** A request with no `recordBase` (older bundle, new record, no version pulled yet) is not compared: the clock guard of the four
   tables that had one stays, everything else behaves as before. A stored 0 is an ordinary version. A new bundle against an older server or an
   unmigrated worker sends a key the server ignores and gets no versions back, so it sends none. A database without the column is healed by the first
   save that carries the table; until then the pull omits that collection and bumps are quiet no-ops.

**Inventory: tables covered**

| Table (collection) | Written by | Child lists a save rewrites under it |
| --- | --- | --- |
| `leads` | sync.php, lead_save_guards (rename links), lead_attributes, pipeline, lead_quiet, MCP | `lead_categories` (timeline events are appended and merged: not a rewrite) |
| `projects` | sync.php, project_scope, realtime_session, workflows_engine, clickup, record_delete_modules_lib, MCP | `project_managers`, `project_employees`, the project Gantt table, the project timeline, custom data |
| `employees` | sync.php, employee_files, my_employment, MCP | none |
| `employee_salaries` | sync.php, MCP | none |
| `financial_records` | sync.php (a salary expense it derives is marked), agency, agency_lib, MCP | none |
| `invoices_offers` | sync.php, offer_document, MCP | `invoice_offer_items` |
| `meeting_notes` | sync.php (and its action items, through the child bumps), MCP | `meeting_tasks` |
| `warehouse_movements` | sync.php (MCP only inserts a movement with its lines) | `warehouse_movement_items` |
| `orders` | sync.php, api/orders.php, MCP | `order_items` |
| `tickets` | sync.php (also when a completed task resolves it), tickets.php, ticket_widget, MCP | `ticket_task_links` (client and system messages are appended and kept) |

**Left on the clock guard, stated plainly.** `tasks` and recurring templates (their own endpoint `api/task.php` and about twenty writers, a clock
guard with its own child bumps, and a version would have raised false conflicts there). Leads, tasks, recurring templates and meeting notes keep the
`baseSyncedAt` comparison for every request that sends no version. Every other collection of the phase 4 inventory (project types, custom
dashboards, warehouses, suppliers, stock, financial categories, client categories and contacts, offer categories, AI templates, vacations, support
contracts, users, unified entries) had no guard before and has none now. No table lost the protection it had.

**Principles that decide what bumps.** A record the tab sent counts as written. Appended, safely merged rows (lead timeline events, ticket client
messages) do not move their parent. A writer that keeps `updated_at = updated_at` on purpose (backfills, bookkeeping) is not an edit and does not
bump. A plain `INSERT` does not bump (a new row starts at 0; the first write after it counts). A restore from the recycle bin bumps, so a tab that
held the record before it was deleted is refused.

**The guard.** `scripts/agent/record-version-guard.mjs` (step "record versions" of `npm run check`, unit test beside it) fails on an
`UPDATE` / `REPLACE` / upsert of a versioned table, or a rewrite of one of its child lists (`ccrm_rv_child_tables()`), under `public/` that is not
followed by `ccrm_bump_version(` or `ccrm_rv_mark(`, unless it carries `updated_at = updated_at` or an `rv-exempt: reason` comment; on a file that
calls the helpers without requiring the module; and on a table of the registry whose `CREATE TABLE` lacks the column.

**Review fixes (false refusals).** A refused save is discarded when the tab re-pulls, so each way a tab could be refused for nothing was closed. The
rule for every choice: when in doubt fall back to what happened before phase 6 (no base: the clock guard or a plain write), never refuse.

| Finding | What happened | Fix |
| --- | --- | --- |
| Lost answer | the server committed and bumped, the tab kept its base, the retry (and everything typed since) was refused | `settleRecordVersions()` (`recordVersions.ts`) drops the bases a save carried on a timeout, a dropped connection, an error status or an unreadable body; the retry goes without them and its answer brings fresh versions |
| Gap locks | `FOR UPDATE` on ids that do not exist; two creators deadlocked, `sync.php` answered 500 | `ccrm_rv_probe()` reads which ids exist before the transaction opens; only those are locked; 1213/1205 in the lock step roll back and retry (3 attempts, short random pause) |
| Own `api/*` requests | approve scope, convert an order, snooze, a workflow a save started bumped a version the tab never learned | `ccrm_bump_version()` announces the records it moved in the response header `X-Record-Versions`; a fetch tap (`recordVersionsTap.ts`, installed in `main.tsx`, so no endpoint can forget) makes the tab drop its base for them; post-commit bumps are left out of the save's answer and announced the same way |
| Customer reply | the agent typing a reply was refused after the customer wrote | a client message (widget, IMAP intake) appends and does not bump; its status flip, reopen count and attachments can be overwritten by a stale save, as before phase 6 |
| Skipped records | a viewer's tab pushing normalisations bumped every record; a clock-refused record's stored version was adopted | `ccrm_rv_finish($pdo, $conflicts, $skipped)` bumps only what changed (row content, a child list, new, marked, a carried project) and answers only what was written or proved |
| Guard blind spots | literal table names only, any bump within 6000 characters, `scripts/` not scanned | per-function proximity with the right parent table, dynamic names (`proj_gantt_*`, `proj_timeline_*`, `proj_data_*`, `$ganttTable`-style variables), `scripts/` scanned, `rv-exempt:` per statement with a reason (36 today) |

Writers of the ten tables after the review: 24 files call `ccrm_bump_version()` (65 call sites; the MCP gateway, the restore, agency, clickup, orders,
tickets, project scope, my employment, lead quiet and the others). Deliberately NOT bumping, each for a stated reason: a client ticket message (an append
the sync keeps); `upload_audio.php` (the note's audio path, which the tab re-sends itself); `contact_name.php` (names derived from `name`, kept
`updated_at`); `generate_report.php` and `lead_quiet_lib.php` (server-owned columns the sync never writes); the one-off migrations and backfills
(`schema.php`, `payroll_lib.php`, `lead_client_backfill.php`, `adjustment_client_migration.php`, the project-breakdown and task-people migrations); a plain
`INSERT` of a record or of the children of a record the same request created (new row, version 0); lead timeline appends, mail filing onto client
timelines, time-tracking settling (it writes time entries, not these tables), recurring generators (tasks, not versioned) and the web-form intake
(`pipeline.php` bumps the lead it updates). The four CLI imports and seeds under `scripts/` carry an `rv-exempt:` line each.
Fixed by the review: `realtime_session.php` added Gantt rows to a project without a bump.

**Tests.** `npm run test:unit` (`recordVersions.test.ts`: bookkeeping and the lane order, a source-order assertion in `syncPushOrder.test.ts`,
`record-version-guard.test.mjs`); `npm run test:record-versions:db` on a scratch database (stale write refused, row and child list untouched,
fresh write accepted and bumped, two saves in a row, a new record, a legacy 0, healing, a writer outside sync, the pull); replays in
`scripts/probe-persistence.mjs` through `probe-record-versions.mjs` (a stale tab against a lead's categories, an invoice's lines and a project's
timeline, an old-style request, the adopted version; after the review also the retry after a lost answer, a request with a base for one record and none for
another, and the `X-Record-Versions` header of a real endpoint). The DB suite also holds the false-refusal cases (nothing written does not bump, a changed
category list does, a clock-refused record is not answered, the customer reply then the agent's reply, a bump after the answer) and the concurrency cases
(two creators, a stale and a fresh writer of one row through a second process, the 1213 retry). Run on a scratch MariaDB with this worktree's PHP in a container: the probe (161 checks), the
new suite, `test-record-delete-db.php`, `test-recycle-bin-db.php` and `test-settings-write-guard.php` all passed. A database from before the
column also worked: GET answered without versions, the first POST healed it.

**Second review (2026-12-16).** A second review found no certain defect but four gaps, closed here; each has a test that fails without the fix.

| Gap | What could happen | Fix |
| --- | --- | --- |
| A full pull undid a dropped base | a large pull in flight, the tab's own `api/*` call bumped record R and the tab dropped R's base; the pull landed with its begin-time snapshot and re-adopted the old version: the next edit of R was refused for nothing | `dropRecordVersions()` logs every drop with a sequence number; `fetchFull` takes `versionDropMark()` when the pull starts; the staged versions are adopted through `withoutDroppedSince()` (in the layout effect, so the render in between is covered too): a record dropped after the pull began stays without a base. The log keeps ten minutes. |
| Versions for records the tab never sent | a row the save derived (the salary expense of an employee save, a ticket a completed task resolved) came back in `recordVersions`; the tab adopted a version for content it had not seen, and an edit of that row before the next pull overwrote it from a stale copy | `ccrm_rv_mark($table, $id, true)` marks a derived row: it is bumped but never reported; the answer carries `recordVersionsDrop` (collection => ids) and `settleRecordVersions()` drops those bases (same channel as the header: the JSON answer). Rows the tab itself sent (child-list marks of its own parent) are reported as before. |
| A replayed push that was refused was lost silently | `usePendingPushReplay` ignored the answer; the replay keeps its `recordBase` (an hours-old body without one could overwrite newer edits), so a record edited since is refused | the hook reads the answer and calls the app's existing "not saved" toast (`NOT_SAVED_TOAST`, one text shared with the save path) when `conflicts` is not empty. NOT done: telling a replay of a save that had ALREADY committed from a real conflict. The row's stored `updated_at` is the server clock for nine of the ten tables, so no cheap comparison exists; the toast can therefore appear for a save that did land (it says "retried, or revert after refresh", and the pull that follows shows the truth). |
| Ticket messages against `baseSyncedAt` | `baseSyncedAt` advances with every save answer, not only on a pull: a customer message created between the tab's last pull and its last save answer was older than the clock, missing from the tab's list, and deleted by the tab's next save of that ticket (the bump of earlier builds used to mask it, phase 6 removed the mask) | a save never deletes a ticket message because it is missing ("a deletion is an action, never an inference"). The one UI path that removes a message (the timeline entry delete in `TicketsView`) names the id in `removedMessageIds` on the ticket, and the server deletes exactly those, of that ticket. An older bundle's removal of a timeline entry no longer reaches the database (the entry reappears at the next pull): a safe degradation, gone with the old bundles. |

**Accepted, not coded.** A save and an `api/*` bump that are in flight at the same moment can refuse the save once (the window is the duration of the
`api/*` call: the save was built with the old base, the call bumped before it ran). The tab then re-pulls and the person retries; closing the window
would need the server to know which of a tab's own requests are "its own".

**Two-tab end-to-end test.** `scripts/e2e-two-tabs/run.mjs` runs the real client in two browser contexts against the real `sync.php` and a MariaDB
container (docs/TESTING.md, 5f-6). The orchestrator's pass of it is the gate for this phase.

**What remains.**
- **Browser pass.** The client conflict flow (two real tabs, the toast, the re-pull) was exercised only through the unit tests and the probe, not in a
  browser; `scripts/e2e-two-tabs/run.mjs` is the test for it and has to be run.
- **Keeping the user's text.** A refused record is replaced by the re-pull; the unsaved edit is lost, as it already was for the four clock-guarded
  tables. Offering it back for a retry is a product decision and a follow-up.
- **Tasks, recurring templates and the unguarded collections** are the next tables to version (the registry is one array; each needs its writers
  listed and bumped).
- **Old bundle, child-only change.** An older bundle sends no base; if only a child list of a record changed and the parent row is identical, the
  server cannot see a write and does not bump. The window closes when the old bundles are gone.
- **Spurious bumps, narrowed.** Only a carried PROJECT still counts as written without a visible change (its custom data, Gantt rows and timeline are
  rewritten from the tab's copy and cannot be compared cheaply); a viewer role whose `projects` collection is refused does not bump.
- **Pull/save race.** A pull whose request started before one of the tab's own saves but answers after it re-adopts the older versions; the tab's next
  save of that record refuses itself once. Serialising pulls and saves is the fix, outside this phase.
- **Cost of the unchanged-row comparison.** `ccrm_rv_finish` reads the sent rows twice and hashes them in PHP; a first full push is heavy. A server-side
  `MD5(CONCAT_WS(...))` per table is the cheaper form; not done (the delta protocol sends only changed records, so it is rarely the full set).
- **The pull reads every id and version of the ten tables** before it reads the records (the answer is filtered to the records it returns, so nothing
  leaks); restricting the read to the visible set is a performance follow-up.
- **Header stripped.** The tab learns of its own bumps from the `X-Record-Versions` response header. A proxy that removes unknown headers makes the tab
  keep a base for a record its own request moved, so its next save of it is refused once (the old, false-refusal behaviour of the first build).
- **A replayed save** (`usePendingPushReplay`, a save in flight when the page reloaded) carries the `recordBase` of the page that died. If that save had
  committed, the replay is refused for those records (harmless: already stored, but the "not saved" toast appears, see the second review); if it had
  not and nobody edited meanwhile it is accepted.
- **A pull reads the versions first** (so a version read can only be older than the data); a save that lands between the two makes the tab's next save
  of that record refuse itself once and re-pull.
