import type { Lead, Project, Ticket, TimelineEvent } from "../types";
import { isClientRecord } from "./clientRecord.ts";
import { nowLocalStamp, todayLocal } from "./localTime.ts";
import type { Language } from "./translations.ts";

export interface BuildLeadFromTicketInput {
  ticket: Ticket;
  pairedRecord?: Lead | null;
  project?: Project | null;
  leadStates?: string[];
  leadSources?: string[];
  currentUserName?: string;
  language?: Language;
  now?: number;
}

const MAX_INTEREST_NOTE_CHARS = 1500;

/**
 * Strips basic ticket HTML down to clean plain text for a lead's interest note.
 */
export function stripTicketHtmlToText(raw?: string | null): string {
  if (!raw) return "";
  const withBreaks = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const decoded = withBreaks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return decoded
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function resolveTicketLeadSource(leadSources?: string[]): string {
  const list = (leadSources || []).map((s) => s.trim()).filter(Boolean);
  const match = list.find((s) => /ticket|support|tiket|podpora|jegy/i.test(s));
  return match || "ticket";
}

export function buildLeadFromTicket({
  ticket,
  pairedRecord,
  project,
  leadStates,
  leadSources,
  currentUserName,
  language = "en",
  now = Date.now(),
}: BuildLeadFromTicketInput): Lead {
  const t = (en: string, sk: string, hu: string) =>
    language === "sk" ? sk : language === "hu" ? hu : en;

  const subject = (ticket.subject || ticket.title || "").trim();
  const reporterName = (ticket.reporterName || "").trim();
  const ticketNum = (ticket.ticketNumber || "").trim();
  const name = subject || reporterName || ticketNum || t("Ticket Lead", "Lead z tiketu", "Lead a jegyből");

  const clientType: Lead["clientType"] =
    pairedRecord?.clientType || (reporterName ? "person" : "business");

  const clientId = pairedRecord
    ? isClientRecord(pairedRecord)
      ? pairedRecord.id
      : pairedRecord.clientId || project?.clientId || undefined
    : project?.clientId || undefined;

  const city = pairedRecord?.address?.city || pairedRecord?.city || "";
  const email = (ticket.reporterEmail || pairedRecord?.email || "").trim() || undefined;
  const phone = (ticket.reporterPhone || pairedRecord?.phone || "").trim() || undefined;
  const contactPerson =
    clientType !== "person" && reporterName ? reporterName : pairedRecord?.contactPerson;

  const headerLine = [ticketNum ? `[${ticketNum}]` : "", subject].filter(Boolean).join(" ").trim();
  const descText = stripTicketHtmlToText(ticket.description);
  const combinedNote = [headerLine, descText].filter(Boolean).join("\n\n").trim();
  const interestNote = combinedNote
    ? combinedNote.slice(0, MAX_INTEREST_NOTE_CHARS)
    : undefined;

  const owner =
    (ticket.assignedUsers?.[0] || ticket.assignedUser || currentUserName || "").trim();

  const timelineEvent: TimelineEvent = {
    id: `ev-${now}-ticket`,
    type: "note",
    timestamp: nowLocalStamp().slice(0, 16),
    title: t(
      `Created from support ticket ${ticketNum || ticket.id}`,
      `Vytvorené z podporného tiketu ${ticketNum || ticket.id}`,
      `Létrehozva a(z) ${ticketNum || ticket.id} támogatási jegyből`,
    ),
    content: headerLine || name,
    author: currentUserName?.trim() || "System",
  };

  return {
    id: `lead-${now}`,
    clientId,
    name,
    city,
    clientType,
    status: leadStates?.[0] || "new",
    source: resolveTicketLeadSource(leadSources),
    owner,
    value: 0,
    createdAt: todayLocal(),
    email,
    phone,
    ...(contactPerson ? { contactPerson } : {}),
    ...(interestNote ? { interestNote } : {}),
    timeline: [timelineEvent],
  };
}

/**
 * Computes the ticket fields to update after creating a lead in one click:
 * - Always links `leadId` to the new lead.
 * - Preserves an existing client/lead link on `clientId` when already paired;
 *   if the ticket had no pairing yet, populates `clientId` too so the
 *   Relationship Card reflects the newly created lead right away.
 */
export function ticketPatchForCreatedLead(
  ticket: Pick<Ticket, "leadId" | "clientId">,
  createdLead: Pick<Lead, "id">,
  pairedRecord?: Lead | null,
): Partial<Ticket> {
  if (!pairedRecord && !ticket.clientId && !ticket.leadId) {
    return { leadId: createdLead.id, clientId: createdLead.id };
  }
  return { leadId: createdLead.id };
}
