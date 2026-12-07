import { test } from "node:test";
import assert from "node:assert/strict";
import { pickReleaseToAnnounce } from "./releaseNotifier.ts";
import type { UpdateEntry } from "./updateNotes.ts";

const NOW = Date.parse("2026-12-08T12:00:00");

const note = (id: string, version: string, postDate = "2026-12-07"): UpdateEntry => ({
  id,
  title: `Release ${version}`,
  siteHandle: "default",
  postDate,
  version,
  contentMatrix: [],
});

test("announces the newest note the user has neither opened nor been told about", () => {
  const notes = [note("30", "1.14.28"), note("29", "1.14.27")];
  assert.equal(pickReleaseToAnnounce(notes, "29", "29", NOW)?.version, "1.14.28");
});

test("an old note is no news, e.g. for a new account or the first run after this shipped", () => {
  assert.equal(pickReleaseToAnnounce([note("30", "1.14.28", "2026-11-01")], null, null, NOW), null);
});

test("stays quiet when the newest note was already opened on the Updates page", () => {
  assert.equal(pickReleaseToAnnounce([note("30", "1.14.28")], "30", null, NOW), null);
});

test("stays quiet when the user was already notified about the newest note", () => {
  assert.equal(pickReleaseToAnnounce([note("30", "1.14.28")], null, "30", NOW), null);
});

test("nothing to announce without notes", () => {
  assert.equal(pickReleaseToAnnounce([], null, null, NOW), null);
});
