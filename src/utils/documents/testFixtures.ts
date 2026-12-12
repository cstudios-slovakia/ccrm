import type { RegistryDocument } from "../../types/documents.ts";

/** A minimal registry row for tests. */
export const doc = (over: Partial<RegistryDocument> & { key: string }): RegistryDocument => ({
  group: "business",
  kind: "attachment",
  origin: "lead_timeline",
  originLabel: "",
  title: over.key,
  addedAt: "2026-12-01 10:00",
  readOnly: false,
  ref: {},
  ...over,
});
