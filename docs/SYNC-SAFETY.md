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
| 6 | Record versions: a save based on an old version is refused, not applied | open |

Phases 1, 2 and 3 touch disjoint files and run in parallel. Phase 4 follows them (it writes through
the recycle bin). Phase 6 follows phase 4 (same files).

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

**What remains (phase 6, not started).** Child rewrites (a project's timeline, Gantt rows and managers, a meeting note's action items, an
invoice's lines) can still erase another tab's edits when a stale tab saves that parent: the parent is upserted, its children are replaced
from the tab's copy. Only record versions (phase 6) close that; nothing in phase 4 does.

Child rows still rewritten by `sync.php` (the guard `scripts/agent/sync-delete-guard.mjs`, allow-list `CHILD_REWRITES`,
fails `npm run check` for any other `DELETE FROM`). None can remove a parent, because the parent row is upserted and
never deleted there; an empty or half-loaded tab can at worst empty the children of a record it itself sends:

| Table | Why it cannot wipe a parent |
| --- | --- |
| project_managers, project_employees | links of one project, rewritten from that project only when it is in the save |
| lead_categories, task_tags | links of one lead or task, same |
| meeting_tasks, warehouse_movement_items, invoice_offer_items, order_items | lines of one parent, replaced from that parent |
| ticket_messages | never past the tab's own snapshot (`baseSyncedAt` guard); client and system messages are kept |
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

### Phase 6: record versions

- Business tables get `version` (bumped on every write). The client sends the version it edited;
  the server refuses a write based on an older one and returns the current row; the tab shows
  "changed by someone else" and keeps the user's text for a retry.
- Replaces the `baseSyncedAt` clock comparisons for rows that have a version.
