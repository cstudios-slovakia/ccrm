/*
  Proposals 8 and 6: the deal chain of a document and the checklist of a client folder.

  Issued documents have no link columns, so the chain is derived (B2.1): the
  documents of one client (and one project, when known), ordered by stage
  (offer -> contract -> order -> advance / proforma -> delivery note -> invoice),
  then by date. The folder checklist (B2.2) uses the same fixed stage list.
*/

import type { DocumentKind, RegistryDocument } from "../../types/documents.ts";
import { partyKey } from "./meta.ts";
import type { Translate } from "./meta.ts";

export type DealStage = "offer" | "contract" | "order" | "advance" | "delivery_note" | "invoice";

/** The fixed stage order. */
export const DEAL_STAGES: readonly DealStage[] = ["offer", "contract", "order", "advance", "delivery_note", "invoice"];

/** Stage of a kind, or null for a kind that is not part of a deal. */
export const stageOfKind = (kind: DocumentKind): DealStage | null => {
  switch (kind) {
    case "price_offer": return "offer";
    case "contract": return "contract";
    case "order": return "order";
    case "proforma":
    case "advance_receipt": return "advance";
    case "delivery_note": return "delivery_note";
    case "invoice": return "invoice";
    default: return null;
  }
};

/** Readable stage name. */
export const stageLabel = (stage: DealStage, t: Translate): string => {
  switch (stage) {
    case "offer": return t("Offer", "Ponuka", "Ajánlat");
    case "contract": return t("Contract", "Zmluva", "Szerződés");
    case "order": return t("Order", "Objednávka", "Megrendelés");
    case "advance": return t("Advance / proforma", "Záloha / zálohová faktúra", "Előleg / díjbekérő");
    case "delivery_note": return t("Delivery note", "Dodací list", "Szállítólevél");
    case "invoice": return t("Invoice", "Faktúra", "Számla");
  }
};

const stageIndex = (stage: DealStage): number => DEAL_STAGES.indexOf(stage);

const compareChain = (a: RegistryDocument, b: RegistryDocument): number => {
  const sa = stageIndex(stageOfKind(a.kind)!);
  const sb = stageIndex(stageOfKind(b.kind)!);
  if (sa !== sb) return sa - sb;
  return a.addedAt.localeCompare(b.addedAt) || a.key.localeCompare(b.key);
};

/**
 * The documents of the same deal as `doc`, `doc` included, in stage order.
 * Same client (or lead, when it has no client); when `doc` sits on a project,
 * only documents of that project or with no project. A document that is not
 * part of a deal (an attachment, a task file ...) has an empty chain; one with
 * no client or lead has a chain of itself.
 */
export const chain = (doc: RegistryDocument, all: readonly RegistryDocument[]): RegistryDocument[] => {
  if (!stageOfKind(doc.kind)) return [];
  const party = partyKey(doc);
  if (!party) return [doc];
  const rows = all.filter(other => {
    if (other.key !== doc.key) {
      if (!stageOfKind(other.kind)) return false;
      if (partyKey(other) !== party) return false;
      if (doc.projectId && other.projectId && other.projectId !== doc.projectId) return false;
    }
    return true;
  });
  if (!rows.some(r => r.key === doc.key)) rows.push(doc);
  return rows.sort(compareChain);
};

export interface FolderChecklistItem {
  stage: DealStage;
  label: string;
  /** The newest document of that stage, or undefined when the folder lacks it. */
  doc?: RegistryDocument;
}

/**
 * The client folder checklist: every stage with its newest document, or none.
 * `clientId` may be a client id or, for a lead with no client, a lead id.
 */
export const folderChecklist = (
  clientId: string,
  all: readonly RegistryDocument[],
  t: Translate,
): FolderChecklistItem[] => {
  const mine = all.filter(d => partyKey(d) === clientId && stageOfKind(d.kind));
  return DEAL_STAGES.map(stage => {
    const doc = mine
      .filter(d => stageOfKind(d.kind) === stage)
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt) || b.key.localeCompare(a.key))[0];
    return { stage, label: stageLabel(stage, t), doc };
  });
};
