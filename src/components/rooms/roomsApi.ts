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
  RoomsBootstrap,
  ReservationInput,
  ReservationPatch,
} from "./types";

const ENDPOINT = "/api/rooms.php";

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
};
