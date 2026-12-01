# Restore PM assignments after the 1.14.21 one-time migration

v1.14.21-Orange and v1.14.22-Orange shipped a one-time migration (`api/assigned_employees_migration.php`)
that treated "Project Manager" as a fixed role. It is not: it is an ordinary role name that a company can
rename or never use. The hotfix after 1.14.22 turns the migration into a no-op and makes every PM/Employees
picker offer every user again. **Data the migration already moved is not put back by the hotfix.** This runbook
restores it per instance from a database backup taken **before** that instance was updated to 1.14.21.

## What the migration did

1. **Projects with several managers, on every instance, whatever its roles**: each kept one manager (the first
   by name with the role "Project Manager", else simply the first by name) and the others were deleted from
   `project_managers` and inserted into `project_employees`. An instance where nobody has that role was hit
   too (democrm and the HU demo both lost managers that way).
2. **Leads and clients, only where at least one user had the role "Project Manager"**: a lead owned by a user
   *without* that role got `owner = ''`, and the trimmed name was added to `leads.assigned_employees` (JSON array).

So every instance that ran 1.14.21 or 1.14.22 needs step 1, even one without a "Project Manager" user.

## 0. Update the instance first (required)

**Before anything else, update the instance to the latest version** (v1.14.23-Orange or newer, the first with
the hotfix): `php kprnq update` in the app folder. Do not start step 1 on an older version, and do not skip this
step because the instance "looks fine" or the marker says nothing was moved.

Why: on 1.14.21 and 1.14.22 the migration is still live (an instance that has not run it yet will run it on its
next request) and the PM/Employees pickers still filter by the "Project Manager" role, so the restored managers
are not offered in them. From the hotfix on, the migration is a no-op and the pickers offer every user again.

Check the installed version: `grep VERSION src/utils/version.ts` or `git log -1 --format=%s` in the app folder.
Agents: if the instance is older, stop and ask the user to update it (or to let you run `php kprnq update`);
re-run every preview after the update, never reuse one taken before it.

## 0. Update the instance first (required)

**Before anything else, update the instance to the latest version** (v1.14.23-Orange or newer, the first with
the hotfix): `php kprnq update` in the app folder. Do not start step 1 on an older version, and do not skip this
step because the instance "looks fine" or the marker says nothing was moved.

Why: on 1.14.21 and 1.14.22 the migration is still live (an instance that has not run it yet will run it on its
next request) and the PM/Employees pickers still filter by the "Project Manager" role, so the restored managers
are not offered in them. From the hotfix on, the migration is a no-op and the pickers offer every user again.

Check the installed version: `grep VERSION src/utils/version.ts` or `git log -1 --format=%s` in the app folder.
Agents: if the instance is older, stop and ask the user to update it (or to let you run `php kprnq update`);
re-run every preview after the update, never reuse one taken before it.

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

**Run steps 3 and 4 at a quiet time** (nobody editing projects or leads). Open browsers pull the change on their
next poll, but a tab that saves one of these projects with unsaved edits made *before* the restore writes its
own manager list back. Ask users to reload once afterwards.

## 3. Projects: put the removed managers back

A project is restored only when the backup had two or more managers **and** every manager it has now is one of
those (the migration left exactly one of them). A project whose Project Manager was deliberately changed to
someone else since the update is left alone.

```sql
-- Preview: the projects to restore (their number should match "projects" in the marker)
SELECT b.project_id, GROUP_CONCAT(b.user_id ORDER BY b.user_id SEPARATOR ', ') AS backup_managers,
       (SELECT GROUP_CONCAT(m.user_id SEPARATOR ', ') FROM project_managers m WHERE m.project_id = b.project_id) AS current_managers
FROM bak_project_managers b
JOIN projects p ON p.id = b.project_id
WHERE NOT EXISTS (
    SELECT 1 FROM project_managers m
    WHERE m.project_id = b.project_id
      AND m.user_id NOT IN (SELECT b2.user_id FROM bak_project_managers b2 WHERE b2.project_id = b.project_id)
)
GROUP BY b.project_id
HAVING COUNT(*) > 1;
```

```sql
-- The projects to restore, fixed before anything changes (created outside the transaction on purpose)
DROP TEMPORARY TABLE IF EXISTS r_projects;
CREATE TEMPORARY TABLE r_projects AS
SELECT b.project_id
FROM bak_project_managers b
JOIN projects p ON p.id = b.project_id
WHERE NOT EXISTS (
    SELECT 1 FROM project_managers m
    WHERE m.project_id = b.project_id
      AND m.user_id NOT IN (SELECT b2.user_id FROM bak_project_managers b2 WHERE b2.project_id = b.project_id)
)
GROUP BY b.project_id
HAVING COUNT(*) > 1;

START TRANSACTION;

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

COMMIT;
DROP TEMPORARY TABLE r_projects;
```

If the backup predates the project Employees feature (no `project_employees` table in it), leave out step 2's
`LEFT JOIN bak_project_employees ...` line and its `WHERE`: every employee row that matches a backup manager came
from the migration (or was added after it), so check those few by hand.

## 4. Leads and clients: give back the owners

`JSON_SEARCH` reads `%` and `_` as wildcards, so the name is escaped before it is searched for.

```sql
-- Preview: leads the migration took the owner off
SELECT l.id, l.name, TRIM(b.owner) AS restore_owner, l.assigned_employees
FROM leads l
JOIN bak_leads b ON b.id = l.id
WHERE (l.owner = '' OR l.owner IS NULL)
  AND TRIM(b.owner) <> ''
  AND JSON_CONTAINS(COALESCE(NULLIF(l.assigned_employees, ''), '[]'), JSON_QUOTE(TRIM(b.owner)));
```

```sql
START TRANSACTION;

UPDATE leads l
JOIN bak_leads b ON b.id = l.id
SET l.assigned_employees = JSON_REMOVE(
        l.assigned_employees,
        JSON_UNQUOTE(JSON_SEARCH(l.assigned_employees, 'one',
            REPLACE(REPLACE(REPLACE(TRIM(b.owner), '\\', '\\\\'), '%', '\\%'), '_', '\\_')))
    ),
    l.owner = TRIM(b.owner)
WHERE (l.owner = '' OR l.owner IS NULL)
  AND TRIM(b.owner) <> ''
  AND JSON_CONTAINS(COALESCE(NULLIF(l.assigned_employees, ''), '[]'), JSON_QUOTE(TRIM(b.owner)));

-- An emptied list is stored as NULL, like a lead that never had employees
UPDATE leads SET assigned_employees = NULL WHERE assigned_employees = '[]';

COMMIT;
```

Neither assignment reads the column the other one writes, so their order does not matter. Changing `owner` moves
`updated_at` by itself (`ON UPDATE CURRENT_TIMESTAMP`). A lead that someone has given a new owner since the update is left alone
(`l.owner` is no longer empty).

## 5. Afterwards

- Drop the `bak_` tables (or the separate backup database).
- Leave the `ASSIGNED_EMPLOYEES_MIGRATION` marker in place: it records what happened, and the hotfix never
  reads it to move anything.
- Ask users to reload the app once.
- On a restored project with several managers, the project detail shows and edits the first one (one Project
  Manager per project). The others stay stored until someone picks a different Project Manager there.
