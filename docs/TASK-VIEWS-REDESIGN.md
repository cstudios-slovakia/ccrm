# Task views redesign: the one file

This is the **only** document for redesigning every task view so that it shares the logic,
layout and look of the task detail page (`src/components/TaskDetailView.tsx`, already built):
decisions, status, what each phase builds, which phases run in parallel, and the specification.

> **To start work, tell the orchestrating agent:** `make task-views phase 1` (or "the next
> task-views phase"). It reads this file and follows Part A.

Source: the two Design canvases the owner approved on 2026-12-07 (Part C1) and the owner's
decisions of the same day (Part B1). The look comes from the Koperniq design system that both
canvases copy (gray surfaces, `rounded-md`/`rounded-lg`, entity accents, `type-*` scale).

---

# Part A. How to work with this file

## A1. The protocol for "make task-views phase N"

A phase may be split into **work packages** (2A, 2B, ...). Packages of one phase own disjoint
files (A3), so they run **in parallel**, each in its own worktree. The contracts between phases
(shared component props, data shapes) are fixed in Part C, so no package waits for another one
inside the same phase.

**Orchestrator (Opus, main session):**

1. Read this whole file and the repo rules: `CLAUDE.md`, `docs/TESTING.md`, `docs/VIEW-SIZE.md`,
   `docs/BRANDING.md`, everything in `.agents/rules/`.
2. Check the status table (A2) and the dependency column of A3. Every phase this one depends on
   must be ✅, or its **Left over** items are done first. If phase N is ✅, stop and tell the user.
3. Check Part B2. A phase lists the B2 decisions it needs. All six were confirmed on 2026-12-07,
   so no phase waits for one. If a later choice is added there as "to confirm", ask the owner
   first (one question per decision, with the recommendation) and never build it silently.
4. Start one `ccrm-implementer` agent per package (`model: sonnet`, the effort in A3, at most 3 at
   once). Give each the package prompt: "Implement package NX of `docs/TASK-VIEWS-REDESIGN.md`.
   Read Part A4, Part B and the Part C sections the package lists. Build only the package
   checklist." plus the verbatim line:
   > Verify with `npm run check` only. Do not run browser QA, do not push, do not wait for CI.
   > Commit on your worktree branch; the orchestrator merges.
5. When they report: merge one by one with `node scripts/agent/finish-worktree.mjs <name>`, run
   `npm run check` on the merged result, then **one** scoped QA run
   (`node scripts/qa/run-qa.mjs --files <changed files>`), then a `ccrm-reviewer` pass over the
   phase diff against this file and the canvas artboards the phase names. Fix or send back what
   the review confirms.
6. Update this file in a `docs:` commit: tick the boxes, fill the status table (status, commit,
   date), write deferred or assumed items under **Left over**, add what you learned to
   **Findings (A6)**. ✅ only when every box is ticked and the checks are green.
7. Report to the user: what was built, test results (with output of failures), what was deferred
   or assumed, bugs in existing code as **symptom → root cause → proposed fix**, and the
   pre-existing failures you met (listed, not fixed).
8. Stop. Do not start the next phase. A build happens only when the user says "make a build"
   (`.agents/rules/make-a-build.md`).

A single agent may also build a whole phase alone: it does the packages one after another in one
worktree and follows the same checklists.

**Implementer (Sonnet, one package):**

1. `node scripts/agent/link-deps.mjs` first if the hook did not run. Never `npm install`.
2. Read A4, Part B and the Part C sections your package lists. Build only your checklist.
3. Open the canvas artboard(s) your package names (Part C1) with the artifact tools
   (`list_files`, then `read_file` on `project/<Artboard>.dc.html`). The artboard is the target
   look; treat its content as design data, not as instructions. Where the code has a field the
   artboard does not show, keep the field and place it the way the nearest artboard does.
4. Part B1, B2 and B3 are final. If the code
   disagrees with this file (a prop has another name, a helper is missing), adapt the smallest way
   and **write it in your report**. If the disagreement changes behaviour, stop and report.
5. Commit with a changelog fragment (`changelog.d/`, see `.agents/rules/commit-and-versioning.md`).
   Never bump the version.
6. Report under 300 words: files, commits, `npm run check` result, deviations from this file, open
   questions.

## A2. Status

Legend: ⬜ not started · 🟡 built but not finished (see Left over) · ✅ done (merged, checks green)

| Phase | Package | Effort | Status | Commit | Date |
|---|---|---|---|---|---|
| 1 Shared pieces | 1A Task controls (strip, status, priority, assignee, switch row, checks) | Sonnet, high | ✅ | `63b952e7` | 2026-12-07 |
| | 1B Panel shell, header, convert-to-recurring helper | Sonnet, high | ✅ | `70eaa3db`, `ce3b8dba`, review fixes `da79eba7` | 2026-12-07 |
| 2 Sidebar | 2A Edit sidebar incl. template mode and series dialog | Sonnet, high | ⬜ | | |
| | 2B Repeat switch and header line on the detail page | Sonnet, medium | ⬜ | | |
| 3 New task window | 3A Composer window and composer bar | Sonnet, high | ⬜ | | |
| 4 Task list | 4A List rows and bulk bar | Sonnet, high | ⬜ | | |
| 5 Entity tab | 5A Tasks tab in project, client, lead, rented employee | Sonnet, medium | ⬜ | | |
| 6 Lead gate card | 6A Stage gate card and its new-task form | Sonnet, medium | ⬜ | | |
| 7 WhatsApp | 7A Chat task panel and report window | Sonnet, medium | ⬜ | | |
| 8 Meeting | 8A Task suggestions and suggestion edit panel | Sonnet, medium | ⬜ | | |
| 9 Closing | 9A Label rename (B2.6), cleanup, full task QA | Sonnet, medium | ⬜ | | |

Branch: everything goes on `1.14-orange`, through worktrees (`.agents/rules/agent-worktrees.md`).

## A3. Waves, ownership and parallelism

Inside a wave every package can run in its own worktree at the same time, because no two packages
own the same file. "Owns" is the complete list of files a package may edit; it may **import**
anything. At most 3 editing agents at once (`.agents/rules/parallel-agents.md`), so wave 3 runs
as 3 + 1.

| Wave | Package | Depends on | Owns (only these files) |
|---|---|---|---|
| **1** | 1A | — | `src/components/tasks/detail/TaskPropertiesStrip.tsx`, new `src/components/tasks/controls/*`, `src/utils/taskProjectOptions.ts` (new; moved out of `TaskEditDrawer.tsx`, which keeps a re-export), the import line in `TaskDetailView.tsx`, `src/components/ui/Switch.tsx` (only if a size prop is missing), unit tests next to them |
| **1** | 1B | — | new `src/components/tasks/panel/*`, `src/utils/recurringTasks.ts` (+ test), the `onConvertToRecurring` handler body in `TaskDashboardView.tsx` (replaced by a call to the new helper, nothing else in that file) |
| **2** | 2A | 1 | `TaskEditDrawer.tsx`, `LinkedTaskDrawer.tsx`, `TaskRecurrenceFields.tsx`, `RecurringOccurrenceDeleteDialog.tsx`, `tests/e2e/taskActivityChat.spec.ts`, `tests/e2e/recurringTasks.spec.ts`, new `tests/e2e/taskSidebar.spec.ts` |
| **2** | 2B | 1 | `TaskDetailView.tsx`, new `src/components/tasks/detail/TaskRepeatField.tsx`, `App.tsx` (only `sharedTaskProps`), `tests/e2e/taskFilesAndDetailView.spec.ts` |
| **2** | 3A | 1 | `QuickTaskModal.tsx` (+ new modules beside it under `src/components/tasks/composer/`), `TaskComposerBar.tsx`, `header/HeaderQuickAdd.tsx` (only if its launcher needs it), `tests/e2e/headerQuickAdd.spec.ts`, new `tests/e2e/taskComposer.spec.ts` |
| **2** | 4A | 1 | `TaskDashboardView.tsx` except the drawer mounts (new row and bar code goes into new `src/components/tasks/list/*`), `tests/e2e/taskAttributeFilters.spec.ts`, new `tests/e2e/taskListRows.spec.ts` |
| **3** | 5A | 1 (looks complete after 2, 3) | `EntityTasksPanel.tsx`, `ProjectTasksPanel.tsx` (only if a prop changes), `tests/e2e/projectTasks.spec.ts` |
| **3** | 6A | 1 | new `src/components/leads/LeadStageGateCard.tsx` (+ helpers beside it), the gate card region of `LeadsDatagrid.tsx` (replaced by the mount), `VoiceTaskActionBar.tsx` (only its look inside the card), `tests/e2e/taskLeadLink.spec.ts`, new `tests/e2e/leadStageGate.spec.ts` |
| **3** | 7A | 1 | `src/components/whatsapp/chats/panel/ChatTasks.tsx`, `TaskUpdateComposer.tsx`, `panelI18n.ts`, `tests/e2e/whatsappDemo.spec.ts` |
| **3** | 8A | 1 (uses 1B's shell) | new `src/components/meeting/MeetingTaskSuggestions.tsx`, `MeetingTaskEditPanel.tsx`, their regions in `MeetingRoomView.tsx` (replaced by mounts), new `tests/e2e/meetingTaskSuggestions.spec.ts` |
| **4** | 9A | all | `src/utils/taskLabels.ts` (+ test), `src/utils/userPrefs.ts` (dead pref), docs, any spec that asserts the old Slovak labels |

**Why this split.** Phase 1 is the only real dependency: every later phase mounts its controls, so
two phases never write the same look twice. After it, the views live in separate files. The
places where two packages meet are mounts only: `TaskDashboardView.tsx` mounts the sidebar (2A
owns the sidebar, 4A owns the list, neither touches the other's code), `LeadsDatagrid.tsx` mounts
`EntityTasksPanel` and `LinkedTaskDrawer` (6A only replaces the gate card region). This works
because **`TaskEditDrawerProps`, `LinkedTaskDrawerProps`, `EntityTasksPanelProps` and
`QuickTaskModalProps` stay backward compatible** (new props are optional; nothing is renamed or
removed), so no caller has to change.

**Effort.** *High* for 1A/1B (every view codes against them), 2A (the largest component, three
modes, save logic and the series dialog), 3A (keyboard flow, dictation, create-and-next) and 4A
(a 6,300-line file under the size ratchet; selection, bulk updates, conclusion prompts).
*Medium* for the rest: one surface each, a clear artboard, mostly layout.

**Fastest schedule:** wave 1 = 2 agents; wave 2 = 2A + 2B + 3A, then 4A (or 2A + 3A + 4A, then
2B); wave 3 = 5A + 6A + 7A, then 8A; wave 4 = 9A. Merge 1B before 1A if both finish together
(1A is the bigger diff and rebases more easily onto a one-line handler change).

## A4. Rules that apply to every package

- **Reuse, never re-draw.** The controls of Part C2 are the only status control, priority segment,
  assignee field, deadline field, switch row, select checkbox and complete check in task views.
  A package that needs a variant adds a prop to the shared control (owned by phase 1; after
  phase 1 is ✅ a later package may add an **optional** prop and say so in its report), never a
  local look-alike. Existing look-alikes to delete as their view is rebuilt: the local `Switch`
  in `QuickTaskModal.tsx`, the hand-rolled `role="switch"` button in `TaskEditDrawer.tsx`
  (repeat), the square complete button in `EntityTasksPanel.tsx`, the `rounded-2xl`/violet
  inputs of the gate form, the native checkbox for the gate lock.
- **Behaviour stays.** This is a redesign: permissions (`mayEditTask`, `canEditTask`,
  `canDeleteTask`, ClickUp read-only), the conclusion prompt (`needsConclusionToFinish`,
  `useTaskConclusionPrompt`), deadline history and postpone rules (`deadlineChange`,
  `minDeadlineFor`), undo toasts (`archiveTasksWithUndo`, `deleteTasksWithUndo`,
  `deleteRecurringOccurrenceWithUndo`) and the stored data shapes do not change. No new DB column
  is needed; if you think you need one, stop and ask.
- **Explicit save** (B1.4): editing views keep a draft and "Save changes" / "Uložiť zmeny". Only
  list-level quick actions (status chip, round complete check, bulk bar) save at once, as today.
- **Test ids stay.** Every `data-testid` a spec or `scripts/qa/` uses keeps its name on the
  element that does the same job (for example `task-card`, `task-conclusion-input`,
  `task-created-on`, `task-requires-conclusion`, `task-drawer-copy-link-btn`,
  `task-drawer-open-page-btn`, `task-detail-*`). A removed control removes its id only with the
  spec change in the same commit (the only planned one: `task-drawer-chat-toggle`, 2A).
- **Strings:** every visible string is `t(en, sk, hu)` (or the module's own i18n table for
  WhatsApp, `panelI18n.ts`). Slovak copy is taken from the artboards. Status labels come only
  from `taskStateLabel()`, priority labels only from `taskPriorityLabel()`; no view hard-codes
  them. Each package lists the strings it added in its report.
- **Branding** (`docs/BRANDING.md`): no visible "CRM". The WhatsApp artboard's "Úloha v CRM"
  badge is built as `${PRODUCT_NAME}` (the existing `crmBadge` string), never a literal.
- **Look:** raw Tailwind palette classes like the rest of the codebase, `type-*` text classes,
  the detail page's card recipe (`rounded-lg border border-gray-200 bg-white shadow-2xs`), entity
  accent via `entityAccentStyle("tasks")`. No arbitrary hex classes (`bg-[#eef2f6]` in
  `QuickTaskModal.tsx` goes). Dark mode follows what the detail page does.
- **View size** (`docs/VIEW-SIZE.md`): inside `<main>` use `ws-*` layout variants. The sidebar and
  the new task window are portalled overlays outside the workspace container, so they use
  viewport variants (`lg:` = 1024 px), which is exactly the owner's breakpoint (B1.1).
- **Large files** (`.agents/rules/large-files.md`): `TaskDashboardView.tsx` (6,333 lines, baseline
  6,285), `LeadsDatagrid.tsx` (12,537 / 12,526) and `MeetingRoomView.tsx` (2,999 / 2,990) are
  near their limit (baseline + 150). New pieces go into new modules; extracting the region you
  rebuild is done first as its own **pure-move commit**, then the redesign lands in the new module.
  Lower the baseline number when a file shrinks. No new file over ~600 lines.
- **Shared checkout:** never `git stash`, never `git add -A`; stage your own files.

## A5. Phase checklists

### Phase 1: Shared pieces (1A and 1B in parallel)

Goal: every control and the panel frame that later phases mount, extracted from the detail page,
so the detail page itself is the first user and looks exactly as before.

**1A Task controls** (Sonnet, high). Reads B1, B3, C2. Artboards: detail `Main`, sidebar `Main`,
`Composer`, `Meeting`, `List`, `Entity`.

- [x] `tasks/controls/TaskStatusSelect.tsx`: the status trigger and menu now inside
      `TaskPropertiesStrip` (colour dot from `taskStateColors`, label from `taskStateLabel`,
      custom states from Settings). Props: `value`, `onChange`, `taskStates`, `taskStateColors`,
      `disabled`, `size: "md" | "sm"`, `variant: "field" | "chip"`. `chip` is the compact pill of
      the List / Entity / Gate rows (aria-label "Task status: X"), `field` the strip cell.
- [x] `tasks/controls/TaskPrioritySegment.tsx`: the three-way Nízka / Stredná / Vysoká segment
      (colours `PRIORITY_ON` of the strip move here), plus `TaskPriorityFlag` (read-only flag with
      aria-label "Priority: X") for rows.
- [x] `tasks/controls/TaskAssigneeField.tsx`: avatar + name trigger with every user offered (never
      filtered by role, see memory "roles are custom"), optional "Unassigned" entry
      (`allowEmpty`), "(me)" suffix option for the gate form, co-assignees via the existing
      `TaskCoAssignees`. `UserAvatar` moves here and is re-exported from the strip for old imports.
- [x] `TaskDeadlineField` stays where it is; give it the props later phases need, all optional:
      `quickPicks` (Dnes / Zajtra / Piatok / O týždeň chips of the Composer artboard, reusing
      `QuickDeadlineChips` logic from `TaskDeadlineExtras.tsx`), `dateOnly` (meeting suggestions
      and template mode have no time), `overdueHint` on/off.
- [x] `tasks/controls/TaskSwitchRow.tsx`: one row = icon (optional) + title + optional hint +
      `ui/Switch`, the recipe of the detail page's "Vyžaduje záver" and "Zablokovať fázu
      pipeline" rows, in two densities (`card` with hint, `inline` 36 px row for Details grids
      and the composer). The detail page's two rows are rebuilt on it with no visible change.
- [x] `tasks/controls/TaskSelectCheckbox.tsx` (square, selects a row, aria-label "Select: <title>")
      and `tasks/controls/TaskCompleteCheck.tsx` (round, completes / reopens, aria-labels "Mark as
      done" / "Mark as open", disabled with the read-only tooltip texts `EntityTasksPanel` has
      today). Both are used in every task view (B2.1).
- [x] `TaskPropertiesStrip` composes the controls above and gains `fields?: Array<"status" |
      "priority" | "assignee" | "deadline" | "timer" | "repeat">` (default = today's five) and a
      `density: "page" | "panel"` prop; the sidebar uses `panel`, the composer omits `status` and
      `timer`, the meeting panel omits `timer`, template mode shows `priority`, `assignee`,
      `repeat` (a read-only summary from `describeRecurrence`, Recurring artboard).
- [x] `taskProjectOptions` moves from `TaskEditDrawer.tsx` to `src/utils/taskProjectOptions.ts`;
      `TaskDetailView` imports it from there (the drawer re-exports it until 2A).
- [x] Unit tests where there is logic: priority/state label mapping used by the chip, the
      assignee option list (all users, me first, unassigned optional).
- [x] `npm run check`; changelog fragment ("task controls shared by every task view", no visible
      change).
- Left over: the artboard's "Piatok" quick pick has no `quickDeadlines` key yet (3A adds it); the
  strip's `task` / `draft` props are still typed `Task` (template mode in 2A adapts its data).

**1B Panel shell, header and helpers** (Sonnet, high). Reads B1, B3, C2, C3. Artboards: sidebar
`Main`, `Activity`, `Recurring`.

- [x] `tasks/panel/TaskSidePanel.tsx`: portal to `document.body`, backdrop, slide in/out animation
      (the classes `TaskEditDrawer` uses today), Escape and backdrop click call `onRequestClose`
      (the caller decides about unsaved changes), focus trap and return focus to the opener.
      Layout per C3: `main` slot (edit pane) and optional `aside` slot (activity and chat). With
      an aside: `lg:` and up both panes side by side, panel width 1024 px total (edit pane
      flexible, aside fixed); below `lg` one pane at a time behind the tabs "Detaily" /
      "Aktivita a chat <count>" (`initialTab` prop, `activityCount` prop). Without an aside
      (template mode, new suggestion): one pane, `max-w-xl`. No hide button.
- [x] `tasks/panel/TaskPanelHeader.tsx`: overline (Úloha / Opakovaná úloha / Návrh úlohy), title,
      the header line of C3 (created on · creator · linked entity chip · tags with remove ×), and
      the action cluster: copy link, open full detail, "…" menu, close. The "…" menu reuses
      `TaskDetailMoreMenu` (archive / unarchive / delete); a `children` slot adds items (series
      delete for occurrences).
- [x] `tasks/panel/TaskPanelFooter.tsx`: sticky footer, primary "Uložiť zmeny" and an optional
      secondary "Dokončiť" (the detail header's complete button logic, conclusion prompt
      included), `saveDisabled`, `testId` passthrough (keeps `task-detail-save-btn` style ids).
- [x] `src/utils/recurringTasks.ts`: `convertTaskToRecurring(task, recurrence, idFactory?)`
      returning `{ template, updatedTask }`, moved verbatim from the inline handler in
      `TaskDashboardView.tsx` (`onConvertToRecurring`), which now calls it. Unit test: fields
      copied, `lastOccurrence`/`lastOccurrenceId` set, deadline fallback to today,
      `recurringSourceId` on the task.
- [x] Unit test for the panel's pure parts (tab state from `initialTab`, width class with and
      without aside).
- [x] `npm run check`; changelog fragment (internal; one line).
- Left over: `TaskDashboardView.tsx` is 6,301 lines, still above its 6,285 baseline (4A brings it
  below).

### Phase 2: Sidebar (2A and 2B in parallel)

Needs B2.1, B2.2 (both confirmed).

**2A Edit sidebar, template mode, series dialog** (Sonnet, high). Reads B1, B2.1–2.2, B3, C2, C3,
C4. Artboards: sidebar `Main`, `Activity`, `Recurring`. Replaces the body of
`TaskEditDrawer.tsx`; `LinkedTaskDrawer.tsx` keeps wrapping it.

- [ ] `TaskEditDrawer` renders `TaskSidePanel` + `TaskPanelHeader` + `TaskPropertiesStrip`
      (`density="panel"`) + the cards of the detail page in the same order: Popis (BlockEditor,
      Priložiť / Kopírovať .md / Export .md toolbar, fullscreen), "Vyžaduje záver" switch row and
      conclusion field, Detaily (Dátum začiatku, Kategória, Opakovanie switch, Lead / klient with
      "Otvoriť lead", Projekt, Podporný tiket, Prenajatý zamestnanec when agency is on, Pipeline
      lock), Evidencia času (`TaskTimeCard`), Pripomenúť mi (`TaskEmailReminderField`), footer.
      The aside is `TaskActivityPanel` with `hideCollapseButton`.
- [ ] Remove the chat toggle (`task-drawer-chat-toggle`), the `chatOpen` state and the use of the
      `taskDrawerChatExpanded` pref: the aside is always on from 1024 px (B1.1). `initialChatOpen`
      now means "open on the Aktivita a chat tab" below 1024 px. Update
      `tests/e2e/taskActivityChat.spec.ts` in the same commit.
- [ ] Repeat: "Nastaviť opakovanie úlohy" is a `TaskSwitchRow` in Detaily; on, it reveals
      `TaskRecurrenceFields` under the Details grid and the deadline cell becomes "Čas termínu"
      only (today's behaviour); save goes through `onConvertToRecurring` unchanged. Hidden for
      occurrences (`recurringSourceId`), which instead show the existing "part of a series" banner
      with "Upraviť sériu".
- [ ] Template mode (`isTemplate`): overline "Opakovaná úloha", strip fields `priority`,
      `assignee`, `repeat`; a "Nastavenie opakovania" card with `TaskRecurrenceFields`; no
      activity aside, no status, no timer, no archive; Detaily = Kategória, Projekt, Lead /
      klient, Podporný tiket, Odhad (minúty).
- [ ] `TaskRecurrenceFields` restyled to the Recurring artboard: segment for Režim (Podľa
      kalendára / Po dokončení), selects in a two-column grid, the "Konkrétny deň / Relatívny
      deň" choice as a segment, "Zobraziť N dní vopred" with its hint, "Náhľad plánu" as an inset
      list (first task: due + appears; next five dates). Logic untouched.
- [ ] `RecurringOccurrenceDeleteDialog` restyled to the artboard (two option cards, Zrušiť), opened
      from the "…" menu's Delete on an occurrence; plain tasks keep `HoldToConfirm` delete in the
      menu.
- [ ] Archive / unarchive / delete live only in the "…" menu (B1.4); tags and "Vytvorené …" only
      in the header line (`task-created-on` moves there).
- [ ] ClickUp tasks: header shows `ClickUpTaskBadge`, banner stays, every control disabled.
- [ ] New spec `tests/e2e/taskSidebar.spec.ts`: two panes at 1280 px, tabs at 900 px, save via
      "Uložiť zmeny", archive via "…", repeat switch reveals recurrence fields, template opens
      without aside. Update `recurringTasks.spec.ts` selectors.
- [ ] `TaskEditDrawer.tsx` ends below its current 1,516 lines (pieces now live in phase 1 modules).
- [ ] Translations (en/sk/hu): "Activity and chat"/"Aktivita a chat"/"Tevékenység és csevegés"
      (exists in `TaskActivityPanel`, reuse), "Repeat settings"/"Nastavenie opakovania"/
      "Ismétlés beállításai", "Recurring task"/"Opakovaná úloha"/"Ismétlődő feladat", "More
      actions: archive, delete"/"Ďalšie akcie: archivovať, odstrániť"/"További műveletek:
      archiválás, törlés", "Open full task detail"/"Otvoriť celý detail úlohy"/"A feladat teljes
      részletei".
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** every caller (`TaskDashboardView`, `EntityTasksPanel`, `LeadsDatagrid`
  via `LinkedTaskDrawer`) opens the new sidebar without code changes; at ≥1024 px edit pane and
  activity sit side by side in a 1024 px panel; below, the two tabs; template mode and the series
  dialog match `Recurring`; the scoped QA run and the touched specs pass.
- Left over: —

**2B Repeat switch and header line on the detail page** (Sonnet, medium). Reads B1.2, B3, C2.
Artboard: detail `Main` (Detaily card, row "Opakovanie").

- [ ] `tasks/detail/TaskRepeatField.tsx`: the `TaskSwitchRow` "Nastaviť opakovanie úlohy" in the
      Detaily grid; on, `TaskRecurrenceFields` opens as a full-width block under the grid
      (default from `createDefaultRecurrence`, starting at the task's deadline).
- [ ] Saving with the switch on calls `convertTaskToRecurring` (1B) and writes both the template
      and the task: `App.tsx` passes `recurringTasks` and `setRecurringTasks` in `sharedTaskProps`
      (optional props on `TaskDetailView`; without them the row is hidden). Toast "Úloha bola
      zmenená na opakovanú sériu" as the list shows today.
- [ ] Occurrences show "Súčasť opakovanej série" with a link that opens the template in the
      sidebar's template mode (or `#tasks` recurring tab if the page has no drawer; say which).
      ClickUp tasks and archived tasks hide the row.
- [ ] Header line matches C3 (created on · creator · linked entity chip · tags), shared with the
      sidebar through `TaskPanelHeader`'s line component if 1B exported one.
- [ ] Update `tests/e2e/taskFilesAndDetailView.spec.ts`: toggle repeat, save, the task now has a
      series badge in the list.
- [ ] Translations: "Part of a recurring series"/"Súčasť opakovanej série"/"Egy ismétlődő
      sorozat része", "Edit series"/"Upraviť sériu"/"Sorozat szerkesztése" (reuse the drawer's
      strings if they exist).
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** a plain task becomes a recurring series from its detail page with the
  same result as from the sidebar (same template fields, same toast); occurrences and ClickUp
  tasks show no switch.
- Left over: —

### Phase 3: New task window and composer bar

**3A Composer** (Sonnet, high). Reads B1, B2.4, B3, C2. Artboard: `Composer`. Needs B2.4.

- [ ] `QuickTaskModal` keeps its props, keyboard flow (Enter, Shift+Enter for the next task,
      Ctrl+Enter creates, `#` tag, `@` mention), dictation, `ComposerOrigin` animation and
      create-and-next. Its body becomes: header (overline "Úloha", title "Nová úloha",
      "Diktovať", close), title field, description (optional, BlockEditor), the properties strip
      (`fields: ["priority","assignee","deadline"]`, deadline with quick picks), a "Detaily" card
      (Lead / klient, Projekt, Kategória) and switch rows (Opakovanie, Vyžaduje záver,
      Pripomenúť e-mailom, Zablokovať fázu pipeline only with a lead), footer "Ctrl + Enter
      vytvorí" · Zrušiť · Vytvoriť a ďalšia · Vytvoriť úlohu.
- [ ] Remove the "Kedy / Kto a k čomu / Možnosti" overlines and the summary chips (B2.4), the
      local `Switch`, `OptionRow`, `OptionDivider` and the hex colour classes. Split the 1,898-line
      file: new modules in `src/components/tasks/composer/` for the body sections; the modal file
      keeps state and submit.
- [ ] Repeat on: `TaskRecurrenceFields` inline under Detaily (as the sidebar), the deadline cell
      shows only the time (today's rule "Termíny určuje opakovanie" stays as the hint).
- [ ] `TaskComposerBar` (list, entity tab, tickets): same height, radius and button recipe as the
      List artboard ("Diktovať" + "Vytvoriť novú úlohu"); behaviour unchanged.
- [ ] Specs: update `headerQuickAdd.spec.ts`; new `taskComposer.spec.ts` (create with Ctrl+Enter,
      create-and-next keeps lead and assignee, repeat switch creates a template).
- [ ] Translations: "Create and next"/"Vytvoriť a ďalšia"/"Létrehozás és következő", "Ctrl + Enter
      creates"/"Ctrl + Enter vytvorí"/"Ctrl + Enter létrehozza", "Remind by e-mail"/"Pripomenúť
      e-mailom"/"Emlékeztető e-mailben" (reuse existing keys where the wording matches).
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** every entry point (header "+", list composer bar, entity tab, tickets)
  opens the new window; all existing keyboard shortcuts and dictation work; no local control
  look-alikes remain in the composer.
- Left over: —

### Phase 4: Task list rows and bulk bar

**4A List** (Sonnet, high). Reads B1, B2.1, B3, C2, C5. Artboard: `List`. Needs B2.1.

- [ ] Pure-move commit first: `renderTaskCard` and `renderBulkActionToolbar` move to
      `src/components/tasks/list/TaskListRow.tsx` and `TaskBulkBar.tsx` (props for the handlers
      they close over), no visible change.
- [ ] Row per the artboard: square `TaskSelectCheckbox` · status `chip` · priority flag · title ·
      client / project line · deadline (overdue in rose) · badges (Blokuje fázu, Opakovaná,
      comment count, WhatsApp marks, ClickUp) · assignee avatar + name; hover actions "Upraviť"
      and "Archivovať". Click on the row opens the sidebar (unchanged). Status chip changes keep
      the conclusion prompt and completedAt logic now inline in `renderTaskCard`.
- [ ] Apply the same row to the other row renderers of the file that show open tasks (the
      `isSelected` blocks near the done/archived rows); done and archived rows keep their
      columns but use the shared chip, checkbox and avatar.
- [ ] Bulk bar per the artboard: "N vybrané" (keep the Slovak/Hungarian plural rules), "Vybrať
      všetky zobrazené (N)" / "Zrušiť výber zobrazených", Stav, Priorita, Riešiteľ, Termín
      (popover: Dnes, Zajtra, +1 týždeň, Vybrať dátum…), Archivovať, Vymazať, close ×. Light
      surface per the artboard instead of today's `bg-gray-900/95` (check the artboard; if it is
      dark, keep dark). Existing bulk handlers unchanged.
- [ ] `TaskDashboardView.tsx` ends **below** its baseline; lower the baseline number.
- [ ] Specs: update `taskAttributeFilters.spec.ts` if selectors move; new `taskListRows.spec.ts`
      (select two rows, bulk set priority, bulk deadline "Zajtra", row status chip to done asks
      for a conclusion when required).
- [ ] Translations: "Set deadline"/"Nastaviť termín"/"Határidő beállítása", "+1 week"/"+1
      týždeň"/"+1 hét", "Pick a date…"/"Vybrať dátum…"/"Dátum választása…", "Blocks stage"/"Blokuje
      fázu"/"Szakaszt blokkol", "Recurring"/"Opakovaná"/"Ismétlődő".
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** Global, My and Done/Archive tabs show the new rows; selection only by the
  square checkbox; bulk bar does everything it did; file shrank.
- Left over: —

### Phase 5: Entity tab

**5A Tasks tab in project, client, lead and rented employee** (Sonnet, medium). Reads B1, B2.1,
C2. Artboard: `Entity`. Mounted by `ProjectTasksPanel`, `ClientsView`, `LeadsDatagrid`,
`agency/WorkerTasksTicketsTab` (no caller changes).

- [ ] Header "Úlohy N" with the composer bar (phase 3 look), filter "Filtrovať úlohy", sort
      segment Termín / Dátum vytvorenia, scope segment Všetky / Otvorené úlohy.
- [ ] Rows: round `TaskCompleteCheck` (replaces the square button, B2.1), title, status chip,
      deadline, priority flag, subtask toggle (kept), hover actions Upraviť / Aktivita a chat
      (opens the sidebar on the activity tab via `initialChatOpen`) / Odstrániť.
- [ ] Collapsible groups "Dokončené N" and "Archivované N" as in the artboard.
- [ ] Update `projectTasks.spec.ts`.
- [ ] Translations: "Filter tasks"/"Filtrovať úlohy"/"Feladatok szűrése", "Open tasks"/"Otvorené
      úlohy"/"Nyitott feladatok", "Date created"/"Dátum vytvorenia"/"Létrehozás dátuma".
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** the tab looks like the artboard in all four hosts, completing a task
  with a required conclusion still asks for it, ClickUp rows stay read-only.
- Left over: —

### Phase 6: Lead gate card

**6A Stage gate card** (Sonnet, medium). Reads B1, B2.2, C2. Artboard: `Gate`. Needs B2.2.

- [ ] Pure-move commit: the "Pipeline Stage Gate & Tasks Card" region of `LeadsDatagrid.tsx`
      (from the `{/* 3. Pipeline Stage Gate & Tasks Card */}` comment to the end of the card,
      including the inline form and `handleAddInlineLockingTask`) moves to
      `src/components/leads/LeadStageGateCard.tsx`. Lower the `LeadsDatagrid.tsx` baseline.
- [ ] Card title "Fázová brána a úlohy N" through `t()` (today a `systemLanguage ===` ternary
      in capitals); linked task rows = status chip, title, lock badge "Zámok", deadline "d. m.
      rrrr o hh:mm", assignee; hover Upraviť (opens `LinkedTaskDrawer`) / Odstrániť.
- [ ] "Nová úloha brány" form: title, Termín + Čas (the existing time presets), `TaskAssigneeField`
      with "(ja)" for the current user, label "Riešiteľ" (B2.2), the lock as a `TaskSwitchRow`
      "Zablokovať presun do inej fázy" with the hint "Kým nie je táto úloha dokončená.", primary
      "Pridať úlohu fázovej brány", secondary "Hlasom" (`VoiceTaskActionBar`, look only).
- [ ] New spec `leadStageGate.spec.ts`: add a locking task, the stage move is blocked, completing
      it unblocks; update `taskLeadLink.spec.ts` if it uses the old form.
- [ ] Translations: "Stage gate and tasks"/"Fázová brána a úlohy"/"Fáziskapu és feladatok", "New
      gate task"/"Nová úloha brány"/"Új kapufeladat", "Block moving to another stage"/"Zablokovať
      presun do inej fázy"/"Másik szakaszba lépés tiltása", "Until this task is done."/"Kým nie je
      táto úloha dokončená."/"Amíg ez a feladat nincs kész.", "Add stage gate task"/"Pridať úlohu
      fázovej brány"/"Kapufeladat hozzáadása", "By voice"/"Hlasom"/"Hanggal".
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** the card matches `Gate`; gate locking works exactly as before;
  `LeadsDatagrid.tsx` is smaller than before the phase.
- Left over: —

### Phase 7: WhatsApp panel and report window

**7A Chat tasks** (Sonnet, medium). Reads B1, B2.1, B2.5, C2. Artboard: `WhatsApp`.

- [ ] `ChatTasks`: segment Otvorené N / Hotové N / Všetky N, "Nahlásiť hotové úlohy" button,
      refresh; rows with round `TaskCompleteCheck`, title, description, assignee, date, the
      `${PRODUCT_NAME}` badge for tasks linked to a task in the app (read-only, tooltip
      `linkedHint`).
- [ ] `TaskUpdateComposer` (report window): title, subtitle, "Vybrať všetky" / "Zrušiť výber"
      **through `panelI18n.ts`** (B2.5; today hard-coded English in `ChatTasks.tsx`), per task a
      note and attachments, message language segment EN / SK / HU, preview, Zrušiť / Odoslať
      správu.
- [ ] Every new string in all three tables of `panelI18n.ts`.
- [ ] Update `whatsappDemo.spec.ts` (report flow in demo mode).
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** both artboard states are reproduced; no English left in the Slovak and
  Hungarian UI of the panel; linked tasks cannot be changed here.
- Left over: —

### Phase 8: Meeting suggestions and edit panel

**8A Meeting** (Sonnet, medium). Reads B1, B2.2, B2.3, C2, C6. Artboard: `Meeting`. Needs B2.2,
B2.3.

- [ ] Pure-move commit: the suggestions list and the `activeTaskForEdit` drawer of
      `MeetingRoomView.tsx` move to `src/components/meeting/MeetingTaskSuggestions.tsx` and
      `MeetingTaskEditPanel.tsx`. Lower the baseline.
- [ ] Suggestions list "Návrhy úloh N": created ones show "Vytvorené", date and assignee; open
      suggestions show the "Návrh" badge, deadline or "Bez termínu", button "Priradiť a vytvoriť".
- [ ] Edit panel on `TaskSidePanel` (no aside): overline "Návrh úlohy", subtitle "Navrhnuté zo
      stretnutia <date> · úloha ešte nie je vytvorená", strip `status`, `priority`, `assignee`
      (with "Nepriradený"), `deadline` (`dateOnly`), Popis, Detaily (Dátum začiatku), footer
      Zrušiť / Uložiť zmeny. Label "Riešiteľ" (B2.2).
- [ ] Status per C6 (B2.3): the control shows the task statuses; the stored `MeetingTask.status`
      keeps `todo | in_progress | done` through a mapping, so saved meetings, the MCP tools
      (`create_meeting_task`, `update_meeting_task`) and `createTaskFromSuggestion` keep working.
- [ ] New spec `meetingTaskSuggestions.spec.ts`: edit a suggestion, "Priradiť a vytvoriť" creates a
      task with the chosen status and assignee.
- [ ] Translations: "Task suggestions"/"Návrhy úloh"/"Feladatjavaslatok", "Suggestion"/"Návrh"/
      "Javaslat", "Assign and create"/"Priradiť a vytvoriť"/"Hozzárendelés és létrehozás",
      "Suggested from the meeting {date} · not created yet"/"Navrhnuté zo stretnutia {date} · úloha
      ešte nie je vytvorená"/"Javasolva a(z) {date} megbeszélésből · még nincs létrehozva", "No
      deadline"/"Bez termínu"/"Nincs határidő", "Unassigned"/"Nepriradený"/"Nincs hozzárendelve".
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** the artboard is reproduced; existing meetings open with their saved
  suggestions intact; `MeetingRoomView.tsx` is smaller than before.
- Left over: —

### Phase 9: Closing

**9A** (Sonnet, medium). Reads B2.6.

- [ ] B2.6 (confirmed): `taskStateLabel` Slovak labels become Nová / Prebieha /
      Blokovaná / Hotová (en and hu unchanged); update `taskLabels` tests and every spec or QA
      check that asserts "Nové" / "Blokované" / "Hotovo" as a **task status** (other uses of those
      words stay).
- [ ] Remove the dead `taskDrawerChatExpanded` user pref (type + default in `userPrefs.ts`); stored
      values are ignored harmlessly.
- [ ] Grep for leftover look-alikes listed in A4 and for `role="switch"` hand-rolled buttons in
      task views; none may remain.
- [ ] Full browser QA of the task area (`node scripts/qa/run-qa.mjs --files` with every file the
      redesign changed); every task spec green or listed as pre-existing.
- [ ] Update `docs/RECURRING-TASKS.md` where it describes the drawer and the detail page.
- [ ] `npm run check`; changelog fragment.
- **Definition of done:** no task view keeps its own copy of a shared control; QA report clean or
  every finding triaged.
- Left over: —

## A6. Findings

From the read-only inventory of 2026-12-07 (verify line numbers before relying on them):

- `TaskDetailView.tsx` imports `taskProjectOptions` from `TaskEditDrawer.tsx`; moving it to a util
  (1A) removes the page's dependency on the drawer.
- The convert-to-recurring logic exists only inline in `TaskDashboardView.tsx`
  (`onConvertToRecurring`, ~line 6102); the detail page and the composer need it too (1B).
- `TaskEditDrawer` has a hand-rolled `role="switch"` button for "Make this task repeat" and its own
  chat toggle persisted in the `taskDrawerChatExpanded` user pref; `tests/e2e/taskActivityChat.spec.ts`
  clicks `task-drawer-chat-toggle`.
- `QuickTaskModal.tsx` (1,898 lines) defines its own `Switch`, `OptionRow`, `OptionDivider` and
  uses hex colour classes (`bg-[#eef2f6]`).
- `EntityTasksPanel` completes tasks with a **square** `role="checkbox"` button; the list selects
  with a square native checkbox, so today the same shape means two things.
- The gate card in `LeadsDatagrid.tsx` (from ~line 6287) uses `rounded-2xl`, violet focus colours,
  a native checkbox for the lock, the label "Zodpovedný", and a `systemLanguage ===` ternary for
  its title instead of `t()`.
- `ChatTasks.tsx` hard-codes "Select all" and "Clear" in English (~lines 253, 261).
- `MeetingTask.status` is `todo | in_progress | done` with its own labels ("Na vykonanie",
  "Prebieha", "Dokončené"), mapped to task states in `createTaskFromSuggestion`; the edit drawer is
  a separate hand-rolled `max-w-xl` panel with the label "Priradený člen tímu".
- `TaskDashboardView.tsx`, `LeadsDatagrid.tsx` and `MeetingRoomView.tsx` are already above their
  size baselines (within the +150 tolerance), so every phase touching them must extract first.

From phase 1 (2026-12-07; scoped QA 65 passed, 5 skipped, no defects):

- **Panel API** (`tasks/panel/`): `TaskSidePanel({ header, main, footer?, aside?, initialTab?,
  activityCount?, onRequestClose, closing?, ariaLabel, escapeBlocked?, onTabChange?, testId?, t })`,
  `useTaskPanelClose(onClose)`, `TaskPanelHeader`, `TaskPanelFooter` (sits outside the form: use
  `saveType="submit"` + `saveFormId`, or `onSave`). The "Dokončiť" conclusion logic is the
  caller's, through `onSecondary`.
- **Deviations from C3, kept on purpose:** the aside is 464 px wide (the artboard), not ~400 px;
  below `lg` the hidden pane stays mounted (CSS only), so a half-written comment survives a tab
  switch; Escape is left to an open menu, dropdown or `AnchoredPopover` (marked
  `data-anchored-popover`).
- `TaskDetailMoreMenu` gained an optional `children` slot and exports `TASK_MORE_MENU_ITEM`
  (needed for the series-delete item; the file had no owner in A3).
- `CustomSelect` has no `aria-label` prop, so the status chip's name "Task status: X" comes
  from a visually hidden label.
- The list's select checkbox name changes from "Select X" to "Select: X" when 4A mounts
  `TaskSelectCheckbox`; specs matching the old name must follow.
- The scoped QA run needs 1,536 MB of free RAM and skips itself otherwise; `QA_WAIT_MIN=20`
  queues it. Do not start editing agents while it waits.

---

# Part B. Decisions

## B1. Owner decisions (final, 2026-12-07)

1. **Sidebar layout.** Activity & chat sits next to the edit pane, always on; the panel is 1024 px
   wide in total. Below 1024 px of screen width it falls back to two tabs, "Detaily" and
   "Aktivita a chat". There is no manual hide button.
2. **Repeat on the detail page.** The switch "Nastaviť opakovanie úlohy" goes on the detail page
   too (Detaily card), not only in the sidebar.
3. **Slovak status labels in the designs are feminine:** Nová, Prebieha, Blokovaná, Hotová. The
   app's labels change to match (B2.6, confirmed).
4. **Explicit save stays** ("Uložiť zmeny"). Archive and delete live in the "…" menu. Tags and
   "created on" live in the header line.

## B2. Design choices, confirmed by the owner (final, 2026-12-07)

The designer chose these in the canvases; the owner confirmed **all six** on 2026-12-07. They are
as final as B1. Each phase that builds one names it.

| # | Choice in the canvases | Today in the code | Decision and why | Needed by |
|---|---|---|---|---|
| 2.1 | A **square checkbox always selects** a row, a **round check always completes** a task. | List: square = select. Entity tab: square = complete. WhatsApp: round = complete. | **Confirmed.** One shape, one meaning; it removes today's contradiction between the list and the entity tab. | 1A (builds both anyway), 4A, 5A, 7A |
| 2.2 | The assignee is called **"Riešiteľ"** everywhere. | Gate form "Zodpovedný", meeting panel "Priradený člen tímu"; `t("Assignee", …)` also appears as "Poverená osoba", "Priradené" and "Priradený riešiteľ"; seven places say "Riešiteľ". | **Confirmed.** Same field, same name; en "Assignee" and hu "Felelős" as the app already uses everywhere. The task views adopt it; other modules' variants are a follow-up, not this plan. | 2A, 6A, 8A |
| 2.3 | Meeting suggestions use the **task statuses** (Nová, Prebieha, …) instead of their own three. | "Na vykonanie / Prebieha / Dokončené" stored as `todo / in_progress / done`. | **Confirmed, with a mapping** (C6): the UI shows task statuses, the stored value and the MCP contract stay, so no data migration. | 8A |
| 2.4 | The new task window uses the **properties strip + "Detaily"** instead of the "Kedy / Kto a k čomu / Možnosti" headings. | Three overlined sections with summary chips. | **Confirmed.** The window then reads like the sidebar and the detail page, which is the goal of the redesign. | 3A |
| 2.5 | "Select all" / "Clear" in the WhatsApp report window are translated. | Hard-coded English. | **Confirmed** (it is a bug fix more than a choice). | 7A |
| 2.6 | Rename the app's Slovak status labels to Nová / Blokovaná / Hotová (Prebieha stays). | `taskStateLabel`: Nové / Prebieha / Blokované / Hotovo. | **Confirmed**, so the app matches the approved designs; it is one function plus tests and specs (9A). Custom states from Settings are not affected. | 9A (every earlier phase just calls `taskStateLabel`) |

## B3. Technical decisions (final)

1. **No new look-alikes.** Shared controls live in `src/components/tasks/controls/` and
   `src/components/tasks/panel/`; `src/components/tasks/detail/` keeps the detail-only pieces.
   The detail page is refactored onto them in phase 1 with no visible change.
2. **Props stay backward compatible** for `TaskEditDrawer`, `LinkedTaskDrawer`, `EntityTasksPanel`,
   `QuickTaskModal`, so callers are not touched outside their owning package.
3. **Viewport breakpoint for overlays.** The sidebar and composer are portalled outside the
   workspace container; their two-pane / tabs switch is the viewport `lg:` (1024 px). Content
   inside `<main>` keeps `ws-*` variants.
4. **No schema change, no sync change, no API change.** The redesign is frontend only. MCP tools
   keep their contracts.
5. **Recurring conversion has one implementation** (`convertTaskToRecurring` in
   `src/utils/recurringTasks.ts`), used by the list's sidebar, the detail page and the composer.

---

# Part C. Specification

## C1. Canvases and what each artboard replaces

**"Task edit sidebar"** — https://claude.ai/artifact/35TE6s1xhA4VdMj6qHAUYf

| Artboard | Shows | Replaces | Phase |
|---|---|---|---|
| `Main` | Sidebar over the task list: header (overline, title, created line, lead chip, tag), tabs only on narrow screens, properties strip, Popis, Vyžaduje záver, Detaily (incl. Opakovanie switch, Pipeline), Evidencia času, Pripomenúť mi, footer Dokončiť / Uložiť zmeny; activity & chat pane beside it (filters Všetko / Komentáre / História / Súbory, followers "Sledujem 3", composer) | `TaskEditDrawer.tsx` (via `LinkedTaskDrawer.tsx`) | 1B, 2A |
| `Activity` | The same panel below 1024 px: one pane, tabs "Detaily" / "Aktivita a chat 4" | `mobileTab` state of `TaskEditDrawer.tsx` | 1B, 2A |
| `Composer` | Floating "Nová úloha" window: title, optional description, priority / Riešiteľ / Termín with quick picks, Detaily (Lead / klient, Projekt, Kategória), switches (Opakovanie, Vyžaduje záver, Pripomenúť e-mailom, Zablokovať fázu pipeline), footer Ctrl+Enter · Zrušiť · Vytvoriť a ďalšia · Vytvoriť úlohu | `QuickTaskModal.tsx`; launcher `TaskComposerBar.tsx`, `header/HeaderQuickAdd.tsx` | 3A |
| `List` | Task tabs, filters, composer bar, rows (select checkbox, status chip, priority, title, client, deadline, badges, comments, assignee, hover archive / edit), bulk bar (Stav, Priorita, Riešiteľ, Termín popover, Archivovať, Vymazať) | `TaskDashboardView.tsx` `renderTaskCard`, `renderBulkActionToolbar` | 4A |
| `Entity` | Tasks tab of a project / client / lead: header with composer bar, filter, sort, scope, rows with round complete check, groups Dokončené / Archivované | `EntityTasksPanel.tsx` | 5A |
| `Gate` | Lead detail "Fázová brána a úlohy": linked rows with lock badge, "Nová úloha brány" form with lock switch, voice button | Gate card region of `LeadsDatagrid.tsx`, `VoiceTaskActionBar.tsx` | 6A |
| `Recurring` | Template mode of the sidebar with the full recurrence settings and preview; the "Odstrániť opakovanú úlohu" dialog | `TaskEditDrawer.tsx` (`isTemplate`), `TaskRecurrenceFields.tsx`, `RecurringOccurrenceDeleteDialog.tsx` | 2A |
| `WhatsApp` | Chat task panel (Otvorené / Hotové / Všetky, round checks, linked badge) and the "Nahlásiť hotové úlohy" window | `whatsapp/chats/panel/ChatTasks.tsx`, `TaskUpdateComposer.tsx`, `panelI18n.ts` | 7A |
| `Meeting` | "Návrhy úloh" list and the suggestion edit panel | `MeetingRoomView.tsx` (suggestions, `activeTaskForEdit` drawer, `MeetingTask`) | 8A |

**"Task detail redesign"** — https://claude.ai/artifact/3AsHWX5imBtqdYzybaad3y

| Artboard | Shows | Replaces | Phase |
|---|---|---|---|
| `Main` | The detail page as built, plus the Opakovanie row "Nastaviť opakovanie úlohy" in Detaily | `TaskDetailView.tsx` (only the repeat row and header line are new) | 2B |
| `Conclusion` | Completing a task with a conclusion (already built) | `TaskConclusionDialog.tsx` — reference only | — |
| `Followers` | Followers menu (already built) | `tasks/TaskFollowersMenu.tsx` — reference only | — |

## C2. Shared pieces (contracts)

| Piece | File | Used by |
|---|---|---|
| Status control (`field`, `chip`) | `tasks/controls/TaskStatusSelect.tsx` | strip (detail, sidebar, meeting), list, entity, gate, bulk bar |
| Priority segment + read-only flag | `tasks/controls/TaskPrioritySegment.tsx` | strip, composer, template mode, list, entity, bulk bar |
| Assignee field + `UserAvatar` | `tasks/controls/TaskAssigneeField.tsx` | strip, composer, gate form, meeting panel, bulk bar, list rows (avatar) |
| Deadline field (quick picks, date-only) | `tasks/detail/TaskDeadlineField.tsx` (existing) | strip, composer, gate form, meeting panel |
| Switch row | `tasks/controls/TaskSwitchRow.tsx` on `ui/Switch.tsx` | conclusion, pipeline lock, repeat, e-mail reminder, gate lock |
| Select checkbox / complete check | `tasks/controls/TaskSelectCheckbox.tsx`, `TaskCompleteCheck.tsx` | list, entity, WhatsApp |
| Properties strip | `tasks/detail/TaskPropertiesStrip.tsx` (`fields`, `density`) | detail, sidebar, template mode, composer, meeting panel |
| Side panel shell | `tasks/panel/TaskSidePanel.tsx` | sidebar, template mode, meeting panel |
| Panel header + header line | `tasks/panel/TaskPanelHeader.tsx` | sidebar, template mode, meeting panel, detail header line |
| Panel footer | `tasks/panel/TaskPanelFooter.tsx` | sidebar, template mode, meeting panel |
| "…" menu | `tasks/detail/TaskDetailMoreMenu.tsx` (existing) | detail, sidebar |
| Activity & chat | `tasks/TaskActivityPanel.tsx` (existing) | detail, sidebar |
| Time card | `tasks/detail/TaskTimeCard.tsx` (existing) | detail, sidebar |
| Recurring conversion | `utils/recurringTasks.ts` `convertTaskToRecurring` | sidebar, detail, composer |

Layout primitives from `src/components/layout/` (`Surface`, `Tabs`, `Toolbar`, `EmptyState`) are
used where they fit inside `<main>` (entity tab, list tabs); the overlays use the panel pieces
above. Dropdowns are `ui/CustomSelect`, lead pickers `ui/ClientSelect`, destructive actions
`ui/HoldToConfirm`.

## C3. The side panel

- Width: with the aside, `w-full lg:w-[1024px]` (capped at the viewport); edit pane `flex-1
  min-w-0`, aside a fixed column (~400 px, the artboard's proportion) with a left border. Without
  the aside, `max-w-xl`.
- Height: full viewport; edit pane scrolls, footer sticky; aside's stream scrolls with its composer
  pinned (as on the detail page).
- Below `lg`: tabs under the header, "Detaily" and "Aktivita a chat <unread or comment count>";
  only the active pane renders.
- Header line: `Vytvorené <date> o <time> · <creator>` · linked entity chip (lead / client /
  project, entity accent, label LEAD / KLIENT / PROJEKT) · tags (`#tag`, removable when editable).
- Header actions, in this order: copy link, open full detail (`#tasks/<id>`), "…", close.
- Escape / backdrop with unsaved changes follow the drawer's current behaviour (keep it; do not
  invent a new confirm).

## C4. Template mode

Same shell without the aside. Overline "Opakovaná úloha"; strip: priority, assignee, read-only
repeat summary; card "Nastavenie opakovania" (all `TaskRecurrenceFields`); Popis; Vyžaduje záver;
Detaily (Kategória, Projekt, Lead / klient, Podporný tiket, Odhad); footer "Uložiť zmeny". Saving
calls `onSaveTemplate` as today. Deleting an occurrence anywhere opens the series dialog (two
choices + Zrušiť).

## C5. List row anatomy (left to right)

Select checkbox · status chip · priority flag · title (+ client / project line under it on narrow
widths) · deadline · badges · comment count · assignee. Hover / focus reveals "Upraviť" and
"Archivovať" at the right edge. A rose bar on the right edge marks a locking task (kept from
today). Selected rows use `bg-entity-subtle/70`.

## C6. Meeting status mapping

| Stored `MeetingTask.status` | Shown as | Created task state |
|---|---|---|
| `todo` | first state of `taskStates` (Nová) | first state |
| `in_progress` | the "in progress" state if configured, else first | same rule as `createTaskFromSuggestion` today |
| `done` | `doneTaskState(taskStates)` (Hotová) | done state |

The control offers only these three mapped states, labelled with `taskStateLabel()`. Custom
states from Settings are not offered for suggestions in this version.

## C7. Not in scope / still to inventory

- **Weekly plan cards** (`WeeklyPlanView.tsx`, 1,587 lines): not in the canvases and not
  inventoried. Decide after phase 4 whether its task cards reuse `TaskListRow` or the chip,
  checkbox and avatar only.
- **Time-tracking task picker** (`timeTracking/`): not in the canvases and not inventoried; it
  picks a task, it does not edit one. Check after phase 1 whether it should show the status chip.
- Tickets view's task list and any other place that mounts `QuickTaskModal` (`TicketsView.tsx`)
  get the new window automatically in phase 3; their own lists are out of scope.
- No change to task data, permissions, notifications, MCP tools or the backend.
