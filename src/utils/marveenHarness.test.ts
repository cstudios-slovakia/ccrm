import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "../..");

test("universal Marveen caller-isolated harness & skill registry passes all PHP security checks", () => {
  const out = execFileSync("php", [path.join(ROOT, "scripts/test-marveen-harness.php")], {
    encoding: "utf8",
  });
  assert.match(out, /ALL_HARNESS_TESTS_PASSED/);
});

test("Koperniq source remains 100% client-agnostic (zero client-specific strings in src/ or public/)", () => {
  const scanDirs = [path.join(ROOT, "src"), path.join(ROOT, "public")];
  const matches: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "uploads" || entry.name === "node_modules") continue;
        walk(full);
      } else if (/\.(ts|tsx|php|md|json)$/i.test(entry.name)) {
        const txt = fs.readFileSync(full, "utf8");
        const forbidden = new RegExp(["human", "ffy"].join(""), "i");
        if (forbidden.test(txt)) {
          matches.push(path.relative(ROOT, full));
        }
      }
    }
  };
  scanDirs.forEach(walk);
  assert.deepEqual(matches, [], `Unexpected client-specific references found: ${matches.join(", ")}`);
});
