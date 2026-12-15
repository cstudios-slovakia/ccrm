# References by id: audit and plan

**Rule:** a reference from one record to another is the other record's **id**; a name is a **label**,
looked up from the id when it is shown ([`.agents/rules/identify-by-id.md`](../.agents/rules/identify-by-id.md)).
**Why:** on 2026-12-02 a user renamed "David" → "Dávid" kept seeing a task assigned to "David" but could
no longer edit it, and a new account called "David" would have inherited it. The database collation
(`utf8mb4_unicode_ci`) calls the two names equal, while PHP and JavaScript do not.

Status on 2026-12-14 (branch `worktree-id-refs-x8n3`): root causes 1 and 2 are fixed. Root causes 3 to 7 are
open: their effort and suggested order are below, and the ones that need a product decision are marked.

## How to store a reference to a person or a record

| You need | Store | Show | Never |
|---|---|---|---|
| Who a record belongs to or is assigned to (decides access, "mine", notifications) | `*_id` = `users.id` (or the record's id) | the user's **current** name, looked up from the id | compare names, in SQL or in code |
| Who did something, for history (created, approved, closed) | the id **and** the name at that moment (the snapshot) | current name if the user exists, else the snapshot with a neutral "deleted user" | use the snapshot to decide anything |
| A list of people (watchers, co-assignees) | a JSON list of ids aligned with the names (`watcher_ids_json` beside `watchers_json`) or a join table with `user_id` | current names | key a map by name (reactions and reminders are keyed by id) |
| A value from a settings list (status, source, category) | a stable **key** that never changes | the translated or editable label | store the label and cascade renames in the browser |

- PHP: `api/user_refs.php`. `ccrm_user_ref_match()` resolves a typed name: exact first, then a match that ignores
  case and accents if exactly one user fits; an ambiguous name is refused, never guessed.
  `ccrm_user_ref_label()` gives the label to show. `ccrm_task_person_sql()` gives `(id = ? OR (id IS NULL AND name = ?))`
  for a column pair.
- App: compare `UserProfile.id`, using `isSamePerson()` and `TaskPersonRef` in `src/utils/taskSelectors.ts`.
- To change an existing name reference, work in this order:
  1. Expand: add the id column (the 4-place rule).
  2. Backfill: the automatic step writes exact matches only, and a reviewed command writes the rest.
  3. Switch reads to the id.
  4. Keep the old column.
- External contracts (MCP, API, exports) are additive only. They keep accepting names, also accept ids, and return
  both.

## Rename experiments (throwaway databases, real `sync.php` GET as the signed-in user)

Two copies of the backend ran on databases `tmp_claude_x8n3_base` and `tmp_claude_x8n3_new`: `1.14-orange` at
5edf9b95 ("before") and this branch ("after"). Both used the same seed:
- users Admin, David (role Staff, no "see all"), Erik;
- task t1 owned by and assigned to "David";
- ticket tk-1 assigned to u-david/"David", and ticket tk-2 watched by "Erik";
- client "Acme s.r.o.", with lead-1 not linked by `client_id`;
- project p-1, tag "urgent", employee "Jana Nová".

The harness runs `sync.php` in the CLI with a forged session (`EXP_UID`), so it hits the exact production code path.

| Renamed (as stored) | Before | After |
|---|---|---|
| **User** David → Dávid | t1 **disappears** for him (0 tasks). Ticket still says "David". | t1 visible. Labels "Dávid", ids `u-david`. Ticket shows "Dávid". |
| User renamed again, Dávid → "Dávid K.", for a row the reviewed backfill had not yet written | – | t1 lost again: the stored "David" no longer matches anyone. This is why `php kprnq user-refs --apply` must run after the deploy (see Rollout). Once a row has its id, any number of renames is safe (`scripts/test/task-people-ids.php`: rename to "Dave" keeps it). |
| **Watcher** Erik → "Erik B.", plus a new account "Erik" | Erik **loses** tk-2. The newcomer "Erik" **sees** it. | Erik keeps tk-2 (shown as "Erik B."). The newcomer does not see it. |
| Ticket assignee renamed | Ticket list shows the old name. | Current name (the id decides). |
| **Role** "Staff" → "Team" (the stored role list; the app has no rename and refuses to delete a role in use) | David: 0 tasks, 0 leads, 0 tickets. | Same, **open** (root cause 4). |
| **Lead status** "contacted" → "in touch" in the settings list | lead-1 stays on "contacted", a state that no longer exists. | Same, **open** (root cause 5). The browser cascades the rename only for the leads it has loaded. |
| **Client** "Acme s.r.o." → "Acme a.s." | A lead with no `client_id` (matched by name) loses its client. | Same, **open** (root cause 6). |
| **Project** "Website" → "Website 2027" | t1 keeps its project (`related_project_id`). | Same: already by id. |
| **Tag** "urgent" → "urgent!" (in the database; the app has no tag rename) | t1 still tagged "urgent". | Same, **open**, low (root cause 7). |
| **Employee** "Jana Nová" → "Jana Stará" | Salaries, leave and time are linked by `employee_id`. | Same: already by id. |

Migration evidence:
- `scripts/test/task-people-ids.php`: 38/38 pass. It covers old-format rows, an idempotent second run, an old client
  sending names only, renames, a namesake, a deleted user, watchers, and two users with the same name.
- `scripts/test/task-people-server-paths.php`: 24/24 pass.
- The MCP probe script: 32/32 pass.
- `php kprnq user-refs` on old-format rows:
  - "David" → u1 (normalized), "EVA" ambiguous, "Peter" unmatched;
  - `--apply` wrote 3 rows, and a second run wrote 0.

## Findings by root cause

Severity:
- **high**: a rename silently changes who may see or edit something;
- **medium**: a rename breaks a filter, a "mine" view, a notification or a report;
- **low**: only an old label shows.

Every name-only database column is listed with its class in
[`scripts/agent/name-reference-baseline.json`](../scripts/agent/name-reference-baseline.json) (38 columns), and
`entities_overview.md` § 0 marks identity and label for every table.

### 1. People on tasks by name: high, A. **Fixed.**

- **Symptom:** the David incident. A task's owner, creator, finisher and assignees were names. Visibility
  (`read_scope.php`), edit rights (`taskSelectors.ts`), reminders, reactions, reopenings, notifications, followers,
  dashboards, the ClickUp and integration feeds, and the MCP tools all compared names.
- **Fix:**
  - added `tasks.owner_id`, `created_by_id`, `completed_by_id`, `task_assignees.user_id` and `task_reminder_log.user_id`;
  - `email_reminders_json` and `reactions_json` are now keyed by id, and `reopens_json` gets `byId`; readers still
    accept the old name keys;
  - every PHP writer stores the id plus the name, and every reader goes by id first;
  - the app compares ids (`isSamePerson`), and a name-only save from an old tab is mapped to ids;
  - MCP accepts `owner_id` and `assignee_ids` and returns the ids;
  - a "(deleted user)" label is shown in en/sk/hu.
- **Commits:** "feat(tasks): people on a task by user id", "the app decides task rights by user id", "identify task
  people by user id on every non-MCP server path", "feat(mcp): task people by user id" (`docs/MCP-TASK-PEOPLE.md`),
  "task people by id - edge cases from review".
- **Still by name, deliberately:**
  - comment authors (`task_activities.author_name`) and comment reactions, which belong to root cause 3;
  - `sync_write_guards::ccrm_same_name_set`, where a rename counts as a change and only bumps `updated_at`.

### 2. People on tickets: high, A. **Fixed.**

- **Symptom:**
  - the ticket list preferred `assignee_name` over `assignee_id` (`sync.php`);
  - saving wrote a name into `assignee_id` when the app sent no id;
  - watchers were names, compared with the viewer's current name to grant access (`read_scope.php`
    `ccrm_can_view_ticket`).
- **Fix:**
  - the id decides and labels follow it ("fix(tickets): the assignee id decides");
  - new column `tickets.watcher_ids_json` beside `watchers_json`, backfilled for exact matches, with an id-aware
    scope check ("fix(tickets): watchers by user id").

### 3. People by name outside tasks and tickets: medium, A. **Open, next.**

| Column / setting | Writer → deciding reader | Effect of a rename | Fix | Effort |
|---|---|---|---|---|
| `leads.owner` | `sync.php` leads save, `pipeline.php:727` → `Dashboard.tsx:600/635/797` per-owner rows, `useLeadFacets.ts:163`, workflow trigger `workflows_engine.php:693`, MCP `get_lead_pipeline_summary` (`owner = ?` in SQL) | the owner's leads split into an "old name" row; filters and the "owner" trigger miss them. Not used for access. | `leads.owner_id` + backfill; app and dashboards compare ids | M (1 day) |
| `leads.assigned_employees` (JSON names) | `sync.php:4828` → workflows notify them (`workflows_engine.php:1176`) | the person drops off the lead's team | `assigned_employee_ids_json` aligned list | S |
| `task_activities.author_name` | `task_activity.php` → comment edit/delete rights compare names (~416) | a renamed author can no longer edit their comments; a namesake could | `author_id` + backfill | S |
| `meeting_tasks.assigned_user` | `sync.php` meeting tasks, MCP `create_meeting_task` | action item orphaned | `assigned_user_id` | S |
| `custom_calendar_events.owner` | `custom_calendars.php:252` (free text) | filter by owner misses | `owner_id` when picked from users | S |
| Workflow configs (`config.owner`, "assign to" nodes) | `AutomationView.tsx:585/615` offers `users.map(u => u.name)` → `workflows_engine.php:693/878` | a saved automation silently stops matching | store the user id in the config; resolve labels when shown | M |

### 4. Roles by name: high, A. **Product decision needed (not changed).**

- **How it works today:**
  - `users.role` holds the role's name;
  - `ROLES_RBAC` (settings) and `role_permissions.role` are keyed by that name;
  - code compares "admin" literals: `permissions.ts:309`, `auth.php` `LOWER(TRIM(role)) = 'admin'`, `SettingsView.tsx`,
    `TicketsView.tsx:537`, `Sidebar.tsx:494`, and others.
- **Today's safeguards:** the app has no role rename, and refuses to delete a role a user holds.
- **The gap:** the server does not check either. The experiment shows a role list saved without "Staff" takes every
  right from its users.
- **Recommendation:**
  1. give each role a stable `id` in `ROLES_RBAC`, store `users.role_id`, and keep `users.role` as the label;
  2. mark Admin with a system flag instead of the "admin" name;
  3. make the server refuse to save a role list that drops a role still assigned.

  Step 3 alone is small and safe, and could go first.
- **Effort:** L (2–3 days), touching auth, so it needs its own plan.

### 5. Settings lists stored as labels: medium, A. **Product decision needed.**

- **Lead statuses:** `leads.status` holds the label from `LEAD_STATES`.
  - A rename is cascaded by the browser only (`SettingsView.tsx` ~915–1010), so only for the leads it has loaded.
  - "won"/"lost" are literals.
  - The workflow lead-status trigger stores the label.
- **Lead sources and categories:** `lead_categories` has its primary key on `category_name`.
- **Task states:** `TASK_STATES`; `task_done.php` says a rename cascades.
- **Finance:** `FinancialManagementView.tsx:2480` picks default expense categories by substring of the label
  ("IT", "Rent").
- **Recommendation:** stable keys with editable labels, as project statuses already have (`PROJECT_STATUSES`
  `{key,…}`). Moving `leads.status` is a data migration, so it needs the owner's go-ahead.
- **Effort:** M–L.

### 6. Client by name fallback: medium, A. **Open** (ROADMAP "Clients and leads are still one table").

- **Symptom:** a lead without `leads.client_id` is matched to its client by name (`src/utils/leadClient.ts`); a
  client rename breaks the match (experiment).
- **Fix:** give the existing `lead_client_backfill.php` a report of the leads it leaves unlinked (the experiment's lead
  stayed unlinked), link those after review, then stop the name fallback once the report is empty.
- **Effort:** S plus a review of the report.

### 7. Tags as labels: low, A.

- **Where:** `task_tags.tag_name`, `tickets.tags_json`, `time_entries.tags`, `contact_tags`. `tags.name` is UNIQUE,
  and the app has no tag rename.
- **Fix:** `tag_id` beside the label, if a rename is ever offered.
- **Effort:** M.

### 8. Audit snapshots without an id: low, B.

- **Columns:** 23 `created_by` / `uploaded_by` / `approved_by` / `closed_by` columns (agency, calendars, documents,
  finance, invoices, orders, warehouse, newsletter, notes, recycle bin, project scope, timeline).
- **Status:** correct as text, because they record who did it then. They should get the user id beside them when
  their table is next touched. The guard lists them, so none can be added silently.

**Class C (enums, leave):** ticket, order and invoice status keys, priorities, ENUM columns.

**Class D (free text, leave):**
- `employees.position` / `department`, `custom_calendars.name`;
- the outside people on a ticket (`reporter_name`, mail authors) and room partners;
- `rag_decisions.owner`.

**Already by id:** employees (`employee_id` everywhere), projects (`related_project_id`, `project_managers.user_id`),
`rooms.created_by`, the weekly plan, `licenses.activated_by`, `room_reservations.user_id`,
`ticket_messages.author_user_id`.

## Rollout of the task fix (production)

1. Deploy as usual. The migration adds the columns and writes ids for **exact** name matches only.
2. On each instance, run `php kprnq user-refs`. It is read-only and prints every stored name with its match:
   exact, normalized, ambiguous or unmatched.
3. After reviewing the report, run `php kprnq user-refs --apply`, with `--exclude="Name,…"` for any mapping that is
   wrong. Until this runs:
   - accent/case variants such as the David rows are resolved when read, but not stored;
   - a second rename of that user before the apply loses them again.
4. Ambiguous and unmatched names stay as names, shown with the "deleted user" label when nobody has the name.

## Guard

`scripts/agent/name-reference-guard.test.mjs` runs in `npm run check`. It fails in two cases:
- a column in the backend schema looks like a reference by name (`owner`, `*_by`, `*_name`, `assignee*`,
  `watchers_json`, `tag_name`, …), has no id column beside it, and is not in the reviewed baseline;
- a baseline entry no longer needs to be there.
