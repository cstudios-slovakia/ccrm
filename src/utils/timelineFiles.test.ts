import assert from "node:assert/strict";
import test from "node:test";
import type { TimelineEvent } from "../types/index.ts";
import {
  buildAttachmentDeletedTrace,
  collectLeadOfferFiles,
  detachTimelineFile,
  detachTimelineFileWithTrace,
  isAttachmentDeletedTrace,
  isEmptiedAttachmentEntry,
  timelineEventFiles,
} from "./timelineFiles.ts";

const offer = (over: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id: "evt_offer",
  type: "offer",
  timestamp: "2026-10-23 16:12",
  title: "Cenová ponuka odoslaná (56 €)",
  content: "Odoslaná cenová ponuka vo výške 56 € klientovi.",
  amount: 56,
  fileType: "offer",
  fileName: "POapp_potvrdenie_odoslanie.docx",
  fileSize: "0.29 MB",
  filePath: "/uploads/evt_offer-1_POapp_potvrdenie_odoslanie.docx",
  attachments: [
    { name: "POapp_potvrdenie_odoslanie.docx", size: "0.29 MB", path: "/uploads/evt_offer-1_POapp_potvrdenie_odoslanie.docx" },
    { name: "Asset 34.png", size: "0.42 MB", path: "/uploads/evt_offer-2_Asset 34.png" },
    { name: "apple-touch-icon.png", size: "0.00 MB", path: "/uploads/evt_offer-3_apple-touch-icon.png" },
  ],
  ...over,
});

test("a price offer lists every attachment, including images", () => {
  const rows = collectLeadOfferFiles(
    [{ name: "ildiko test", timeline: [offer()] }],
    "Unknown size",
  );
  assert.deepEqual(rows.map(row => row.fileName), [
    "POapp_potvrdenie_odoslanie.docx",
    "Asset 34.png",
    "apple-touch-icon.png",
  ]);
  assert.equal(rows.every(row => row.eventId === "evt_offer"), true);
  assert.equal(new Set(rows.map(row => row.id)).size, 3);
  assert.equal(rows[1].filePath, "/uploads/evt_offer-2_Asset 34.png");
  assert.equal(rows[0].offerValue, 56);
  assert.equal(rows[0].clientName, "ildiko test");
});

test("an offer with no files is not a document", () => {
  const rows = collectLeadOfferFiles(
    [{
      name: "ildiko test",
      timeline: [offer({ fileName: undefined, filePath: undefined, fileSize: undefined, attachments: [] })],
    }],
    "Unknown size",
  );
  assert.deepEqual(rows, []);
});

test("files on every other entry type are listed too, grouped for the registry", () => {
  const entry = (id: string, type: TimelineEvent["type"], name: string): TimelineEvent => ({
    id, type, timestamp: "2026-12-10 13:55", title: id, content: "", amount: 99,
    attachments: [{ name, size: "0.13 MB", path: `/uploads/${id}-1_${name}` }],
  });
  const rows = collectLeadOfferFiles(
    [{
      name: "Andrej Kollár",
      timeline: [
        entry("evt_att", "attachment", "Linditex CPS report.pdf"),
        entry("evt_meet", "appointment", "Otázky po opravách.pdf"),
        entry("evt_inv", "invoice", "FA-2026-9.pdf"),
        entry("evt_dl", "delivery_note", "DL-12.pdf"),
        { id: "evt_note", type: "note", timestamp: "2026-10-23 10:00", title: "Note", content: "", fileName: "photo.png" },
      ],
    }],
    "Unknown size",
  );
  assert.deepEqual(
    rows.map(row => [row.eventId, row.eventType, row.fileType]),
    [
      ["evt_att", "attachment", "attachment"],
      ["evt_meet", "appointment", "attachment"],
      ["evt_inv", "invoice", "invoice"],
      ["evt_dl", "delivery_note", "attachment"],
      ["evt_note", "note", "attachment"],
    ],
  );
  // Only a price offer carries a value; the amount on any other entry is not an offer's.
  assert.equal(rows.every(row => row.offerValue === 0), true);
  assert.equal(rows[0].filePath, "/uploads/evt_att-1_Linditex CPS report.pdf");
  assert.equal(rows[4].filePath, "/uploads/evt_note_photo.png");
});

test("a mail entry removed from the timeline keeps its files out of the registry", () => {
  const rows = collectLeadOfferFiles(
    [{
      name: "ildiko test",
      timeline: [{
        id: "evt_mail", type: "email", timestamp: "2026-12-01 09:00", title: "Mail", content: "", hidden: true,
        attachments: [{ name: "invoice.pdf", size: "0.10 MB", path: "/uploads/evt_mail_invoice.pdf" }],
      }],
    }],
    "Unknown size",
  );
  assert.deepEqual(rows, []);
});

test("a legacy offer that only has fileName still lists that one file", () => {
  const rows = collectLeadOfferFiles(
    [{
      name: "ildiko test",
      timeline: [offer({ attachments: undefined, filePath: undefined })],
    }],
    "Unknown size",
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fileName, "POapp_potvrdenie_odoslanie.docx");
  assert.equal(rows[0].filePath, "/uploads/evt_offer_POapp_potvrdenie_odoslanie.docx");
});

test("removing the document leaves the price offer and its other files", () => {
  const next = detachTimelineFile(offer(), {
    path: "/uploads/evt_offer-1_POapp_potvrdenie_odoslanie.docx",
    name: "POapp_potvrdenie_odoslanie.docx",
  });
  assert.equal(next.id, "evt_offer");
  assert.equal(next.type, "offer");
  assert.equal(next.title, "Cenová ponuka odoslaná (56 €)");
  assert.equal(next.amount, 56);
  assert.deepEqual(timelineEventFiles(next).map(file => file.name), [
    "Asset 34.png",
    "apple-touch-icon.png",
  ]);
  assert.equal(next.fileName, "Asset 34.png");
  assert.equal(next.filePath, "/uploads/evt_offer-2_Asset 34.png");
});

test("removing the last file leaves the price offer with nothing attached", () => {
  const bare = offer({
    attachments: [{ name: "POapp_potvrdenie_odoslanie.docx", size: "0.29 MB", path: "/uploads/evt_offer-1_POapp_potvrdenie_odoslanie.docx" }],
  });
  const next = detachTimelineFile(bare, { path: "/uploads/evt_offer-1_POapp_potvrdenie_odoslanie.docx" });
  assert.equal(next.id, "evt_offer");
  assert.equal(next.amount, 56);
  assert.deepEqual(next.attachments, []);
  assert.equal(next.fileName, undefined);
  assert.equal(next.filePath, undefined);
  assert.deepEqual(timelineEventFiles(next), []);
  assert.deepEqual(
    collectLeadOfferFiles([{ name: "ildiko test", timeline: [next] }], "Unknown size"),
    [],
  );
});

test("a file stored without a path is still the one that gets removed", () => {
  const next = detachTimelineFile(
    offer({
      attachments: [
        { name: "scan.png", size: "0.10 MB" },
        { name: "quote.docx", size: "0.20 MB", path: "/uploads/evt_offer-2_quote.docx" },
      ],
      fileName: "scan.png",
      filePath: undefined,
    }),
    { path: "/uploads/evt_offer_scan.png", name: "scan.png" },
  );
  assert.deepEqual(timelineEventFiles(next).map(file => file.name), ["quote.docx"]);
  assert.equal(next.id, "evt_offer");
});

test("a file that is not on the offer is left untouched", () => {
  const original = offer();
  assert.equal(detachTimelineFile(original, { path: "/uploads/missing.png" }), original);
});

const attachmentEntry = (): TimelineEvent => ({
  id: "evt_att",
  type: "attachment",
  timestamp: "2026-12-15 15:20",
  title: "Pridaná príloha",
  content: "vszp.png",
  fileName: "vszp.png",
  filePath: "/uploads/evt_att-0_vszp.png",
  attachments: [{ name: "vszp.png", size: "12 KB", path: "/uploads/evt_att-0_vszp.png" }],
});

test("buildAttachmentDeletedTrace: title in the language, file name as content, author kept", () => {
  const trace = buildAttachmentDeletedTrace({ fileName: "vszp.png", language: "sk", now: "2026-12-15T16:05:33", suffix: "k1", author: "Admin" });
  assert.deepEqual(trace, { id: "ad-k1", type: "attachment_deleted", timestamp: "2026-12-15 16:05", title: "Príloha zmazaná", content: "vszp.png", author: "Admin" });
  assert.equal(isAttachmentDeletedTrace(trace), true);
  assert.equal("author" in buildAttachmentDeletedTrace({ fileName: "a", language: "xx", now: "2026-12-15 16:05", suffix: "k2" }), false);
});

test("detachTimelineFileWithTrace removes the file and puts the trace first; the emptied entry is recognised", () => {
  const trace = buildAttachmentDeletedTrace({ fileName: "vszp.png", language: "en", now: "2026-12-15 16:05", suffix: "k3" });
  const other = offer();
  const next = detachTimelineFileWithTrace([attachmentEntry(), other], "evt_att", { path: "/uploads/evt_att-0_vszp.png" }, trace as TimelineEvent);
  assert.equal(next.length, 3);
  assert.equal(next[0].id, "ad-k3");
  assert.equal(next[2], other);
  assert.deepEqual(timelineEventFiles(next[1]), []);
  assert.equal(isEmptiedAttachmentEntry(next[1]), true);
  assert.equal(isEmptiedAttachmentEntry(attachmentEntry()), false);
  // An offer without its file is still an offer, not a struck-out entry.
  assert.equal(isEmptiedAttachmentEntry(detachTimelineFile(offer(), { name: "ponuka.pdf" })), false);
});

test("detachTimelineFileWithTrace adds no trace when the file is not on the entry", () => {
  const timeline = [attachmentEntry()];
  const trace = buildAttachmentDeletedTrace({ fileName: "x", language: "en", now: "2026-12-15 16:05", suffix: "k4" });
  assert.equal(detachTimelineFileWithTrace(timeline, "evt_att", { path: "/uploads/missing.png" }, trace as TimelineEvent), timeline);
  assert.equal(detachTimelineFileWithTrace(timeline, "evt_nope", { path: "/uploads/evt_att-0_vszp.png" }, trace as TimelineEvent), timeline);
});
