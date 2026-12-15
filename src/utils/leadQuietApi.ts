/*
  Client of public/api/lead_quiet.php: the "remind after N days without movement" setting and the
  per-lead snooze.

  The setting lives in `system_settings` (LEAD_QUIET_DAYS, next to the other lead settings) but is
  read and written through its own endpoint instead of the big settings blob: the cron has to read it
  anyway, and the blob would have meant touching App.tsx for a single number. A tiny shared store keeps
  Settings -> Leads and My Tasks in agreement within one tab.
*/

import { useEffect, useSyncExternalStore } from "react";
import { normalizeQuietDays } from "./quietLeads.ts";

let current = 0;
const listeners = new Set<() => void>();

const publish = (days: number) => {
  if (days === current) return;
  current = days;
  listeners.forEach((fn) => fn());
};

/** Fetch the setting. A failure (signed out, old backend) reads as "off". */
export async function loadLeadQuietDays(): Promise<number> {
  try {
    const res = await fetch("/api/lead_quiet.php", { credentials: "same-origin" });
    const data = res.ok ? await res.json().catch(() => null) : null;
    publish(normalizeQuietDays(data?.days));
  } catch {
    // Keep what we have.
  }
  return current;
}

/** Store a new threshold (0 = off). Resolves to the value the server kept. */
export async function saveLeadQuietDays(days: number): Promise<number> {
  const res = await fetch("/api/lead_quiet.php", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "set_days", days: normalizeQuietDays(days) }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  publish(normalizeQuietDays(data?.days));
  return current;
}

/** Snooze one lead. Resolves to the first day it may show up again ("YYYY-MM-DD"). */
export async function snoozeQuietLead(leadId: string, days: number): Promise<string> {
  const res = await fetch("/api/lead_quiet.php", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "snooze", leadId, days }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.until) throw new Error(data?.error || `HTTP ${res.status}`);
  return String(data.until);
}

/** The current threshold in days (0 = off), refreshed from the server whenever a component mounts. */
export function useLeadQuietDays(): number {
  useEffect(() => {
    void loadLeadQuietDays();
  }, []);
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => current,
    () => 0,
  );
}
