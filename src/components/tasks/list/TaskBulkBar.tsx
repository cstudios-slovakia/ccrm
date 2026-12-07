import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { Archive as ArchiveIcon, Calendar as CalendarIcon, ChevronDown, RotateCcw, Trash2, X } from "lucide-react";
import type { Language } from "../../../utils/translations";
import { taskPriorityLabel } from "../../../utils/taskLabels";
import { clampDeadline, todayStr as todayDateStr } from "../../../utils/taskDeadline";
import { todayLocal, todayLocalPlusDays } from "../../../utils/localTime";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { TaskPriorityFlag } from "../controls/TaskPrioritySegment";
import { UserAvatar } from "../controls/TaskAssigneeField";
import { TASK_PRIORITIES, taskStatusOptions } from "../controls/taskControlModel";
import { selectedCountLabel } from "./selectedCountLabel";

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

const GHOST_BUTTON =
    "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-ui font-semibold text-inherit transition-colors cursor-pointer hover:bg-gray-50/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";
const MENU_CARD =
    "absolute bottom-full z-50 mb-2.5 flex flex-col gap-1 rounded-lg border border-gray-200 bg-white p-1.5 text-gray-800 shadow-lg animate-in fade-in zoom-in-95 duration-100";
const MENU_ITEM =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui font-semibold text-gray-700 transition-colors cursor-pointer hover:bg-gray-100 focus-visible:outline-none focus-visible:bg-gray-100";
const QUICK_PICK =
    "h-8 flex-1 rounded-md border border-gray-200 bg-white px-2 text-ui font-semibold text-gray-700 shadow-2xs transition-colors cursor-pointer hover:bg-gray-50";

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
    const dateInputRef = useRef<HTMLInputElement>(null);
    if (selectedCount === 0) return null;
    if (typeof document === "undefined") return null;

    const toggle = (menu: BulkMenu) => setActiveBulkMenu(activeBulkMenu === menu ? null : menu);
    const trigger = (menu: BulkMenu, label: string) => (
        <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={activeBulkMenu === menu}
            onClick={() => toggle(menu)}
            className={`${GHOST_BUTTON} ${activeBulkMenu === menu ? "bg-gray-50/20" : ""}`}
        >
            {label}
            <ChevronDown className="size-3 opacity-70" aria-hidden="true" />
        </button>
    );

    const pickDate = () => {
        const input = dateInputRef.current;
        if (!input) return;
        try {
            input.showPicker();
        } catch {
            input.focus();
        }
    };

    return createPortal(
        <div
            ref={bulkToolbarRef}
            role="toolbar"
            aria-label={t("Bulk actions", "Hromadné akcie", "Tömeges műveletek")}
            className="fixed bottom-20 ws-lg:bottom-6 left-1/2 z-[100000] flex w-[calc(100vw-1.5rem)] max-w-[95vw] -translate-x-1/2 flex-wrap items-center gap-1 rounded-lg bg-gray-900 py-1.5 pl-3.5 pr-2 text-gray-50 shadow-lg animate-in fade-in slide-in-from-bottom-5 duration-200 ws-sm:w-auto sm:max-w-3xl lg:max-w-4xl"
        >
            <span className="font-bold tabular-nums whitespace-nowrap text-ui">{selectedCountLabel(selectedCount, systemLanguage)}</span>
            <button
                type="button"
                onClick={onSelectAllVisible}
                className="h-8 shrink-0 cursor-pointer whitespace-nowrap px-2 text-caption font-semibold text-inherit underline opacity-75 transition-opacity hover:opacity-100"
            >
                {areAllVisibleSelected
                    ? t("Deselect visible", "Zrušiť výber zobrazených", "Láthatók kijelölésének törlése")
                    : t(
                          `Select all visible (${visibleCount})`,
                          `Vybrať všetky zobrazené (${visibleCount})`,
                          `Összes látható kijelölése (${visibleCount})`,
                      )}
            </button>

            <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-current opacity-20 sm:block" />

            {/* Status */}
            <div className="relative">
                {trigger("status", t("Status", "Stav", "Státusz"))}
                {activeBulkMenu === "status" && (
                    <div role="menu" aria-label={t("Status", "Stav", "Státusz")} className={`${MENU_CARD} left-0 min-w-44`}>
                        {taskStatusOptions(taskStates, taskStateColors, t).map((option) => (
                            <button key={option.value} type="button" role="menuitem" onClick={() => onStatusChange(option.value)} className={MENU_ITEM}>
                                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />
                                <span>{option.label}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Priority */}
            <div className="relative">
                {trigger("priority", t("Priority", "Priorita", "Prioritás"))}
                {activeBulkMenu === "priority" && (
                    <div role="menu" aria-label={t("Priority", "Priorita", "Prioritás")} className={`${MENU_CARD} left-0 min-w-40`}>
                        {TASK_PRIORITIES.map((priority) => (
                            <button key={priority} type="button" role="menuitem" onClick={() => onPriorityChange(priority)} className={MENU_ITEM}>
                                <span aria-hidden="true" className="flex">
                                    <TaskPriorityFlag priority={priority} t={t} />
                                </span>
                                <span>{taskPriorityLabel(priority, t)}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Assignee */}
            <div className="relative">
                {trigger("assignee", t("Assignee", "Riešiteľ", "Felelős"))}
                {activeBulkMenu === "assignee" && (
                    <div
                        role="menu"
                        aria-label={t("Assignee", "Riešiteľ", "Felelős")}
                        className={`${MENU_CARD} left-0 max-h-56 min-w-48 overflow-y-auto`}
                    >
                        {allUsersList.map((name) => (
                            <button key={name} type="button" role="menuitem" onClick={() => onAssigneeChange(name)} className={MENU_ITEM}>
                                <UserAvatar name={name} />
                                <span className="min-w-0 flex-1 truncate">{name}</span>
                                {name === myName && (
                                    <span className="rounded bg-gray-100 px-1 py-0.5 text-micro font-semibold text-gray-500">{t("You", "Vy", "Ön")}</span>
                                )}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Deadline */}
            <div className="relative">
                {trigger("reschedule", t("Reschedule", "Termín", "Átütemezés"))}
                {activeBulkMenu === "reschedule" && (
                    <div
                        role="menu"
                        aria-label={t("Set deadline", "Nastaviť termín", "Határidő beállítása")}
                        className={`${MENU_CARD} right-0 w-62 gap-2.5 p-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2`}
                    >
                        <span className="type-overline text-gray-500">{t("Set deadline", "Nastaviť termín", "Határidő beállítása")}</span>
                        <div className="flex gap-1.5">
                            <button type="button" onClick={() => onReschedule(todayLocal())} className={QUICK_PICK}>
                                {t("Today", "Dnes", "Ma")}
                            </button>
                            <button type="button" onClick={() => onReschedule(todayLocalPlusDays(1))} className={QUICK_PICK}>
                                {t("Tomorrow", "Zajtra", "Holnap")}
                            </button>
                            <button type="button" onClick={() => onReschedule(todayLocalPlusDays(7))} className={`${QUICK_PICK} flex-[1.2]`}>
                                {t("+1 week", "+1 týždeň", "+1 hét")}
                            </button>
                        </div>
                        <div className="relative">
                            <button
                                type="button"
                                onClick={pickDate}
                                className="flex h-9 w-full items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-500 shadow-2xs transition-colors cursor-pointer hover:bg-gray-50"
                            >
                                <CalendarIcon className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
                                <span className="truncate">{t("Pick a date…", "Vybrať dátum…", "Dátum választása…")}</span>
                            </button>
                            <input
                                ref={dateInputRef}
                                type="date"
                                tabIndex={-1}
                                aria-label={t("Pick a date…", "Vybrať dátum…", "Dátum választása…")}
                                min={todayDateStr()}
                                onChange={(e) => {
                                    if (e.target.value) onReschedule(clampDeadline(e.target.value, todayDateStr()));
                                }}
                                className="pointer-events-none absolute inset-0 size-full opacity-0"
                            />
                        </div>
                    </div>
                )}
            </div>

            <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-current opacity-20 sm:block" />

            {hasActiveSelected && (
                <HoldToConfirmButton
                    tone="archive"
                    lang={systemLanguage}
                    onConfirm={onArchive}
                    what={t("selected tasks", "vybrané úlohy", "kiválasztott feladatok")}
                    title={t("Archive selected tasks", "Archivovať vybrané úlohy", "Kiválasztott feladatok archiválása")}
                    className={GHOST_BUTTON}
                    icon={<ArchiveIcon className="size-3.5" />}
                >
                    {t("Archive", "Archivovať", "Archiválás")}
                </HoldToConfirmButton>
            )}
            {hasArchivedSelected && (
                <button
                    type="button"
                    onClick={onRestore}
                    title={t("Restore selected tasks", "Obnoviť vybrané úlohy", "Kiválasztott feladatok visszaállítása")}
                    className={GHOST_BUTTON}
                >
                    <RotateCcw className="size-3.5" />
                    <span>{t("Restore", "Obnoviť", "Visszaállítás")}</span>
                </button>
            )}

            <HoldToConfirmButton
                tone="danger"
                lang={systemLanguage}
                onConfirm={onDelete}
                what={t("selected tasks", "vybrané úlohy", "kiválasztott feladatok")}
                title={t("Delete selected tasks", "Odstrániť vybrané úlohy", "Kiválasztott feladatok törlése")}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-rose-500/25 px-2.5 text-ui font-semibold text-inherit transition-colors hover:bg-rose-500/40"
                icon={<Trash2 className="size-3.5" />}
            >
                <span className="hidden sm:inline">{t("Delete", "Vymazať", "Törlés")}</span>
            </HoldToConfirmButton>

            <button
                type="button"
                onClick={onClearSelection}
                title={t("Clear selection", "Zrušiť výber", "Kijelölés törlése")}
                aria-label={t("Clear selection", "Zrušiť výber", "Kijelölés törlése")}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-inherit opacity-75 transition-all hover:bg-gray-50/15 hover:opacity-100"
            >
                <X className="size-4" />
            </button>
        </div>,
        document.body,
    );
};
