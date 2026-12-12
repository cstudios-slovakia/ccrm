# Documents registry rework: the one file

This is the **only** document for rebuilding the Documents registry ("Register dokumentov",
`#files`, `src/components/FilesView.tsx`) into an index of every document the company has, in
whichever module it was saved. It holds the decisions, the status, what each phase builds,
which packages run in parallel, and the specification.

> **To start work, tell the orchestrating agent:** `make docs-registry phase N` (or "the next
> docs-registry phase"). It reads this file and follows Part A.

Source: the Claude Design canvas "Register dokumentov – redesign"
(https://claude.ai/artifact/8x1csiYS6SxwCUhongKxDx, 13 artboards, Part C1), built from the brief
`docs/prompts/documents-registry-claude-design.md`, and the owner's go-ahead of 2026-12-12
(Part B1). The look is the Koperniq design system (1.14 Tremor look: gray surfaces,
`rounded-md`/`rounded-lg`, entity accents, `type-*` scale); the canvas's amber accent is the
`files` entity accent, so use `entityAccentStyle("files")` / `bg-entity-solid`, never a hex.

---

# Part A. How to work with this file

## A1. The protocol for "make docs-registry phase N"

A phase may be split into **work packages** (2A, 2B, ...). Packages of one phase own disjoint
files (A3), so they run **in parallel**, each in its own worktree. The contracts between phases
(the `RegistryDocument` shape, the `documents.php` actions) are fixed in Part C, so no package
waits for another one inside the same phase.

**Orchestrator (main session):**

1. Read this whole file and the repo rules: `CLAUDE.md`, `docs/TESTING.md`, `docs/VIEW-SIZE.md`,
   `docs/BRANDING.md`, everything in `.agents/rules/` (above all `database-schema-and-sync.md`).
2. Check the status table (A2) and the dependency column of A3. Every phase this one depends on
   must be ✅, or its **Left over** items are done first. If phase N is ✅, stop and tell the user.
3. Check Part B2. Anything marked "to confirm" that the phase needs is asked first (one question
   per decision, with the recommendation), never built silently.
4. Start one `ccrm-implementer` agent per package (at most 3 at once). Give each the prompt:
   "Implement package NX of `docs/DOCUMENTS-REGISTRY.md`. Read Part A4, Part B and the Part C
   sections the package lists. Build only the package checklist." plus the verbatim line:
   > Verify with `npm run check` only. Do not run browser QA, do not push, do not wait for CI.
   > Commit on your worktree branch; the orchestrator merges.
5. When they report: merge one by one with `node scripts/agent/finish-worktree.mjs <name>`, run
   `npm run check` on the merged result, then **one** scoped QA run
   (`node scripts/qa/run-qa.mjs --files <changed files>`), then a `ccrm-reviewer` pass over the
   phase diff against this file and the artboards the phase names. Fix what the review confirms.
6. Update this file in a `docs:` commit: tick the boxes, fill the status table, write deferred or
   assumed items under **Left over**, add what you learned to **Findings (A6)**.
7. Report to the user: what was built, test results, what was deferred or assumed, bugs found in
   existing code as **symptom → root cause → fix**, pre-existing failures met (listed, not fixed).
8. Stop. Do not start the next phase unless the user asked for several. A build happens only when
   the user says "make a build".

A single agent may also build a whole phase alone, package after package in one worktree.

## A2. Status

Legend: ⬜ not started · 🟡 built but not finished (see Left over) · ✅ done (merged, checks green)

| Phase | Package | Status | Commit | Date |
|---|---|---|---|---|
| 0 Fixes before the rework | 0A MCP files, accents, project timeline files | ✅ | see git log `docs-registry phase 0` | 2026-12-12 |
| 1 Data layer | 1A Backend: `document_index`, `documents.php`, upload indexing | ✅ | `984053de`, review fixes `a13e7ac4` | 2026-12-12 |
| | 1B Frontend: `src/utils/documents/*` collectors and filters | ✅ | `81fe528a`, review fixes `a13e7ac4` | 2026-12-12 |
| 2 Registry screen | 2A Shell, tabs, search, filter panel, chips, table, states | ⬜ | | |
| | 2B Grid, group by, mobile cards | ⬜ | | |
| 3 Preview panel | 3A File and issued-document preview, details, text, chain, sent, validity | ⬜ | | |
| 4 Actions | 4A Bulk bar, ZIP, reassign, change type, hold-to-delete | ⬜ | | |
| | 4B Upload queue with suggestions, duplicates, Unlinked list | ⬜ | | |
| 5 Views and extras | 5A Saved views | ⬜ | | |
| | 5B Storage usage, client folder checklist, expiring documents | ⬜ | | |
| 6 Closing | 6A MCP on the index, HR group, cleanup, QA spec | ⬜ | | |

Branch: everything goes on `1.14-orange`, through worktrees (`.agents/rules/agent-worktrees.md`).

## A3. Waves, ownership and parallelism

"Owns" is the complete list of files a package may edit; it may import anything.

| Wave | Package | Depends on | Owns (only these files) |
|---|---|---|---|
| 0 | 0A | — | `public/api/mcp_lists_crm.php`, `public/api/auth.php` (`ccrm_safe_upload_name` only), `src/utils/projectDocuments.ts` (+ test), `src/utils/timelineFiles.ts` (+ test), `FilesView.tsx` (delete path only), mirrors |
| 1 | 1A | 0 | `public/api/schema.php` (two tables + migration), new `public/api/documents.php`, new `public/api/documents_lib.php`, `public/upload.php` (index write only), `entities_overview.md`, mirrors |
| 1 | 1B | 0 | new `src/utils/documents/*` (+ tests), `src/types/documents.ts` (new) |
| 2 | 2A | 1 | `FilesView.tsx` (becomes a thin shell), new `src/components/documents/*` except the files 2B owns |
| 2 | 2B | 1 | new `src/components/documents/DocumentGrid.tsx`, `DocumentGroups.tsx`, `DocumentMobileList.tsx` |
| 3 | 3A | 2 | new `src/components/documents/preview/*`, `DocumentPreviewModal.tsx` (only if reused) |
| 4 | 4A | 2 | new `src/components/documents/bulk/*`, `documents.php` action `zip` |
| 4 | 4B | 2 | new `src/components/documents/upload/*`, `EmailView.tsx` (unassigned-docs creation only), `documents.php` actions `suggest`, `duplicates` |
| 5 | 5A | 2 | new `src/components/documents/views/*`, `documents.php` actions `views*` |
| 5 | 5B | 3 | new `src/components/documents/insights/*`, `documents.php` actions `storage`, `meta` |
| 6 | 6A | all | `public/api/mcp_*` document tools, `tests/e2e/documentsRegistry.spec.ts` (new), docs |

`documents.php` is shared by 4A/4B/5A/5B: each package adds **only its own action case and its
own function in `documents_lib.php`**, at the end of the switch, so merges stay trivial. The
orchestrator merges them one by one.

## A4. Rules that apply to every package

- **The registry is an index, not a store** (B1.5). A document stays owned by its module. Every
  write (delete, reassign, change type) is done in the source record through the source's own
  path, and the registry refreshes from it. Issued documents (price offers, proformas, invoices)
  are never re-typed or re-assigned here; they open in their module.
- **One shape.** Every row on screen is a `RegistryDocument` (Part C2). No component reads
  `leads`, `projects` or `invoicesOffers` directly; it asks `src/utils/documents/`.
- **Permissions:** the module's `access` (`view`/`edit`/`delete`) gates upload, reassign and
  delete. HR documents (employees, agency workers) appear only when the user has the
  `employees.files` or `agency` permission (B1.2), in the list, the search and the counts alike.
  The server enforces it; the UI only hides.
- **Strings:** every visible string is `t(en, sk, hu)` in the new modules (the translations files
  are at their size baseline). Slovak copy comes from the artboards.
- **Branding** (`docs/BRANDING.md`): no visible "CRM", no literal product name.
- **Look:** raw Tailwind palette classes like the rest of the codebase, `type-*` text classes,
  the card recipe `rounded-lg border border-gray-200 bg-white shadow-2xs`, the entity accent via
  `entityAccentStyle("files")`. Status colours: emerald paid/sent, amber waiting/expiring, rose
  overdue, gray neutral. No arbitrary hex classes.
- **View size** (`docs/VIEW-SIZE.md`): the table follows the per-device View size; Compact is the
  States artboard's compact table (12 px text, 34 px rows, amount and status in own columns).
- **Large files:** `FilesView.tsx` (1,284 lines) shrinks to a shell; new modules stay under
  ~600 lines each. Lower its baseline when it shrinks.
- **DB rule:** every new table or column follows the 4-place rule
  (`.agents/rules/database-schema-and-sync.md`). The two new tables are not written by
  `sync.php`, so they need no sync column healing, but `documents.php` creates them lazily with
  `CREATE TABLE IF NOT EXISTS` before first use as well.
- **Test ids:** the current `files-*` ids used by `tests/e2e` and `scripts/qa/` keep their names
  on the element that does the same job, or the spec changes in the same commit.
- **Shared checkout:** never `git stash`, never `git add -A`; stage your own files.

## A5. Phase checklists

### Phase 0: Fixes before the rework (0A)

- [x] MCP `list_documents` and `list_files` list every file of a timeline entry (`attachments_json`,
      not only the legacy `file_name`) and include `attachment` entries and every other entry type
      that carries files; hidden mail entries stay out.
- [x] Accented file names survive upload: `ccrm_safe_upload_name()` keeps Unicode letters and
      digits (NFC-normalised), still collapses everything else, and truncates on a character
      boundary. Old `_` names stay as they are.
- [x] Project timeline files (`project.timeline[].data[attrId]` of a file attribute) appear in
      the registry under Projektové, with the entry's date, and can be deleted (detach from the
      entry + `delete_file.php`, with undo) like a slot file.
- [ ] ~~Project slot files show their own upload date~~ moved to 1B: a slot file stores no
      upload time (`{name,size,path}`), so the date comes from `document_index.uploaded_at`.

### Phase 1: Data layer (1A and 1B in parallel)

**1A Backend** — Part C3, C4.
- [x] Table `document_index` and table `document_views` (Part C3), 4-place rule.
- [x] `upload.php` writes one `document_index` row per stored file: key, sha256, size, mime,
      page count (PDF), extracted text (the full text, not the 20 kB event copy; cap 1 MB),
      uploader, upload time. Failure to index never fails the upload.
- [x] `documents.php` actions `extra` (task files, ticket attachments, HR files: rows the sync
      data lacks), `search`, `index` (metadata for keys), `reindex` (backfill in batches of 50),
      as in C4. Permission checks per source.
- [x] The index backfill takes `uploaded_at` from the file's mtime, so project slot files get
      a real upload date instead of the project's creation date (moved from phase 0).
- [x] PHP unit-ish probe in the dev container for each action (see memory note
      "verify backend on the dev stack").

**1B Frontend data layer** — Part C2, C5.
- [x] `src/types/documents.ts`: `RegistryDocument`, `DocumentGroup`, `DocumentKind`,
      `DocumentFilters`.
- [x] `src/utils/documents/collect.ts`: one collector per sync source (lead/client timeline,
      issued documents incl. price offers, project slots, project timeline, financial records,
      tickets) → `RegistryDocument[]`; merges `extra` rows and `index` metadata.
- [x] `src/utils/documents/filter.ts`: filters, chips, counts per group, search over name,
      number, links and indexed text (server `search` hits merged in), sort, pagination.
- [x] `src/utils/documents/chain.ts` (proposal 8), `checklist.ts` (proposal 6),
      `sent.ts` (proposal 7), `validity.ts` (proposal 1): pure functions, Part C6.
- [x] Unit tests for every collector and pure function.

**Left over (phase 1)**
- To confirm with the owner: `search`/`text` serve the indexed text of any upload to anyone with
  `files` view, also for leads, clients or projects that user cannot open. Recommended: restrict
  plain-key hits to records the user can see. Until decided, the screen shows only hits whose
  row is in the user's own collected list (the frontend already works that way).
- Deleting an employee or agency worker leaves `employee:`/`agency:` index rows (hidden by the
  key permission checks, not pruned). Prune them in 6A.

### Phase 2: Registry screen (2A and 2B in parallel)

Artboards: Main, Filters, States, Grid, Grouped, Mobile.
- [ ] 2A Header (title, subtitle, "Nahrať dokumenty"), group tabs with counts (Všetky, Obchodné,
      Prijaté, Prílohy, Projektové, Úlohy a tikety, HR), search box, "Filtre N" panel (type,
      client, lead, project, task/ticket, uploader, format, document status, period presets and
      custom range, only unlinked), removable chips + "Zrušiť všetky", table (Dokument, Typ,
      Pôvod, Väzby, Suma a stav, Pridané, Akcie), search hits with text snippet and page,
      pagination "Zobrazených X – Y z N", empty / no results / skeleton states, compact density.
- [ ] 2B Grid view with thumbnails for PDF/images and a document card for issued documents,
      "Načítať ďalších 20"; group by client / project / type / none with group headers
      (count, issued total, unpaid total, "Karta klienta"), "Zobraziť ďalších N"; mobile cards,
      filter sheet, and full-screen preview on phones.

### Phase 3: Preview panel (3A)

Artboards: PreviewPdf, PreviewInvoice.
- [ ] Side panel next to the list (list stays visible): file preview (PDF pages, image), actions
      Stiahnuť, Otvoriť pôvod, Zmeniť priradenie, Zmeniť typ; Detaily (pôvod, klient, projekt,
      nahral, názov súboru); Text dokumentu with "Kopírovať text".
- [ ] Issued document variant: read-only notice, document render, Doklad facts, "Otvoriť vo
      Fakturácii" / price-offer module, "Stiahnuť PDF".
- [ ] Proposal 8: the deal chain strip in both variants, each link opens that document.
- [ ] Proposal 7: sent state on issued documents ("Neodoslaná" / "Odoslaná <dátum>") and the
      action that opens the module's send flow.
- [ ] Proposal 1: "Platí do" + reminder days editor on file documents; badge "Končí o N dní".

### Phase 4: Actions (4A and 4B in parallel)

Artboards: Bulk, Upload.
- [ ] 4A Row selection and the bulk bar replacing the search row: "N vybrané", "Vybrať všetkých
      N", Stiahnuť ako ZIP, Zmeniť priradenie (target picker: client/lead + optional project),
      Zmeniť typ, hold-to-delete (1.5 s, `HoldToConfirmButton`), the note about issued documents,
      undo toast.
- [ ] 4B Page-wide drop overlay; upload queue with one row per file (type, assignment, progress),
      suggestion from the extracted text (assistant) with "Potvrdiť návrh" / "Zmeniť";
      proposal 3: duplicate check by sha256 before saving ("Použiť existujúci" / "Nahrať aj tak");
      the **Unlinked** list ("Nepriradené dokumenty") replacing the `unassigned-docs` pseudo-lead,
      with a migration of its existing entries (B2.3).

### Phase 5: Views and extras (5A and 5B in parallel)

Artboards: SavedViews, Proposals.
- [ ] 5A Saved views menu (Moje pohľady, Zdieľané v tíme, counts), "Uložiť aktuálne filtre ako
      pohľad" dialog (name, summary of what is saved, "Zdieľať s tímom"), "Spravovať pohľady".
- [ ] 5B Proposal 5: storage usage card (total and by group, largest files link).
      Proposal 6: client folder checklist (offer, contract, advance invoice, delivery note /
      handover, invoice: present or missing) in the client group header and the client filter.
      Proposal 1: "Končí do 90 dní" filter and reminders (B2.4).

### Phase 6: Closing (6A)

Artboard: Roles.
- [ ] HR group with the lock notice; read-only role look ("Prístup len na čítanie").
- [ ] MCP `list_documents` / `list_files` read from `documents_lib.php`, so the app and the AI
      see the same index (one source).
- [ ] Remove dead code left in `FilesView.tsx`; e2e spec `tests/e2e/documentsRegistry.spec.ts`
      covering tabs, filters, preview, bulk delete with undo, upload queue.

## A6. Findings

- Phase 0: `escapeshellarg()` drops non-ASCII bytes under the C locale, so any shell tool fed
  an accented upload path gets a path that does not exist. `upload.php` OCR now works on an
  ASCII temp copy; any new shell call on uploads must do the same.
- Phase 0: the dev container has no `intl`, so `Normalizer` is missing there; an NFD name keeps
  its combining marks (still valid, still shown correctly).
- Phase 1: timeline offer events created by the price-offer and order modules carry no
  attachments, so an issued price offer and its timeline entry never produce two rows.
- Phase 1: `task_files.created_at` and `agency_worker_files.created_at` are in the MySQL session
  zone (`SYSTEM`); `extra` converts them with `CONVERT_TZ`. `document_index` times are UTC
  (`gmdate`); employee `uploadedAt` is an ISO string with `Z`.
- Phase 1: `document_index.doc_key` is `utf8mb4_bin`: upload names that differ only in case or
  accents are different files on Linux.
- Phase 1: `ccrm_documents_forget()` is called by every delete helper; a new delete path for an
  upload must call it too, or the deleted file stays searchable.
- Phase 1: two packages picked the same changelog fragment name and the merge conflicted; give
  each package a fragment name with its package id.
- Project timelines live in per-type tables `proj_timeline_<type>`; sync deletes and re-inserts
  a project's rows on every push, so editing `project.timeline[].data` persists.

---

# Part B. Decisions

## B1. Owner decisions (2026-12-12)

1. Price offers are listed (Obchodné), read-only, opening in the price-offer module.
2. HR documents are included, only for roles with the permission.
3. Received invoices (financial record attachments) are included (Prijaté).
4. System files (logo, newsletter images, template PDFs, product photos) stay out.
5. The registry is an index: deleting here removes the file from its source record.
6. Of the canvas's nine proposals, **1, 3, 5, 6, 7 and 8 are in scope**; 2 (versions), 4 (tags)
   and 9 (share links) are not.

## B2. Assumptions made while planning (change them here if the owner disagrees)

1. **Deal chain (8)** is derived, because issued documents have no link columns: the documents of
   one client (and one project, when known) ordered by stage (offer → contract → order →
   advance/proforma → delivery note → invoice), then date.
2. **Client folder (6)** uses that same fixed stage list; making it configurable per project type
   is later work.
3. **Unlinked list** replaces the `unassigned-docs` pseudo-lead in the registry; existing entries
   on that pseudo-lead are shown as unlinked, and mail filing keeps writing there until 4B moves it.
4. **Reminders (1)** show as the badge, the filter and a count on the registry; a push/e-mail
   reminder is later work.
5. **Sent (7)** comes from the issued document's status (sent / invoiced / approved count as sent,
   draft as not sent) and its status date; opening counts are not tracked and are not shown.
6. **Storage (5)** shows space used, with no quota bar (installs have no quota).

## B3. Technical decisions

1. Sync data stays the source for what the app already has (leads' timelines, issued documents,
   projects, financial records, tickets). `documents.php` adds what sync lacks (task files, HR
   files) and what only the server can do (full-text, hashes, sizes, ZIP, saved views).
2. Full text lives in `document_index.extracted_text`, searched with a case- and
   accent-insensitive `LIKE` (collation `utf8mb4_unicode_ci`); the result returns a snippet and
   the hit count.
3. The index key of an uploaded file is its basename under `uploads/`; of a task file
   `task:<id>`; of an agency file `agency:<id>`; of an employee file `employee:<employeeId>:<fileId>`.

---

# Part C. Specification

## C1. Canvas artboards

Main (table) · Filters (panel + full-text hits) · SavedViews · Grid · Grouped (by client) ·
PreviewPdf · PreviewInvoice · Bulk (bar, hold, undo, reassign) · Upload (drop, queue, Unlinked) ·
Roles (read-only, HR) · States (empty, no results, skeleton, compact) · Mobile · Proposals.
Read them with the artifact tools (`read_file`, slug `405e4257-993d-49c5-845c-ab996c26938b`,
paths `project/<Name>.dc.html`).

## C2. `RegistryDocument`

```ts
export type DocumentGroup = "business" | "received" | "attachments" | "project" | "work" | "hr";
export type DocumentKind =
  | "price_offer" | "proforma" | "invoice"            // issued, read-only here
  | "contract" | "order" | "advance_receipt" | "delivery_note"
  | "received_invoice" | "attachment" | "project_file"
  | "task_file" | "ticket_file" | "hr_contract" | "hr_file" | "agency_file";
export type DocumentOrigin =
  | "lead_timeline" | "client_timeline" | "invoicing" | "price_offers" | "project_slot"
  | "project_timeline" | "finance" | "task" | "ticket" | "employee" | "agency";

export interface RegistryDocument {
  key: string;                 // unique and stable: "tl:<eventId>:<i>", "doc:<id>", "proj:<projectId>:<slot>:<i>", "ptl:<projectId>:<eventId>:<attr>:<i>", "fin:<id>:<i>", "tk:<ticketId>:<msgId|root>:<i>", "task:<id>", "employee:<employeeId>:<fileId>", "agency:<id>"
  group: DocumentGroup;
  kind: DocumentKind;
  origin: DocumentOrigin;
  originLabel: string;         // "Časová os klienta · Zmluva podpísaná, 04. 12."
  title: string;               // file name, or the document number for issued documents
  subtitle?: string;           // "1,2 MB · 14 strán" or the issued document's title
  fileName?: string; filePath?: string; downloadUrl?: string; indexKey?: string;
  sizeBytes?: number; sizeLabel?: string; format?: "pdf" | "image" | "office" | "zip" | "other";
  clientId?: string | null; clientName?: string; leadId?: string | null; isLead?: boolean;
  projectId?: string | null; projectName?: string;
  taskId?: string; taskTitle?: string; ticketId?: string; ticketLabel?: string;
  personName?: string;         // HR
  amount?: number | null; currency?: string | null;
  status?: { key: string; label: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" };
  sent?: { sent: boolean; at?: string | null };
  validUntil?: string | null; remindDays?: number | null;
  addedAt: string;             // local "YYYY-MM-DD HH:MM" or "YYYY-MM-DD"
  addedBy?: string;
  readOnly: boolean;           // issued documents, or no edit permission
  issued?: InvoiceOffer;       // the issued document itself
  ref: { eventId?: string; projectId?: string; slotId?: string; slotCustom?: boolean; attrId?: string; recordId?: string };
}
```

Group of each kind: business = price_offer, proforma, invoice, contract, order, advance_receipt,
delivery_note · received = received_invoice · attachments = attachment · project = project_file ·
work = task_file, ticket_file · hr = hr_contract, hr_file, agency_file.

## C3. Tables

```sql
CREATE TABLE IF NOT EXISTS document_index (
  doc_key VARCHAR(255) NOT NULL PRIMARY KEY,
  sha256 CHAR(64) NULL, size_bytes BIGINT NULL, mime VARCHAR(120) NULL, page_count INT NULL,
  extracted_text MEDIUMTEXT NULL,
  doc_kind VARCHAR(40) NULL,          -- "Zmeniť typ" override
  valid_until DATE NULL, remind_days INT NULL,
  uploaded_by VARCHAR(190) NULL, uploaded_at DATETIME NULL, updated_at DATETIME NULL,
  KEY idx_di_sha (sha256), KEY idx_di_valid (valid_until)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_views (
  id VARCHAR(64) NOT NULL PRIMARY KEY, owner_user_id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL, filters_json TEXT NOT NULL, shared TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL, updated_at DATETIME NULL, KEY idx_dv_owner (owner_user_id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

## C4. `api/documents.php`

All JSON, session auth, `files` module permission (view to read, edit to write).

| Action | Method | In | Out |
|---|---|---|---|
| `extra` | GET | — | `{rows: ExtraRow[]}` task files (with task title, project/client), ticket attachments not in sync, employee + agency files when permitted |
| `index` | POST | `{keys: string[]}` | `{items: {[key]: {sha256,sizeBytes,mime,pageCount,docKind,validUntil,remindDays,uploadedBy,uploadedAt,hasText}}}` |
| `search` | GET | `q` | `{hits: {key, snippet, count, page?}[]}` (max 200) |
| `text` | GET | `key` | `{text}` for the preview panel |
| `meta` | POST | `{key, docKind?, validUntil?, remindDays?}` | `{ok}` |
| `reindex` | POST | `{cursor?}` | `{done, next?, indexed}`: hashes, sizes and text for files on disk with no row (text taken from the timeline entry content after `--- Document Content ---` when present) |
| `duplicates` | GET | `sha256` | `{matches: {key, fileName, clientName, addedAt}[]}` |
| `suggest` | POST | `{key}` | `{kind, clientId?, projectId?, reason}` (AI gateway; empty when AI is off) |
| `zip` | POST | `{keys: string[]}` | a ZIP stream, max 200 files / 500 MB |
| `storage` | GET | — | `{totalBytes, byGroup: {[group]: bytes}, largest: {key, bytes}[]}` |
| `views` / `view_save` / `view_delete` | GET/POST | — | saved views of the user plus shared ones |

## C5. Sources

| Source | Where | Collector | Delete path |
|---|---|---|---|
| Lead / client timeline files | `timeline_events.attachments_json` (sync `leads[].timeline`) | `collectTimelineDocuments` | `detachTimelineFile` + `delete_file.php` |
| Issued documents | `invoices_offers` (sync `invoicesOffers`) | `collectIssuedDocuments` | `deleteRecordsWithUndo` (opens module for offers) |
| Project slots | `data[slotId]`, `custom_files_json` | `collectProjectRegistryFiles` | `removeProjectUploadedFile` + `delete_file.php` |
| Project timeline files | `proj_timeline_<type>` (sync `projects[].timeline[].data`) | `collectProjectTimelineFiles` | detach from the entry + `delete_file.php` |
| Received invoices | `financial_records.attachments_json` | `collectFinanceDocuments` | detach + `delete_file.php` |
| Ticket attachments | `tickets.attachments_json`, `ticket_messages.attachments_json` | `collectTicketDocuments` | read-only in the registry |
| Task files | `task_files` (private) | `extra` | `task_files.php` `delete` |
| Employee / agency files | `employees.files_json`, `agency_worker_files` (private) | `extra` | their own endpoints |

## C6. The proposals as pure functions

- `chain(doc, all)`: B2.1. Returns ordered `RegistryDocument[]` of the same client (+ project).
- `folderChecklist(clientId, all)`: B2.2. `{stage, label, doc?}[]`.
- `sentState(issued)`: B2.5.
- `validityState(doc, today)`: `{daysLeft, tone, label}`; "Končí o N dní" when within
  `remindDays` (default 30), "Platnosť skončila" when past.
