import assert from "node:assert/strict";
import test from "node:test";
import { buildRoomsCalendarData } from "./roomsCalendarLayer.ts";

const rooms = [
  { id: "a", name: "Atrium", color: "#2563eb" },
  { id: "b", name: "Boardroom", color: "#16a34a" },
];
const at = (h: number) => new Date(2026, 11, 8, h, 0).toISOString();
const res = (id: string, userId: string, h: number, extra: object = {}) => ({
  id,
  roomId: "a",
  title: `T${id}`,
  userId,
  start: at(h),
  end: at(h + 1),
  ...extra,
});

test("keeps only my own, non read-only bookings, titled with the room", () => {
  const { byDate } = buildRoomsCalendarData({
    reservations: [res("1", "me", 10), res("2", "other", 11), res("3", "me", 12, { readOnly: true }), res("4", "me", 9, { roomId: "b" })],
    rooms,
    meId: "me",
    rangeStart: "2026-12-01",
    rangeEnd: "2026-12-31",
  });
  const items = byDate.get("2026-12-08") ?? [];
  assert.deepEqual(items.map((i) => i.id), ["rooms:4", "rooms:1"]);
  assert.equal(items[1]!.title, "T1 · Atrium");
  assert.equal(items[1]!.color, "#2563eb");
  assert.equal(items[1]!.startTime, "10:00");
  assert.equal(items[1]!.href, "#rooms/r/1");
});

test("drops bookings outside the range and handles an unknown user", () => {
  const out = buildRoomsCalendarData({ reservations: [res("1", "me", 10)], rooms, meId: "me", rangeStart: "2026-12-09", rangeEnd: "2026-12-31" });
  assert.equal(out.byDate.size, 0);
  const none = buildRoomsCalendarData({ reservations: [res("1", "me", 10)], rooms, meId: "", rangeStart: "2026-12-01", rangeEnd: "2026-12-31" });
  assert.equal(none.byDate.size, 0);
});
