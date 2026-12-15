# Claude Design brief: Documents registry redesign (Koperniq)

> Hand this whole file to Claude Design. Attach two screenshots with it: the current
> registry ("Register dokumentov") and a lead history timeline with a few files on it.
> The **Decisions this brief assumes** section lists the owner's choices. Change them
> there before you send the brief.

## Your task

Redesign the **Documents registry** module of Koperniq, a business CRM / ERP web app for
small and mid-size companies, mostly Slovak and Hungarian. Produce a design canvas with the
screens and states listed under **Deliverables**. Then add a short section of your own
improvement ideas, each marked as *proposal*, so the owner can accept or reject them one by
one.

Design only. Do not write production code.

## Look and feel

- Follow the **Koperniq design system** artifact:
  https://claude.ai/code/artifact/606184f9-7011-48dc-8b43-538e01914b50
- The current look is the 1.14 "Tremor" restyle: `gray-*` neutrals, `rounded-md` controls,
  `rounded-lg` cards, `shadow-2xs` / `shadow-xs` and one accent colour per module (the
  "entity accent"). The registry's accent is the orange/amber you see in the screenshot.
  Do not use 24px card radii, indigo buttons or heavy shadows; that is the older design.
- Entities keep their own badge colours wherever they appear: client (green), project
  (purple), lead, task, ticket, employee.
- Status colours carry meaning and stay on the raw palette: emerald = paid / success,
  amber = waiting, rose = overdue / danger.
- Users choose a per-device **View size** (compact / normal / large). Design at normal
  density and show one compact table sample.
- Every visible string comes in Slovak, English and Hungarian. Design in **Slovak** and keep
  labels short: Hungarian runs about 30% longer.
- Never print the product name or the word "CRM" in the UI.

## Why the module is being rebuilt

The registry should be the one place where a user finds **any document** the company
holds, whichever module it was filed in. Today it is not:

1. It reads only 3 of about 20 places where files live: files on price-offer entries of the
   lead timeline, issued invoices / proformas, and project file slots. A file added to a
   lead as a "Príloha", to a meeting, to a call, or as an order or delivery note did not
   appear at all. (A quick fix now lists every lead/client timeline file, but the module
   still misses tasks, tickets, received invoices and project timeline files.)
2. Filtering is weak: 5 fixed type tabs, a client dropdown matched by name, and a text
   search over file name, client, project and date. You cannot filter by lead, project,
   task, uploader, file format or date range.
3. The table mixes real files with document records. An issued invoice is a record with no
   file, so "Download" does not apply to it. Project files show the project's creation date
   instead of the upload date. File names lose their accents ("Otázky po opravách.pdf" is
   stored and shown as "Ot_zky po oprav_ch.pdf").
4. A file uploaded here without a client goes to a hidden "Unassigned documents"
   pseudo-client.

## What a "document" is: the sources

Each row in the new registry is **one file** or **one generated document**. It always shows
its **origin** (which module and which record it belongs to) and links back there. The
registry is an index. Every document still lives in, and is edited in, its own module.

| Group (filter) | Sources | Links to |
|---|---|---|
| **Business documents**: price offers, contracts, orders, invoices, proformas, advance receipts, delivery notes | Files on lead/client timeline entries of those types. Issued invoices / proformas / price offers from the Invoicing and Price offers modules (generated PDF, number, amount, status). | client / lead, project, order |
| **Received documents**: supplier invoices, receipts | Attachments on financial records (expenses) | supplier, financial record, project |
| **Attachments**: general files | Files on any other timeline entry: Príloha, meeting, call, e-mail, WhatsApp, note. E-mail attachments filed from mailboxes. | client / lead |
| **Project documents** | Project file slots, project "files" attributes, files on project timeline events | project (and its client) |
| **Tasks & tickets** | Task files, ticket and ticket-reply attachments | task / ticket (and its project / client) |
| **HR documents** (permission-gated) | Employee files (contracts, payslips), agency worker documents | employee / agency worker |

Not in the registry: system assets such as the company logo, newsletter images, AI template
source PDFs, warehouse product photos and images pasted into task chat.

Each row knows: file name (original, with accents), format (pdf / image / office / zip /
other), size, uploaded at, uploaded by, document type, origin record, and links to client /
lead / project / task / ticket / employee. Generated documents also carry number, amount,
currency and status. Many files also have extracted text (PDF, DOCX, OCR of photos), so full-text
search is possible. Some files are private: HR and agency documents are visible only to roles
that have that permission.

## Required functionality

1. **Filters**, combinable, with every active filter shown as a removable chip:
   document group / type (multi-select), client, lead, project, task / ticket, uploaded by,
   date range (with presets), file format, invoice status (for generated documents), and
   "unlinked only" for files that belong to no client or project.
2. **Search** over file name, number, linked entity names and the document's text, with
   the matched snippet shown under the row.
3. **Views**: table (default) and grid of thumbnails for images and PDFs. **Group by**
   none, client, project, type or month. Users can save a filter set as a named view (e.g. "Unpaid
   invoices this quarter").
4. **Preview** in a side panel, without leaving the list: PDF / image preview, metadata,
   links to the origin record, extracted text, and actions (download, open origin, re-link,
   change type, delete).
5. **Bulk actions** on selected rows: download as ZIP, re-link to a client or project,
   change type, delete (hold-to-confirm, with undo, as elsewhere in the app).
6. **Upload**: drag and drop anywhere on the page. Per file, the user picks the type and the
   link (client / lead / project). The app can pre-fill both from the file's text (shown as a
   suggestion the user confirms). A file with no link goes to the **Unlinked** list instead of
   a fake client.
7. **Permissions**: read-only roles see no upload, re-link or delete controls (show
   a "Read-only access" badge, as today). HR rows appear only for roles that have that
   permission and carry a lock badge.
8. **Empty, loading and no-results states**, plus a narrow / mobile layout. On mobile the
   table becomes a list of cards and filters move into a bottom sheet.

## Deliverables (screens and states on the canvas)

1. Registry, table view, normal density, with filters, chips, and a mix of every group
   (realistic Slovak data: s.r.o. clients, project names, FA-2026-005-style numbers, EUR).
2. Same, with the filter panel open (all filters visible) and a saved-views menu.
3. Grid view (thumbnails).
4. Group by client (collapsible groups with counts and totals for generated documents).
5. Preview side panel: one for an uploaded PDF and one for a generated invoice.
6. Bulk selection bar with actions.
7. Upload flow: drop zone, queue with type / link pickers and AI suggestion, Unlinked list.
8. Read-only role view and an HR row as seen by a role with the permission.
9. Empty state, no-results state and compact density sample.
10. Mobile: list of cards + filter bottom sheet + preview.

Then **Your proposals**: further improvements you think belong here. For example
contract expiry dates with reminders, document versions, duplicate detection, tags,
storage usage, a per-client "document folder" view, or showing which documents a client has
not been sent yet. Mark each one as a proposal and keep it out of the core screens, or show it as a clearly
labelled variant.

## Decisions this brief assumes (owner: confirm or change before sending)

1. **Price offers are listed** as generated documents that link to the Price offers module.
   Today they are deliberately left out.
2. **HR and agency documents are included**, only for roles with that permission, under
   their own group.
3. **Received invoices / expense attachments are included**, even though few exist today.
4. **System assets are excluded** (logo, newsletter images, template PDFs, product photos,
   chat images).
5. **The registry is an index**: delete here removes the file from its origin record (with undo),
   exactly as it does today for timeline and project files. Generated invoices are deleted as
   documents, as today.
