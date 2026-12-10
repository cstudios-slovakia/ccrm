import { trackerCall } from "./client.ts";
import type { TrackerLocal } from "./storage.ts";

type Pairing = Pick<TrackerLocal, "ccrmUrl" | "deviceKey">;

/**
 * The two answers to the 50-minute question, shared by the system notification buttons and the
 * widget so both do exactly the same thing. Errors are the caller's to show (`TrackerError`).
 */

/** "Yes": the person is still working; the cycle restarts now. After the deadline the server answers 409 `paused`. */
export async function answerStillWorking(pairing: Pairing): Promise<void> {
  await trackerCall(pairing.ccrmUrl, pairing.deviceKey, "POST", "confirm");
}

/**
 * "No": stop every running timer, now. The extension's `stop` takes one id (several running and no id
 * is `ambiguous`), so list them first. Resolves how many were stopped. A timer that needs a project
 * (`project_required`) stops nothing further and throws, so the person can finish it in the widget.
 */
export async function answerNotWorking(pairing: Pairing): Promise<number> {
  const res = await trackerCall(pairing.ccrmUrl, pairing.deviceKey, "GET", "running");
  const running: Array<{ id?: string }> = Array.isArray(res.running) ? res.running : res.entry?.running ? [res.entry] : [];
  let stopped = 0;
  for (const item of running) {
    if (!item?.id) continue;
    await trackerCall(pairing.ccrmUrl, pairing.deviceKey, "POST", "stop", { id: item.id });
    stopped++;
  }
  return stopped;
}
