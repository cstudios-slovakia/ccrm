import { formatDueDate } from "../../lib/dueDate.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  FileText,
  Image,
  Loader2,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { TaskSelectCheckbox } from "../../../tasks/controls/TaskSelectCheckbox.tsx";
import type { Translate } from "../../../../utils/taskLabels.ts";
import type {
  SummaryLanguage,
  TaskDto,
  TaskUpdateItem,
  TaskUpdateResponse,
} from "../../api/contract.ts";
import { type WaaiClient, WaaiApiError } from "../../api/waaiClient.ts";
import { getPanelI18n } from "./panelI18n.ts";
import {
  MAX_FILE_BYTES,
  MAX_NOTE_CHARS,
  MAX_UPDATE_FILES,
  buildTaskUpdateText,
  newRequestId,
} from "./taskUpdateMessage.ts";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  client: WaaiClient;
  conversationId: string;
  completedTasks: TaskDto[];
  language?: string;
  senderName?: string;
  onSuccess?: (res: TaskUpdateResponse) => void;
}

interface AttachedFile {
  id: string;
  taskId: string;
  file: File;
}

/** The shared square checkbox colours itself from the entity accent; the module keeps WhatsApp's own green. */
const WA_ACCENT = {
  "--entity-accent-solid": "#15803d",
  "--entity-accent-ring": "rgba(21, 128, 61, 0.25)",
};

export const TaskUpdateComposer = ({
  isOpen,
  onClose,
  client,
  conversationId,
  completedTasks,
  language = "en",
  senderName = "User",
  onSuccess,
}: Props) => {
  const t = getPanelI18n(language).taskUpdate;
  const tr: Translate = (en, sk, hu) => {
    const code = language.slice(0, 2);
    return code === "sk" ? sk : code === "hu" ? hu : en;
  };

  // Selected task IDs to report
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    new Set(completedTasks.map((t) => t.id)),
  );

  // The window is mounted before the tasks load, so the first selection above is empty. Each time it
  // opens, done tasks it has not seen yet start selected; the choice made for the others is kept.
  const seenIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isOpen) return;
    const fresh = completedTasks.filter((x) => !seenIds.current.has(x.id)).map((x) => x.id);
    completedTasks.forEach((x) => seenIds.current.add(x.id));
    if (fresh.length > 0) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        fresh.forEach((id) => next.add(id));
        return next;
      });
    }
    // Only on opening: ticking tasks while the window is open must not reset the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Notes per task id
  const [notes, setNotes] = useState<Record<string, string>>({});

  // Attached files per task
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);

  // Language for the WhatsApp message
  const [msgLang, setMsgLang] = useState<SummaryLanguage>(
    language.slice(0, 2) === "sk" ? "sk" : language.slice(0, 2) === "hu" ? "hu" : "en",
  );

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [targetTaskIdForUpload, setTargetTaskIdForUpload] = useState<string | null>(null);

  const toggleTask = (taskId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const setTaskNote = (taskId: string, text: string) => {
    if (text.length > MAX_NOTE_CHARS) return;
    setNotes((prev) => ({ ...prev, [taskId]: text }));
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || !targetTaskIdForUpload) return;

    if (attachments.length + files.length > MAX_UPDATE_FILES) {
      setError(t.tooManyFiles);
      return;
    }

    const newFiles: AttachedFile[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      if (file.size > MAX_FILE_BYTES) {
        setError(t.fileTooLarge);
        return;
      }
      newFiles.push({
        id: `${file.name}-${Date.now()}-${Math.random()}`,
        taskId: targetTaskIdForUpload,
        file,
      });
    }

    setError(null);
    setAttachments((prev) => [...prev, ...newFiles]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeAttachment = (fileId: string) => {
    setAttachments((prev) => prev.filter((f) => f.id !== fileId));
  };

  const selectedTasks = useMemo(
    () => completedTasks.filter((task) => selectedIds.has(task.id)),
    [completedTasks, selectedIds],
  );

  // A deselected task's chip is hidden, so its files are neither shown nor sent.
  const sentAttachments = useMemo(
    () => attachments.filter((a) => selectedIds.has(a.taskId)),
    [attachments, selectedIds],
  );

  // Generate real-time preview of the message
  const previewText = useMemo(() => {
    const items = selectedTasks.map((task) => {
      const taskFiles = sentAttachments.filter((a) => a.taskId === task.id);
      const attachmentNumbers = taskFiles.map(
        (f) => sentAttachments.findIndex((a) => a.id === f.id) + 1,
      );
      return {
        title: task.title,
        notes: notes[task.id] ?? null,
        attachmentNumbers,
      };
    });

    return buildTaskUpdateText({
      language: msgLang,
      senderName,
      items,
      attachmentCount: sentAttachments.length,
    });
  }, [selectedTasks, notes, sentAttachments, msgLang, senderName]);

  const handleSubmit = async () => {
    if (selectedTasks.length === 0) return;
    setSending(true);
    setError(null);

    try {
      const form = new FormData();
      form.set("client_request_id", newRequestId());
      form.set("language", msgLang);

      const items: TaskUpdateItem[] = selectedTasks.map((task) => ({
        task_id: task.id,
        notes: notes[task.id]?.trim() || null,
      }));
      form.set("items", JSON.stringify(items));

      // Append files and their matching task IDs
      for (const att of sentAttachments) {
        form.append("file", att.file, att.file.name);
        form.append("file_task_id", att.taskId);
      }

      const res = await client.post<TaskUpdateResponse>(
        `/conversations/${encodeURIComponent(conversationId)}/task-updates`,
        form,
      );

      if (res.update.status === "failed") {
        setError(res.update.error ?? t.failed);
      } else {
        if (onSuccess) onSuccess(res);
        onClose();
      }
    } catch (err) {
      if (err instanceof WaaiApiError) {
        if (err.code === "offline") setError(t.offline);
        else if (err.code === "payload_too_large") setError(t.fileTooLarge);
        else setError(err.message || t.failed);
      } else {
        setError(t.failed);
      }
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-update-title"
      data-testid="wa-report-window"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl">
        {/* Header */}
        <header className="flex items-start gap-3 px-5 pb-3.5 pt-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3
              id="task-update-title"
              className="type-card-title text-gray-900"
            >
              {t.title}
            </h3>
            <p className="type-meta text-gray-500">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-colors hover:bg-gray-50 hover:text-gray-700"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex flex-col gap-2.5 border-t border-gray-200 px-5 py-4">
            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-rose-700">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span className="type-body">{error}</span>
              </div>
            )}

            {completedTasks.length === 0 ? (
              <p className="type-body py-8 text-center text-gray-500">{t.noCompletedTasks}</p>
            ) : (
              <>
                {/* Task selection */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="type-meta mr-auto font-semibold text-gray-700">{t.selectTasks}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set(completedTasks.map((x) => x.id)))}
                    className="type-meta h-6 cursor-pointer whitespace-nowrap rounded-md px-1.5 font-semibold text-green-700 transition-colors hover:bg-gray-100"
                  >
                    {t.selectAll}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="type-meta h-6 cursor-pointer whitespace-nowrap rounded-md px-1.5 font-semibold text-gray-500 transition-colors hover:bg-gray-100"
                  >
                    {t.clearSelection}
                  </button>
                </div>

                <div className="flex flex-col gap-2">
                  {completedTasks.map((task) => {
                    const isChecked = selectedIds.has(task.id);
                    const taskAttachments = attachments.filter((a) => a.taskId === task.id);

                    return (
                      <div
                        key={task.id}
                        data-testid="wa-report-task"
                        className={`flex flex-col gap-2 rounded-md border px-3 py-2.5 transition-colors ${
                          isChecked
                            ? "border-green-700/30 bg-white"
                            : "border-gray-200 bg-gray-50"
                        }`}
                      >
                        {/* Square checkbox: selects the task for the report, in the module's own green */}
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <span
                            className="inline-flex"
                            style={WA_ACCENT as React.CSSProperties}
                          >
                            <TaskSelectCheckbox
                              checked={isChecked}
                              onChange={() => toggleTask(task.id)}
                              taskTitle={task.title}
                              t={tr}
                              testId="wa-report-task-check"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="type-body block font-semibold text-gray-900">
                              {task.title}
                            </span>
                            {task.assignee && (
                              <span className="type-meta block text-gray-500">
                                {task.assignee}
                                {task.due_at && ` · ${formatDueDate(task.due_at, language)}`}
                              </span>
                            )}
                          </span>
                        </label>

                        {/* Note and attachments of a selected task */}
                        {isChecked && (
                          <>
                            <div>
                              <textarea
                                value={notes[task.id] ?? ""}
                                onChange={(e) => setTaskNote(task.id, e.target.value)}
                                aria-label={t.noteFor(task.title)}
                                placeholder={t.notesPlaceholder}
                                rows={2}
                                className="type-body w-full resize-none rounded-md border border-gray-200 bg-white px-3 py-2 text-gray-800 placeholder:text-gray-400 focus:border-green-600 focus:outline-none"
                              />
                              <div className="type-meta text-right text-gray-400">
                                {(notes[task.id] ?? "").length} / {MAX_NOTE_CHARS}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setTargetTaskIdForUpload(task.id);
                                  fileInputRef.current?.click();
                                }}
                                className="type-meta inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md pl-1 pr-2 font-semibold text-gray-500 transition-colors hover:bg-gray-100 hover:text-green-700"
                              >
                                <Paperclip className="size-3.5" aria-hidden="true" />
                                {t.attachFiles}
                              </button>
                              {taskAttachments.map((att) => (
                                <span
                                  key={att.id}
                                  className="type-meta inline-flex h-5.5 items-center gap-1.5 whitespace-nowrap rounded-md border border-gray-200 bg-gray-100 px-2 font-semibold text-gray-600"
                                >
                                  {att.file.type.startsWith("image/") ? (
                                    <Image className="size-3" aria-hidden="true" />
                                  ) : (
                                    <FileText className="size-3" aria-hidden="true" />
                                  )}
                                  <span className="max-w-32 truncate">{att.file.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => removeAttachment(att.id)}
                                    className="grid cursor-pointer place-items-center text-gray-500 hover:text-rose-600"
                                    aria-label={t.removeFile}
                                  >
                                    <X className="size-3" aria-hidden="true" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {completedTasks.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-3.5 border-t border-gray-200 px-5 py-4">
              {/* Language of the WhatsApp message */}
              <div className="flex flex-none flex-col gap-1.5">
                <span className="type-meta font-semibold text-gray-700">{t.language}</span>
                <div
                  role="group"
                  aria-label={t.language}
                  className="flex h-9 w-39 gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5"
                >
                  {(["en", "sk", "hu"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={msgLang === code}
                      onClick={() => setMsgLang(code)}
                      className={`type-meta flex-1 cursor-pointer rounded-md font-semibold transition-all ${
                        msgLang === code
                          ? "bg-white text-green-700 shadow-xs ring-1 ring-green-700/30"
                          : "text-gray-600 hover:text-gray-800"
                      }`}
                    >
                      {code.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live WhatsApp preview */}
              <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
                <span className="type-meta font-semibold text-gray-700">{t.preview}</span>
                <div
                  data-testid="wa-report-preview"
                  className="type-body whitespace-pre-line rounded-lg border border-green-700/30 bg-green-700/10 px-3.5 py-2.5 text-gray-800"
                >
                  {previewText}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFileSelect}
        />

        {/* Footer */}
        <footer className="flex items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="type-label inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-gray-200 bg-white px-3.5 font-semibold text-gray-700 shadow-2xs transition-all hover:bg-gray-50 active:scale-[0.98] disabled:opacity-50"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={selectedTasks.length === 0 || sending}
            data-testid="wa-report-send"
            className="type-label inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md bg-green-700 px-3.5 font-semibold text-white shadow-2xs transition-all hover:bg-green-600 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="size-4" aria-hidden="true" />
            )}
            {sending ? t.sending : t.sendUpdate}
          </button>
        </footer>
      </div>
    </div>
  );
};
