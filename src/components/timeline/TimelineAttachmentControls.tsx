/*
  File controls shared by the lead and the client history timelines:

  - TimelineFilePicker: the "Choose files" button plus the list of picked files,
    for any entry type (several files, ZIP included).
  - TimelineDropZone: drop files anywhere on the timeline to file them. They go
    onto the entry being written; with no type chosen yet, the form switches to
    "Príloha". Nothing is saved until the user presses Log, so a description can
    still be added and a stray drop costs nothing.
  - TimelineAttachmentList: every file on a logged entry, each one openable.
*/

import React, { useRef, useState } from "react";
import { FileText, FolderOpen, Paperclip, X } from "lucide-react";
import type { TimelineAttachment } from "../../types";
import {
  TIMELINE_UPLOAD_ACCEPT,
  TIMELINE_UPLOAD_MAX_MB,
  dragHasFiles,
  formatUploadSize,
  mergePickedFiles,
} from "../../utils/timelineUpload";

type T3 = (en: string, sk: string, hu: string) => string;

/** Add picked or dropped files to a list, reporting the ones over the size limit. */
export const addTimelineFiles = (existing: File[], picked: File[], t: T3): File[] => {
  const { files, tooBig } = mergePickedFiles(existing, picked);
  if (tooBig.length > 0) {
    const names = tooBig.map(f => f.name).join(", ");
    (window as any).showToast?.(t(
      `File is too large (max ${TIMELINE_UPLOAD_MAX_MB} MB): ${names}`,
      `Súbor je príliš veľký (max ${TIMELINE_UPLOAD_MAX_MB} MB): ${names}`,
      `A fájl túl nagy (max ${TIMELINE_UPLOAD_MAX_MB} MB): ${names}`,
    ));
  }
  return files;
};

interface PickerProps {
  files: File[];
  onChange: (files: File[]) => void;
  label: string;
  chooseLabel: string;
  emptyLabel: string;
  t: T3;
}

export const TimelineFilePicker: React.FC<PickerProps> = ({ files, onChange, label, chooseLabel, emptyLabel, t }) => (
  <div className="space-y-2 animate-in slide-in-from-left duration-200" data-testid="timeline-file-picker">
    <label className="type-overline text-slate-500">{label}</label>
    <label className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100/80 text-amber-800 border-2 border-amber-300 transition-all cursor-pointer type-overline shadow-sm select-none w-fit">
      <FolderOpen className="h-4 w-4" />
      <span>{chooseLabel}</span>
      <input
        type="file"
        multiple
        accept={TIMELINE_UPLOAD_ACCEPT}
        className="hidden"
        data-testid="timeline-file-input"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          // Appending lets files be picked in several passes from different folders.
          if (picked.length > 0) onChange(addTimelineFiles(files, picked, t));
          e.target.value = "";
        }}
      />
    </label>
    {files.length === 0 ? (
      <p className="text-micro font-bold text-slate-400 italic">{emptyLabel}</p>
    ) : (
      <ul className="space-y-1.5">
        {files.map((file, idx) => (
          <li
            key={`${file.name}-${file.size}-${idx}`}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border-2 border-slate-200 animate-in fade-in"
          >
            <span className="flex items-center gap-2 min-w-0">
              <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="text-micro font-extrabold text-slate-700 truncate">{file.name}</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-micro border border-slate-200 font-bold">
                {formatUploadSize(file.size)}
              </span>
              <button
                type="button"
                aria-label={t("Remove file", "Odstrániť súbor", "Fájl eltávolítása")}
                onClick={() => onChange(files.filter((_, i) => i !== idx))}
                className="p-1 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

interface DropZoneProps {
  enabled: boolean;
  onFiles: (files: File[]) => void;
  t: T3;
  children: React.ReactNode;
}

export const TimelineDropZone: React.FC<DropZoneProps> = ({ enabled, onFiles, t, children }) => {
  const [over, setOver] = useState(false);
  // dragenter/dragleave fire for every child crossed; count them to know when the
  // pointer really left the zone.
  const depth = useRef(0);
  const reset = () => { depth.current = 0; setOver(false); };

  if (!enabled) return <>{children}</>;
  return (
    <div
      className="relative"
      data-testid="timeline-drop-zone"
      onDragEnter={(e) => {
        if (!dragHasFiles(e.dataTransfer?.types)) return;
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (!dragHasFiles(e.dataTransfer?.types)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (!dragHasFiles(e.dataTransfer?.types)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        if (!dragHasFiles(e.dataTransfer?.types)) return;
        // Without this the browser opens the dropped file in place of the app.
        e.preventDefault();
        reset();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) onFiles(files);
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-start justify-center rounded-xl border-2 border-dashed border-gray-400 bg-white/80 pt-24 animate-in fade-in duration-150">
          <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-3 text-ui font-semibold text-gray-700 shadow-md">
            <Paperclip className="h-4 w-4 text-gray-500" />
            {t(
              "Drop files to attach them to the history",
              "Pustite súbory a priložia sa do histórie",
              "Engedje el a fájlokat az előzményekhez csatoláshoz",
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface ListProps {
  files: TimelineAttachment[];
  t: T3;
}

/** Every file on a logged entry. Opens in the app's preview when it is there, else downloads. */
export const TimelineAttachmentList: React.FC<ListProps> = ({ files, t }) => {
  if (files.length === 0) return null;
  return (
    <div className="mt-3 space-y-1.5">
      {files.map((file, idx) => {
        const path = String(file.path ?? "");
        return (
          <div key={`${path}-${idx}`} className="p-3 rounded-xl bg-amber-500/5 border border-amber-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 type-overline text-amber-900 min-w-0">
              <FileText className="h-4 w-4 text-amber-700 shrink-0" />
              <span className="truncate" title={file.name}>{file.name}</span>
              {file.size && <span className="text-micro font-extrabold text-slate-400">({file.size})</span>}
            </div>
            <a
              href={path}
              download={file.name}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                const preview = (window as any).previewFile;
                if (typeof preview === "function") {
                  e.preventDefault();
                  preview(path, file.name);
                }
              }}
              className="px-2.5 py-1 rounded bg-amber-100 border border-amber-300 hover:bg-amber-200 transition-all type-overline text-amber-800 shadow-sm cursor-pointer shrink-0"
            >
              {t("View File", "Zobraziť súbor", "Fájl megtekintése")}
            </a>
          </div>
        );
      })}
    </div>
  );
};
