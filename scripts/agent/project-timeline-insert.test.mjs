/**
 * The MCP tool log_project_timeline_note writes into proj_timeline_<type>. That table is created by
 * ccrm_ensure_project_type_tables() in public/sync.php; the handler once named an `author` column the
 * table never had, so every call failed with "Database error". This keeps the handler's INSERT inside
 * the columns the table really has (custom attr_ columns aside).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const cols = (list) => [...list.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);

test("log_project_timeline_note inserts only columns proj_timeline_<type> has", () => {
  const sync = read("public/sync.php");
  const create = sync.match(/CREATE TABLE IF NOT EXISTS `\{\$timelineTable\}` \(([\s\S]*?)FOREIGN KEY/);
  assert.ok(create, "timeline CREATE TABLE not found in public/sync.php");
  const tableCols = new Set(
    create[1].split("\n").map((l) => l.trim().match(/^`([a-z_]+)`/)?.[1]).filter(Boolean),
  );

  const mcp = read("public/api/mcp_ext_crm_plus.php");
  const fn = mcp.slice(mcp.indexOf("function mcp_crm_plus_log_project_timeline("));
  const body = fn.slice(0, fn.indexOf("\nfunction "));
  const insert = body.match(/INSERT INTO `\{\$table\}` \(([^)]*)\)/);
  assert.ok(insert, "timeline INSERT not found in mcp_crm_plus_log_project_timeline");

  const missing = cols(insert[1]).filter((c) => !tableCols.has(c));
  assert.deepEqual(missing, [], `columns proj_timeline_<type> does not have: ${missing.join(", ")}`);
});
