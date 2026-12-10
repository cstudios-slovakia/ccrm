import { useRef, useState, type ReactNode } from "react";
import { Archive, MoreHorizontal, RotateCcw, Trash2 } from "lucide-react";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { AnchoredPopover } from "./AnchoredPopover";

const item =
  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-ui font-medium transition-colors cursor-pointer";

/** The look of one row of the menu, for the extra rows a caller passes as `children`. */
export const TASK_MORE_MENU_ITEM = item;

/**
 * The task detail's "…" button: Archive (or Unarchive) and Delete, kept out of the header so the
 * destructive actions are one step away. Archive and Delete still ask for a hold and offer Undo.
 * `children` adds rows after them (the side panel's "delete the whole series"); they close the menu
 * themselves if they need to. Renders nothing when the viewer may do neither and there are no extra rows.
 */
export function TaskDetailMoreMenu({
  title,
  archived,
  canArchive,
  canDelete,
  onArchive,
  onUnarchive,
  onDelete,
  lang,
  t,
  children,
}: {
  title: string;
  archived: boolean;
  canArchive: boolean;
  canDelete: boolean;
  onArchive: () => void;
  onUnarchive: () => void;
  onDelete: () => void;
  lang: Language;
  t: Translate;
  /** Extra rows; a function gets `close`, so a row that opens a dialog can shut the menu first. */
  children?: ReactNode | ((close: () => void) => ReactNode);
}) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!canArchive && !canDelete && !children) return null;
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        data-testid="task-detail-more-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("More actions: archive, delete", "Ďalšie akcie: archivovať, odstrániť", "További műveletek: archiválás, törlés")}
        title={t("More actions: archive, delete", "Ďalšie akcie: archivovať, odstrániť", "További műveletek: archiválás, törlés")}
        onClick={() => setOpen((v) => !v)}
        className={`grid size-9 shrink-0 place-items-center rounded-md border bg-white text-gray-500 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-800 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
          open ? "border-entity-solid ring-2 ring-entity-ring" : "border-gray-200"
        }`}
      >
        <MoreHorizontal className="size-4" />
      </button>
      <AnchoredPopover
        anchorRef={anchorRef}
        open={open}
        onClose={() => setOpen(false)}
        role="menu"
        aria-label={t("More actions", "Ďalšie akcie", "További műveletek")}
        data-testid="task-detail-more-menu"
        className="w-56 p-1"
      >
        {canArchive &&
          (archived ? (
            <button type="button" role="menuitem" data-testid="task-detail-unarchive" onClick={run(onUnarchive)} className={`${item} text-gray-700 hover:bg-gray-50`}>
              <RotateCcw className="size-4 shrink-0 text-gray-400" />
              {t("Unarchive", "Obnoviť z archívu", "Visszaállítás")}
            </button>
          ) : (
            <HoldToConfirmButton
              role="menuitem"
              tone="archive"
              lang={lang}
              what={title}
              data-testid="task-detail-archive"
              onConfirm={run(onArchive)}
              icon={<Archive className="size-4 text-gray-400" />}
              className={`${item} text-gray-700 hover:bg-gray-50`}
            >
              {t("Archive", "Archivovať", "Archiválás")}
            </HoldToConfirmButton>
          ))}
        {canDelete && (
          <HoldToConfirmButton
            role="menuitem"
            tone="danger"
            lang={lang}
            what={title}
            data-testid="task-detail-delete"
            onConfirm={run(onDelete)}
            icon={<Trash2 className="size-4" />}
            className={`${item} text-rose-600 hover:bg-rose-50`}
          >
            {t("Delete", "Odstrániť", "Törlés")}
          </HoldToConfirmButton>
        )}
        {typeof children === "function" ? children(() => setOpen(false)) : children}
      </AnchoredPopover>
    </>
  );
}
