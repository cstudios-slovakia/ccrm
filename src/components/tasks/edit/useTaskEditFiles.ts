import { useCallback, useState } from "react";
import type { TaskFile } from "../../../types";
import type { Translate } from "../../../utils/taskLabels";
import { uploadTaskFile } from "../../../utils/taskFilesApi";

/**
 * The file side of the task sidebar's description: uploads from the editor, "insert into description"
 * from the Files tab, the fullscreen editor and the file preview. Everything that has to reach the editor,
 * the fullscreen modal and the activity panel together lives here.
 *
 * `onMetaChange` is told the new file count after an upload so the board's badge follows.
 */
export function useTaskEditFiles({
  taskId,
  canUpload,
  onMetaChange,
  t,
}: {
  taskId: string;
  /** The viewer may edit a stored task (not a series template, not read-only). */
  canUpload: boolean;
  onMetaChange: (taskId: string, patch: { fileCount: number }) => void;
  t: Translate;
}) {
  const [filesRefreshKey, setFilesRefreshKey] = useState(0);
  const [insertFileSignal, setInsertFileSignal] = useState<{ nonce: number; file: TaskFile } | null>(null);
  const [fullscreenDescOpen, setFullscreenDescOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<TaskFile | null>(null);

  const uploadFile = useCallback(
    async (file: File): Promise<TaskFile | null> => {
      if (!taskId || !canUpload) return null;
      try {
        const res = await uploadTaskFile(taskId, file);
        setFilesRefreshKey((k) => k + 1);
        onMetaChange(taskId, { fileCount: res.fileCount });
        return res.file;
      } catch (err) {
        (window as any).showToast?.(
          err instanceof Error ? err.message : t("File upload failed.", "Nahrávanie súboru zlyhalo.", "Fájlfeltöltés sikertelen."),
          "error",
        );
        return null;
      }
    },
    [taskId, canUpload, onMetaChange],
  );
  const insertFileIntoDescription = useCallback((file: TaskFile) => {
    setInsertFileSignal({ nonce: Date.now() + Math.random(), file });
  }, []);
  const insertFileHandled = useCallback((nonce: number) => {
    setInsertFileSignal((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  return {
    filesRefreshKey,
    insertFileSignal,
    setInsertFileSignal,
    fullscreenDescOpen,
    setFullscreenDescOpen,
    previewFile,
    setPreviewFile,
    uploadFile,
    insertFileIntoDescription,
    insertFileHandled,
  };
}
