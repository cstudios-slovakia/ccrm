import React, { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { UserProfile } from "../../types";
import { entityAccentStyle } from "../../utils/entityAccent";
import { parseNotesToBlocks, serializeTaskDescription } from "../../utils/blockNotes";
import { BlockEditor } from "../BlockEditor";
import { CustomSelect } from "../ui/CustomSelect";
import type { MeetingTask } from "../MeetingRoomView";

type Translate = (en: string, sk: string, hu: string) => string;

/** The slide-out that edits one task suggestion of a meeting. The draft lives here; Save hands it to `onSave`. */
export const MeetingTaskEditPanel: React.FC<{
  task: MeetingTask;
  users: UserProfile[];
  systemLanguage: "en" | "sk" | "hu";
  onSave: (task: MeetingTask) => void;
  onClose: () => void;
  t: Translate;
}> = ({ task, users, systemLanguage, onSave, onClose, t }) => {
  const [activeTaskForEdit, setActiveTaskForEdit] = useState<MeetingTask | null>(task);
  const [isClosingTaskDrawer, setIsClosingTaskDrawer] = useState(false);
  const closeTaskDrawer = () => {
    setIsClosingTaskDrawer(true);
    setTimeout(onClose, 350);
  };
  const handleSaveTaskDetails = (updatedTask: MeetingTask) => {
    onSave(updatedTask);
    closeTaskDrawer();
  };
  return (
    <>
      {activeTaskForEdit && createPortal(
        <div style={entityAccentStyle("tasks") as React.CSSProperties}>
          <div className={`fixed inset-0 z-[100000] bg-gray-950/45 transition-opacity ${isClosingTaskDrawer ? "animate-fade-out" : "animate-fade-in"}`} onClick={closeTaskDrawer} />
          <div className={`fixed top-0 right-0 bottom-0 z-[100001] w-full max-w-xl bg-white shadow-xl flex flex-col border-l border-gray-200 ${isClosingTaskDrawer ? "animate-slide-out-right" : "animate-slide-in-right"}`}>
            {/* Header */}
            <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50">
              <div className="space-y-1 text-left">
                <span className="type-overline bg-entity-subtle border border-entity-border text-entity-text px-2 py-0.5 rounded-md">
                  {t("Task Specification", "Špecifikácia úlohy", "Feladat specifikáció")}
                </span>
                <h3 className="text-body font-extrabold text-gray-800">{t("Edit Automated Task", "Upraviť automatickú úlohu", "Automatikus feladat szerkesztése")}</h3>
              </div>
              <button
                type="button"
                onClick={closeTaskDrawer}
                className="p-1.5 hover:bg-gray-200 text-gray-400 hover:text-gray-600 rounded-md transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Form Fields */}
            <div className="flex-1 p-6 overflow-y-auto space-y-5 text-left">
              {/* Title */}
              <div className="space-y-1.5">
                <label className="type-overline text-gray-500">{t("Task Title", "Názov úlohy", "Feladat címe")}</label>
                <input
                  type="text"
                  value={activeTaskForEdit.title}
                  onChange={(e) => setActiveTaskForEdit(prev => prev ? { ...prev, title: e.target.value } : null)}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
                />
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <label className="type-overline text-gray-500">{t("Description", "Popis", "Leírás")}</label>
                <div className="flex flex-col min-h-52 max-h-96 overflow-y-auto px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-md focus-within:border-indigo-500 focus-within:bg-white transition-all cursor-text">
                  <BlockEditor
                    key={activeTaskForEdit.id}
                    compact
                    fillHeight
                    initialBlocks={parseNotesToBlocks(activeTaskForEdit.description)}
                    onChange={(blocks) =>
                      setActiveTaskForEdit((prev) =>
                        prev ? { ...prev, description: serializeTaskDescription(blocks) } : null,
                      )
                    }
                    systemLanguage={systemLanguage}
                    exportTitle={activeTaskForEdit.title}
                    placeholder={t(
                      "Write task description... (type '/' for blocks)",
                      "Napíšte popis úlohy... (napíšte '/' pre bloky)",
                      "Írja be a feladat leírását... ('/' a blokkokhoz)",
                    )}
                  />
                </div>
              </div>

              {/* Assigned User */}
              <div className="space-y-1.5">
                <label className="type-overline text-gray-500">{t("Assigned Team Member", "Priradený člen tímu", "Hozzárendelt csapattag")}</label>
                <CustomSelect
                  value={activeTaskForEdit.assignedUser}
                  onChange={(v) => setActiveTaskForEdit(prev => prev ? { ...prev, assignedUser: v } : null)}
                  options={[
                    { value: "", label: t("Unassigned", "Nepriradené", "Nincs hozzárendelve") },
                    ...users.map(u => ({ value: u.name, label: u.name })),
                  ]}
                />
              </div>

              {/* Start Date */}
              <div className="space-y-1.5">
                <label className="type-overline text-gray-500">{t("Start Date", "Dátum začatia", "Kezdő dátum")}</label>
                <input
                  type="date"
                  value={activeTaskForEdit.startDate || ""}
                  onChange={(e) => setActiveTaskForEdit(prev => prev ? { ...prev, startDate: e.target.value } : null)}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all cursor-pointer"
                />
              </div>

              {/* Due Date */}
              <div className="space-y-1.5">
                <label className="type-overline text-gray-500">{t("Due Date", "Termín", "Határidő")}</label>
                <input
                  type="date"
                  value={activeTaskForEdit.dueDate}
                  onChange={(e) => setActiveTaskForEdit(prev => prev ? { ...prev, dueDate: e.target.value } : null)}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all cursor-pointer"
                />
              </div>

              {/* Priority & Status Row */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5 text-left">
                  <label className="type-overline text-gray-500">{t("Priority", "Priorita", "Prioritás")}</label>
                  <CustomSelect
                     value={activeTaskForEdit.priority}
                     onChange={(v) => setActiveTaskForEdit(prev => prev ? { ...prev, priority: v as any } : null)}
                     options={[
                       { value: "low", label: t("Low", "Nízka", "Alacsony") },
                       { value: "medium", label: t("Medium", "Stredná", "Közepes") },
                       { value: "high", label: t("High", "Vysoká", "Magas") },
                     ]}
                  />
                </div>

                <div className="space-y-1.5 text-left">
                  <label className="type-overline text-gray-500">{t("Status", "Stav", "Állapot")}</label>
                  <CustomSelect
                    value={activeTaskForEdit.status}
                    onChange={(v) => setActiveTaskForEdit(prev => prev ? { ...prev, status: v as any } : null)}
                    options={[
                      { value: "todo", label: t("To Do", "Na vykonanie", "Teendő") },
                      { value: "in_progress", label: t("In Progress", "Prebieha", "Folyamatban") },
                      { value: "done", label: t("Completed", "Dokončené", "Befejezve") },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="p-6 border-t border-gray-100 flex gap-3 bg-gray-50">
              <button
                type="button"
                onClick={closeTaskDrawer}
                className="flex-1 py-2.5 border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 hover:text-gray-800 rounded-md text-ui font-heading font-bold transition-colors cursor-pointer animate-none"
              >
                {t("Cancel", "Zrušiť", "Mégse")}
              </button>
              <button
                type="button"
                onClick={() => handleSaveTaskDetails(activeTaskForEdit)}
                className="flex-1 py-2.5 bg-entity-solid hover:bg-entity-solid-hover text-white rounded-md text-ui font-heading font-bold transition-colors cursor-pointer animate-none"
              >
                {t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
