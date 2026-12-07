import { test } from "node:test";
import assert from "node:assert/strict";
import { pickReleaseToAnnounce } from "./releaseNotifier.ts";
import type { UpdateEntry } from "./updateNotes.ts";

const note = (id: string, version: string): UpdateEntry => ({
  id,
  title: `Release ${version}`,
  siteHandle: "default",
  postDate: "2026-12-07",
  version,
  contentMatrix: [],
});

test("announces the newest note the user has neither opened nor been told about", () => {
  const notes = [note("30", "1.14.28"), note("29", "1.14.27")];
  assert.equal(pickReleaseToAnnounce(notes, "29", "29")?.version, "1.14.28");
});

test("stays quiet when the newest note was already opened on the Updates page", () => {
  assert.equal(pickReleaseToAnnounce([note("30", "1.14.28")], "30", null), null);
});

test("stays quiet when the user was already notified about the newest note", () => {
  assert.equal(pickReleaseToAnnounce([note("30", "1.14.28")], null, "30"), null);
});

test("nothing to announce without notes", () => {
  assert.equal(pickReleaseToAnnounce([], null, null), null);
});
