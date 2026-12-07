/**
 * Guard (docs/TASK-NOTIFICATIONS.md, WP1): every task notification goes through the dispatcher in
 * public/api/task_notify.php, so a user's notification preferences decide every channel.
 *
 *  - The old direct senders (assigned/completed e-mail and push helpers) are gone and nothing calls them.
 *  - sync.php notifies through ONE call, ccrm_task_notify_after_save(), and sends no task mail/push itself.
 *  - Every function in task_notify.php is wrapped in function_exists() (dual-path loading).
 *  - The event ids in task_notify.php are exactly the C1 table of the plan, each <= 24 chars.
 *  - The three C4 tables are created in schema.php and documented in entities_overview.md.
 *  - When a PHP binary is available (PHP_BIN, or `php` on PATH), scripts/test-task-notify.php runs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === "vendor" || name === "node_modules") return [];
    return statSync(full).isDirectory() ? walk(full) : full.endsWith(".php") ? [full] : [];
  });

test("the old direct task mail/push senders are gone and uncalled", () => {
  const removed = [
    "ccrm_send_task_assigned_email_notification",
    "ccrm_send_task_assigned_push_notification",
    "ccrm_send_task_completed_email_notification",
    "ccrm_send_task_completed_push_notification",
    "ccrm_notify_task_assigned_event",
    "ccrm_notify_task_completed_event",
  ];
  const hits = [];
  for (const file of walk(join(ROOT, "public"))) {
    const src = readFileSync(file, "utf8");
    for (const fn of removed) {
      if (new RegExp(`\\b${fn}\\s*\\(`).test(src)) hits.push(`${relative(ROOT, file).split(sep).join("/")}: ${fn}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("sync.php notifies through one ccrm_task_notify_after_save() call", () => {
  const sync = read("public/sync.php");
  assert.equal((sync.match(/\bccrm_task_notify_after_save\s*\(/g) || []).length, 1);
  assert.doesNotMatch(sync, /\bccrm_notif_sync_task_mentions\s*\(/, "task mentions run inside ccrm_task_notify_after_save()");
  assert.doesNotMatch(sync, /\bccrm_send_push_notification\s*\(/);
});

test("every task_notify.php function is guarded with function_exists", () => {
  const src = read("public/api/task_notify.php");
  const fns = [...src.matchAll(/^\s*function\s+&?(\w+)\s*\(/gm)].map((m) => m[1]);
  assert.ok(fns.length > 20);
  const unguarded = fns.filter((fn) => !src.includes(`if (!function_exists('${fn}'))`));
  assert.deepEqual(unguarded, []);
});

test("event catalog matches the C1 table of the plan", () => {
  const doc = read("docs/TASK-NOTIFICATIONS.md");
  const c1 = doc.slice(doc.indexOf("### C1."), doc.indexOf("### C2."));
  const planned = [...c1.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
  const src = read("public/api/task_notify.php");
  const catalog = src.slice(src.indexOf("function ccrm_task_notify_catalog"), src.indexOf("function ccrm_task_notify_channels"));
  const implemented = [...catalog.matchAll(/^\s*'(\w+)' => \['(me|watching|deadlines|digest|rooms)'/gm)].map((m) => m[1]);
  assert.deepEqual(implemented, planned);
  for (const id of implemented) assert.ok(id.length <= 24, `${id} is longer than notifications.kind`);
});

test("C4 tables are created in schema.php and documented", () => {
  const schema = read("public/api/schema.php");
  const overview = read("entities_overview.md");
  for (const table of ["notification_prefs", "notification_email_queue", "notification_event_log"]) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS \`${table}\``), `${table} in schema.php`);
    assert.match(overview, new RegExp(`### \`${table}\``), `${table} in entities_overview.md`);
  }
});

const phpBin = (() => {
  const candidates = [process.env.PHP_BIN, "php"].filter(Boolean);
  for (const bin of candidates) {
    const r = spawnSync(bin, ["-v"], { encoding: "utf8" });
    if (r.status === 0) return bin;
  }
  return null;
})();

test("prefs merge, presets and validation (php scripts/test-task-notify.php)", { skip: phpBin ? false : "no PHP binary (set PHP_BIN)" }, () => {
  const r = spawnSync(phpBin, [join(ROOT, "scripts/test-task-notify.php")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
