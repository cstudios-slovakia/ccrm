import assert from "node:assert/strict";
import test from "node:test";
import { advanceSettingsBaseline, changedSettings, settingsEligible, takeSettingsBaseline } from "./settingsDelta.ts";

const server = { leadStates: ["new", "won", "lost"], divisions: ["North"], taskSettings: { a: 1 }, clearSecrets: [] as string[] };
const ctx = { userId: "u1", renderEpoch: 3, currentEpoch: 3 };

test("a tab that has not completed a pull for this user sends no setting", () => {
  assert.equal(changedSettings(server, null, ctx), undefined);
  const other = takeSettingsBaseline(server, "someone-else", 3);
  assert.equal(changedSettings({ ...server, leadStates: ["x"] }, other, ctx), undefined, "another user's pull does not count");
});

test("a render older than the last pull sends no setting (its values are from before the pull)", () => {
  const baseline = takeSettingsBaseline(server, "u1", 4);
  const defaults = { ...server, leadStates: ["new"], divisions: [] };
  assert.equal(changedSettings(defaults, baseline, { userId: "u1", renderEpoch: 3, currentEpoch: 4 }), undefined);
  assert.equal(settingsEligible(baseline, { userId: "u1", renderEpoch: 4, currentEpoch: 4 }), true);
  assert.equal(settingsEligible(takeSettingsBaseline(server, "u1", 3), { userId: "u1", renderEpoch: 4, currentEpoch: 4 }), false, "a baseline from an older pull");
});

test("an unchanged block sends nothing: a record save no longer carries the settings", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  assert.equal(changedSettings({ ...server }, baseline, ctx), undefined);
});

test("only the keys the user changed go out", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  const out = changedSettings({ ...server, leadStates: ["new", "won", "lost", "later"] }, baseline, ctx);
  assert.deepEqual(Object.keys(out ?? {}), ["leadStates"]);
});

test("a deliberate empty list is a change like any other (the server asks for proof)", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  assert.deepEqual(changedSettings({ ...server, divisions: [] }, baseline, ctx), { divisions: [] });
});

test("secrets the user cleared always go out, a missing key and null compare equal", () => {
  const baseline = takeSettingsBaseline({ ...server, unsent: undefined }, "u1", 3);
  const out = changedSettings({ ...server, unsent: null, clearSecrets: ["apiKey"] }, baseline, ctx);
  assert.deepEqual(out, { clearSecrets: ["apiKey"] });
});

test("after a save the sent keys are the baseline, so they are not sent again", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  const edited = { ...server, divisions: ["North", "South"] };
  const sent = changedSettings(edited, baseline, ctx) as Record<string, unknown>;
  const next = advanceSettingsBaseline(baseline, sent);
  assert.equal(changedSettings(edited, next, ctx), undefined);
});
