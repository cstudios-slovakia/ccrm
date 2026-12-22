import { useCallback, useEffect, useRef, useState } from "react";
import type { Lead, TimelineEvent } from "../../types";
import type { Language } from "../../utils/translations";
import type { LeadMailSource } from "../../utils/leadMailSource";
import { isOutgoingMail } from "../../utils/mailTimeline";

/*
  The messages of one lead read live from the viewer's own mailbox. Which address is
  looked up (the lead's own, or its client's) is decided by utils/leadMailSource.ts.
*/

const NO_MAILS: TimelineEvent[] = [];

interface Options {
  lead: Lead | null;
  source: LeadMailSource;
  /** The viewer has a working mailbox. */
  enabled: boolean;
  currentUser: { name?: string; email?: string } | null | undefined;
  language: Language;
}

export function useLeadMails({ lead, source, enabled, currentUser, language }: Options) {
  const { address, clientName } = source;
  // What the loaded messages belong to. One component serves every lead, so an answer
  // that arrives after a switch must neither land on, nor linger under, the next lead.
  const key = lead && address && enabled ? `${lead.id}|${address}` : "";
  const keyRef = useRef(key);
  keyRef.current = key;

  const [loaded, setLoaded] = useState<{ key: string; emails: TimelineEvent[]; error: string | null }>({
    key: "",
    emails: NO_MAILS,
    error: null,
  });
  const [loadingKey, setLoadingKey] = useState("");

  useEffect(() => {
    if (!key) return;
    const t = (en: string, sk: string, hu: string) => (language === "sk" ? sk : language === "hu" ? hu : en);

    const load = async () => {
      setLoadingKey(key);
      // A mailbox that cannot be reached must not read as "never written to":
      // whatever the server says goes on screen.
      let error: string | null = null;
      const readMails = async (folder: string): Promise<any[]> => {
        try {
          const res = await fetch(
            `/api/mail_broker.php?action=get_emails&folder=${encodeURIComponent(folder)}&email=${encodeURIComponent(address)}`,
          );
          const data = await res.json();
          if (data && data.success && Array.isArray(data.emails)) return data.emails;
          error =
            (data && data.error) ||
            t(
              `Could not read the ${folder} folder.`,
              `Priečinok ${folder} sa nepodarilo načítať.`,
              `A(z) ${folder} mappát nem sikerült beolvasni.`,
            );
        } catch {
          error = t("The mail server could not be reached.", "Poštový server je nedostupný.", "A levelezőszerver nem érhető el.");
        }
        return [];
      };

      const toEvent = (mail: any): TimelineEvent & { seen?: boolean } => {
        const isOutgoing = isOutgoingMail(mail, currentUser?.email);
        return {
          // The id the server stores this message under, so the merge recognises the
          // stored row. The other shape is for a backend that predates `event_id`.
          id: mail.event_id || `email-${isOutgoing ? "sent" : "inbox"}-${mail.uid}`,
          type: "email",
          timestamp: mail.date.substring(0, 16),
          title: mail.subject || t("(No Subject)", "(Bez predmetu)", "(Nincs tárgy)"),
          content: `${t("From", "Od", "Feladó")}: ${mail.from.name || mail.from.address} <${mail.from.address}>\n${t("Date", "Dátum", "Dátum")}: ${mail.date}\n\n${t("To view this email or reply, please open the Mail Client.", "Pre zobrazenie alebo odpovedanie na tento e-mail otvorte poštového klienta.", "Az e-mail megtekintéséhez vagy megválaszolásához nyissa meg a levelezőklienst.")}`,
          seen: mail.seen,
          isOutgoing,
          // Only a sent mail has an author inside the CRM; what the client wrote to
          // us was nobody's action here.
          author: isOutgoing ? currentUser?.name || "" : "",
          ...(clientName !== null ? { inheritedFromClient: clientName } : {}),
        };
      };

      let emails: TimelineEvent[] = NO_MAILS;
      try {
        const [inbox, sent] = await Promise.all([readMails("INBOX"), readMails("Sent")]);
        // A message the user deleted from the timeline is still in the mailbox; the
        // server flags it so it is not shown again.
        emails = [...inbox, ...sent].filter((m) => !m.timeline_hidden).map(toEvent);
      } catch (err) {
        console.error("Failed to load timeline lead emails", err);
        error = t("The mail server could not be reached.", "Poštový server je nedostupný.", "A levelezőszerver nem érhető el.");
      }
      if (keyRef.current !== key) return;
      setLoaded({ key, emails, error });
      setLoadingKey("");
    };

    void load();
    // `lead` on purpose: a refreshed lead re-reads its mail, as it always did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lead, clientName, currentUser]);

  const setLeadEmails = useCallback((update: (prev: TimelineEvent[]) => TimelineEvent[]) => {
    setLoaded((prev) => ({ ...prev, emails: update(prev.emails) }));
  }, []);

  const current = !!key && loaded.key === key;
  return {
    leadEmails: current ? loaded.emails : NO_MAILS,
    setLeadEmails,
    isLoadingMails: !!key && loadingKey === key,
    leadMailError: current ? loaded.error : null,
  };
}
