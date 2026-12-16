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
| 4 | Explicit deletes: one request per deleted record; a save can never delete | open |
| 5 | Incident replay tests and a guard check in `npm run check` | open (with phase 4) |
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

### Phase 4: explicit deletes

- Every Delete in the UI calls `ccrm_delete_record_for_user()` through one endpoint
  (`api/record_delete.php`), one record per call (a bulk delete sends its ids in one call that is
  still a list of explicit ids, with the permission checked per record). The Undo window stays:
  the request leaves when the window closes.
- `sync.php` stops deleting: no delete-by-omission, no `deleted` block. Old tabs get
  `reloadRequired`.
- `syncDiff.ts` no longer computes deletions; the wipe breaker and the server caps of phase 0 stay
  as a second line until every install runs phase 4.

### Phase 5: tests

- Replays of 2026-07-06, 2026-07-10 and 2026-12-15 against the real `sync.php` (persistence probe)
  and in unit tests: empty tab, stale tab, switched account, sign-in.
- A check in `npm run check` that fails when `sync.php` contains a DELETE of a business record
  outside the delete library.

### Phase 6: record versions

- Business tables get `version` (bumped on every write). The client sends the version it edited;
  the server refuses a write based on an older one and returns the current row; the tab shows
  "changed by someone else" and keeps the user's text for a retry.
- Replaces the `baseSyncedAt` clock comparisons for rows that have a version.
