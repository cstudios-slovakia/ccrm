import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROOM_BOOKING_RULES as RULES } from "./roomBooking.ts";
import { countFree, roomNow } from "./roomOccupancy.ts";

// Local wall-clock instants, so the tests hold in any time zone. 2026-12-07 is a Monday.
const at = (h: number, mi = 0, d = 7) => new Date(2026, 11, d, h, mi).getTime();
const b = (id: string, h1: number, m1: number, h2: number, m2: number) => ({ id, start: at(h1, m1), end: at(h2, m2) });

test("free room: free until the next booking, longest booking capped by the room maximum", () => {
  const r = roomNow([b("a", 13, 0, 14, 0)], RULES, 120, at(10, 10));
  assert.equal(r.state, "free");
  assert.equal(r.startNow, at(10, 0));
  assert.equal(r.freeUntil, at(13, 0));
  assert.equal(r.bookableMinutes, 120);
  assert.equal(r.next?.id, "a");
});

test("free room without a limit: until closing time, in whole steps", () => {
  const r = roomNow([], RULES, null, at(16, 40));
  assert.equal(r.freeUntil, at(18, 0));
  assert.equal(r.bookableMinutes, 90);
});

test("busy room: back-to-back bookings form one stretch", () => {
  const r = roomNow([b("a", 9, 0, 10, 0), b("b", 10, 0, 11, 0), b("c", 12, 0, 13, 0)], RULES, null, at(9, 30));
  assert.equal(r.state, "busy");
  assert.equal(r.current?.id, "a");
  assert.equal(r.busyUntil, at(11, 0));
  assert.equal(r.next?.id, "c");
});

test("a booking that just ended is not overlapped by the current step", () => {
  const r = roomNow([b("a", 9, 0, 10, 15)], RULES, null, at(10, 20));
  assert.equal(r.state, "free");
  assert.equal(r.startNow, at(10, 15));
});

test("closed outside opening hours and at weekends", () => {
  assert.equal(roomNow([], RULES, null, at(7, 0)).state, "closed");
  assert.equal(roomNow([], RULES, null, at(18, 0)).state, "closed");
  assert.equal(roomNow([], RULES, null, at(10, 0, 12)).state, "closed");
  assert.equal(roomNow([], { ...RULES, allowWeekends: true }, null, at(10, 0, 12)).state, "free");
});

test("countFree", () => {
  assert.equal(countFree([{ state: "free" }, { state: "busy" }, { state: "free" }, { state: "closed" }]), 2);
});
