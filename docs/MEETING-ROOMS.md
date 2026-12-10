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

Booking rules (`openMinute` 480, `closeMinute` 1080, `stepMinutes` 15|30|60 = 30, `maxDaysAhead` 0..365
= 30, `allowWeekends` false) belong to each room (`rooms.rules_json`, set in the room editor). A room
without its own rules follows the company rules in `MEETING_ROOMS_SETTINGS`, which are also where a new
room starts (`ccrm_rooms_effective_rules()`); an external room follows its host's. A room also has
`capacity` and `max_minutes` (no limit, or up to 24 h).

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

`list_rooms`, `get_room_occupancy`, `list_room_reservations` (`from`, `to`, `roomId`, `mine`), `create_room_reservation`,
`update_room_reservation` (`scope`), `cancel_room_reservation` (`scope`). Permission `rooms` view for
the lists, edit for the others. Input is ISO 8601; a time without a zone is read as company local
time; output is UTC ISO. Failures carry the error code first (`conflict {"conflicts":[...]}`).
They call the same lib functions as the REST endpoint; cancelling goes through
`ccrm_delete_room_reservation_for_user()` (docs/MCP-DELETES.md).

## Where the user finds it

Header "Meetings" menu group; page `#rooms` with `#rooms/mine`, `#rooms/all` and `#rooms/r/<id>`;
Settings > Meeting rooms (rooms; each room's hours and rules in its editor); Settings > Modules switch; a dashboard widget; a calendar
layer; a room field on the meeting form.

## Shared rooms (between Koperniq instances)

Two companies in one office each run their own instance. One owns a room and shares it; the other adds
it as an **external room**; both book the same calendar. **The host (owner) is the source of truth.**

Code: host `api/rooms_share.php` (server-to-server) + `rooms_share_lib.php`; consumer `rooms_remote_lib.php`;
columns and tables in `rooms_schema.php` (one list for the migration and the rollout healing; rooms never go
through `sync.php`); `rooms_occupancy_lib.php` (MCP). UI: `RoomShareCard.tsx` (host, in the room editor) and
`ExternalRoomDrawer.tsx` (consumer). Tests: `npm run test:meeting-rooms:shared` (needs a scratch database; see the
file header for the round trip in which one instance shares a room with itself).

### Host

Per room (Settings > Meeting rooms > the room > "Sharing with other instances"; needs `rooms.manage`): a
switch, the **share URL** (`https://<host>/api/rooms_share.php?room=rm-...`), a **key** and "show meeting names
to partners" (default off). The key is `rk_` + 48 hex, stored only as a `password_hash`, shown **once** when sharing
is first switched on or when "Generate new key" is used; a new key revokes the old one at once and empties the
partner list. Connected partners (`meeting_room_partners`: id, name, last contact) are listed.

`api/rooms_share.php` has no session. `Authorization: Bearer <key>` is checked with `password_verify` against an
enabled share of that room; a wrong key, an unknown room and a room that is not shared all answer **401
`unauthorized`** (same cost, same body). Callers send `X-Koperniq-Instance-Id` (the licence instance id, else the
setting `ROOMS_INSTANCE_ID`) and `X-Koperniq-Instance-Name` (the company system title). Rate limit: 240 calls a
minute per address (before the key check, never creates the ledger) and per partner and room (after it); then 429.

| Action | Method | Answer |
|---|---|---|
| `info` | GET | room data, the host's booking rules, `ownerTitle`, `serverNow` |
| `busy` `from` `to` | GET | the same plus `busy[]`: `id start end organiser partnerName title mine`. `title` only when `mine` or the host shows titles, else `""` and `organiser` is the company |
| `book` | POST | `title start end note recurrence skipConflicts userName externalRef`: the same validation, row lock, recurrence and 409 `conflict` as `api/rooms.php`; conflicts shown to a partner follow the same title hiding |
| `update`, `cancel` | POST | `id`, `scope`: only bookings this caller made |

Partner bookings are normal `room_reservations` rows (`partner_id`, `partner_name`, `external_user_name`,
`external_ref`; `user_id` = `ext:<partner id>`), so they block time. In the host's UI they come with
`source:"partner"`, `partnerName`, `readOnly:true`; people with `rooms.others` may cancel them (and get
`readOnly:false`), nobody edits them. They never notify local users and are never reminded.

### Consumer

Settings > Meeting rooms > "Add external room": share URL + key, "Test connection" (calls `info`, shows the room).
The key is stored with `ccrm_encrypt_secret()`. Name, icon, colour, seats, longest booking, description and the booking
**rules** (`Room.rules`; the local rules card is for local rooms only) are copied from the host and refreshed on every
read; `active` and the order stay local. Rows show "External · owner" and "Unreachable". "Change key", "active" and
"Test connection" are the only edits.

URL check (`ccrm_rooms_remote_parse_url()`): https, or http on `localhost`, `*.test`, `*.localhost`; no credentials;
the path ends in `rooms_share.php`; a plain room id. No redirect is followed, the name is resolved once and pinned,
loopback / link-local / reserved addresses are refused (private office addresses are allowed), 4 s timeout.

Reading: bootstrap and the MCP lists ask each active external room for `busy` in parallel and cache the answer 20 s
per room and window (`room_remote_cache`, created by the schema, never on the poll path). Others' bookings come back
as `source:"remote"`, `readOnly:true`, with the **local** room id. This instance's own bookings are **mirror rows**
(`room_reservations.remote_id` = the host's id) and are not shown twice. A mirror the host no longer lists (cancelled
there) is removed on the next read and its author told. If the host cannot be reached the room gets
`external.status:"unreachable"`, the last answer and the mirrors are shown, and bookings are refused with
**503 `remote_unavailable`**.

Writing: create / update / cancel go to the host first. Its answer decides: 409 `conflict`, `too_long`, `outside_hours`
and every other code pass through unchanged; only then the mirrors are written (if that fails the booking is cancelled
at the host again). A booking cannot move between rooms. Removing an external room confirms with the count of your
future bookings, cancels them at the host (best effort) and deletes the mirrors; the room stays with the host.

Error codes added: `remote_unavailable` 503, `remote_unauthorized` 422, `invalid_url` 422, `already_added` 409.

### MCP

`get_room_occupancy`: for every active room the caller can see, `free`, `current` (title, organiser, until),
`freeAgainAt`, `next`, `freeUntil`, `longestBookableMinutes` (respects `maxMinutes`, closing time, the next booking
and the owner's rules for an external room; 0 comes with `notBookableReason` `busy|closed|weekend`). `list_rooms` shows
`external` and `rules`; `list_room_reservations` includes the owner's bookings; `create_room_reservation` works on an
external room through the same lib path (`ccrm_rooms_create()` hands it to `ccrm_rooms_remote_create()`).
