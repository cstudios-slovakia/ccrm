import type { Page } from '@playwright/test';

/**
 * A small stateful stand-in for `/api/rooms.php` (docs/MEETING-ROOMS.md): three rooms and a few
 * bookings today, so the header chip, the rooms page, the booking dialog and the dashboard widget
 * render in QA without a backend.
 *
 * It answers `bootstrap` (rooms in the window, reservations overlapping it, caps, `me`),
 * `reservation`, `by_meeting`, and echoes `create` / `update` / `cancel` into its own list. It does
 * NOT enforce the booking rules (hours, conflicts, length): those are proven by the PHP tests
 * (`npm run test:rooms`) and the unit tests of `src/utils/roomBooking.ts`.
 *
 * Specs steer it through the returned controller: `set` flips the module switch and the caps,
 * `failNext` makes one action fail with a code.
 */

type Json = Record<string, any>;

export interface RoomsMockOptions {
  /** Id of the signed-in user (`me`); two of the seeded bookings belong to them. */
  meId?: string;
  meName?: string;
  moduleEnabled?: boolean;
  caps?: Partial<{ view: boolean; book: boolean; manageOthers: boolean; manageRooms: boolean; seeMeetings: boolean }>;
}

export interface RoomsMock {
  reservations: Json[];
  calls: { action: string; body: Json }[];
  callsOf: (action: string) => Json[];
  set: (patch: RoomsMockOptions) => void;
  failNext: (action: string, code: string, status?: number) => void;
}

const SETTINGS = { openMinute: 480, closeMinute: 1080, stepMinutes: 30, maxDaysAhead: 30, allowWeekends: true };

const ROOMS: Json[] = [
  { id: 'room-a', name: 'Atrium', description: '', capacity: 10, maxMinutes: 240, icon: 'presentation', color: '#2563eb', active: true, sortOrder: 1 },
  { id: 'room-b', name: 'Zasadačka B', description: '', capacity: 6, maxMinutes: null, icon: 'users', color: '#16a34a', active: true, sortOrder: 2 },
  { id: 'room-c', name: 'Phone booth', description: '', capacity: 2, maxMinutes: 60, icon: 'phone', color: '#d9480f', active: true, sortOrder: 3 },
];

const localAt = (dayOffset: number, hour: number, minute = 0): Date => {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
};

export async function installRoomsMock(page: Page, options: RoomsMockOptions = {}): Promise<RoomsMock> {
  const state: Required<Omit<RoomsMockOptions, 'caps'>> & { caps: Record<string, boolean> } = {
    meId: options.meId ?? 'user-erik',
    meName: options.meName ?? 'Erik',
    moduleEnabled: options.moduleEnabled ?? true,
    caps: { view: true, book: true, manageOthers: false, manageRooms: false, seeMeetings: true, ...(options.caps || {}) },
  };
  let seq = 1;
  const failures = new Map<string, { code: string; status: number }>();
  const calls: RoomsMock['calls'] = [];

  const make = (id: string, roomId: string, title: string, start: Date, end: Date, userId: string, userName: string): Json => ({
    id,
    roomId,
    title,
    userId,
    userName,
    start: start.toISOString(),
    end: end.toISOString(),
    note: '',
    meetingId: null,
    meetingTitle: null,
    seriesId: null,
    seriesIndex: null,
    seriesCount: null,
    recurrence: null,
    attendeeIds: [],
    createdAt: null,
    updatedAt: null,
  });

  // The "running now" booking sits on the half hour grid so the chip shows a busy room.
  const nowStart = new Date();
  nowStart.setMinutes(nowStart.getMinutes() < 30 ? 0 : 30, 0, 0);
  nowStart.setMinutes(nowStart.getMinutes() - 30);
  const nowEnd = new Date(nowStart.getTime() + 60 * 60_000);

  const reservations: Json[] = [
    make('res-1', 'room-a', 'Týždenný štandup', localAt(0, 9), localAt(0, 10), state.meId, state.meName),
    make('res-2', 'room-a', 'Klient: Kováč', localAt(0, 13), localAt(0, 14, 30), 'user-maria', 'Mária'),
    make('res-3', 'room-b', 'Plánovanie', localAt(0, 11), localAt(0, 12), 'user-maria', 'Mária'),
    make('res-4', 'room-c', 'Hovor s dodávateľom', nowStart, nowEnd, state.meId, state.meName),
    make('res-5', 'room-a', 'Retrospektíva', localAt(1, 15), localAt(1, 16), state.meId, state.meName),
  ];

  const ok = (payload: Json = {}, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, ...payload }),
  });
  const fail = (code: string, status: number, extra: Json = {}) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: false, code, ...extra }),
  });

  await page.route('**/api/rooms.php**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    let body: Json = {};
    if (request.method() === 'POST') {
      try {
        body = (request.postDataJSON() || {}) as Json;
      } catch {
        body = {};
      }
    }
    const action = String(url.searchParams.get('action') || body.action || 'bootstrap');
    calls.push({ action, body: request.method() === 'GET' ? Object.fromEntries(url.searchParams) : body });

    const planned = failures.get(action);
    if (planned) {
      failures.delete(action);
      return route.fulfill(fail(planned.code, planned.status));
    }
    if (!state.moduleEnabled) return route.fulfill(fail('module_disabled', 403));
    if (!state.caps.view) return route.fulfill(fail('forbidden', 403));

    if (action === 'bootstrap') {
      const from = Date.parse(String(url.searchParams.get('from') || '')) || Date.now() - 86_400_000;
      const to = Date.parse(String(url.searchParams.get('to') || '')) || Date.now() + 86_400_000;
      return route.fulfill(
        ok({
          settings: SETTINGS,
          rooms: ROOMS,
          reservations: reservations
            .filter((r) => Date.parse(r.start) < to && Date.parse(r.end) > from)
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
          caps: state.caps,
          me: { id: state.meId, name: state.meName },
          moduleEnabled: true,
          serverNow: new Date().toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
        }),
      );
    }
    if (action === 'reservation') {
      const found = reservations.find((r) => r.id === String(url.searchParams.get('id')));
      return route.fulfill(found ? ok({ reservation: found }) : fail('not_found', 404));
    }
    if (action === 'by_meeting') {
      const meetingId = String(url.searchParams.get('meetingId'));
      return route.fulfill(ok({ reservations: reservations.filter((r) => r.meetingId === meetingId) }));
    }
    if (action === 'create') {
      const created = make(
        `res-new-${seq++}`,
        String(body.roomId),
        String(body.title || ''),
        new Date(String(body.start)),
        new Date(String(body.end)),
        state.meId,
        state.meName,
      );
      created.note = String(body.note || '');
      created.meetingId = (body.meetingId as string | null) ?? null;
      created.attendeeIds = Array.isArray(body.attendeeIds) ? body.attendeeIds : [];
      reservations.push(created);
      return route.fulfill(ok({ reservations: [created], skipped: 0 }));
    }
    if (action === 'update') {
      const target = reservations.find((r) => r.id === String(body.id));
      if (!target) return route.fulfill(fail('not_found', 404));
      for (const key of ['title', 'roomId', 'start', 'end', 'note', 'meetingId', 'attendeeIds']) {
        if (key in body) target[key] = body[key];
      }
      return route.fulfill(ok({ reservations: [target] }));
    }
    if (action === 'cancel') {
      const at = reservations.findIndex((r) => r.id === String(body.id));
      if (at < 0) return route.fulfill(fail('not_found', 404));
      const [gone] = reservations.splice(at, 1);
      return route.fulfill(ok({ ids: [gone.id] }));
    }
    // Room administration, sharing and settings are not exercised in QA.
    return route.fulfill(ok());
  });

  return {
    reservations,
    calls,
    callsOf: (action) => calls.filter((c) => c.action === action).map((c) => c.body),
    set: (patch) => {
      if (patch.meId !== undefined) state.meId = patch.meId;
      if (patch.meName !== undefined) state.meName = patch.meName;
      if (patch.moduleEnabled !== undefined) state.moduleEnabled = patch.moduleEnabled;
      if (patch.caps) state.caps = { ...state.caps, ...patch.caps } as Record<string, boolean>;
    },
    failNext: (action, code, status = 422) => {
      failures.set(action, { code, status });
    },
  };
}
