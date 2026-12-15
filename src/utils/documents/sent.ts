/*
  Proposal 7: was an issued document sent? (B2.5)

  Sent / invoiced / approved count as sent, a draft as not sent; the date is
  the status date. Opening counts are not tracked.
*/

import type { InvoiceOffer } from "../../types/index.ts";
import { DEFAULT_INVOICE_STATUS_DEFS, DEFAULT_OFFER_STATUS_DEFS, offerStatusGroup } from "../offerStatuses.ts";
import type { OfferStatusDef } from "../offerStatuses.ts";

/**
 * Whether an issued document left the building. A status the list knows is
 * judged by its group (draft and cancelled = not sent, everything else = sent);
 * an unknown status counts as sent unless it is literally "draft".
 * `at` is the day the status last changed, when the document carries it.
 *
 * @param issued   the issued price offer, proforma or invoice
 * @param statuses the status list of its type; defaults to the built-in list for that type
 */
export const sentState = (
  issued: Pick<InvoiceOffer, "type" | "status" | "statusChangedAt">,
  statuses?: readonly OfferStatusDef[],
): { sent: boolean; at: string | null } => {
  const defs = statuses ?? (issued.type === "price_offer" ? DEFAULT_OFFER_STATUS_DEFS : DEFAULT_INVOICE_STATUS_DEFS);
  const key = String(issued.status ?? "").trim();
  const group = offerStatusGroup(key, defs);
  const sent = group ? group !== "draft" && group !== "cancelled" : key !== "" && key !== "draft";
  const at = String(issued.statusChangedAt ?? "").trim();
  return { sent, at: sent && at ? at : null };
};
