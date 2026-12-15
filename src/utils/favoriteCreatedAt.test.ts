import assert from "node:assert/strict";
import test from "node:test";
import { favoriteCreatedAt } from "./favoriteCreatedAt.ts";

const sources = {
  leads: [
    { id: "lead-1", name: "Müller Architekten GmbH", createdAt: "2026-03-04T08:00:00Z" },
    { id: "client-9", name: "Müller Architekten GmbH", createdAt: "2025-11-20T08:00:00Z" },
    { id: "lead-2", name: "Bez dátumu" },
  ],
  projects: [{ id: "p-1", createdAt: "2026-06-01T10:00:00Z" }],
};

test("lead and project: the record's own creation date", () => {
  assert.equal(favoriteCreatedAt({ id: "lead-1", type: "lead" }, sources), "2026-03-04T08:00:00Z");
  assert.equal(favoriteCreatedAt({ id: "p-1", type: "project" }, sources), "2026-06-01T10:00:00Z");
});

test("client: the oldest row sharing its (URL-encoded) name", () => {
  const id = `client_${encodeURIComponent("Müller Architekten GmbH")}`;
  assert.equal(favoriteCreatedAt({ id, type: "client" }, sources), "2025-11-20T08:00:00Z");
});

test("no date: unknown record, undated record, entries, bad encoding, no sources", () => {
  assert.equal(favoriteCreatedAt({ id: "gone", type: "lead" }, sources), undefined);
  assert.equal(favoriteCreatedAt({ id: "lead-2", type: "lead" }, sources), undefined);
  assert.equal(favoriteCreatedAt({ id: "row-1", type: "entry" }, sources), undefined);
  assert.equal(favoriteCreatedAt({ id: "client_%E0%A4%A", type: "client" }, sources), undefined);
  assert.equal(favoriteCreatedAt({ id: "lead-1", type: "lead" }, null), undefined);
});
