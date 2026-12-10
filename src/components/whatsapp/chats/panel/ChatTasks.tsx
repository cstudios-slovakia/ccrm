import { formatDueDate } from "../../lib/dueDate.ts";
import { useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Send,
  User,
  X,
} from "lucide-react";
import type { TaskAttachmentDto, TaskDto, TaskStatusValue } from "../../api/contract.ts";
import type { WaaiClient } from "../../api/waaiClient.ts";
import { useChatTasks } from "../../hooks/useChatTasks.ts";
import { CrmTaskInfo } from "./CrmTaskInfo.tsx";
import { TaskUpdateComposer } from "./TaskUpdateComposer.tsx";
import { getPanelI18n } from "./panelI18n.ts";
import { blockNotesToPlainText } from "../../../../utils/blockNotes.ts";
import { TaskCompleteCheck } from "../../../tasks/controls/TaskCompleteCheck.tsx";
import type { Translate } from "../../../../utils/taskLabels.ts";

interface Props {
  client: WaaiClient;
  conversationId: string;
  language?: string;
  active?: boolean;
  initialTasks?: TaskDto[];
  senderName?: string;
  onOpenRecord?: (kind: "lead" | "project" | "task", id: string) => void;
  onTasksChanged?: () => void;
  onClose?: () => void;
  className?: string;
}

/** The panel has its own string table; the shared task controls take the app's `t(en, sk, hu)`. */
const translateFor =
  (language: string): Translate =>
  (en, sk, hu) => {
    const code = language.slice(0, 2);
    return code === "sk" ? sk : code === "hu" ? hu : en;
  };

/** The square icon button of the panel header (refresh, close). */
const ICON_BUTTON =
  "grid size-9 shrink-0 cursor-pointer place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-colors hover:bg-gray-50 hover:text-gray-700 disabled:opacity-50";

export const ChatTasks = ({
  client,
  conversationId,
  language = "en",
  active = true,
  initialTasks,
  senderName = "User",
  onOpenRecord,
  onTasksChanged,
  onClose,
  className = "",
}: Props) => {
  const t = getPanelI18n(language).tasks;
  const tr = translateFor(language);

  const {
    tasks,
    filter,
    setFilter,
    loading,
    error,
    filteredTasks,
    completedTasks,
    reload,
    toggleStatus,
  } = useChatTasks({
    client,
    conversationId,
    active,
    initialTasks,
  });

  const [composerOpen, setComposerOpen] = useState(false);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  const handleToggle = async (task: TaskDto) => {
    const nextStatus: TaskStatusValue = task.status === "completed" ? "open" : "completed";
    try {
      await toggleStatus(task.id, nextStatus);
      if (onTasksChanged) onTasksChanged();
    } catch {
      // Reverted in hook
    }
  };

  const handleComposerSuccess = () => {
    void reload();
    if (onTasksChanged) onTasksChanged();
  };

  return (
    <div className={`flex flex-col gap-3 ${className}`} data-testid="wa-chat-tasks">
      {/* Filter segment, refresh and close */}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label={t.filterLabel}
          className="flex h-10.5 min-w-0 flex-1 gap-1 rounded-lg border border-gray-200 bg-gray-100 p-1"
        >
          {(["open", "completed", "all"] as const).map((key) => {
            const count =
              key === "open"
                ? tasks.filter((x) => x.status === "open").length
                : key === "completed"
                  ? completedTasks.length
                  : tasks.length;

            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`type-label flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 font-semibold transition-all duration-150 ${
                  filter === key
                    ? "bg-white text-green-700 shadow-xs ring-1 ring-green-700/30"
                    : "text-gray-600 hover:text-gray-800"
                }`}
              >
                {t.filters[key]}
                <span className="tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          aria-label={t.refresh}
          className={ICON_BUTTON}
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>

        {onClose && (
          <button type="button" onClick={onClose} aria-label={t.close} className={ICON_BUTTON}>
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Report done / Task update composer button */}
      <button
        type="button"
        onClick={() => setComposerOpen(true)}
        data-testid="wa-report-open"
        className="type-label inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3.5 font-semibold text-gray-700 shadow-2xs transition-all hover:bg-gray-50 active:scale-[0.99]"
      >
        <Send className="size-4" aria-hidden="true" />
        {t.reportDone}
      </button>

      {/* Error state */}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-700">
          <p className="type-body">{error}</p>
        </div>
      )}

      {/* Loading state */}
      {loading && tasks.length === 0 && (
        <div className="flex items-center justify-center gap-2 py-8 text-gray-500">
          <Loader2 className="size-5 animate-spin text-green-600" />
          <span className="type-body">{t.loading}</span>
        </div>
      )}

      {/* Empty states */}
      {!loading && filteredTasks.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-gray-200 py-10 text-center">
          <CheckCircle2 className="mb-2 size-8 text-gray-300" />
          <p className="type-body font-medium text-gray-700">
            {filter === "completed" ? t.noTasks : t.allCaughtUp}
          </p>
          <p className="type-meta mt-1 text-gray-400">
            {filter === "open" ? t.allCaughtUp : t.noTasks}
          </p>
        </div>
      )}

      {/* Task rows */}
      <ul className="flex flex-col">
        {filteredTasks.map((task) => {
          const isDone = task.status === "completed";
          const cannotReopen = Boolean(task.crm_linked) && isDone;

          return (
            <li
              key={task.id}
              data-testid="wa-chat-task"
              className="flex items-start gap-2.5 border-t border-gray-200 py-3 first:border-t-0"
            >
              {/* Round check: completes or reopens. A task linked to an app task stays read-only here. */}
              <TaskCompleteCheck
                done={isDone}
                onToggle={() => void handleToggle(task)}
                canEdit={!cannotReopen}
                t={tr}
                label={isDone ? t.markOpen : t.markDone}
                title={cannotReopen ? t.linkedHint : isDone ? t.markOpen : t.markDone}
                testId="wa-chat-task-check"
                className="mt-1"
              />

              <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
                <h4
                  className={`type-body font-semibold ${
                    isDone ? "text-gray-500 line-through" : "text-gray-900"
                  }`}
                >
                  {task.title}
                </h4>

                {task.description && (
                  <p className="type-body whitespace-pre-line text-gray-600">
                    {blockNotesToPlainText(task.description)}
                  </p>
                )}

                {/* Assignee, due date and the link to the app's task */}
                <div className="type-meta flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {task.assignee && (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums text-gray-500">
                      <User className="size-3" aria-hidden="true" />
                      {task.assignee}
                    </span>
                  )}

                  {task.due_at && (
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums text-gray-500"
                      title={t.dueOn(formatDueDate(task.due_at, language))}
                    >
                      <Calendar className="size-3" aria-hidden="true" />
                      {formatDueDate(task.due_at, language)}
                    </span>
                  )}

                  <CrmTaskInfo task={task} language={language} onOpenRecord={onOpenRecord} />
                </div>

                {cannotReopen && <p className="type-meta text-gray-500">{t.linkedHint}</p>}

                {/* Task Attachments */}
                {task.attachments && task.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2.5">
                    <span className="type-meta text-gray-400">{t.attachments}:</span>
                    {task.attachments.map((att, idx) => (
                      <TaskAttachmentItem
                        key={`${att.message_id}-${idx}`}
                        attachment={att}
                        client={client}
                        onPreviewImage={(url, title) => setPreviewImage({ url, title })}
                        downloadLabel={t.download}
                        photoLabel={t.photo}
                        documentLabel={t.document}
                      />
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {/* Task Update Composer Modal */}
      <TaskUpdateComposer
        isOpen={composerOpen}
        onClose={() => setComposerOpen(false)}
        client={client}
        conversationId={conversationId}
        completedTasks={completedTasks}
        language={language}
        senderName={senderName}
        onSuccess={handleComposerSuccess}
      />

      {/* Image Preview Modal */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-xs"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative flex max-h-[90vh] max-w-3xl flex-col items-center overflow-hidden rounded-2xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              className="absolute right-3 top-3 z-10 rounded-full bg-slate-900/60 p-2 text-white hover:bg-slate-900/80"
              aria-label={t.closePreview}
            >
              <X className="size-5" />
            </button>
            <img
              src={previewImage.url}
              alt={previewImage.title}
              className="max-h-[80vh] w-auto rounded-xl object-contain"
            />
            {previewImage.title && (
              <p className="type-meta mt-2 text-center text-slate-600">{previewImage.title}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

function TaskAttachmentItem({
  attachment,
  client,
  onPreviewImage,
  downloadLabel,
  photoLabel,
  documentLabel,
}: {
  attachment: TaskAttachmentDto;
  client: WaaiClient;
  onPreviewImage: (url: string, title: string) => void;
  downloadLabel: string;
  photoLabel: string;
  documentLabel: string;
}) {
  const fullUrl = client.mediaUrl(attachment.url);
  const isImage = attachment.kind === "image" || attachment.mime_type?.startsWith("image/");
  const displayName = attachment.file_name || attachment.caption || (isImage ? photoLabel : documentLabel);

  if (isImage) {
    return (
      <button
        type="button"
        onClick={() => onPreviewImage(fullUrl, displayName)}
        className="type-meta inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-700 transition-colors hover:border-green-300 hover:bg-green-50/50"
      >
        <ImageIcon className="size-3.5 text-green-600" />
        <span className="max-w-36 truncate">{displayName}</span>
        <Eye className="size-3 text-slate-400" />
      </button>
    );
  }

  return (
    <a
      href={fullUrl}
      download={attachment.file_name ?? "document"}
      target="_blank"
      rel="noreferrer"
      className="type-meta inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
      title={downloadLabel}
    >
      <FileText className="size-3.5 text-slate-500" />
      <span className="max-w-36 truncate">{displayName}</span>
      <Download className="size-3 text-slate-400" />
    </a>
  );
}
