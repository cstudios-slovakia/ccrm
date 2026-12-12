/*
  Group-by helper of the registry: by client, project or kind, each bucket with
  its issued total and unpaid total.
*/

import type { RegistryDocument } from "../../types/documents.ts";
import { kindLabel, partyKey } from "./meta.ts";
import type { Translate } from "./meta.ts";

export type DocumentGroupBy = "client" | "project" | "kind";

export interface DocumentBucket {
  /** Client/lead id, project id or kind; "" for the "no client" / "no project" bucket. */
  key: string;
  label: string;
  docs: RegistryDocument[];
  count: number;
  /** Sum of invoices and proformas that are neither draft, rejected nor cancelled. */
  issuedTotal: number;
  /** Part of `issuedTotal` still waiting for payment (status group "open"). */
  unpaidTotal: number;
  /** Currency of the amounts; null when there are none or they are mixed. */
  currency: string | null;
}

const countsAsIssued = (doc: RegistryDocument): boolean =>
  (doc.kind === "invoice" || doc.kind === "proforma") &&
  !!doc.issued &&
  doc.status?.group !== "lost" && doc.status?.group !== "cancelled" && doc.status?.group !== "draft";

/**
 * Buckets of `docs` by client (client id, else lead id), project or kind,
 * biggest first; the bucket with no owner comes last, labelled `unlinkedLabel`.
 */
export const groupDocuments = (
  docs: readonly RegistryDocument[],
  by: DocumentGroupBy,
  t: Translate,
  unlinkedLabel: string,
): DocumentBucket[] => {
  const map = new Map<string, DocumentBucket>();
  const currencies = new Map<string, Set<string>>();
  for (const doc of docs) {
    const key = by === "client" ? partyKey(doc) ?? "" : by === "project" ? doc.projectId ?? "" : doc.kind;
    let bucket = map.get(key);
    if (!bucket) {
      const label =
        by === "kind" ? kindLabel(doc.kind, t)
        : key === "" ? unlinkedLabel
        : (by === "client" ? doc.clientName : doc.projectName) || unlinkedLabel;
      bucket = { key, label, docs: [], count: 0, issuedTotal: 0, unpaidTotal: 0, currency: null };
      map.set(key, bucket);
      currencies.set(key, new Set());
    }
    bucket.docs.push(doc);
    bucket.count += 1;
    if (countsAsIssued(doc)) {
      const amount = Number(doc.amount) || 0;
      bucket.issuedTotal += amount;
      if (doc.status?.group === "open") bucket.unpaidTotal += amount;
      currencies.get(key)!.add(doc.currency || "");
    }
  }
  for (const [key, bucket] of map) {
    const set = currencies.get(key)!;
    bucket.currency = set.size === 1 ? [...set][0] || null : null;
  }
  return [...map.values()].sort((a, b) => {
    if ((a.key === "") !== (b.key === "")) return a.key === "" ? 1 : -1;
    return b.count - a.count || a.label.localeCompare(b.label);
  });
};
