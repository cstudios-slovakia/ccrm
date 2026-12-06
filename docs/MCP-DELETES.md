# MCP deletes

What the AI connector (`public/api/mcp*.php`) may delete, and how. Decided by the owner on
2026-12-06: the connector deletes like the app, except a short list of critical things.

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
4. **Traceable.** Every delete writes a `deleted_records` tombstone (`list_deleted_records`) and an
   audit line prefixed with the key (`[via MCP key …]`).
5. **Confirm first.** Every delete tool description tells the AI to confirm the exact record with
   the user. The person-picking tools tell it to ask before assigning someone the user did not
   name, and to confirm a nickname or partial name.

## May delete (tools in `mcp_ext_deletes.php`)

| Tool | Entity | Permission | Side effects |
|---|---|---|---|
| `delete_task` | task | `tasks.delete` or creator | comments, activity, files go; recurring templates and ClickUp tasks refused |
| `remove_task_assignees` | task_assignees | edit on tasks | owner always stays |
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
| `delete_newsletter_campaign` | newsletter_campaigns | edit on newsletter | soft delete; refused while sending |
| `remove_newsletter_suppression` | newsletter_suppressions | edit on newsletter | by e-mail address |
| `delete_agency_worker` | agency_workers | edit on agency + `agency.delete` | files (also on disk), checklist, timeline, shifts, placements, payments; tombstone |
| `delete_agency_worker_file` / `delete_agency_workplace` | agency files / workplaces | edit on agency (as in the app) | placements and shifts keep a workplace id that no longer exists |
| `delete_agency_shift` | agency_shifts | edit on agency | non-admin refused in a paid period |
| `delete_workflow` | workflows | edit on automation | queue and run logs go with it |
| `delete_note` | notes | edit + delete right of the record's module | no read tool lists notes yet |
| `delete_file` | uploads/ + the record's file reference | `files.delete` (+ `employees.files` for `emp_contract_*`) | lead timeline and project files only; employee documents are private and not reachable |

## Never

Issued documents (invoices, offers), the ledger rows of an invoice or a salary payout, payroll
(salaries), employees, stock history (warehouse movements, batches), orders (they reserve stock),
users, roles, MCP keys, system settings, project types. These have no tool and no registry entry;
the probe (`deletes` group) fails if one is added.

## Not yet (allowed by the rules above, not built)

Time entries (soft delete, locked weeks), task comments and task files (author/uploader rule),
weekly plan cards, client contacts, categories, custom dashboards. Each needs its app delete path moved into
the lib first, so MCP does not get a copy.
