/*
  Proposal 1: validity and reminders of a document.

  "Končí o N dní" when the document ends within `remindDays` (default 30),
  "Platnosť skončila" when it is past.
*/

import type { DocumentTone, RegistryDocument } from "../../types/documents.ts";
import { daysBetween, identityT } from "./meta.ts";
import type { Translate } from "./meta.ts";

export const DEFAULT_REMIND_DAYS = 30;

export interface ValidityState {
  /** null when the document has no end date. */
  daysLeft: number | null;
  state: "none" | "ok" | "expiring" | "expired";
  tone: DocumentTone;
  /** "" when there is no end date. */
  label: string;
}

/**
 * @param doc   anything with `validUntil` ("YYYY-MM-DD") and optional `remindDays`
 * @param today "YYYY-MM-DD", the local date (todayLocal())
 * @param t     translator for the label
 */
export const validityState = (
  doc: Pick<RegistryDocument, "validUntil" | "remindDays">,
  today: string,
  t: Translate = identityT,
): ValidityState => {
  const daysLeft = doc.validUntil ? daysBetween(today, String(doc.validUntil).slice(0, 10)) : null;
  if (daysLeft === null) return { daysLeft: null, state: "none", tone: "neutral", label: "" };
  if (daysLeft < 0) {
    return { daysLeft, state: "expired", tone: "bad", label: t("Expired", "Platnosť skončila", "Lejárt") };
  }
  const remind = doc.remindDays != null && doc.remindDays >= 0 ? doc.remindDays : DEFAULT_REMIND_DAYS;
  if (daysLeft <= remind) {
    const label = daysLeft === 0
      ? t("Ends today", "Končí dnes", "Ma lejár")
      : t(`Ends in ${daysLeft} d`, `Končí o ${daysLeft} ${daysLeft === 1 ? "deň" : daysLeft < 5 ? "dni" : "dní"}`, `${daysLeft} nap múlva lejár`);
    return { daysLeft, state: "expiring", tone: "warn", label };
  }
  return { daysLeft, state: "ok", tone: "ok", label: "" };
};
