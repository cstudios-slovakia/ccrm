import assert from "node:assert/strict";
import test from "node:test";
import { decodePendingPush, encodePendingPush, replayableBody } from "./usePendingPushReplay.ts";

test("encodePendingPush writes `${at}\\n${body}` without double JSON.stringify", () => {
  const body = JSON.stringify({ leads: [{ id: "l1", name: "ACME \"Quoted\"" }] });
  const encoded = encodePendingPush(body, 1735300000000);
  assert.equal(encoded, `1735300000000\n${body}`);
  assert.equal(encoded.slice(encoded.indexOf("\n") + 1), body, "body must be stored verbatim without double-encoding");
  assert.ok(!encoded.includes('\\\\\\"Quoted\\\\\\"'), "body must not be double-JSON-escaped");
});

test("decodePendingPush reads the new newline-delimited format", () => {
  const body = JSON.stringify({ tasks: [{ id: "t1" }], note: "line1\nline2" });
  const encoded = encodePendingPush(body, 1735300000123);
  assert.deepEqual(decodePendingPush(encoded), { at: 1735300000123, body });
});

test("decodePendingPush stays backwards-compatible with legacy JSON-wrapped entries", () => {
  const body = JSON.stringify({ projects: [{ id: "p1" }] });
  const legacy = JSON.stringify({ at: 1735299999000, body });
  assert.deepEqual(decodePendingPush(legacy), { at: 1735299999000, body });
});

test("decodePendingPush rejects empty or malformed values", () => {
  assert.equal(decodePendingPush(""), null);
  assert.equal(decodePendingPush("not-json"), null);
  assert.equal(decodePendingPush("12345\n"), null);
  assert.equal(decodePendingPush("abc\n{}"), null);
  assert.equal(decodePendingPush(JSON.stringify({ at: "123", body: "{}" })), null);
  assert.equal(decodePendingPush(JSON.stringify({ at: 123, body: "" })), null);
  assert.equal(decodePendingPush(JSON.stringify({ at: Number.NaN, body: "{}" })), null);
});

test("decodePendingPush + replayableBody strips deleted block in both formats", () => {
  const rawBody = JSON.stringify({ leads: [{ id: "l1" }], deleted: { leads: ["l2"] } });
  const expected = JSON.stringify({ leads: [{ id: "l1" }] });

  const fromNew = decodePendingPush(encodePendingPush(rawBody, 100));
  assert.ok(fromNew);
  assert.equal(replayableBody(fromNew.body), expected);

  const fromLegacy = decodePendingPush(JSON.stringify({ at: 100, body: rawBody }));
  assert.ok(fromLegacy);
  assert.equal(replayableBody(fromLegacy.body), expected);
});
