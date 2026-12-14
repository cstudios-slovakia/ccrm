# MCP gateway: people on a task, by user id

A reference to a person is `users.id`; a name is a label (`.agents/rules/identify-by-id.md`,
`public/api/task_people.php`). The AI connector follows the same rule. Code: `public/api/mcp_task_people.php`.

## Input (names still work, ids are additive)

A person may be given **by name or by user id**. An id is exact and wins over a name. Ids come from
`list_team_members` (`id`).

| Tool | By name (as before) | By id (new) |
|---|---|---|
| `create_task` | `owner`, `assignees` | `owner_id`, `assignee_ids` |
| `update_task` | `owner` (empty string unassigns) | `owner_id` (empty string unassigns) |
| `set_task_assignees` | `assignees` | `assignee_ids` (`assignees` no longer required, one of the two is) |
| `remove_task_assignees` | `assignees` | `assignee_ids` (same) |
| `list_tasks` | `owner` (owner or co-assignee) | `owner_id` |
| `create_recurring_task`, `update_recurring_task` | `owner`, `assignees` | `owner_id`, `assignee_ids` |
| `list_recurring_tasks` | `owner` | `owner_id` |

Name resolution (`mcp_person`, `ccrm_user_ref_match`): an exact name, else the one user whose name
matches ignoring case and accents. A name that fits **two users is refused** with a message that asks for the
id (`list_team_members` shows each id); a name nobody carries is refused as before ("not a registered user"),
except as a `list_tasks` / `list_recurring_tasks` filter, where it finds nothing, as before. An unknown id is refused.
`mcp_user_exists` (also used for client owners and meeting action items) goes through the same rule, so it also
refuses an ambiguous name and no longer relies on the database collation.

## Output (additive only)

Every task the gateway returns carries the person's **current name** (looked up from the id, so a rename shows
at once) plus the id, in the tool's own snake_case:

`owner` + `owner_id`, `created_by` + `created_by_id`, `completed_by` + `completed_by_id`,
`assignees` (owner first) + `assignee_ids` (same order; `null` where a stored name matches no single user).

Tools: `list_tasks`, `get_task`, `create_task` (`owner`, `owner_id`, `assignee_ids`), `update_task`
(`owner`, `owner_id`, `assignees`, `assignee_ids`, `created_by*`, `completed_by*`), `complete_task` (`completed_by_id`),
`set_task_assignees` / `remove_task_assignees` (`assignee_ids`, plus `owner_id` on remove), `create_milestone`
(`owner`, `owner_id`), `create_recurring_task`, `list_recurring_tasks`, and the `tasks` of `get_project`
(`owner_id`). No existing key was removed or renamed.

## Writes and scope

- Every `task_assignees` insert goes through `ccrm_task_assignee_insert` / `ccrm_task_assignee_add`; every write of
  `tasks.owner` / `created_by` / `completed_by` is followed by `ccrm_task_people_stamp` for exactly those columns.
  The names are still written (older clients and backends read them). The acting key user's id is offered as the
  id for the creator and the completer.
- `remove_task_assignees` still calls `ccrm_remove_task_assignees` with names, but the name passed is the one
  stored on that person's own row (found by id), so a renamed user is removed and a namesake is not.
- Task visibility without `tasks.view_all` (`mcp_task_scope_for`) matches `ccrm_task_scope_sql`: the key user's id
  first; the name or e-mail only for a column whose id is still NULL.
