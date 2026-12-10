// Pure logic for the personal notification settings (docs/TASK-NOTIFICATIONS.md C1-C5).
// No React and no fetch here so it stays unit-testable.

export type NotificationChannel = "inapp" | "push" | "email";
export type NotificationGroup = "me" | "watching" | "deadlines" | "digest" | "rooms";
export type NotificationPresetId = "recommended" | "focused" | "all" | "minimal";

export const NOTIFICATION_CHANNELS: NotificationChannel[] = ["inapp", "push", "email"];
export const NOTIFICATION_GROUPS: NotificationGroup[] = ["me", "watching", "deadlines", "digest", "rooms"];
export const NOTIFICATION_PRESET_IDS: NotificationPresetId[] = ["recommended", "focused", "all", "minimal"];

export type ChannelFlags = Partial<Record<NotificationChannel, boolean>>;
export type NotificationEventsMap = Record<string, ChannelFlags>;

export interface NotificationOptions {
  smartEmail: boolean;
  emailLowPriorityAssigned: boolean;
  digestTime: string;
  digestWeekdaysOnly: boolean;
  autoFollowCreated: boolean;
  autoFollowCommented: boolean;
}

export interface NotificationPrefs {
  version: number;
  preset: NotificationPresetId | "custom";
  events: NotificationEventsMap;
  options: NotificationOptions;
}

export interface NotificationEventDef {
  id: string;
  group: NotificationGroup;
  channels: NotificationChannel[];
}

export interface NotificationPrefsResponse {
  prefs: NotificationPrefs;
  defaults: NotificationPrefs;
  presets: Record<NotificationPresetId, NotificationEventsMap>;
  events: NotificationEventDef[];
  mailConfigured: boolean;
  hasEmail: boolean;
}

/** True when `a` and `b` agree on every channel the event supports. */
export function eventsEqual(
  a: NotificationEventsMap,
  b: NotificationEventsMap,
  events: NotificationEventDef[]
): boolean {
  return events.every((ev) =>
    ev.channels.every((ch) => !!a[ev.id]?.[ch] === !!b[ev.id]?.[ch])
  );
}

/** The preset the matrix equals, or "custom" when it differs from every one of them. */
export function detectPreset(
  matrix: NotificationEventsMap,
  presets: Partial<Record<string, NotificationEventsMap>>,
  events: NotificationEventDef[]
): NotificationPresetId | "custom" {
  for (const id of NOTIFICATION_PRESET_IDS) {
    const p = presets[id];
    if (p && eventsEqual(matrix, p, events)) return id;
  }
  return "custom";
}

/** Flip one cell, returning a new map (the input is never mutated). */
export function setChannel(
  matrix: NotificationEventsMap,
  eventId: string,
  channel: NotificationChannel,
  value: boolean
): NotificationEventsMap {
  return { ...matrix, [eventId]: { ...(matrix[eventId] ?? {}), [channel]: value } };
}

/** Matrix of a preset, restricted to the channels each event supports. */
export function applyPreset(
  presetEvents: NotificationEventsMap,
  events: NotificationEventDef[]
): NotificationEventsMap {
  const out: NotificationEventsMap = {};
  for (const ev of events) {
    const flags: ChannelFlags = {};
    for (const ch of ev.channels) flags[ch] = !!presetEvents[ev.id]?.[ch];
    out[ev.id] = flags;
  }
  return out;
}

/** Cells that differ between two matrices, as "event:channel" keys. */
export function diffEvents(
  a: NotificationEventsMap,
  b: NotificationEventsMap,
  events: NotificationEventDef[]
): string[] {
  const out: string[] = [];
  for (const ev of events)
    for (const ch of ev.channels)
      if (!!a[ev.id]?.[ch] !== !!b[ev.id]?.[ch]) out.push(`${ev.id}:${ch}`);
  return out;
}

export function isValidDigestTime(v: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}
