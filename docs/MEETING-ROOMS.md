# Meeting rooms ("Zasadačky" / "Tárgyalók")

A module for booking physical rooms: a schedule per room, bookings by colleagues, recurring
bookings, reminders. It is **not** the Meetings module (`MeetingRoomView.tsx`, `meeting_notes`,
permission `meetings`), which holds minutes and tasks of a meeting. A booking may link to a
meeting record (`meeting_id`); nothing else is shared.

Code: `public/api/rooms.php` (REST), `rooms_lib.php` (every rule and all data access),
`record_delete_rooms_lib.php` (cancel / delete room), `mcp_ext_rooms.php` (AI connector),
`src/utils/roomBooking.ts` (the same rules in the browser, mirrored from `ccrm_rooms_validate()`).
Rooms never go through `sync.php`.

## Data model

Tables `rooms`, `room_reservations`, `room_reservation_attendees` and the setting
`MEETING_ROOMS_SETTINGS`: see [`entities_overview.md`](../entities_overview.md) section 14.
Times are stored in UTC and travel as ISO 8601; the company time zone decides what "a weekday" and
"08:00" mean. A recurring booking is one row per occurrence, tied by `series_id`.

Settings (`openMinute` 480, `closeMinute` 1080, `stepMinutes` 15|30|60 = 30, `maxDaysAhead` 0..365
= 30, `allowWeekends` false) apply to all rooms. A room adds `capacity` and `max_minutes`.

## REST: `api/rooms.php`

| Action | Method | Purpose |
|---|---|---|
| `bootstrap` (default) | GET `from`, `to` | settings, rooms, reservations in the window (max 400 days), caps, module switch |
| `reservation` | GET `id` | one booking (deep link) |
| `by_meeting` | GET `meetingId` | bookings linked to a meeting record |
| `create` | POST | `roomId`, `title`, `start`, `end`, `note?`, `meetingId?`, `attendeeIds?`, `recurrence?`, `skipConflicts?` |
| `update` | POST | `id` + any of `title roomId start end note meetingId attendeeIds`, `scope` one\|following\|all |
| `cancel` | POST | `id`, `scope` |
| `save_room`, `delete_room` (`force`), `reorder_rooms`, `save_settings` | POST | need `rooms.manage` |

Errors are `{success:false, code, message?}`: `forbidden` 403, `module_disabled` 403, `not_found` 404,
`conflict` 409 (with `conflicts`; a series also `total`), `room_has_reservations` 409 (with `count`),
`invalid_input` 422, and the booking rules below, 422.

## Booking rules, in the order they are checked

1. `invalid_range`: the end is not after the start.
2. `room_inactive`: the room is switched off (existing bookings stay).
3. `in_past`: the start is earlier than now rounded down to the step (a running booking may keep its
   start when edited), or the end has passed.
4. `too_long`: longer than the room's `max_minutes`.
5. `weekend`: Saturday or Sunday while weekends are not allowed.
6. `outside_hours`: spans midnight, starts before opening or ends after closing.
7. `too_far_ahead`: more days ahead than `maxDaysAhead`.
8. `conflict`: overlaps another booking of the room. Checked under a `FOR UPDATE` lock on the room
   row, so two simultaneous requests cannot both win.

## Recurrence and series scope

`recurrence` is `{freq: daily|weekly|biweekly|monthly, weekdays?: [1..7] (Monday=1), until?: YYYY-MM-DD
| count?: n}`. A rule with neither `until` nor `count` is ignored (one booking). At most 200
occurrences and 366 days; weekend days are skipped when weekends are not bookable; the local
wall-clock time is kept across daylight saving changes. The look-ahead rule applies to the **first**
occurrence only, so a weekly series can reach past `maxDaysAhead`. With `skipConflicts` a series skips
clashing occurrences; without it any conflict refuses the whole series.

Edit and cancel take `scope`: `one` (default), `following` (this and later) or `all`. `following` and
`all` leave occurrences that already ended alone (history). When a series is edited, the new time of
day, length and day shift apply to every touched occurrence.

Deleting a room deletes its bookings too (tombstones in `deleted_records`). While the room has
future bookings the server answers `room_has_reservations` with their count; the UI asks for
confirmation and repeats with `force`. Authors of future bookings are told.

## Permissions

| Key | Meaning | Default |
|---|---|---|
| `rooms` (view / edit) | see the schedule / book and change own bookings | edit |
| `rooms.others` | change or cancel other people's bookings (needs `rooms` edit) | nothing |
| `rooms.manage` | rooms and settings (Settings > Meeting rooms) | nothing |

Administrators have all of them. Decisions use permissions only, never role names. Seeing the title
of a linked meeting also needs `meetings`. The whole module can be switched off in Settings > Modules
(`disabledModules` contains `rooms`): every endpoint and MCP tool then answers `module_disabled`.

## Notifications

Kinds (entity type `room_reservation`), all in-app + push, on by default, listed in the personal
notification settings under "Meeting rooms" (`ccrm_task_notify_catalog()`, no e-mail):
`room_reminder` (15 minutes before, to booker and attendees), `room_cancelled` (someone else cancelled),
`room_attendee` (added as attendee), `room_disabled` (a room with your future bookings was switched
off). The person who acts is never notified. A reservation notice opens `#rooms/r/<id>`.

Reminders: `ccrm_rooms_process_reminders()` runs from `api/cron.php` and, throttled to once a minute,
after `sync.php` responses (shutdown hook). `reminded_at` makes each booking fire once.

## MCP tools (`mcp_ext_rooms.php`)

`list_rooms`, `list_room_reservations` (`from`, `to`, `roomId`, `mine`), `create_room_reservation`,
`update_room_reservation` (`scope`), `cancel_room_reservation` (`scope`). Permission `rooms` view for
the lists, edit for the others. Input is ISO 8601; a time without a zone is read as company local
time; output is UTC ISO. Failures carry the error code first (`conflict {"conflicts":[...]}`).
They call the same lib functions as the REST endpoint; cancelling goes through
`ccrm_delete_room_reservation_for_user()` (docs/MCP-DELETES.md).

## Where the user finds it

Header "Meetings" menu group; page `#rooms` with `#rooms/mine`, `#rooms/all` and `#rooms/r/<id>`;
Settings > Meeting rooms (rooms, hours, rules); Settings > Modules switch; a dashboard widget; a calendar
layer; a room field on the meeting form.
