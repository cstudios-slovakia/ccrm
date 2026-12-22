/**
 * Whose e-mails a lead's timeline shows.
 *
 * Mail is tied to a lead only by address, so a lead without an e-mail of its own had
 * an empty mail history even when its client had been written to for months. Such a
 * lead now shows its client's messages. Rules:
 *  - the lead's own address always wins; nothing is borrowed then;
 *  - only the explicit `clientId` link counts. A look-alike name may be a different
 *    person, and their correspondence must never appear here;
 *  - borrowed entries carry `inheritedFromClient` and are read-only: the row belongs to
 *    another record, and sync.php ignores a mail edit sent under the wrong one.
 */
import type { TimelineEvent } from "../types";
import type { LeadLike } from "./leadClient.ts";

type LeadWithTimeline = LeadLike & { timeline?: TimelineEvent[] };

export interface LeadMailSource {
  /** The address to look up in the viewer's mailbox; empty when there is none. */
  address: string;
  /** Name of the client the messages belong to; null when they are the lead's own. */
  clientName: string | null;
  /** Messages already filed under the client, marked as borrowed. */
  filed: TimelineEvent[];
}

const addressKey = (email?: string): string => (email || "").trim().toLowerCase();

export function leadMailSource(lead: LeadWithTimeline | null | undefined, all: LeadWithTimeline[]): LeadMailSource {
  const own = (lead?.email || "").trim();
  const client = lead && !own && lead.clientId && lead.clientId !== lead.id
    ? all.find((l) => l.id === lead.clientId)
    : undefined;
  if (!lead || !client) return { address: own, clientName: null, filed: [] };

  const clientName = client.name || "";
  const key = addressKey(client.email);
  // The server files a message to a lead before the client record when both carry the
  // address (ccrm_mail_pick_row), so the client's mail may sit on a sibling lead.
  const holders = all.filter(
    (l) => l === client || (!!key && l.id !== lead.id && l.clientId === client.id && addressKey(l.email) === key),
  );
  return {
    address: (client.email || "").trim(),
    clientName,
    filed: holders.flatMap((l) =>
      (l.timeline || [])
        .filter((e) => e.type === "email")
        .map((e) => ({ ...e, inheritedFromClient: clientName })),
    ),
  };
}

/** The entry belongs to the lead's client: shown on the lead, changed only on the client. */
export const isInheritedMail = (event: Pick<TimelineEvent, "inheritedFromClient">): boolean =>
  event.inheritedFromClient !== undefined;
