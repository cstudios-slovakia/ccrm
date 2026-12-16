# MCP deletes

What the AI connector (`public/api/mcp*.php`) may delete, and how. Decided by the owner on
2026-12-06: the connector deletes like the app, except a short list of critical things.

> Sync-safety phase 4 (2026-12-16): the same library (`record_delete_lib.php`) now also serves the app through
> `api/record_delete.php` (`record_delete_app_lib.php`, its own registry `ccrm_app_delete_entities`, separate from the
> MCP list below, so what the connector may delete did not change). The app path runs in "explicit mode"
> (`ccrm_delete_explicit_mode()`): ids the person named are not subject to the mass-delete breaker. See `docs/SYNC-SAFETY.md`.

## Rules

1. **Same permission as the app.** A key acts as its owner. A delete tool needs edit on the module
   plus the role's `<module>.delete` toggle (Admin: always), checked twice: `mcp_tool_allowed()`
   (the `delete` requirement in `mcp_tool_permissions()`, which also hides the tool in
   `tools/list`) and again inside the shared function. A task may also be deleted by its creator,
   as in the app.
2. **Same code as the app.** Every delete goes through `public/api/record_delete_lib.php`, which
   `task.php` and `sync.php` use too. No MCP file holds its own `DELETE`, and the probe checks
   that (`authorization` group). A new delete tool means a registry entry or function in the lib,
   used by the app path as well, never a copy.
3. **Same visibility.** Only a record the key's owner can see is deleted; anything else is
   "not found".
4. **Traceable.** Every MCP delete writes an audit line prefixed with the key (`[via MCP key …]`).
   A hard delete of a table listed in `ccrm_deleted_entities()` also leaves a `deleted_records`
   tombstone (`list_deleted_records`); soft deletes (time entries, comments, task files, newsletter
   campaigns, calendars) keep the row with `deleted_at` instead.
5. **No second confirmation for an explicit request** (owner, 2026-12-06). When the user asked to
   delete that exact record, the AI deletes it and then says exactly what it deleted (name and ID,
   from the result). It asks first only when it picked the record itself: a vague description, a
   search, a partial name, several matches (`MCP_DELETE_NOTE` in `mcp_ext_deletes.php`). The
   person-picking tools still ask before assigning someone the user did not name, and confirm a
   nickname or partial name.
6. **Nothing left dangling.** Where the app clears references in the browser before it syncs a
   delete (categories, folders, document templates), the connector refuses while the record is
   still in use and names what to move first, instead of copying the browser's logic.

## May delete

Tools live in `mcp_ext_deletes.php` (core, plus the registry tools), `mcp_ext_deletes_tasks.php`
and `mcp_ext_deletes_modules.php`; the app functions in `record_delete_lib.php`,
`record_delete_tasks_lib.php` and `record_delete_modules_lib.php`. Probe groups: `deletes`,
`deletes_tasks`, `deletes_modules`.

| Tool | Entity | Permission | Side effects |
|---|---|---|---|
| `delete_task` | task | `tasks.delete` or creator | comments, activity, files go; recurring templates and ClickUp tasks refused |
| `remove_task_assignees` | task_assignees | edit on tasks | removing the owner = the app's "Unassigned": next assignee becomes owner, or nobody (2026-12-07). People by name or `assignee_ids`; see MCP-TASK-PEOPLE.md |
| `remove_task_tags` | task_tags | edit on tasks | tag stays in the tag list |
| `delete_lead` / `delete_client` | leads | `leads.delete` / `clients.delete` | the classifier `ccrm_is_client_record` decides which |
| `delete_project` | projects | `projects.delete` | tasks stay, unlinked |
| `delete_meeting` | meeting_notes | `meetings.delete` | |
| `delete_ticket` | tickets | `tickets.delete` | messages, task links, ticket time |
| `delete_support_contract` | support_contracts | `tickets.delete` | |
| `delete_financial_movement` | financial_records | `financial.delete` | refused for invoice (`fr-inv-*`) and salary rows |
| `delete_vacation` | employee_vacations | `employees.delete` + view `employees.vacations` | |
| `delete_inventory_item` | warehouse_items | `warehouse.delete` | price levels |
| `delete_supplier` / `delete_warehouse` | suppliers / warehouses | `warehouse.delete` | |
| `delete_contact` | client_contacts | `clients.delete` | company contacts only if the company is visible |
| `delete_financial_category` / `delete_client_category` / `delete_offer_category` | *_categories | `financial.delete` / `clients.delete` / `invoices.delete` | refused while it has sub-categories or filed records |
| `delete_custom_dashboard` | custom_dashboards | `dashboard.custom` delete (home: `dashboard`) | |
| `delete_offer_template` | ai_custom_templates | `general_config.delete` | refused while an invoice or offer uses it |
| `delete_unified_entry_row` | ue_<registry> | `unified_entries.delete` | a folder with rows is refused |
| `delete_time_entry` | time_entries | edit on time_tracking; own entry or `time_tracking_team` | soft delete; locked weeks and locked neighbours refused (Admin override audited); neighbours re-settled |
| `delete_task_comment` / `delete_task_file` | task_activity / task_files | edit on tasks, visible task, author/uploader or Admin | soft delete; counters; file unlinked from disk |
| `delete_weekly_plan_card` | weekly_plan_cards | edit on tasks.weekly_plan | tombstone |
| `delete_recurring_task` | tasks (recurring template) | edit on tasks + `tasks.delete` (as the app's Delete button and, since 2026-12-06, `sync.php`) | tombstone |
| `delete_custom_calendar` / `delete_calendar_event` | custom calendars / events | edit on tasks | soft delete; a calendar takes its events; find them with `list_custom_calendars` / `list_calendar_events` |
| `delete_newsletter_campaign` | newsletter_campaigns | edit on newsletter | soft delete; refused while sending |
| `remove_newsletter_suppression` | newsletter_suppressions | edit on newsletter | by e-mail address |
| `delete_agency_worker` | agency_workers | edit on agency + `agency.delete` | files (also on disk), checklist, timeline, shifts, placements, payments; tombstone |
| `delete_agency_worker_file` / `delete_agency_workplace` | agency files / workplaces | edit on agency (as in the app) | placements and shifts keep a workplace id that no longer exists |
| `delete_agency_shift` | agency_shifts | edit on agency | non-admin refused in a paid period |
| `delete_workflow` | workflows | edit on automation | queue and run logs go with it |
| `delete_note` | notes | edit + delete right of the record's module; a project note also needs the project to be visible | find it with `list_notes` |
| `delete_file` | uploads/ + the record's file reference | `files.delete` (+ `employees.files` for `emp_contract_*`) | lead timeline and project files only; employee documents are private and not reachable |

## Never

Issued documents (invoices, offers), the ledger rows of an invoice or a salary payout, payroll
(salaries), employees, stock history (warehouse movements, batches), orders (they reserve stock),
users, roles, MCP keys, system settings, project types. These have no tool and no registry entry;
the probe (`deletes` group) fails if one is added.

## Not offered (and why)

- **E-mails** (IMAP/Graph): deleting moves mail on the company's mail server, outside Koperniq.
- **AI agents, agent memory, simulations, connector items**: AI configuration, not business data;
  deleting an AI agent also wipes every user's chat history with it.
- **Mailbox connectors, passkeys, push subscriptions**: access and settings (never-list).
- **Project timeline notes, Gantt items, milestones, meeting tasks, ticket messages**: the app has
  no single delete for them; they are rewritten when the project, meeting or ticket is saved.
- **Employee documents**: employees are on the never-list, and the files are private storage.
