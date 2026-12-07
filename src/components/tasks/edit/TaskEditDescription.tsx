import React, { useState } from "react";
import type { Task } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { BlockEditor } from "../../BlockEditor";
import { parseNotesToBlocks, serializeTaskDescription } from "../../../utils/blockNotes";
import type { useTaskEditFiles } from "./useTaskEditFiles";
import { PanelSection } from "./TaskEditParts";

/**
 * The "Popis" block of the sidebar: the block editor with its Attach / Copy .md / Export .md / fullscreen
 * buttons in the heading row (as on the detail page), a hint, and, as `children`, whatever follows inside
 * the block ("Vyžaduje záver" and the conclusion field).
 */
export function TaskEditDescription({
  draft,
  update,
  canEdit,
  canUpload,
  descVersion,
  files,
  systemLanguage,
  t,
  children,
}: {
  draft: Task;
  update: (patch: Partial<Task>) => void;
  canEdit: boolean;
  /** The editor accepts files (a stored task the viewer may edit). */
  canUpload: boolean;
  /** Bumped to re-seed the editor after the description changed from outside (a removed tag, the fullscreen editor). */
  descVersion: number;
  files: ReturnType<typeof useTaskEditFiles>;
  systemLanguage: Language;
  t: Translate;
  children?: React.ReactNode;
}) {
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  return (
    <PanelSection>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 className="type-card-title text-gray-900">{t("Description", "Popis", "Leírás")}</h2>
        <div ref={setToolbar} className="-mr-2 flex flex-wrap" />
      </div>
      <div className="min-h-40 rounded-md transition-colors focus-within:ring-2 focus-within:ring-entity-ring sm:pl-10">
        <BlockEditor
          key={`${draft.id || "task"}-${descVersion}`}
          fillHeight
          readOnly={!canEdit}
          initialBlocks={parseNotesToBlocks(draft.description)}
          onChange={(blocks) => update({ description: serializeTaskDescription(blocks) })}
          systemLanguage={systemLanguage}
          exportTitle={draft.title}
          onUploadFile={canUpload ? files.uploadFile : undefined}
          onPreviewFile={files.setPreviewFile}
          insertFileSignal={!files.fullscreenDescOpen ? files.insertFileSignal : null}
          onInsertFileHandled={files.insertFileHandled}
          toolbarTarget={toolbar}
          onOpenFullscreen={() => {
            files.setInsertFileSignal(null);
            files.setFullscreenDescOpen(true);
          }}
          placeholder={t(
            "Write task description... (type '/' for blocks, headings, checklists)",
            "Napíšte popis úlohy... (napíšte '/' pre bloky, nadpisy, zoznam úloh)",
            "Írja be a feladat leírását... (írjon '/' jelet a blokkokhoz, címsorokhoz)",
          )}
        />
      </div>
      {canEdit && (
        <p className="m-0 type-meta text-gray-500">
          {t(
            "Type '/' for blocks & /file · drag-drop or paste files",
            "Napíšte „/“ pre bloky a /file · presuňte alebo vložte súbory",
            "Írjon '/' jelet a blokkokhoz és /file-hoz · húzzon be vagy illesszen be fájlokat",
          )}
        </p>
      )}
      {children}
    </PanelSection>
  );
}
