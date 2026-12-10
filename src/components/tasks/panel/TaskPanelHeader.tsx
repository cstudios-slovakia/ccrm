import React, { useEffect, useRef, useState } from "react";
import { Check, CheckSquare, Hash, Lightbulb, Link2, Maximize2, Repeat, X } from "lucide-react";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { entityAccentStyle } from "../../../utils/entityAccent";
import { formatDateLocalized } from "../../../utils/localTime";
import { TaskDetailMoreMenu } from "../detail/TaskDetailMoreMenu";
import { parseCreatedStamp, type TaskPanelEntityKind } from "./taskSidePanelState";

/** What the overline says: a task, a recurring-task template, or a meeting's task suggestion. */
export type TaskPanelKind = "task" | "recurring" | "suggestion";

/** The archive / unarchive / delete rows of the "…" menu (the same menu as the detail page). */
export interface TaskPanelMenu {
  archived: boolean;
  canArchive: boolean;
  canDelete: boolean;
  onArchive: () => void;
  onUnarchive: () => void;
  onDelete: () => void;
}

export interface TaskPanelLinkedEntity {
  kind: TaskPanelEntityKind;
  name: string;
  /** Hash route of the record (`recordHref(lead)`). */
  href: string;
}

export interface TaskPanelHeaderProps {
  kind?: TaskPanelKind;
  /** Replaces the overline text for a view that needs its own ("Edit recurring task"). */
  overline?: React.ReactNode;
  title: string;
  /** Id of the heading, for `aria-labelledby`. */
  titleId?: string;
  /** Replaces the heading with an editable title field (the sidebar edits the title in place, like the detail page). */
  titleSlot?: React.ReactNode;
  /** Header line: "Created <date> at <time> · <creator>". Omitted entirely when `createdAt` is no date. */
  createdAt?: string | null;
  createdBy?: string | null;
  /** The records the task is linked to (lead / client, project): one chip each. */
  linkedEntity?: TaskPanelLinkedEntity | TaskPanelLinkedEntity[];
  /** Tags as `#tag` chips; the × shows only when `onRemoveTag` is given (the viewer may edit). */
  tags?: string[];
  onRemoveTag?: (tag: string) => void;
  /** Makes the `#tag` label a button (the list filters by that tag); the caller closes the panel. */
  onTagClick?: (tag: string) => void;
  /** Extra badges at the end of the header line (archived, ClickUp, WhatsApp marks). */
  meta?: React.ReactNode;
  /** `task-<id>` (no `#`): shows "Copy link", which copies the full URL to that hash. */
  taskHash?: string;
  /** Shows "Open full detail". The caller saves pending edits, navigates and closes. */
  onOpenFull?: () => void;
  /** Archive / unarchive / delete of the "…" menu. Without it (and without `menuChildren`) there is no "…". */
  menu?: TaskPanelMenu;
  /** Extra rows of the "…" menu, after Delete (build them with `TASK_MORE_MENU_ITEM`). A function gets `close`, which shuts the menu. */
  menuChildren?: React.ReactNode | ((close: () => void) => React.ReactNode);
  onClose: () => void;
  /** Title of the task, for the hold-to-confirm text of the menu. Defaults to `title`. */
  menuWhat?: string;
  /** Keep a test id of the old drawer on the control that does the same job. */
  testIds?: Partial<{ copyLink: string; openFull: string; close: string }>;
  lang: Language;
  t: Translate;
}

const ICON_BUTTON =
  "grid size-9 shrink-0 place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-800 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

const ENTITY_ACCENT: Record<TaskPanelEntityKind, string> = { lead: "leads", client: "clients", project: "projects" };

/**
 * The header of a task side panel: overline, title, the header line (created on, creator, linked
 * entity, tags) and the actions: copy link, open full detail, "…", close.
 */
export function TaskPanelHeader({
  kind = "task",
  overline,
  title,
  titleId,
  titleSlot,
  createdAt,
  createdBy,
  linkedEntity,
  tags = [],
  onRemoveTag,
  onTagClick,
  meta,
  taskHash,
  onOpenFull,
  menu,
  menuChildren,
  menuWhat,
  onClose,
  testIds,
  lang,
  t,
}: TaskPanelHeaderProps) {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  const copyLink = async () => {
    if (!taskHash) return;
    const hash = `#${taskHash}`;
    const url = typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}${hash}` : hash;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // no clipboard access: nothing to confirm
    }
  };

  const overlineText =
    overline ??
    (kind === "recurring"
      ? t("Recurring task", "Opakovaná úloha", "Ismétlődő feladat")
      : kind === "suggestion"
        ? t("Task suggestion", "Návrh úlohy", "Feladatjavaslat")
        : t("Task", "Úloha", "Feladat"));
  const OverlineIcon = kind === "recurring" ? Repeat : kind === "suggestion" ? Lightbulb : CheckSquare;

  const linkedEntities = linkedEntity ? (Array.isArray(linkedEntity) ? linkedEntity : [linkedEntity]) : [];
  const created = parseCreatedStamp(createdAt);
  const createdText = created
    ? `${t("Created", "Vytvorené", "Létrehozva")} ${formatDateLocalized(created.date, lang)}${
        created.time ? ` ${lang === "hu" ? "" : `${t("at", "o", "")} `}${created.time}` : ""
      }${createdBy ? ` · ${createdBy}` : ""}`
    : createdBy
      ? `${t("Created by", "Vytvoril", "Létrehozta")} ${createdBy}`
      : "";

  const entityLabel = (k: TaskPanelEntityKind) =>
    k === "client"
      ? t("Client", "Klient", "Ügyfél")
      : k === "project"
        ? t("Project", "Projekt", "Projekt")
        : "Lead";

  const copyLabel = copied ? t("Copied link", "Odkaz skopírovaný", "Link másolva") : t("Copy link", "Kopírovať odkaz", "Link másolása");
  const showMore = Boolean(menu) || Boolean(menuChildren);
  const hasLine = Boolean(createdText) || linkedEntities.length > 0 || tags.length > 0 || Boolean(meta);

  return (
    <header className="flex flex-col gap-2.5 px-5 pb-3.5 pt-4" data-testid="task-panel-header">
      <div className="flex items-center gap-2">
        <span className="type-overline inline-flex items-center gap-1.5 rounded-md border border-entity-border bg-entity-subtle px-2 py-0.5 text-entity-text">
          <OverlineIcon className="size-3" aria-hidden="true" />
          {overlineText}
        </span>
        <span className="flex-1" />
        {taskHash && (
          <button
            type="button"
            data-testid={testIds?.copyLink ?? "task-drawer-copy-link-btn"}
            onClick={() => void copyLink()}
            aria-label={copyLabel}
            title={copyLabel}
            className={ICON_BUTTON}
          >
            {copied ? <Check className="size-4 text-emerald-600" /> : <Link2 className="size-4" />}
          </button>
        )}
        {onOpenFull && (
          <button
            type="button"
            data-testid={testIds?.openFull ?? "task-drawer-open-page-btn"}
            onClick={onOpenFull}
            aria-label={t("Open full task detail", "Otvoriť celý detail úlohy", "Teljes feladatoldal megnyitása")}
            title={t("Open full task detail", "Otvoriť celý detail úlohy", "Teljes feladatoldal megnyitása")}
            className={ICON_BUTTON}
          >
            <Maximize2 className="size-4" />
          </button>
        )}
        {showMore && (
          <TaskDetailMoreMenu
            title={menuWhat ?? title}
            archived={menu?.archived ?? false}
            canArchive={menu?.canArchive ?? false}
            canDelete={menu?.canDelete ?? false}
            onArchive={menu?.onArchive ?? (() => undefined)}
            onUnarchive={menu?.onUnarchive ?? (() => undefined)}
            onDelete={menu?.onDelete ?? (() => undefined)}
            lang={lang}
            t={t}
          >
            {menuChildren}
          </TaskDetailMoreMenu>
        )}
        <button
          type="button"
          data-testid={testIds?.close ?? "task-panel-close-btn"}
          onClick={onClose}
          aria-label={t("Close panel", "Zavrieť panel", "Panel bezárása")}
          title={t("Close panel", "Zavrieť panel", "Panel bezárása")}
          className={ICON_BUTTON}
        >
          <X className="size-4" />
        </button>
      </div>

      {titleSlot ?? (
        <h2 id={titleId} className="type-page-title wrap-anywhere text-gray-900">
          {title || t("Untitled task", "Úloha bez názvu", "Névtelen feladat")}
        </h2>
      )}

      {hasLine && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 type-meta text-gray-500" data-testid="task-panel-header-line">
          {createdText && <span data-testid="task-created-on">{createdText}</span>}
          {linkedEntities.map((entity, i) => (
            <React.Fragment key={`${entity.kind}-${entity.href}`}>
              {(createdText || i > 0) && <span aria-hidden="true">·</span>}
              <a
                href={entity.href}
                style={entityAccentStyle(ENTITY_ACCENT[entity.kind])}
                data-testid={entity.kind === "project" ? "task-panel-linked-project" : "task-panel-linked-entity"}
                className="inline-flex items-center gap-1.5 font-semibold text-entity-text hover:underline"
              >
                {entity.name}
                <span className="rounded-full border border-entity-border bg-entity-subtle px-1.5 text-micro font-semibold uppercase tracking-wider">
                  {entityLabel(entity.kind)}
                </span>
              </a>
            </React.Fragment>
          ))}
          {meta}
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-1.5 type-overline text-entity-text"
            >
              {onTagClick ? (
                <button
                  type="button"
                  onClick={() => onTagClick(tag)}
                  title={t("Filter by this tag", "Filtrovať podľa tohto tagu", "Szűrés erre a címkére")}
                  className="inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
                >
                  <Hash className="size-2.5 opacity-70" />
                  <span>{tag}</span>
                </button>
              ) : (
                <>
                  <Hash className="size-2.5 opacity-70" />
                  <span>{tag}</span>
                </>
              )}
              {onRemoveTag && (
                <button
                  type="button"
                  aria-label={t(`Remove tag ${tag}`, `Odstrániť tag ${tag}`, `${tag} címke eltávolítása`)}
                  onClick={() => onRemoveTag(tag)}
                  className="ml-0.5 cursor-pointer hover:text-rose-600"
                >
                  <X className="size-2.5" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </header>
  );
}
