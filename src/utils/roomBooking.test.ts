import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_ROOM_BOOKING_RULES as RULES,
  dayAvailability,
  durationOptions,
  expandRecurrence,
  findConflict,
  formatLocalDate,
  freeStartTimes,
  intervalsOverlap,
  nextFreeStart,
  occupancyRatio,
  roomsOccupancyRatio,
  seriesMembers,
  validateBooking,
} from "./roomBooking.ts";

// Local wall-clock helpers: the logic works in the runtime's time zone, so the
// tests build their instants the same way and stay valid in any TZ.
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const MIN = 60_000;
const room = { id: "r1", active: true, maxMinutes: 120 };
// Monday 7 December 2026, 10:20
const NOW = at(2026, 12, 7, 10, 20);

test("intervals touching at an edge do not overlap; any shared minute does", () => {
  const a = { start: at(2026, 12, 7, 9), end: at(2026, 12, 7, 10) };
  assert.equal(intervalsOverlap(a, { start: at(2026, 12, 7, 10), end: at(2026, 12, 7, 11) }), false);
  assert.equal(intervalsOverlap(a, { start: at(2026, 12, 7, 9, 59), end: at(2026, 12, 7, 11) }), true);
  assert.equal(intervalsOverlap(a, { start: at(2026, 12, 7, 8), end: at(2026, 12, 7, 12) }), true);
});

test("findConflict only looks at the same room and skips the booking being edited", () => {
  const bookings = [
    { id: "a", roomId: "r1", start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 12) },
    { id: "b", roomId: "r2", start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 12) },
  ];
  const slot = { start: at(2026, 12, 7, 11, 30), end: at(2026, 12, 7, 12, 30) };
  assert.equal(findConflict(bookings, "r1", slot)?.id, "a");
  assert.equal(findConflict(bookings, "r1", slot, ["a"]), null);
  assert.equal(findConflict(bookings, "r3", slot), null);
});

test("validateBooking enforces each server rule with its own code", () => {
  const v = (start: number, end: number, extra: Partial<Parameters<typeof validateBooking>[0]> = {}) =>
    validateBooking({ interval: { start, end }, room, rules: RULES, now: NOW, ...extra });
  assert.equal(v(at(2026, 12, 7, 11), at(2026, 12, 7, 12)), null);
  assert.equal(v(at(2026, 12, 7, 12), at(2026, 12, 7, 11)), "invalid_range");
  assert.equal(v(at(2026, 12, 7, 9), at(2026, 12, 7, 10)), "in_past");
  // the slot in progress (10:00, current step) may still be booked
  assert.equal(v(at(2026, 12, 7, 10), at(2026, 12, 7, 11)), null);
  assert.equal(v(at(2026, 12, 7, 11), at(2026, 12, 7, 13, 30)), "too_long");
  assert.equal(v(at(2026, 12, 8, 7, 30), at(2026, 12, 8, 8, 30)), "outside_hours");
  assert.equal(v(at(2026, 12, 7, 17, 30), at(2026, 12, 7, 18, 30)), "outside_hours");
  assert.equal(v(at(2026, 12, 7, 17), at(2026, 12, 7, 18)), null, "ending at closing time is fine");
  assert.equal(v(at(2026, 12, 12, 10), at(2026, 12, 12, 11)), "weekend");
  assert.equal(v(at(2027, 1, 18, 10), at(2027, 1, 18, 11)), "too_far_ahead");
  assert.equal(v(at(2027, 1, 18, 10), at(2027, 1, 18, 11), { skipLookAhead: true }), null);
  assert.equal(
    validateBooking({ interval: { start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 12) }, room: { ...room, active: false }, rules: RULES, now: NOW }),
    "room_inactive"
  );
  // a running booking keeps its past start when only its end changes
  assert.equal(v(at(2026, 12, 7, 9, 30), at(2026, 12, 7, 11), { existingStart: at(2026, 12, 7, 9, 30) }), null);
  // no limit when max is 0 or null
  assert.equal(
    validateBooking({ interval: { start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 17) }, room: { ...room, maxMinutes: 0 }, rules: RULES, now: NOW }),
    null
  );
  assert.equal(
    validateBooking({ interval: { start: at(2026, 12, 12, 11), end: at(2026, 12, 12, 12) }, room, rules: { ...RULES, allowWeekends: true }, now: NOW }),
    null
  );
});

test("durationOptions never offers more than the room's maximum", () => {
  assert.deepEqual(durationOptions(120), [30, 60, 90, 120]);
  assert.deepEqual(durationOptions(60), [30, 60]);
  assert.deepEqual(durationOptions(0), [30, 60, 90, 120, 180, 240, 480]);
  assert.deepEqual(durationOptions(null, { ...RULES, stepMinutes: 60 }), [60, 120, 180, 240, 480]);
  assert.deepEqual(durationOptions(null, { ...RULES, stepMinutes: 15 }), [15, 30, 60, 90, 120, 180, 240, 480]);
});

test("durationOptions offers long and custom maximums when the bookable window allows them", () => {
  const allDay = { ...RULES, openMinute: 0, closeMinute: 1440 };
  assert.deepEqual(durationOptions(720, allDay), [30, 60, 90, 120, 180, 240, 480, 720]);
  assert.deepEqual(durationOptions(1440, allDay), [30, 60, 90, 120, 180, 240, 480, 720, 1440]);
  assert.deepEqual(durationOptions(150), [30, 60, 90, 120, 150], "a custom 2 h 30 min maximum is its own chip");
  assert.deepEqual(durationOptions(720), [30, 60, 90, 120, 180, 240, 480], "never longer than the 8:00-18:00 window");
  assert.deepEqual(durationOptions(100), [30, 60, 90], "a maximum off the booking step is not offered");
});

test("free start times skip the past, busy blocks and slots that would run past closing", () => {
  const busy = [{ start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 12) }];
  const free = freeStartTimes(at(2026, 12, 7), 60, busy, RULES, NOW).map((s) => new Date(s).getHours() * 60 + new Date(s).getMinutes());
  assert.equal(free[0], 10 * 60, "10:00-11:00 only touches the 11:00 booking");
  assert.equal(free.includes(10 * 60 + 30), false, "10:30-11:30 overlaps it");
  assert.equal(free.includes(11 * 60), false);
  assert.equal(free.at(-1), 17 * 60);
  // next free after the requested 11:00 is 12:00
  assert.equal(nextFreeStart(at(2026, 12, 7, 11), 60, busy, RULES, NOW), at(2026, 12, 7, 12));
  // nothing free at all → null
  const allDay = [{ start: at(2026, 12, 8, 8), end: at(2026, 12, 8, 18) }];
  assert.equal(nextFreeStart(at(2026, 12, 8, 9), 30, allDay, RULES, NOW), null);
});

test("day availability: closed for past, weekend and beyond look-ahead; full / partial / free", () => {
  assert.equal(dayAvailability(at(2026, 12, 4), [], RULES, NOW), "closed");
  assert.equal(dayAvailability(at(2026, 12, 12), [], RULES, NOW), "closed");
  assert.equal(dayAvailability(at(2027, 2, 1), [], RULES, NOW), "closed");
  assert.equal(dayAvailability(at(2026, 12, 8), [], RULES, NOW), "free");
  assert.equal(dayAvailability(at(2026, 12, 8), [{ start: at(2026, 12, 8, 9), end: at(2026, 12, 8, 10) }], RULES, NOW), "partial");
  assert.equal(dayAvailability(at(2026, 12, 8), [{ start: at(2026, 12, 8, 8), end: at(2026, 12, 8, 18) }], RULES, NOW), "full");
  // today counts only what is still ahead: empty afternoon is "free"
  assert.equal(dayAvailability(at(2026, 12, 7), [], RULES, NOW), "free");
});

test("weekly recurrence with weekdays and an end date keeps the local time", () => {
  const first = { start: at(2026, 12, 7, 11), end: at(2026, 12, 7, 12) };
  const occ = expandRecurrence(first, { freq: "weekly", weekdays: [1, 3], until: "2026-12-21" }, { allowWeekends: false });
  assert.deepEqual(occ.map((o) => formatLocalDate(o.start)), ["2026-12-07", "2026-12-09", "2026-12-14", "2026-12-16", "2026-12-21"]);
  for (const o of occ) {
    assert.equal(new Date(o.start).getHours(), 11);
    assert.equal(o.end - o.start, 60 * MIN);
  }
});

test("recurrence variants: daily skips weekends, biweekly, monthly skips short months, count", () => {
  const first = { start: at(2026, 12, 10, 9), end: at(2026, 12, 10, 10) }; // Thursday
  const daily = expandRecurrence(first, { freq: "daily", count: 4 }, { allowWeekends: false });
  assert.deepEqual(daily.map((o) => formatLocalDate(o.start)), ["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"]);
  const biweekly = expandRecurrence(first, { freq: "biweekly", count: 3 }, { allowWeekends: false });
  assert.deepEqual(biweekly.map((o) => formatLocalDate(o.start)), ["2026-12-10", "2026-12-24", "2027-01-07"]);
  const jan31 = { start: at(2027, 1, 29, 9), end: at(2027, 1, 29, 10) }; // Friday 29th
  const monthly = expandRecurrence(jan31, { freq: "monthly", until: "2027-05-31" }, { allowWeekends: true });
  assert.deepEqual(monthly.map((o) => formatLocalDate(o.start)), ["2027-01-29", "2027-03-29", "2027-04-29", "2027-05-29"]);
  assert.equal(expandRecurrence(first, null).length, 1);
  assert.equal(expandRecurrence(first, { freq: "daily" }).length, 1, "no end = single booking");
  assert.equal(expandRecurrence(first, { freq: "daily", count: 9999 }, { allowWeekends: true }).length, 200);
});

test("series scope picks one, this-and-following, or all", () => {
  const s = [1, 2, 3].map((i) => ({ id: `o${i}`, start: at(2026, 12, 7 + i, 9), end: at(2026, 12, 7 + i, 10) }));
  assert.deepEqual(seriesMembers(s, s[1], "one").map((b) => b.id), ["o2"]);
  assert.deepEqual(seriesMembers(s, s[1], "following").map((b) => b.id), ["o2", "o3"]);
  assert.deepEqual(seriesMembers(s, s[1], "all").map((b) => b.id), ["o1", "o2", "o3"]);
});

test("occupancy ratio counts only bookable hours on working days", () => {
  const days = [at(2026, 12, 7), at(2026, 12, 12)]; // Monday + Saturday (ignored)
  const bookings = [{ start: at(2026, 12, 7, 7), end: at(2026, 12, 7, 13) }]; // 5 h inside the window
  assert.equal(occupancyRatio(days, 1, bookings, RULES), 0.5);
  assert.equal(occupancyRatio(days, 0, bookings, RULES), 0);
});

test("roomsOccupancyRatio weighs each room by its own hours", () => {
  const day = at(2026, 12, 7);
  const long = { ...RULES, openMinute: 6 * 60, closeMinute: 22 * 60 }; // 16 h
  const rooms = [
    { rules: RULES, bookings: [{ start: at(2026, 12, 7, 8), end: at(2026, 12, 7, 18) }] }, // 10 of 10 h
    { rules: long, bookings: [] }, // 0 of 16 h
  ];
  assert.equal(roomsOccupancyRatio([day], rooms), 10 / 26);
  assert.equal(roomsOccupancyRatio([day], []), 0);
});
