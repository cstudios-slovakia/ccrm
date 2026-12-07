import React from "react";
import { createPortal } from "react-dom";
import {
    Archive as ArchiveIcon,
    Calendar as CalendarIcon,
    CheckSquare,
    ChevronDown,
    Flame,
    RotateCcw,
    Trash2,
    Users,
    X,
} from "lucide-react";
import type { Language } from "../../../utils/translations";
import { clampDeadline, todayStr as todayDateStr } from "../../../utils/taskDeadline";
import { todayLocal, todayLocalPlusDays } from "../../../utils/localTime";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";

type Translate = (en: string, sk: string, hu: string) => string;

export type BulkMenu = "status" | "priority" | "assignee" | "reschedule";

/** The floating bar that appears while tasks are selected. State and handlers live in the dashboard. */
export interface TaskBulkBarProps {
    selectedCount: number;
    systemLanguage: Language;
    t: Translate;
    bulkToolbarRef: React.RefObject<HTMLDivElement | null>;
    activeBulkMenu: BulkMenu | null;
    setActiveBulkMenu: (menu: BulkMenu | null) => void;
    areAllVisibleSelected: boolean;
    visibleCount: number;
    taskStates: string[];
    taskStateColors: Record<string, string>;
    stateLabel: (state: string) => string;
    priorityLabel: (priority: string) => string;
    allUsersList: string[];
    myName: string;
    hasActiveSelected: boolean;
    hasArchivedSelected: boolean;
    onSelectAllVisible: () => void;
    onClearSelection: () => void;
    onStatusChange: (status: string) => void;
    onPriorityChange: (priority: "low" | "medium" | "high") => void;
    onAssigneeChange: (name: string) => void;
    onReschedule: (dateStr: string) => void;
    onArchive: () => void;
    onRestore: () => void;
    onDelete: () => void;
}

export const TaskBulkBar: React.FC<TaskBulkBarProps> = ({
    selectedCount,
    systemLanguage,
    t,
    bulkToolbarRef,
    activeBulkMenu,
    setActiveBulkMenu,
    areAllVisibleSelected,
    visibleCount,
    taskStates,
    taskStateColors,
    stateLabel,
    priorityLabel,
    allUsersList,
    myName,
    hasActiveSelected,
    hasArchivedSelected,
    onSelectAllVisible,
    onClearSelection,
    onStatusChange,
    onPriorityChange,
    onAssigneeChange,
    onReschedule,
    onArchive,
    onRestore,
    onDelete,
}) => {
    if (selectedCount === 0) return null;
    if (typeof document === "undefined") return null;

    const countLabel =
        systemLanguage === "sk"
            ? selectedCount === 1
                ? "1 vybraná"
                : selectedCount >= 2 && selectedCount <= 4
                  ? `${selectedCount} vybrané`
                  : `${selectedCount} vybraných`
            : systemLanguage === "hu"
              ? `${selectedCount} kiválasztva`
              : `${selectedCount} selected`;

    return createPortal(
        <div
            ref={bulkToolbarRef}
            className="fixed bottom-20 ws-lg:bottom-6 left-1/2 -translate-x-1/2 z-[100000] w-[calc(100vw-1.5rem)] ws-sm:w-auto max-w-[95vw] sm:max-w-3xl lg:max-w-4xl bg-gray-900/95 text-white backdrop-blur-md px-4 py-2.5 rounded-lg shadow-xl border border-gray-700 flex flex-wrap items-center justify-between gap-2.5 animate-in fade-in slide-in-from-bottom-5 duration-200"
        >
            {/* Left: Count and selection management */}
            <div className="flex items-center gap-2 flex-wrap">
                <span className="bg-entity-solid/25 text-white border border-entity-border text-ui font-semibold px-2.5 py-1 rounded-md whitespace-nowrap">
                    {countLabel}
                </span>
                <button
                    type="button"
                    onClick={onSelectAllVisible}
                    className="text-caption font-semibold text-gray-300 hover:text-white px-2 py-1 rounded-md hover:bg-gray-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                    {areAllVisibleSelected
                        ? t("Deselect visible", "Zrušiť výber zobrazených", "Láthatók kijelölésének törlése")
                        : t(
                              `Select all visible (${visibleCount})`,
                              `Vybrať všetky zobrazené (${visibleCount})`,
                              `Összes látható kijelölése (${visibleCount})`
                          )}
                </button>
                <button
                    type="button"
                    onClick={onClearSelection}
                    title={t("Clear selection", "Zrušiť výber", "Kijelölés törlése")}
                    className="p-1 text-gray-400 hover:text-white hover:bg-gray-800 rounded-md transition-colors cursor-pointer"
                >
                    <X className="h-4 w-4" />
                </button>
            </div>

            <div className="h-5 w-px bg-gray-700 hidden sm:block" />

            {/* Right: Actions */}
            <div className="flex items-center gap-1.5 flex-wrap">
                {/* Status Dropdown */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() =>
                            setActiveBulkMenu(
                                activeBulkMenu === "status" ? null : "status"
                            )
                        }
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                        <CheckSquare className="h-3.5 w-3.5 text-entity-text" />
                        <span>{t("Status", "Stav", "Státusz")}</span>
                        <ChevronDown className="h-3 w-3 text-gray-400" />
                    </button>
                    {activeBulkMenu === "status" && (
                        <div className="absolute bottom-full mb-2 left-0 bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-1.5 min-w-40 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 z-50">
                            {taskStates.map((st) => (
                                <button
                                    key={st}
                                    type="button"
                                    onClick={() => onStatusChange(st)}
                                    className="w-full text-left px-2.5 py-1.5 rounded-md text-ui font-semibold text-gray-200 hover:bg-entity-solid hover:text-white transition-colors flex items-center gap-2 cursor-pointer"
                                >
                                    <span
                                        className="h-2 w-2 rounded-full shrink-0"
                                        style={{
                                            backgroundColor:
                                                taskStateColors[st] || "#94a3b8",
                                        }}
                                    />
                                    <span>{stateLabel(st)}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Priority Dropdown */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() =>
                            setActiveBulkMenu(
                                activeBulkMenu === "priority" ? null : "priority"
                            )
                        }
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                        <Flame className="h-3.5 w-3.5 text-amber-400" />
                        <span>{t("Priority", "Priorita", "Prioritás")}</span>
                        <ChevronDown className="h-3 w-3 text-gray-400" />
                    </button>
                    {activeBulkMenu === "priority" && (
                        <div className="absolute bottom-full mb-2 left-0 bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-1.5 min-w-35 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 z-50">
                            {(["low", "medium", "high"] as const).map((prio) => (
                                <button
                                    key={prio}
                                    type="button"
                                    onClick={() => onPriorityChange(prio)}
                                    className="w-full text-left px-2.5 py-1.5 rounded-md text-ui font-semibold text-gray-200 hover:bg-entity-solid hover:text-white transition-colors flex items-center gap-2 cursor-pointer"
                                >
                                    <span
                                        className={`h-2 w-2 rounded-full shrink-0 ${
                                            prio === "high"
                                                ? "bg-rose-500"
                                                : prio === "medium"
                                                  ? "bg-amber-500"
                                                  : "bg-gray-400"
                                        }`}
                                    />
                                    <span>{priorityLabel(prio)}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Assignee Dropdown */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() =>
                            setActiveBulkMenu(
                                activeBulkMenu === "assignee" ? null : "assignee"
                            )
                        }
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                        <Users className="h-3.5 w-3.5 text-sky-400" />
                        <span>{t("Assignee", "Riešiteľ", "Felelős")}</span>
                        <ChevronDown className="h-3 w-3 text-gray-400" />
                    </button>
                    {activeBulkMenu === "assignee" && (
                        <div className="absolute bottom-full mb-2 left-0 bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-1.5 min-w-42.5 max-h-56 overflow-y-auto space-y-0.5 animate-in fade-in zoom-in-95 duration-100 z-50">
                            {allUsersList.map((uName) => (
                                <button
                                    key={uName}
                                    type="button"
                                    onClick={() => onAssigneeChange(uName)}
                                    className="w-full text-left px-2.5 py-1.5 rounded-md text-ui font-semibold text-gray-200 hover:bg-entity-solid hover:text-white transition-colors flex items-center justify-between gap-2 cursor-pointer"
                                >
                                    <span className="truncate">{uName}</span>
                                    {uName === myName && (
                                        <span className="text-micro bg-gray-800 px-1 py-0.5 rounded text-entity-text">
                                            {t("You", "Vy", "Ön")}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Reschedule Popover */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() =>
                            setActiveBulkMenu(
                                activeBulkMenu === "reschedule" ? null : "reschedule"
                            )
                        }
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                        <CalendarIcon className="h-3.5 w-3.5 text-entity-text" />
                        <span>{t("Reschedule", "Termín", "Átütemezés")}</span>
                        <ChevronDown className="h-3 w-3 text-slate-400" />
                    </button>
                    {activeBulkMenu === "reschedule" && (
                        <div className="absolute bottom-full mb-2 left-0 sm:right-0 sm:left-auto bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-3 min-w-55 space-y-2 animate-in fade-in zoom-in-95 duration-100 z-50">
                            <span className="type-overline text-gray-400 block">
                                {t("Set Due Date", "Nastaviť termín", "Határidő beállítása")}
                            </span>
                            <div className="grid grid-cols-3 gap-1">
                                <button
                                    type="button"
                                    onClick={() =>
                                        onReschedule(todayLocal())
                                    }
                                    className="px-2 py-1 rounded bg-gray-800 hover:bg-entity-solid text-micro font-bold text-center transition-colors cursor-pointer"
                                >
                                    {t("Today", "Dnes", "Ma")}
                                </button>
                                <button
                                    type="button"
                                    onClick={() =>
                                        onReschedule(
                                            todayLocalPlusDays(1)
                                        )
                                    }
                                    className="px-2 py-1 rounded bg-gray-800 hover:bg-entity-solid text-micro font-bold text-center transition-colors cursor-pointer"
                                >
                                    {t("Tomorrow", "Zajtra", "Holnap")}
                                </button>
                                <button
                                    type="button"
                                    onClick={() =>
                                        onReschedule(
                                            todayLocalPlusDays(7)
                                        )
                                    }
                                    className="px-2 py-1 rounded bg-gray-800 hover:bg-entity-solid text-micro font-bold text-center transition-colors cursor-pointer"
                                >
                                    {t("+1 Week", "+1 týždeň", "+1 hét")}
                                </button>
                            </div>
                            <div className="pt-1 border-t border-gray-800">
                                <input
                                    type="date"
                                    min={todayDateStr()}
                                    onChange={(e) => {
                                        if (e.target.value) {
                                            onReschedule(clampDeadline(e.target.value, todayDateStr()));
                                        }
                                    }}
                                    className="w-full bg-gray-800 border border-gray-700 rounded-md px-2.5 py-1.5 text-ui text-white focus:outline-none focus:border-entity-solid cursor-pointer"
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Archive / Restore Button */}
                {hasActiveSelected && (
                    <HoldToConfirmButton
                        tone="archive"
                        lang={systemLanguage}
                        onConfirm={onArchive}
                        what={t("selected tasks", "vybrané úlohy", "kiválasztott feladatok")}
                        title={t("Archive selected tasks", "Archivovať vybrané úlohy", "Kiválasztott feladatok archiválása")}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-amber-900/40 text-amber-300 hover:text-amber-100 text-ui font-semibold transition-colors border border-gray-700 hover:border-amber-700/50"
                        icon={<ArchiveIcon className="h-3.5 w-3.5 text-amber-400" />}
                    >
                        {t("Archive", "Archivovať", "Archiválás")}
                    </HoldToConfirmButton>
                )}
                {hasArchivedSelected && (
                    <button
                        type="button"
                        onClick={onRestore}
                        title={t("Restore selected tasks", "Obnoviť vybrané úlohy", "Kiválasztott feladatok visszaállítása")}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-entity-solid text-white text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t("Restore", "Obnoviť", "Visszaállítás")}</span>
                    </button>
                )}

                {/* Delete Button */}
                <HoldToConfirmButton
                    tone="danger"
                    lang={systemLanguage}
                    onConfirm={onDelete}
                    what={t("selected tasks", "vybrané úlohy", "kiválasztott feladatok")}
                    title={t("Delete selected tasks", "Odstrániť vybrané úlohy", "Kiválasztott feladatok törlése")}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-ui font-bold transition-colors border border-rose-800/60 ml-1"
                    icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
                >
                    <span className="hidden sm:inline">{t("Delete", "Vymazať", "Törlés")}</span>
                </HoldToConfirmButton>
            </div>
        </div>,
        document.body
    );
};
