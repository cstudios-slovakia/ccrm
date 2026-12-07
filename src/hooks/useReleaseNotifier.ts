import { useEffect, useRef } from "react";
import { fetchUpdateNotes, type UpdateLanguage } from "../utils/updateNotes";
import { pickReleaseToAnnounce, postReleaseNotification } from "../utils/releaseNotifier";
import { useUserPref } from "../utils/userPrefs";

/** A tab can stay open across a release; Craft may publish the note hours after the update. */
const RECHECK_MS = 60 * 60 * 1000;

/**
 * Replaces the header's old Updates button: when the installed release gets its
 * Craft note, the user receives one in-app notification linking to #updates.
 * The notification poll (NotificationSidebar's useNotifications) picks the row up,
 * so the bell, chime and toast follow the user's in-app alert settings.
 */
export function useReleaseNotifier(language: UpdateLanguage, enabled: boolean): void {
  const [seenUpdateId] = useUserPref("seenUpdateId");
  const [notifiedUpdateId, setNotifiedUpdateId] = useUserPref("notifiedUpdateId");
  // Read at the moment the notes arrive; changing them must not re-run the fetch.
  const stateRef = useRef({ seenUpdateId, notifiedUpdateId, setNotifiedUpdateId });
  stateRef.current = { seenUpdateId, notifiedUpdateId, setNotifiedUpdateId };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const check = async () => {
      try {
        const notes = await fetchUpdateNotes(language);
        if (cancelled) return;
        const { seenUpdateId: seen, notifiedUpdateId: notified } = stateRef.current;
        const note = pickReleaseToAnnounce(notes, seen, notified);
        if (!note) return;
        if ((await postReleaseNotification(note)) && !cancelled) {
          stateRef.current.setNotifiedUpdateId(note.id);
        }
      } catch {
        // Craft unreachable or offline: try again at the next check.
      }
    };
    void check();
    const id = window.setInterval(() => void check(), RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [language, enabled]);
}
