import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "../..");

// Runs the PHP harness itself, so it needs a PHP binary; without one it is skipped like the other
// PHP-backed tests (a bare dev machine has no PHP; CI and the dev stack do).
const phpBin = [process.env.PHP_BIN, "php"].filter(Boolean).find((bin) => spawnSync(bin!, ["-v"]).status === 0) ?? null;

test("universal Marveen caller-isolated harness & skill registry passes all PHP security checks", { skip: phpBin ? false : "no PHP binary (set PHP_BIN)" }, () => {
  const out = execFileSync(phpBin!, [path.join(ROOT, "scripts/test-marveen-harness.php")], {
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
