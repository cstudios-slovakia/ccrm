/**
 * Browser client for `public/api/rooms.php` (Meeting rooms, docs/MEETING-ROOMS.md).
 *
 * A success is `{ success: true, ...payload }`; a failure is `{ success: false, code, ... }` with
 * 403 / 404 / 409 / 422. Every call throws a `RoomsApiError`: `code` is the machine code the UI maps
 * to its messages, `data` the rest of the body (`conflicts`, `count`, `maxMinutes`).
 */
import type { RoomBookingRules, SeriesScope } from "../../utils/roomBooking";
import type {
  Room,
  RoomConflict,
  RoomInput,
  RoomReservation,
  RoomShare,
  RoomsBootstrap,
  ReservationInput,
  ReservationPatch,
} from "./types";

const ENDPOINT = "/api/rooms.php";

/** What "Test connection" shows: the host's room as it would be copied, plus its owner and rules. */
export interface ExternalPreview {
  room: Room;
  ownerTitle: string;
  rules: RoomBookingRules;
}

export class RoomsApiError extends Error {
  code: string;
  status: number;
  data: Record<string, unknown>;
  constructor(code: string, status: number, data: Record<string, unknown> = {}) {
    super(typeof data.message === "string" && data.message ? data.message : code);
    this.code = code;
    this.status = status;
    this.data = data;
  }
  get conflicts(): RoomConflict[] {
    return Array.isArray(this.data.conflicts) ? (this.data.conflicts as RoomConflict[]) : [];
  }
}

const parse = async (res: Response): Promise<Record<string, unknown>> => {
  let body: Record<string, unknown> | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !body || body.success !== true) {
    const code =
      (typeof body?.code === "string" && body.code) ||
      (res.status === 401 ? "signed_out" : res.status === 403 ? "forbidden" : "request_failed");
    throw new RoomsApiError(code, res.status, body ?? {});
  }
  return body;
};

const get = async <T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}?${new URLSearchParams(params).toString()}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new RoomsApiError("network", 0);
  }
  return (await parse(res)) as T;
};

const post = async <T>(action: string, params: Record<string, unknown> = {}): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ action, ...params }),
    });
  } catch {
    throw new RoomsApiError("network", 0);
  }
  return (await parse(res)) as T;
};

export const roomsApi = {
  bootstrap: (from: Date, to: Date, signal?: AbortSignal) =>
    get<RoomsBootstrap>({ action: "bootstrap", from: from.toISOString(), to: to.toISOString() }, signal),
  reservation: (id: string) => get<{ reservation: RoomReservation }>({ action: "reservation", id }),
  byMeeting: (meetingId: string) => get<{ reservations: RoomReservation[] }>({ action: "by_meeting", meetingId }),
  create: (input: ReservationInput) =>
    post<{ reservations: RoomReservation[]; skipped: number }>("create", input as unknown as Record<string, unknown>),
  update: (id: string, patch: ReservationPatch, scope: SeriesScope = "one") =>
    post<{ reservations: RoomReservation[] }>("update", { id, scope, ...patch }),
  cancel: (id: string, scope: SeriesScope = "one") => post<{ ids: string[] }>("cancel", { id, scope }),
  saveRoom: (room: RoomInput) => post<{ room: Room }>("save_room", { room }),
  deleteRoom: (id: string, force = false) => post<{ id: string; cancelled: number }>("delete_room", { id, force }),
  reorderRooms: (ids: string[]) => post<Record<string, never>>("reorder_rooms", { ids }),
  saveSettings: (settings: RoomBookingRules) => post<{ settings: RoomBookingRules }>("save_settings", { settings }),
  /** Shared rooms: preview a share URL + key, or (with `id`) re-test a saved external room. */
  externalTest: (p: { url?: string; secret?: string; id?: string }) => post<ExternalPreview>("external_test", p),
  /** Add an external room (url + secret), or change one (`id` with `active` and/or a new `secret`). */
  saveExternal: (p: { id?: string; url?: string; secret?: string; active?: boolean }) => post<{ room: Room }>("save_external", p),
  /** Share a room this instance owns. `key` comes back once, the first time sharing is switched on. */
  shareSave: (p: { roomId: string; enabled?: boolean; showTitles?: boolean }) =>
    post<{ share: RoomShare; key: string | null }>("share_save", p),
  /** A new key; the old one stops working at once. The plain key is only in this answer. */
  shareGenerateKey: (roomId: string) => post<{ share: RoomShare; key: string }>("share_generate_key", { roomId }),
};
