# Task notifications (ClickUp-style)

ONE file for the task notification rebuild: what exists, the decisions, the contracts the three
work packages share, and each package's checklist. Started 2026-12-02.

## Part A: how to run it

Three work packages run in parallel, each in its own worktree (`ccrm-implementer`), merged one at
a time by the orchestrator in the order **WP1 → WP2 → WP3**. They share only the contracts in
Part C. A package that needs something outside its file list stops and reports.

| Package | Scope | Status |
|---|---|---|
| WP1 | Backend: preferences, event dispatcher, e-mail queue, new events, daily jobs | done |
| WP2 | Reminder card (multi-select, start/deadline, custom, last custom) + reminder scheduler | done |
| WP3 | Personal settings → Notifications tab, sidebar labels for new kinds | done |

After merging: `npm run check`, scoped QA on the changed components, `ccrm-reviewer` over the diff.

## Part B: what existed before (2026-12-02)

- **Sidebar + push** (`public/api/notifications_lib.php`, `webpush.php`): task assigned (all
  priorities), task completed (to the creator), comment on a followed task, @mentions in task
  description/conclusion, lead timeline and ticket messages. Followers live in `task_followers`
  (auto-follow on create/comment).
- **E-mail** (`public/api/task_reminders.php`), all through the system outbound profile
  (`ccrm_send_system_mail`): per-task "Notify me by e-mail" reminder (one choice per user:
  morning / 1 h / 1 day before the deadline), task assigned (not for low priority), task completed
  (to the creator). Workflows can also send mail on `task_created`.
- **Missing**: any per-user setting (assigned/completed mails could not be turned off), e-mail for
  comments and mentions, status/priority/date/tag change notifications, unassignment, due-today
  and overdue notices, a daily digest.

## Part C: decisions and shared contracts

### C1. Channels and events

Three channels per event: `inapp` (sidebar), `push` (browser/PWA), `email`.
The actor is never notified about their own change. Event ids (also the `notifications.kind`
value, ≤ 24 chars):

| Event id | Who receives it | Recommended default (inapp / push / email) |
|---|---|---|
| `task_assigned` | user added as owner/assignee | on / on / on |
| `task_unassigned` | user removed as owner/assignee | on / off / off |
| `mention` | user @mentioned in a task comment, description or conclusion | on / on / on |
| `task_comment` | followers of the task | on / on / off |
| `task_status` | followers (status changed, not to done) | on / off / off |
| `task_completed` | followers (task moved to done) | on / on / on |
| `task_priority` | followers | on / off / off |
| `task_dates` | followers (start date, deadline or deadline time changed) | on / off / off |
| `task_tags` | followers (tags added/removed) | on / off / off |
| `task_due_today` | owner + assignees, once on the morning of the deadline | on / on / off |
| `task_overdue` | owner + assignees, once when the deadline passes | on / off / off |
| `task_reminder` | the user who set a reminder on the task (WP2) | on / on / on |
| `daily_digest` | e-mail only: one mail per morning with all my overdue tasks (no age limit, every task listed) + due-today tasks | – / – / on |
| `room_reminder` | booker and attendees of a meeting room booking, 15 minutes before it starts (in-app and push only) | on / on / – |
| `room_cancelled` | booker and attendees when someone else cancels the booking | on / on / – |
| `room_attendee` | a user added to a booking as attendee | on / on / – |
| `room_disabled` | authors of future bookings in a room that was switched off | on / on / – |

Followers = `ccrm_task_resolve_follower_ids()` (creator, owner, assignees, commenters, explicit
follows, minus explicit unfollows). The existing `ccrm_task_auto_follow()` stays.

### C2. Presets

`recommended` (the table above), `focused` (only `task_assigned`, `mention`, `task_due_today`,
`task_reminder`, `daily_digest` keep their recommended channels; every other event is in-app
only), `all` (every event on every channel), `minimal` (in-app only for everything,
`task_reminder` e-mail stays on, digest off). Editing any toggle makes the preset `custom`.

### C3. Options

| Option | Default | Meaning |
|---|---|---|
| `emailLowPriorityAssigned` | `false` | Also e-mail assignments of low-priority tasks (keeps the old priority gate by default) |
| `smartEmail` | `true` | Event e-mails wait 10 minutes and are skipped if the in-app notification was read meanwhile; several pending mails for one user go out as one message |
| `digestTime` | `"08:00"` | Server-local time of the daily digest and of the due-today notices |
| `digestWeekdaysOnly` | `true` | No digest on Saturday/Sunday |
| `autoFollowCreated` | `true` | Follow tasks I create |
| `autoFollowCommented` | `true` | Follow tasks I comment on |

Reminder e-mails (`task_reminder`) and the digest are never delayed by `smartEmail`.

### C4. Storage (WP1 owns all of it, 4-place rule applies)

```sql
CREATE TABLE IF NOT EXISTS `notification_prefs` (
  `user_id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `prefs_json` MEDIUMTEXT NOT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS `notification_email_queue` (
  `id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `user_id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `kind` VARCHAR(24) NOT NULL,
  `entity_id` VARCHAR(80) NOT NULL DEFAULT '',
  `notification_id` BIGINT UNSIGNED NULL,   -- the in-app row; read → skipped (smartEmail)
  `subject` VARCHAR(255) NOT NULL,
  `body_html` MEDIUMTEXT NOT NULL,
  `send_after` DATETIME NOT NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'pending', -- pending | sent | skipped | failed
  `attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `sent_at` DATETIME NULL,
  INDEX `idx_neq_status_after` (`status`, `send_after`)
);
CREATE TABLE IF NOT EXISTS `notification_event_log` (   -- once-only keys (due today, overdue, digest)
  `dedupe_key` VARCHAR(191) NOT NULL PRIMARY KEY,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

A missing `notification_prefs` row means recommended defaults. Stored shape (the server merges it
over the defaults, so a new event added later gets its default):

```json
{ "version": 1, "preset": "recommended",
  "events": { "task_status": { "inapp": true, "push": false, "email": false } },
  "options": { "smartEmail": true, "digestTime": "08:00", "digestWeekdaysOnly": true,
               "emailLowPriorityAssigned": false, "autoFollowCreated": true, "autoFollowCommented": true } }
```

### C5. API (WP1 implements in `public/api/notifications.php`, WP3 consumes)

- `GET /api/notifications.php?action=prefs` →
  `{ success, prefs: <full merged prefs>, defaults: <recommended prefs>, presets: { recommended, focused, all, minimal: <events map> }, events: [{ id, group: "me"|"watching"|"deadlines"|"digest", channels: ["inapp","push","email"] }], mailConfigured: bool, hasEmail: bool }`
- `POST /api/notifications.php { action: "save_prefs", prefs }` → `{ success, prefs }`. The
  server validates (known events/channels only, `digestTime` HH:MM) and stores for the session user.
- Only the session user's own prefs, no admin editing.

### C6. PHP delivery contract (WP1 defines, WP2 calls)

```php
// Delivers one task event to one user through every channel their prefs allow.
// $event: ['kind','taskId','title','body','url','actorName','priority'?,'emailSubject'?,'emailHtml'?,'immediateEmail'?=>bool]
// Returns ['inapp'=>bool,'push'=>bool,'email'=>bool] for what was sent/queued.
ccrm_task_notify_user(PDO $pdo, array $userRow, array $event): array;
// Fan-out helper: resolves user names/ids, drops the actor, calls ccrm_task_notify_user per user.
ccrm_task_notify_users(PDO $pdo, array $userNamesOrIds, array $event): int;
```

`$userRow` is a row from `ccrm_notif_load_users()` (`id`, `name`, `email`). Lives in a NEW file
`public/api/task_notify.php` (required by `notifications_lib.php` consumers). WP2 calls it with
`kind = 'task_reminder'`, `immediateEmail = true`, guarded by `function_exists` so either merge
order works (fallback: the current direct `ccrm_send_system_mail`).

### C7. Reminder spec (WP2 owns)

`Task.emailReminders` keeps its name and DB column (`tasks.email_reminders_json`). Value per user
becomes a list; a legacy single string still reads as one deadline-anchored preset:

```ts
export type TaskReminderAnchor = "start" | "deadline";
export type TaskReminderSpec =
  | { kind: "morning" | "1h" | "1d"; anchor: TaskReminderAnchor }
  | { kind: "custom"; anchor: TaskReminderAnchor; amount: number; unit: "minutes" | "hours" | "days" | "weeks";
      direction: "before" | "after"; time?: string /* HH:MM, days/weeks only */ };
emailReminders?: Record<string, TaskEmailReminder | TaskReminderSpec[]>;
```

Anchor moments: deadline = `deadline` + `deadlineTime`, or 23:59 when there is no time (as
today); start = `startDate` at 08:00 (tasks have no start time). The presets keep today's rules
relative to the chosen anchor ("1 h before" a timeless anchor goes out in the morning).
Custom minutes/hours on a timeless anchor count from the morning (08:00) of that day; custom
days/weeks go out at `time`, or the anchor's time, or 08:00.
Sent once per `(task, user, spec key, computed send time)`, so moving a date re-arms it. A
"before" reminder is skipped when its anchor has passed; an "after" reminder is skipped when it is
more than 24 h late. Done, archived and ClickUp-mirrored tasks are skipped as today.

As built (WP2): a start date counts from 08:00 but is "passed" only at the end of its day, like a
timeless deadline (otherwise "in the morning" of the start could never fire). The dedupe key in
`task_reminder_log` stays `(task, user, send time)` with no schema change: two of one user's specs
that land on the same minute send one message. Custom amounts are 1-99 in any unit. The composer
(`QuickTaskModal`) still writes the legacy single string; the card writes spec lists; the server
keeps whichever shape it receives (`ccrm_encode_task_reminders()`).

## Part D: work packages

### WP1: backend (files: `public/api/task_notify.php` new, `notifications_lib.php`, `notifications.php`, `task_reminders.php` lines from `ccrm_task_email_priority_*` to the end (assigned/completed mails), `webpush.php` task helpers, `task_activity*.php`, `cron.php`, `schema.php`, `public/sync.php` (must not grow: `scripts/agent/file-size-baseline.json`), `entities_overview.md`, mirrors via `npm run sync:backend`)

- [x] Tables of C4 in `schema.php` CREATE + idempotent migration; none is written by `sync.php`
      so no column healing, but document them in `entities_overview.md`.
- [x] `task_notify.php`: event catalog, defaults, presets, prefs load/merge/validate/save,
      `ccrm_task_notify_user(s)` (C6). In-app via the existing `notifications` insert, push via
      the existing push sender, e-mail via the queue (or immediate send for `immediateEmail`).
- [x] E-mail queue processor: due rows grouped per user into one mail (subject "N task updates"
      when more than one), skip rows whose `notification_id` is read when `smartEmail`, max 3
      attempts, keep 30 days of history. Runs from `cron.php` and opportunistically from sync,
      throttled like the reminder runner.
- [x] Route every existing task notification through the dispatcher: assigned (keep low-priority
      gate via `emailLowPriorityAssigned`), completed (now followers, not only the creator),
      comments, mentions. No double sends: remove the old direct mail/push calls they replace.
- [x] New events in the task save path: `task_unassigned`, `task_status`, `task_priority`,
      `task_dates`, `task_tags`. Put the diff logic in `task_notify.php` and call ONE function
      from `sync.php` (replace the current block of assigned/completed calls so the file shrinks).
      Same for MCP/integration task writers that already call `ccrm_notify_new_task_assignees`.
- [x] Daily job (cron + opportunistic): `task_due_today` and `task_overdue` (once per task/user,
      via `notification_event_log`) and `daily_digest` at each user's `digestTime`.
- [x] Auto-follow respects `autoFollowCreated` / `autoFollowCommented`.
- [x] API of C5. E-mails in the system language (en/sk/hu) with a footer: "Change what you get
      by e-mail: Personal settings → Notifications" + link `/#personal-settings/notifications`
      (the route WP3 adds: `PersonalSettingsView` sub-tab `notifications`).
- [x] Unit/guard tests where the repo has PHP test patterns (`scripts/**/*.test.mjs`).

WP1 as built: `task_notify.php` is loaded by `notifications_lib.php` and `task_reminders.php`.
`$event['emailHtml']` is the mail's inner HTML; the frame and the settings footer are added
by the dispatcher (also for WP2's reminders). `task_reminder` / `daily_digest` (or
`immediateEmail`) mail is sent at once and logged in the queue; a failed one is retried by it.
Comment @mentions now arrive as kind `mention` (was `chat_mention`). Mail language: the
recipient's own language, else the system language. The save path calls
`ccrm_task_notify_after_save()`; creators outside sync use `ccrm_task_notify_task_created()`
(directly or through `ccrm_notify_new_task_assignees()`). Push raised inside a transaction is
sent at shutdown, and only if its in-app row was committed.

### WP2: reminder card (files: `src/components/TaskEmailReminderField.tsx`, `src/utils/taskReminders.ts` + test, `src/types/index.ts` (the reminder types only), the three hosts `TaskEditDrawer.tsx`, `TaskDetailView.tsx`, `QuickTaskModal.tsx` only as far as props need, `public/api/task_reminders.php` lines 1 to before the assigned-mail helpers, MCP/recurring code that reads or writes `emailReminders`)

- [x] Types and normalisation of C7 in TS and PHP (`ccrm_task_reminder_specs()`), mirrored
      schedule with unit tests for every rule.
- [x] Card: a multi-select list, one row per option. Rows 1-3 are the presets (In the morning /
      1 hour before / 1 day before), each with a small Start | Deadline switch (Start disabled
      with a tooltip when the task has no start date). Below: the user's custom reminders as rows
      with a remove button, then "+ Add custom reminder" opening an inline editor (amount, unit,
      before/after, Start|Deadline, time for days/weeks). Last row: the last custom reminder this
      user set on any task (localStorage `ccrm.lastCustomReminder.<user>`, else the first custom
      spec found on any task for this user), shown with a dashed border and reduced opacity; one
      click adds it. Hidden when already on this task.
- [x] Each selected row shows when it fires ("Tue 3. 12. at 08:00") or why it will not, and the
      existing warnings (no e-mail, no mail server) stay. Others' reminders line stays.
- [x] Copy says "Remind me", delivery follows the user's notification settings (`task_reminder`).
- [x] Scheduler in `task_reminders.php` handles every spec, dedupes per C7, delivers through
      `ccrm_task_notify_user` when it exists (C6), else mails directly.
- [x] `TaskEmailReminder` stays exported for compatibility; every writer of `emailReminders`
      (quick task composer, MCP tools, recurring task copies) keeps working with both shapes.

### WP3: settings UI (files: new `src/components/notifications/NotificationPreferencesPanel.tsx`, `src/components/PersonalSettingsView.tsx` (sub-tab wiring only), `src/utils/notifications.ts` (kind labels + API client), `src/components/notifications/NotificationSidebar.tsx` (icons/labels for new kinds))

- [x] Personal settings sub-tab `notifications` (add to `SUB_TABS`, route `#personal-settings/notifications`, nav).
- [x] Preset cards (Recommended, Focused, All, Minimal; "Custom" shown when edited), each with a
      one-line description.
- [x] Matrix grouped by C5 `group`: rows = events with a short explanation, columns In-app /
      Push / E-mail as toggles; channels an event does not support are blank.
- [x] Options of C3 (smart e-mail, low-priority assignments, digest time + weekdays, auto-follow).
- [x] Status line: push permission (reuse the existing enable-push action), "no e-mail address"
      and "no outgoing mail server" warnings from the API.
- [x] Save on change (debounced) with a toast on failure; works with View size rules
      (`docs/VIEW-SIZE.md`); en/sk/hu strings.
- [x] `notificationKindLabel` + sidebar icons for every event id in C1.
