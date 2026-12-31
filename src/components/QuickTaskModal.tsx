import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Lead, Project, RecurringTaskTemplate, Task, TaskEmailReminder, TaskRecurrence, UserProfile } from "../types";
import type { Language } from "../utils/translations";
import { useTaskSettings } from "../hooks/useTaskSettings";
import { extractTagsFromText, type MentionEntity } from "./TaskPillText";
import { blockNotesToPlainText } from "../utils/blockNotes";
import { projectDisplayName } from "../utils/projects";
import { isClientRecord } from "../utils/clientRecord";
import { clampDeadline, todayStr } from "../utils/taskDeadline";
import { parseTaskLines } from "../utils/projectTasks";
import { withTaskReminder } from "../utils/taskReminders";
import { createDefaultRecurrence } from "./TaskRecurrenceFields";
import { useTaskDictation, type DictationResult } from "../hooks/useTaskDictation";
import { viewSizeScale } from "../utils/viewSize";
import { entityAccentStyle } from "../utils/entityAccent";
import { saveAdvancedTaskDraft } from "../utils/advancedTasksApi";
import { ComposerDescription } from "./tasks/composer/ComposerDescription";
import { ComposerDetails } from "./tasks/composer/ComposerDetails";
import { ComposerFooter } from "./tasks/composer/ComposerFooter";
import { ComposerHeader, ComposerListeningStrip } from "./tasks/composer/ComposerHeader";
import { ComposerProperties } from "./tasks/composer/ComposerProperties";
import { ComposerTitleField } from "./tasks/composer/ComposerTitleField";
import { ComposerVeil } from "./tasks/composer/ComposerVeil";
import { useComposerTitleRows } from "./tasks/composer/useComposerTitleRows";
import {
  createLabelFor,
  createdRecurringToast,
  createdToast,
  fold,
  parseLocalDate,
  showComposerToast,
  toLocalDateStr,
  type ComposerOrigin,
  type DictField,
  type Priority,
  type Translate,
} from "./tasks/composer/composerModel";

// The composer's shared helpers live with its sections; the callers keep importing them from here.
export { composerOriginFrom, showComposerToast } from "./tasks/composer/composerModel";
export type { ComposerOrigin } from "./tasks/composer/composerModel";

interface QuickTaskModalProps {
    /** Existing tasks, only to offer their tags in the # picker. */
    tasks: Task[];
    leads: Lead[];
    projects?: Project[];
    users: UserProfile[];
    taskStates: string[];
    systemLanguage: Language;
    /** The person creating the task; also the default assignee. */
    currentUserName: string;
    mailConfigured?: boolean;
    agencyEnabled?: boolean;
    leadStageGroups?: Record<string, string>;
    leadStateParents?: Record<string, string>;
    /** Pre-filled deadline (the calendar's "+" on a day); defaults to today. */
    initialDeadline?: string;
    /** Pre-filled entity links (kept free/editable in the composer). */
    initialRelatedLeadId?: string;
    initialRelatedProjectId?: string;
    initialRelatedAgencyWorkerId?: string;
    initialRelatedTicketId?: string;
    initialPriority?: Priority;
    /**
     * Text arriving from outside (a shortcut, the share target, the bookmarklet).
     * Fills the title on open; a new `id` while the form is already open adds the
     * text as another line, so a half-typed task is never overwritten.
     */
    incomingTitle?: { id: number; text: string };
    /** Receives the new tasks (one per title line); persisting them is the caller's job. */
    onCreate: (tasks: Task[]) => void;
    /**
     * Receives a recurring series template (one per title line) when "Repeat" is
     * on; the server generates its occurrences (see docs/RECURRING-TASKS.md).
     * Left out, the composer offers no "Repeat" option.
     */
    onCreateRecurring?: (template: RecurringTaskTemplate) => void;
    /** Opens with "Repeat" already on (the Recurring tab's "New recurring task"). */
    initialRepeat?: boolean;
    onClose: () => void;
    /** Renders in place (where the closed bar was) instead of floating under the header. */
    inline?: boolean;
    /** Tighter vertical spacing for embedded entity panels (tickets, clients, projects). */
    compact?: boolean;
    /** The button that opened it; the card grows out of it and shrinks back into it. */
    origin?: ComposerOrigin;
    /** Start dictating as soon as it opens (the bar's "Dictate" button). */
    startDictation?: boolean;
}

/**
 * New-task composer, the "Nová úloha" window. By default a card that floats
 * under the header, opened by the header button on any page without
 * navigating. With `inline` it takes the place of the Tasks page's closed bar.
 *
 * This file keeps the state, the dictation, the open / close motion and the create step; the body
 * (title, description, properties, details, footer) is built from the sections in
 * `tasks/composer/`. One card for typing and dictating: the header's Dictate button records,
 * the server transcribes, and the fields fill in (marked "from dictation") for
 * review. Several title lines are several tasks; the shared settings below
 * apply to all of them.
 */
export const QuickTaskModal: React.FC<QuickTaskModalProps> = ({
    tasks,
    leads,
    projects = [],
    users,
    taskStates,
    systemLanguage,
    currentUserName,
    mailConfigured = true,
    agencyEnabled = false,
    leadStageGroups,
    leadStateParents,
    initialDeadline,
    initialRelatedLeadId,
    initialRelatedProjectId,
    initialRelatedAgencyWorkerId,
    initialRelatedTicketId,
    initialPriority,
    incomingTitle,
    onCreate,
    onCreateRecurring,
    initialRepeat = false,
    onClose,
    inline = false,
    compact = false,
    origin,
    startDictation = false,
}) => {
    const t: Translate = (en, sk, hu) => (systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en);
    const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

    /* ----------------------------- form state ----------------------------- */
    const [title, setTitle] = useState(() => incomingTitle?.text ?? "");
    // StrictMode runs effects twice; remember which delivery was applied already.
    const appliedIncomingRef = useRef<number | null>(incomingTitle?.id ?? null);
    useEffect(() => {
        if (!incomingTitle || appliedIncomingRef.current === incomingTitle.id) return;
        appliedIncomingRef.current = incomingTitle.id;
        if (!incomingTitle.text) return;
        setTitle((prev) => (prev.trim() ? prev.replace(/\s+$/, "") + "\n" + incomingTitle.text : incomingTitle.text));
    }, [incomingTitle]);

    const [description, setDescription] = useState("");
    const [priority, setPriority] = useState<Priority>(initialPriority || "medium");
    const [deadline, setDeadline] = useState(() => clampDeadline(initialDeadline || toLocalDateStr(new Date()), todayStr()));
    const [deadlineTime, setDeadlineTime] = useState("16:00");
    const [relatedLeadId, setRelatedLeadId] = useState(initialRelatedLeadId || "");
    const [relatedProjectId, setRelatedProjectId] = useState(initialRelatedProjectId || "");
    const [relatedAgencyWorkerId, setRelatedAgencyWorkerId] = useState(initialRelatedAgencyWorkerId || "");
    const [category, setCategory] = useState("");
    const [isLocking, setIsLocking] = useState(false);
    const { offerConclusion, defaultRequiresConclusion } = useTaskSettings();
    const [requiresConclusion, setRequiresConclusion] = useState(() => Boolean(defaultRequiresConclusion));
    const [emailReminders, setEmailReminders] = useState<Task["emailReminders"]>(undefined);
    const [assignedUser, setAssignedUser] = useState(currentUserName || users[0]?.name || "");
    const canRepeat = Boolean(onCreateRecurring);
    const [repeat, setRepeat] = useState(() => canRepeat && Boolean(initialRepeat));
    const [recurrence, setRecurrence] = useState<TaskRecurrence>(() =>
        createDefaultRecurrence(initialDeadline || toLocalDateStr(new Date())),
    );
    const toggleRepeat = () =>
        setRepeat((on) => {
            // A fresh rule starts from the deadline that is set at the time.
            if (!on) setRecurrence(createDefaultRecurrence(deadline));
            return !on;
        });

    const lineCount = parseTaskLines(title).length;
    const manyTasks = lineCount > 1;
    const isMulti = title.split("\n").length > 1;

    /* ------------------------------ dictation ----------------------------- */
    const [dictated, setDictated] = useState<Set<DictField>>(() => new Set());
    const [fillKey, setFillKey] = useState(0);
    const [descResetKey, setDescResetKey] = useState(0);
    const [stripLeaving, setStripLeaving] = useState(false);
    const usedDictationRef = useRef(false);
    const clearDictated = (field: DictField) =>
        setDictated((prev) => {
            if (!prev.has(field)) return prev;
            const next = new Set(prev);
            next.delete(field);
            return next;
        });

    const leadNames = useMemo(
        () =>
            Array.from(new Set(leads.filter((l) => !l.archived && l.name).map((l) => l.name))).slice(0, 400),
        [leads],
    );
    const userNames = useMemo(() => users.map((u) => u.name), [users]);

    const applyDictation = (result: DictationResult) => {
        const items = result.tasks.filter((item) => String(item.title || "").trim());
        if (items.length === 0) return;
        const first = items[0];
        const filled = new Set<DictField>(["title"]);
        if (items.length > 1) {
            setTitle(items.map((item) => String(item.title).trim()).join("\n"));
            setDescription("");
        } else {
            setTitle(String(first.title).trim());
            if (first.description && String(first.description).trim()) {
                setDescription(String(first.description).trim());
                filled.add("description");
            }
        }
        if (first.deadline && parseLocalDate(first.deadline)) {
            setDeadline(clampDeadline(first.deadline, todayStr()));
            filled.add("deadline");
        }
        if (first.deadlineTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(first.deadlineTime)) {
            setDeadlineTime(first.deadlineTime);
            filled.add("time");
        }
        const prio = first.priority === "high" || first.priority === "urgent" ? "high" : first.priority === "low" ? "low" : "medium";
        setPriority(prio);
        filled.add("priority");
        if (first.assignedTo) {
            const match = users.find((u) => fold(u.name) === fold(String(first.assignedTo)));
            if (match) {
                setAssignedUser(match.name);
                filled.add("assignee");
            }
        }
        if (first.lead) {
            const wanted = fold(String(first.lead));
            const live = leads.filter((l) => !l.archived);
            const match =
                live.find((l) => fold(l.name) === wanted) ||
                live.find((l) => fold(l.name).includes(wanted) || (wanted.length > 3 && wanted.includes(fold(l.name))));
            if (match) {
                setRelatedLeadId(match.id);
                filled.add("lead");
            }
        }
        usedDictationRef.current = true;
        setDictated(filled);
        setFillKey((k) => k + 1);
    };

    const pendingResultRef = useRef<DictationResult | null>(null);
    const foldStrip = (then?: () => void) => {
        setStripLeaving(true);
        window.setTimeout(() => {
            setStripLeaving(false);
            then?.();
        }, 420);
    };
    const dictation = useTaskDictation({
        language: systemLanguage,
        users: userNames,
        leads: leadNames,
        t,
        onResult: (result) => {
            pendingResultRef.current = result;
            // Play the finish animation first, then hand the fields their values.
            foldStrip(() => {
                if (pendingResultRef.current) applyDictation(pendingResultRef.current);
                pendingResultRef.current = null;
            });
        },
        onError: (message) => {
            foldStrip();
            (window as any).showToast?.(message, "error");
        },
    });
    const isRecording = dictation.phase === "recording";
    const isProcessing = dictation.phase === "processing";
    const showStrip = isRecording || isProcessing || stripLeaving;

    /* ----------------------------- title lines ---------------------------- */
    const titleRows = useComposerTitleRows({
        title,
        setTitle,
        clearTitleDictation: () => clearDictated("title"),
        onEnter: () => createTasks(true),
    });
    const { singleRef, focusRow } = titleRows;

    // Typing starts in the title, unless the card opened to dictate.
    useEffect(() => {
        if (startDictation) return;
        const id = window.setTimeout(() => singleRef.current?.focus(), 0);
        return () => window.clearTimeout(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const startedDictationRef = useRef(false);
    useEffect(() => {
        if (!startDictation || startedDictationRef.current) return;
        startedDictationRef.current = true;
        void dictation.start();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startDictation]);

    /* ------------------------------- motion ------------------------------- */
    const cardRef = useRef<HTMLElement | null>(null);
    const [motion, setMotion] = useState<null | {
        from: string;
        box: { left: number; top: number; width: number; height: number };
        cx: number;
        cy: number;
    }>(null);
    const [entering, setEntering] = useState(!!origin);
    const [closing, setClosing] = useState(false);
    const closeTimerRef = useRef<number | null>(null);

    useLayoutEffect(() => {
        if (!origin || !cardRef.current) {
            setEntering(false);
            return;
        }
        const card = cardRef.current.getBoundingClientRect();
        const w = Math.min(origin.rect.width, card.width);
        const h = Math.min(origin.rect.height, card.height);
        // The button's rect in the card's coordinates, kept inside the card: a
        // header button above a floating card grows down out of the card's top edge.
        const left = Math.max(0, Math.min(origin.rect.left - card.left, card.width - w));
        const top = Math.max(0, Math.min(origin.rect.top - card.top, card.height - h));
        const right = card.width - left - w;
        const bottom = card.height - top - h;
        setMotion({
            from: `inset(${top}px ${right}px ${bottom}px ${left}px round 16px)`,
            box: { left, top, width: w, height: h },
            cx: Math.max(0, Math.min(origin.x - card.left, card.width)),
            cy: Math.max(0, Math.min(origin.y - card.top, card.height)),
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => () => {
        if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    }, []);

    /** Where the toast goes: under the bar the card shrinks back into, or over the card. */
    const toastAnchor = (stayingOpen: boolean): { x: number; y: number } | undefined => {
        const card = cardRef.current?.getBoundingClientRect();
        if (!card) return undefined;
        const scale = viewSizeScale();
        if (stayingOpen) {
            const below = card.bottom + 12 * scale;
            return { x: card.left + card.width / 2, y: Math.min(below, window.innerHeight - 56 * scale) };
        }
        if (motion && origin && origin.kind !== "plain") {
            return { x: card.left + card.width / 2, y: card.top + motion.box.top + motion.box.height + 20 * scale };
        }
        return { x: card.left + card.width / 2, y: card.top + 20 * scale };
    };

    const requestClose = useCallback(
        (toast?: string) => {
            if (closing) return;
            dictation.cancel();
            const anchor = toast ? toastAnchor(false) : undefined;
            if (!motion) {
                onClose();
                if (toast) showComposerToast(toast, anchor);
                return;
            }
            setClosing(true);
            closeTimerRef.current = window.setTimeout(() => {
                onClose();
                if (toast) showComposerToast(toast, anchor);
            }, 340);
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [closing, motion, onClose],
    );

    // Escape closes the card, unless a dropdown or pop-over inside it took the key (it stops or prevents it).
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            requestClose();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [requestClose]);

    /* --------------------------- tags & mentions -------------------------- */
    const existingTags = useMemo(() => {
        const tagSet = new Set<string>();
        tasks.forEach((tk) => {
            (tk.tags || []).forEach((tag) => tagSet.add(tag));
            extractTagsFromText(tk.title || "").forEach((tag) => tagSet.add(tag));
            extractTagsFromText(blockNotesToPlainText(tk.description || "")).forEach((tag) => tagSet.add(tag));
        });
        return Array.from(tagSet).sort();
    }, [tasks]);

    const leadsById = useMemo(() => {
        const map = new Map<string, Lead>();
        for (const l of leads) map.set(String(l.id), l);
        return map;
    }, [leads]);

    const mentionEntities: MentionEntity[] = useMemo(() => {
        const list: MentionEntity[] = users.map((u) => ({
            id: u.name,
            name: u.name,
            type: "user",
            detail: u.role || "Team member",
        }));
        const untitled = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
        projects.forEach((p) => {
            const lead = p.leadId ? leadsById.get(String(p.leadId)) : undefined;
            list.push({
                id: p.id,
                name: projectDisplayName(p, lead ? [lead] : [], untitled),
                type: "project",
                detail: p.status || "Project",
            });
        });
        leads.forEach((l) => {
            list.push(
                isClientRecord(l)
                    ? { id: l.id, name: l.name, type: "client", detail: l.city || "Client" }
                    : { id: l.id, name: l.name, type: "lead", detail: l.status || "Lead" },
            );
        });
        return list;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [users, projects, leads, leadsById, systemLanguage]);

    const onAssignEntity = (entity: MentionEntity) => {
        if (entity.type === "user") {
            setAssignedUser(entity.name);
            clearDictated("assignee");
        } else if (entity.type === "project") {
            setRelatedProjectId(entity.id);
        } else if (entity.type === "client" || entity.type === "lead") {
            setRelatedLeadId(entity.id);
            clearDictated("lead");
        }
    };

    /* ------------------------------- create ------------------------------- */
    const createTasks = (closeAfterCreate: boolean) => {
        // One task per line: blank lines skipped, a pasted list marker ("- ", "1. ", "[ ] ") dropped.
        const lines = parseTaskLines(title);
        if (lines.length === 0) {
            (window as any).showToast?.(
                t("Please enter a task title!", "Prosím zadajte názov úlohy!", "Kérjük, adja meg a feladat címét!"),
                "warning",
            );
            focusRow(0, 0);
            return;
        }
        if (isRecording || isProcessing) dictation.cancel();

        const now = Date.now();

        // "Repeat": each line becomes a series template; the server creates its tasks.
        if (repeat && onCreateRecurring) {
            lines.forEach((line, index) => {
                onCreateRecurring({
                    id: `task-template-${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    title: line,
                    description: index === 0 ? description.trim() : "",
                    tags: Array.from(new Set([...extractTagsFromText(line), ...(index === 0 ? extractTagsFromText(blockNotesToPlainText(description)) : [])])),
                    priority,
                    deadline: null,
                    deadlineTime: deadlineTime || null,
                    owner: assignedUser || currentUserName,
                    createdBy: currentUserName,
                    createdAt: new Date().toISOString(),
                    assignedUsers: assignedUser ? [assignedUser] : [],
                    relatedLeadId: relatedLeadId || null,
                    relatedProjectId: relatedProjectId || null,
                    relatedAgencyWorkerId: relatedAgencyWorkerId || null,
                    category: category || null,
                    isLocking: relatedLeadId ? isLocking : false,
                    emailReminders,
                    requiresConclusion: offerConclusion && requiresConclusion ? true : undefined,
                    recurrence,
                });
            });
            requestClose(createdRecurringToast(t, lines.length));
            return;
        }

        const created: Task[] = lines.map((line, index) => ({
            id: `task-${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
            title: line,
            // The description hides once a second line appears; whatever was
            // typed before that still belongs to the first task.
            description: index === 0 ? description.trim() : "",
            tags: Array.from(new Set([...extractTagsFromText(line), ...(index === 0 ? extractTagsFromText(blockNotesToPlainText(description)) : [])])),
            status: taskStates[0] || "New",
            priority,
            deadline,
            deadlineTime: deadlineTime || undefined,
            owner: assignedUser,
            createdBy: currentUserName,
            assignedUsers: assignedUser ? [assignedUser] : [],
            relatedLeadId: relatedLeadId || undefined,
            relatedProjectId: relatedProjectId || undefined,
            relatedAgencyWorkerId: relatedAgencyWorkerId || undefined,
            relatedTicketId: initialRelatedTicketId || undefined,
            category: category || undefined,
            isLocking: relatedLeadId ? isLocking : false,
            emailReminders,
            // Only while the setting offers it: a stale tick must not outlive the setting.
            requiresConclusion: offerConclusion && requiresConclusion ? true : undefined,
            ...(usedDictationRef.current ? { isAiGenerated: true } : {}),
        }));

        onCreate(created);
        const toast = createdToast(t, created.length);

        if (closeAfterCreate) {
            requestClose(toast);
        } else {
            // Keep the composer open for the next task: clear the title and refocus.
            showComposerToast(toast, toastAnchor(true));
            setTitle("");
            setDescription("");
            setDescResetKey((k) => k + 1);
            setDictated(new Set());
            usedDictationRef.current = false;
            setRequiresConclusion(Boolean(defaultRequiresConclusion));
            setCategory("");
            focusRow(0, 0);
        }
    };

    if (!inline && typeof document === "undefined") return null;

    /* -------------------------------- render ------------------------------ */
    const rise = (delay: number) =>
        entering ? { className: "nt-rise", style: { animationDelay: `${delay}ms` } as React.CSSProperties } : { className: "", style: undefined };

    const cardMotionClass = motion ? (closing ? "nt-shrink" : entering ? "nt-grow" : "") : "";
    const cardStyle: React.CSSProperties | undefined = motion
        ? ({ ["--nt-from" as string]: motion.from } as React.CSSProperties)
        : origin
          ? { opacity: 0 } // measured before paint; opacity (not visibility) keeps autofocus working
          : undefined;
    const showVeil = !!motion && origin?.kind !== "plain" && (entering || closing);

    const pad = compact ? "px-4 pb-3" : "px-5 pb-4";
    const panel = (
        <section
            ref={cardRef as React.RefObject<HTMLElement>}
            aria-labelledby="nt-title"
            {...(inline ? {} : { role: "dialog", "aria-modal": false })}
            onAnimationEnd={(e) => {
                if (e.target === e.currentTarget && e.animationName === "nt-grow") setEntering(false);
            }}
            style={{
                ...cardStyle,
                ...entityAccentStyle("tasks"),
                boxShadow: compact
                    ? "0 0 0 1px color-mix(in oklab, var(--entity-accent) 18%, transparent), 0 6px 20px -4px color-mix(in oklab, var(--entity-accent) 22%, transparent)"
                    : "0 0 0 1px color-mix(in oklab, var(--entity-accent) 22%, transparent), 0 12px 32px -6px color-mix(in oklab, var(--entity-accent) 26%, transparent), 0 4px 12px -2px rgba(15, 23, 42, 0.08)",
                backgroundImage:
                    "radial-gradient(110% 45% at 50% 0%, color-mix(in oklab, var(--entity-accent) 8%, transparent), transparent 72%)",
            }}
            className={`@container bg-white border border-entity-border rounded-lg ${compact ? "shadow-sm" : "shadow-xl"} overflow-hidden flex flex-col ${cardMotionClass || (origin ? "" : "nt-rise")} ${
                inline
                    ? "relative w-full"
                    : "fixed top-22.5 right-2 sm:right-4 md:right-6 z-[100000] w-[calc(100vw-1rem)] sm:w-[calc(100vw-2rem)] max-w-160 max-h-[calc(100vh-6.5rem)]"
            }`}
        >
            <form
                data-quick-task-form
                noValidate
                onSubmit={(e) => {
                    e.preventDefault();
                    createTasks(true);
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        createTasks(true);
                    }
                }}
                className="flex flex-col min-h-0"
            >
                <ComposerHeader
                    t={t}
                    compact={compact}
                    manyTasks={manyTasks}
                    isRecording={isRecording}
                    isProcessing={isProcessing}
                    seconds={dictation.seconds}
                    dictatedFilled={dictated.size > 0}
                    onToggleDictation={() => (isRecording ? void dictation.stop() : void dictation.start())}
                    onOpenAdvanced={() => {
                        saveAdvancedTaskDraft({
                            title,
                            description,
                            priority,
                            deadline,
                            deadlineTime,
                            assignees: assignedUser ? [assignedUser] : [],
                            relatedLeadId: relatedLeadId || undefined,
                            relatedProjectId: relatedProjectId || undefined,
                            relatedTicketId: initialRelatedTicketId || undefined,
                            relatedAgencyWorkerId: relatedAgencyWorkerId || undefined,
                            category: category || undefined,
                            requiresConclusion,
                        });
                        requestClose();
                        if (typeof window !== "undefined") {
                            window.location.hash = "#tasks/advanced/new";
                        }
                    }}
                    onClose={() => requestClose()}
                />

                {showStrip && (
                    <ComposerListeningStrip
                        t={t}
                        leaving={stripLeaving}
                        isRecording={isRecording}
                        levels={dictation.levels}
                        liveText={dictation.liveText}
                    />
                )}

                <div className={`flex flex-col min-h-0 ${inline ? "" : "overflow-y-auto"}`}>
                    <div className={`flex flex-col ${compact ? "gap-2.5" : "gap-3.5"} ${pad} ${rise(200).className}`} style={rise(200).style}>
                        <ComposerTitleField
                            t={t}
                            title={title}
                            setTitle={setTitle}
                            clearTitleDictation={() => clearDictated("title")}
                            dictated={dictated.has("title")}
                            fillKey={fillKey}
                            autoFocus={!startDictation}
                            lineCount={lineCount}
                            rows={titleRows}
                            existingTags={existingTags}
                            mentionEntities={mentionEntities}
                            onAssignEntity={onAssignEntity}
                        />
                        {!isMulti && (
                            <ComposerDescription
                                t={t}
                                language={systemLanguage}
                                description={description}
                                setDescription={(next) => {
                                    setDescription(next);
                                    clearDictated("description");
                                }}
                                dictated={dictated.has("description")}
                                resetKey={`desc-${fillKey}-${descResetKey}`}
                                exportTitle={title.split("\n")[0]}
                                compact={compact}
                            />
                        )}
                    </div>

                    <div className={rise(240).className} style={rise(240).style}>
                        <ComposerProperties
                            t={t}
                            language={systemLanguage}
                            users={users}
                            priority={priority}
                            onPriority={(next) => {
                                setPriority(next);
                                clearDictated("priority");
                            }}
                            assignee={assignedUser}
                            onAssignee={(name) => {
                                setAssignedUser(name);
                                clearDictated("assignee");
                            }}
                            deadline={deadline}
                            deadlineTime={deadlineTime}
                            onDeadline={(date) => {
                                // A new task is created today: its deadline cannot lie before it.
                                if (!date) return;
                                setDeadline(clampDeadline(date, todayStr()));
                                clearDictated("deadline");
                            }}
                            onDeadlineTime={(time) => {
                                setDeadlineTime(time);
                                clearDictated("time");
                            }}
                            repeat={repeat}
                            dictated={{
                                priority: dictated.has("priority"),
                                assignee: dictated.has("assignee"),
                                deadline: dictated.has("deadline") || dictated.has("time"),
                            }}
                            compact={compact}
                        />
                    </div>

                    <div className={rise(280).className} style={rise(280).style}>
                        <ComposerDetails
                            t={t}
                            language={systemLanguage}
                            compact={compact}
                            leads={leads}
                            projects={projects}
                            users={users}
                            currentUserName={currentUserName}
                            mailConfigured={mailConfigured}
                            agencyEnabled={agencyEnabled}
                            leadStageGroups={leadStageGroups}
                            leadStateParents={leadStateParents}
                            relatedLeadId={relatedLeadId}
                            onLead={(id) => {
                                setRelatedLeadId(id);
                                clearDictated("lead");
                                if (!id) setIsLocking(false);
                            }}
                            leadDictated={dictated.has("lead")}
                            relatedProjectId={relatedProjectId}
                            onProject={setRelatedProjectId}
                            relatedAgencyWorkerId={relatedAgencyWorkerId}
                            onAgencyWorker={setRelatedAgencyWorkerId}
                            category={category}
                            onCategory={setCategory}
                            canRepeat={canRepeat}
                            repeat={repeat}
                            onToggleRepeat={toggleRepeat}
                            recurrence={recurrence}
                            onRecurrence={setRecurrence}
                            offerConclusion={offerConclusion}
                            requiresConclusion={requiresConclusion}
                            onRequiresConclusion={setRequiresConclusion}
                            emailReminders={emailReminders}
                            onSetReminder={(when: TaskEmailReminder | null) =>
                                setEmailReminders(withTaskReminder(emailReminders, currentUserName, when))
                            }
                            deadline={deadline}
                            deadlineTime={deadlineTime}
                            isLocking={isLocking}
                            onLocking={setIsLocking}
                            dictatedNote={
                                dictated.has("deadline") ||
                                dictated.has("time") ||
                                dictated.has("priority") ||
                                dictated.has("lead") ||
                                dictated.has("assignee")
                            }
                        />
                    </div>
                </div>

                <div className={`shrink-0 ${rise(360).className}`} style={rise(360).style}>
                    <ComposerFooter
                        t={t}
                        compact={compact}
                        ctrlKeys={isMac ? "⌘" : "Ctrl"}
                        manyTasks={manyTasks}
                        repeat={repeat}
                        createLabel={createLabelFor(t, lineCount, manyTasks, repeat)}
                        onCancel={() => requestClose()}
                        onCreateNext={() => createTasks(false)}
                    />
                </div>
            </form>

            {showVeil && motion && <ComposerVeil t={t} origin={origin} closing={closing} box={motion.box} cx={motion.cx} cy={motion.cy} />}
        </section>
    );

    if (inline) return panel;

    return createPortal(
        <>
            {/* Transparent catcher below the header: a click outside closes the card, the header stays usable. */}
            <div onClick={() => requestClose()} className="fixed inset-x-0 bottom-0 top-20 z-[100000]" aria-hidden="true" />
            {panel}
        </>,
        document.body,
    );
};
