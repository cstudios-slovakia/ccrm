---
description: What every agent must check before a change that saves, deletes or overwrites stored data can ship
---

# Data safety: nothing is deleted, reset or overwritten by accident

**This rule applies to every agent (Gemini, Claude, Cursor, Codex, any other) and every person.**
It is the checklist for any change that writes to the database. If one item below cannot be
ticked, the change does not ship.

Why: on 2026-12-15 one browser tab sent an ordinary save from an empty copy of the data. The
server read "missing" as "deleted" and wiped leads, clients, projects, employees, salaries,
finance and four of five user accounts. A day earlier the same kind of save reset the profit/loss
table. The same wipe had happened on 2026-07-06 and 2026-07-10 and was only limited, not removed.
Design, phases and inventory: [`docs/SYNC-SAFETY.md`](../../docs/SYNC-SAFETY.md).

## When this rule applies

Read it before you touch any of these:

- `public/sync.php`, or any `public/api/*.php` that inserts, updates or deletes;
- the save path in the browser: `src/App.tsx` (push and pull), `src/utils/sync*.ts`,
  `settingsDelta.ts`, `recordVersions*.ts`, `recordDeleteApi.ts`, `deleteListRecord.ts`,
  `undoable.ts`, `src/hooks/usePendingPushReplay.ts`;
- a new kind of record, a new list saved with a record, or a new settings key;
- a migration, a `php kprnq` command, an import or a script that changes existing rows;
- the AI connector (MCP) write and delete tools;
- any work on a live install's database.

## The rules

1. **Absence is never an instruction.** A missing key, an empty array, `null`, an empty string or
   a default value in a request means "not sent", never "delete this" or "clear this". Code that
   deletes or blanks stored data because the request did not contain it is forbidden.
2. **A deletion is an explicit request for one record.** The browser deletes through
   `api/record_delete.php` (`recordDeleteApi.ts`, `deleteListRecord.ts`, `undoable.ts`), the
   connector through `record_delete_lib.php`. `sync.php` never runs `DELETE FROM` on a business
   table. The only exceptions are the child lists in `CHILD_REWRITES`
   (`scripts/agent/sync-delete-guard.mjs`), each with its written reason.
3. **Every deletion can be undone and traced.** The full record goes to the recycle bin
   (`deleted_records_snapshot.php`) before it is removed, and the audit log names the person.
4. **A setting is changed only with proof that the tab loaded it.** Settings and roles go through
   `settingsDelta.ts` and `settings_write_guard.php` (`settingsBase`). A save without that proof
   changes no setting. Never write a default over a stored value.
5. **A tab does not save before it has loaded.** No push before the first successful pull after
   sign-in, user switch or reload. State that is empty because it is not loaded yet must be
   impossible to tell apart from nothing to send.
6. **An old copy does not overwrite a newer one.** Collections under record versions send
   `recordBase`; the server refuses a save based on an older version. Every server writer of such
   a table calls `ccrm_bump_version()` (`record_versions.php`).
7. **Bulk changes are capped and announced.** A request that deletes many records is refused or
   raises the alarm e-mail (`delete_alarm.php`). Do not add a path around it.
8. **Existing rows are rewritten only with a backup and the owner's go-ahead.** A migration,
   command or script that changes or deletes user data states what it changes, is idempotent,
   and is run on a live install only after a dump (`php kprnq backup`) and explicit approval.
9. **A guard is never loosened to make a check pass.** Do not add a table to `CHILD_REWRITES`, an
   entry to a baseline or an exemption without the reason written beside it and a review.

## Checklist: a new record type, list or settings key

- [ ] Deleting it goes through `api/record_delete.php`; it is in `ccrm_record_delete_entities()`.
- [ ] It is snapshotted to the recycle bin and can be restored (`ccrm_deleted_entities()`).
- [ ] `sync.php` only inserts and updates it; a row left out of a save stays.
- [ ] A list saved with a parent record is rewritten only from that parent, and is listed in
      `CHILD_REWRITES` with its reason.
- [ ] Its table is under record versions, or the reason it is not is written in
      `docs/SYNC-SAFETY.md` (phase 6).
- [ ] A new settings key is covered by the settings write guard.
- [ ] The inventory in `docs/SYNC-SAFETY.md` ("every collection a save carries") has its row.
- [ ] The 4-place column rule is followed
      ([`database-schema-and-sync.md`](database-schema-and-sync.md)).

## What to run before the change ships

| Check | Command | Must show |
| --- | --- | --- |
| Type-check, unit tests, guards | `npm run check` | all stages PASS, including "sync never deletes" and "record versions" |
| Deletes, recycle bin, alarm, settings, versions on a real database | `scripts/test-record-delete-db.php`, `test-recycle-bin-db.php`, `test-delete-alarm.php`, `test-settings-write-guard.php`, `test-record-versions-db.php` (throwaway database, see `docs/TESTING.md`) | every case ok |
| Incident replays against a running server | `node scripts/probe-persistence.mjs` | no failure in the replay groups |
| Two browsers on one record | `npm run sync:backend`, then `node scripts/e2e-two-tabs/run.mjs --tag <tag>` | 8/8, when the change touches the save path |
| Affected screens | `node scripts/qa/run-qa.mjs --files <changed files>` | no new finding |

Record versions (rule 6, the "record versions" stage, `test-record-versions-db.php` and the two-tab
test) arrive with the release after 1.14.38. Where those files are not in your branch yet, say "not
present"; the other rules and checks apply in full.

Report which of these you ran and what they showed. "Not run" is a valid answer; "should be
fine" is not.

## Questions a reviewer asks of every such change

1. What happens when this code receives an empty list, a missing key or a tab that has not
   loaded yet? Show the line that makes it harmless.
2. Can one request remove or blank more than the person explicitly chose? If yes, what stops it?
3. If two people edit the same record, whose change survives, and is the other one told?
4. If this goes wrong on a live install, how is the data brought back, and how long does it take?
5. Is there a test that replays the failure, and does it fail without the fix?

## Working on a live install

- Dump first (`php kprnq backup`, or `mariadb-dump` of the tables you touch), check the dump is
  not empty, and say where it is.
- Never run `DELETE`, `TRUNCATE`, `DROP` or an `UPDATE` without a `WHERE` on a live database
  without the owner's explicit approval for that statement.
- A restore inserts missing rows and never overwrites newer ones. Compare `system_settings` too:
  a restore of records alone misses settings.
- Passwords, keys and tokens never go into a file, a commit, a log or a chat message.

## Stop and ask the owner when

- a change needs a save to delete or clear something after all;
- a guard, cap or baseline has to be relaxed;
- existing user data has to be rewritten, merged or removed;
- a check from the table above fails and the cause is not in your change.
