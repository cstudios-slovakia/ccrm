import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// The sidebar and the Start menu each keep their own list of modules. Meeting rooms was added to
// the sidebar only and never showed up in the Start menu, so every sidebar module must also be a
// Start menu item.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const sidebarIds = (): string[] => {
  const src = read("../components/Sidebar.tsx");
  const start = src.indexOf("const allPossibleItems = useMemo");
  assert.ok(start !== -1, "Sidebar.allPossibleItems not found");
  const block = src.slice(start, src.indexOf("].filter(", start));
  return [...block.matchAll(/\{\s*id:\s*"([a-z_-]+)"/g)].map((m) => m[1]);
};

const startMenuIds = (): Set<string> => {
  const src = read("../components/StartMenu.tsx");
  return new Set([...src.matchAll(/\bid:\s*"([a-z_-]+)"/g)].map((m) => m[1]));
};

test("every sidebar module is also in the Start menu", () => {
  const sidebar = sidebarIds();
  assert.ok(sidebar.length > 10, "the sidebar list was not parsed");
  const start = startMenuIds();
  const missing = sidebar.filter((id) => !start.has(id));
  assert.deepEqual(missing, [], `add these to StartMenu.tsx allItems: ${missing.join(", ")}`);
});
