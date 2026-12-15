---
description: A reference to another record is its id; a name is only a label looked up at render time
---

# Identify by id, never by name

**The rule:** a reference from one record to another (a person, a role, a status, a client, a
category, a tag, ...) is the other record's **id**. A name is a **label**: looked up from the id
when it is shown. Text may be stored next to an id only as a deliberate snapshot, never as the
thing that links records or decides who may do what.

Why: on 2026-12-02 a user was renamed "David" -> "Dávid"; a task assigned to "David" by name stayed
visible to him but he could no longer edit it, and a new account called "David" would have
inherited it. The database collation (`utf8mb4_unicode_ci`) also calls "David" and "Dávid" equal
while PHP and JavaScript do not, so server and browser disagreed about who was meant.
Inventory and status of every such reference: [`docs/ID-REFERENCES-AUDIT.md`](../../docs/ID-REFERENCES-AUDIT.md).

## Classes (use them in reviews and in the guard baseline)

| Class | Meaning | What to do |
|---|---|---|
| **A** | Reference by name that must become an id | id column + backfill + read by id, name fallback for rows without one |
| **B** | Deliberate snapshot (an invoice prints the customer name as it was), correct, but needs its id beside it | keep the text, add the id |
| **C** | Fixed enum or system constant nobody can rename (`priority`, a status *key*) | leave |
| **D** | Free text with no linking role (a title, a note) | leave |

## New code

- Store the id (`users.id`, `leads.id`, ...). If you also store the name, call it a label in the
  column comment and in `entities_overview.md`, and never compare it for identity.
- People: resolve a typed name with `api/user_refs.php` (`ccrm_user_ref_match`: exact, then a
  unique case/accent-insensitive match, ambiguous = refuse, never guess) and show
  `ccrm_user_ref_label($pdo, $id, $storedName)`. In the app compare `UserProfile.id`
  (`isSamePerson` in `utils/taskSelectors.ts`), not `.name`.
- Never compare names in SQL for identity (`WHERE owner = ?`, `JOIN ... ON name`): the collation
  folds accents and case. For a column pair use `ccrm_task_person_sql()` (id, or the name only
  where the id is still NULL).
- A deleted record keeps its last known label (shown neutrally, e.g. "deleted user"), so history
  stays readable.
- The guard `scripts/agent/name-reference-guard.test.mjs` (in `npm run check`) fails when a new
  column in `public/api/schema.php` looks like a name reference (`owner`, `*_by`, `*_name`,
  `user_name`, `assignee*`, `manager*`) without an id beside it. Add the id, or add a reviewed entry
  with its class and reason to `scripts/agent/name-reference-baseline.json`.

## Changing an existing name reference: expand, backfill, switch reads, keep the old column

1. **Expand**: add the id column next to the name (4-place rule,
   [`database-schema-and-sync.md`](./database-schema-and-sync.md)). Writers write both.
2. **Backfill**: one-off and idempotent, guarded by `id IS NULL`. The automatic migration writes
   only unambiguous exact matches; anything fuzzier goes through a reviewed command with a report
   (`php kprnq user-refs`, then `--apply`). Ambiguous and unmatched names stay NULL with their name.
3. **Switch reads**: id first, the name only for rows whose id is NULL. Send the client the current
   label plus the id.
4. **Keep the old column**: old browser tabs, an older backend during a rollout, exports and MCP
   clients still read it. Dropping it is a separate, later decision.

## External contracts (MCP, machine API, webhooks, exports)

Keep accepting names; resolve them server-side; an ambiguous name is a clear error asking for the
id. Additionally accept ids, and add ids to every response. Additive only: never remove or rename
a key an existing consumer reads.
