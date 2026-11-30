# Restore PM assignments after the 1.14.21 one-time migration

v1.14.21-Orange and v1.14.22-Orange shipped a one-time migration (`api/assigned_employees_migration.php`)
that treated "Project Manager" as a fixed role. It is not: it is an ordinary role name that a company can
rename or never use. The hotfix after 1.14.22 turns the migration into a no-op and makes every PM/Employees
picker offer every user again. **Data the migration already moved is not put back by the hotfix.** This runbook
restores it per instance from a database backup taken **before** that instance was updated to 1.14.21.

## What the migration did (only where at least one user had the role "Project Manager")

1. **Projects with several managers** kept one (the first by name with the role, else the first by name).
   The others were deleted from `project_managers` and inserted into `project_employees`.
2. **Leads and clients** owned by a user *without* that role: `owner` was set to `''` and the name was added to
   `leads.assigned_employees` (JSON array).

## 1. Does this instance need it?

```sql
SELECT `value` FROM `system_settings` WHERE `key` = 'ASSIGNED_EMPLOYEES_MIGRATION';
```

| Result | Meaning |
|---|---|
| no row | The migration never ran. Nothing to restore. Update to the hotfix and it never will. |
| `{"projects":0,"leads":0}` | It ran and moved nothing. Nothing to restore. |
| `projects` > 0 | Do step 3 (projects). |
| `leads` > 0 | Do step 4 (leads and clients). |

## 2. Load the backup next to the live tables

Take the newest backup from **before** the instance was updated to 1.14.21 (on Websupport: the hosting
backups of the database). Restore it into a **separate database**, or, if the hosting allows only one, import
just these tables from the dump after renaming them to `bak_project_managers`, `bak_project_employees` and
`bak_leads` (edit the `CREATE TABLE` / `INSERT INTO` names in the dump, and drop its foreign keys).

The SQL below uses the `bak_` names. With a separate database, write `backup_db.project_managers` and so on
instead.

Sanity check: the backup must not have the marker yet.

```sql
-- On the backup database; must return no row
SELECT `value` FROM `system_settings` WHERE `key` = 'ASSIGNED_EMPLOYEES_MIGRATION';
```

## 3. Projects: put the removed managers back

Only the projects the migration touched: they had two or more managers in the backup.

```sql
-- Preview: managers the migration removed (count should match "projects" in the marker, by project)
SELECT b.project_id, b.user_id
FROM bak_project_managers b
JOIN projects p ON p.id = b.project_id
LEFT JOIN project_managers m ON m.project_id = b.project_id AND m.user_id = b.user_id
WHERE m.project_id IS NULL
  AND b.project_id IN (SELECT project_id FROM bak_project_managers GROUP BY project_id HAVING COUNT(*) > 1)
ORDER BY b.project_id, b.user_id;
```

```sql
START TRANSACTION;

-- The projects to restore, fixed before anything changes
CREATE TEMPORARY TABLE r_projects AS
SELECT b.project_id
FROM bak_project_managers b
JOIN projects p ON p.id = b.project_id
GROUP BY b.project_id
HAVING COUNT(*) > 1;

-- 1. The removed managers come back
INSERT IGNORE INTO project_managers (project_id, user_id)
SELECT b.project_id, b.user_id
FROM bak_project_managers b
JOIN r_projects r ON r.project_id = b.project_id;

-- 2. Take them off the employees again, unless they were an employee in the backup too
DELETE e FROM project_employees e
JOIN r_projects r ON r.project_id = e.project_id
JOIN bak_project_managers b ON b.project_id = e.project_id AND b.user_id = e.user_id
LEFT JOIN bak_project_employees be ON be.project_id = e.project_id AND be.user_id = e.user_id
WHERE be.project_id IS NULL;

-- 3. Move updated_at so every open browser pulls the change instead of pushing its stale copy back
UPDATE projects p JOIN r_projects r ON r.project_id = p.id SET p.updated_at = CURRENT_TIMESTAMP;

COMMIT;
```

If the backup predates the project Employees feature (no `project_employees` table in it), replace step 2's
`LEFT JOIN bak_project_employees ...` and its `WHERE` with nothing: every such employee row came from the
migration or was added after it, so check those by hand.

## 4. Leads and clients: give back the owners

```sql
-- Preview: leads the migration took the owner off
SELECT l.id, l.name, b.owner AS restore_owner, l.assigned_employees
FROM leads l
JOIN bak_leads b ON b.id = l.id
WHERE (l.owner = '' OR l.owner IS NULL)
  AND b.owner <> ''
  AND JSON_CONTAINS(COALESCE(NULLIF(l.assigned_employees, ''), '[]'), JSON_QUOTE(b.owner));
```

```sql
START TRANSACTION;

UPDATE leads l
JOIN bak_leads b ON b.id = l.id
SET l.owner = b.owner,
    l.assigned_employees = JSON_REMOVE(l.assigned_employees, JSON_UNQUOTE(JSON_SEARCH(l.assigned_employees, 'one', b.owner))),
    l.updated_at = CURRENT_TIMESTAMP
WHERE (l.owner = '' OR l.owner IS NULL)
  AND b.owner <> ''
  AND JSON_CONTAINS(COALESCE(NULLIF(l.assigned_employees, ''), '[]'), JSON_QUOTE(b.owner));

-- An emptied list is stored as NULL, like a lead that never had employees
UPDATE leads SET assigned_employees = NULL WHERE assigned_employees = '[]';

COMMIT;
```

A lead that someone has given a new owner since the update is left alone (`l.owner` is no longer empty).

## 5. Afterwards

- Drop the `bak_` tables (or the separate backup database).
- Leave the `ASSIGNED_EMPLOYEES_MIGRATION` marker in place: it records what happened, and the hotfix never
  reads it to move anything.
- Ask users to reload the app once.
- On a restored project with several managers, the project detail shows and edits the first one (one Project
  Manager per project). The others stay stored until someone picks a different Project Manager there.
