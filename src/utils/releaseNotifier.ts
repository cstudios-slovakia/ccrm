/**
 * Tells a user, through one in-app notification, that the release they are
 * running now has its "What's new" article. The trigger is the article, not the
 * update itself: release notes come from Craft CMS (`.agents/rules/news-craft-cms.md`)
 * and `fetchUpdateNotes()` already hides notes for versions this server has not
 * installed yet, so a note published ahead of the update waits until the update
 * lands, and an update without a note yet waits for the note.
 *
 * In-app only: the server stores the row without Web Push or e-mail.
 */

import type { UpdateEntry } from "./updateNotes.ts";

/** A note older than this is no news: a new account or the first run after this shipped stays quiet. */
export const RELEASE_NOTICE_MAX_AGE_DAYS = 14;

/**
 * The note to announce, or null. Only the newest one: a user returning after
 * several releases gets one notification, not a backlog. Skipped when the user
 * already opened that note on the Updates page, was already told about it, or
 * the note was published more than RELEASE_NOTICE_MAX_AGE_DAYS ago (Craft's
 * postDate, "Y-m-d").
 */
export const pickReleaseToAnnounce = (
  notes: UpdateEntry[],
  seenUpdateId: string | null | undefined,
  notifiedUpdateId: string | null | undefined,
  now: number = Date.now(),
): UpdateEntry | null => {
  const latest = notes[0];
  if (!latest?.id || !latest.version) return null;
  if (latest.id === seenUpdateId || latest.id === notifiedUpdateId) return null;
  const posted = Date.parse(`${latest.postDate}T00:00:00`);
  if (Number.isNaN(posted) || now - posted > RELEASE_NOTICE_MAX_AGE_DAYS * 86_400_000) return null;
  return latest;
};

/** Asks the server for the notification; it keeps one per user and version. */
export const postReleaseNotification = async (note: UpdateEntry): Promise<boolean> => {
  const res = await fetch("/api/notifications.php", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "release_note", version: note.version, title: note.title }),
  });
  const data = await res.json().catch(() => null);
  return res.ok && !!data?.success;
};
