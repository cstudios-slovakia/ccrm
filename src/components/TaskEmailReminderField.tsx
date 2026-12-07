import React, { useState } from "react";
import { Bell, Check, History, Plus, X } from "lucide-react";
import type { Task, TaskEmailReminder, TaskReminderAnchor, TaskReminderSpec, TaskReminderUnit, TaskReminderValue, UserProfile } from "../types";
import type { Language } from "../utils/translations";
import type { Translate } from "../utils/taskLabels";
import {
    TASK_EMAIL_REMINDERS,
    TASK_REMINDER_AMOUNT_MAX,
    TASK_REMINDER_UNITS,
    firstCustomTaskReminder,
    lastCustomReminderStorageKey,
    normalizeTaskReminderSpec,
    taskReminderSpecKey,
    taskReminderSpecs,
    taskReminderState,
    withTaskReminder,
} from "../utils/taskReminders";

type CustomSpec = Extract<TaskReminderSpec, { kind: "custom" }>;
type ReminderTask = Pick<Task, "deadline" | "deadlineTime" | "emailReminders"> & { startDate?: string | null };

interface TaskEmailReminderFieldProps {
    /** The task as it stands in the form, for its dates and reminder map. */
    task: ReminderTask;
    onChange: (reminders: Task["emailReminders"]) => void;
    /** The signed-in user — "me" in "Remind me". */
    currentUserName: string;
    users: UserProfile[];
    systemLanguage: Language;
    t: Translate;
    disabled?: boolean;
    /**
     * False when Settings → Email Server has no outgoing mail server, so the
     * server cannot e-mail the reminder. Left out, the field does not warn.
     */
    mailConfigured?: boolean;
    /** Other tasks, to offer the last custom reminder this user set when the browser remembers none. */
    knownTasks?: ReadonlyArray<Pick<Task, "emailReminders">>;
    /** Inside a card that carries the "Remind me" title itself: no tinted box, no heading. */
    bare?: boolean;
}

const LOCALES: Record<string, string> = { sk: "sk-SK", hu: "hu-HU", en: "en-GB" };

const formatWhen = (at: Date, systemLanguage: Language, t: Translate) => {
    const locale = LOCALES[systemLanguage] || LOCALES.en;
    const day = at.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "numeric" });
    const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    return t(`${day} at ${time}`, `${day} o ${time}`, `${day} ${time}`);
};

/** "2 hours before the deadline", in the given language. */
const customReminderLabel =(spec: CustomSpec, t: Translate): string => {
    const n = spec.amount;
    const few = n >= 2 && n <= 4;
    const units: Record<TaskReminderUnit, [string, string, string]> = {
        minutes: [n === 1 ? "minute" : "minutes", n === 1 ? "minútu" : few ? "minúty" : "minút", "perccel"],
        hours: [n === 1 ? "hour" : "hours", n === 1 ? "hodinu" : few ? "hodiny" : "hodín", "órával"],
        days: [n === 1 ? "day" : "days", n === 1 ? "deň" : few ? "dni" : "dní", "nappal"],
        weeks: [n === 1 ? "week" : "weeks", n === 1 ? "týždeň" : few ? "týždne" : "týždňov", "héttel"],
    };
    const [en, sk, hu] = units[spec.unit];
    const start = spec.anchor === "start";
    const before = spec.direction === "before";
    const anchorEn = `${before ? "before" : "after"} ${start ? "the start" : "the deadline"}`;
    const anchorSk = before ? (start ? "pred začiatkom" : "pred termínom") : start ? "po začiatku" : "po termíne";
    const anchorHu = `${start ? "a kezdés" : "a határidő"} ${before ? "előtt" : "után"}`;
    const time = spec.time ? t(` at ${spec.time}`, ` o ${spec.time}`, `, ${spec.time}-kor`) : "";
    return t(`${n} ${en} ${anchorEn}`, `${n} ${sk} ${anchorSk}`, `${n} ${hu} ${anchorHu}`) + time;
};

const presetLabel = (when: TaskEmailReminder, t: Translate) => {
    switch (when) {
        case "morning":
            return t("In the morning", "Ráno v ten deň", "Aznap reggel");
        case "1h":
            return t("1 hour before", "1 hodinu pred", "1 órával előtte");
        case "1d":
            return t("1 day before", "1 deň pred", "1 nappal előtte");
    }
};

/** One spec's status line: when it fires, or why it will not. */
const specStatus = (
    task: ReminderTask,
    spec: TaskReminderSpec,
    systemLanguage: Language,
    t: Translate,
): { tone: "info" | "now" | "warn"; text: string } => {
    const s = taskReminderState(task, spec);
    const start = spec.anchor === "start";
    if (s.state === "no-date") {
        return {
            tone: "warn",
            text: start
                ? t("The task has no start date.", "Úloha nemá dátum začiatku.", "A feladatnak nincs kezdési dátuma.")
                : t("The task has no deadline.", "Úloha nemá termín.", "A feladatnak nincs határideje."),
        };
    }
    if (s.state === "missed") {
        const after = spec.kind === "custom" && spec.direction === "after";
        return {
            tone: "warn",
            text: after
                ? t("Its time is long past — it will not be sent.", "Jeho čas dávno prešiel — neodošle sa.", "Az ideje rég elmúlt — nem küldjük el.")
                : start
                  ? t("The start date has passed — it will not be sent.", "Začiatok už prešiel — neodošle sa.", "A kezdés már elmúlt — nem küldjük el.")
                  : t("The deadline has passed — it will not be sent.", "Termín už uplynul — neodošle sa.", "A határidő már lejárt — nem küldjük el."),
        };
    }
    if (s.state === "due-now") {
        return { tone: "now", text: t("Its time has passed, so it goes out right away.", "Čas už prešiel, odošle sa hneď.", "Az ideje elmúlt, azonnal elküldjük.") };
    }
    const timeless = spec.kind === "1h" && (start || !task.deadlineTime);
    return {
        tone: "info",
        text:
            formatWhen(s.at, systemLanguage, t) +
            (timeless ? " · " + t("no time set, so in the morning", "bez času, preto ráno", "nincs időpont, ezért reggel") : ""),
    };
};

/** Warnings that apply to every reminder: nowhere to send, or no mail server. */
const deliveryWarning = (myEmail: string, mailConfigured: boolean, t: Translate): string | null => {
    if (!myEmail) {
        return t(
            "Your profile has no e-mail address, so the e-mail part can't be sent. You'll still get the reminder in the app, and as a push if enabled.",
            "Váš profil nemá e-mailovú adresu, preto sa e-mail neodošle. Pripomienku však dostanete v aplikácii a ako push, ak ho máte zapnutý.",
            "A profiljában nincs e-mail-cím, így az e-mail nem küldhető el. Az emlékeztetőt így is megkapja az alkalmazásban, és push-értesítésként, ha be van kapcsolva.",
        );
    }
    if (!mailConfigured) {
        return t(
            "No outgoing mail server is set up (Settings → Email Server), so the e-mail part can't be sent yet. You'll still get the reminder in the app, and as a push if enabled.",
            "Nie je nastavený server odchádzajúcej pošty (Nastavenia → E-mailový server), preto sa e-mail zatiaľ neodošle. Pripomienku však dostanete v aplikácii a ako push, ak ho máte zapnutý.",
            "Nincs beállítva kimenő levelezőszerver (Beállítások → E-mail szerver), ezért az e-mail egyelőre nem küldhető el. Az emlékeztetőt így is megkapja az alkalmazásban, és push-értesítésként, ha be van kapcsolva.",
        );
    }
    return null;
};

/**
 * What the reminder will actually do: exactly when it goes out, or why it
 * cannot be sent. Used by the new-task composer, which offers one preset.
 */
export const taskEmailReminderHint = ({
    task,
    mine,
    myEmail,
    mailConfigured,
    systemLanguage,
    t,
}: {
    task: Pick<Task, "deadline" | "deadlineTime"> & { startDate?: string | null };
    mine: TaskReminderValue | undefined;
    myEmail: string;
    mailConfigured: boolean;
    systemLanguage: Language;
    t: Translate;
}): { tone: "warn" | "info"; text: string } | null => {
    const spec = taskReminderSpecs(mine)[0];
    if (!spec) return null;
    const warning = deliveryWarning(myEmail, mailConfigured, t);
    if (warning) return { tone: "warn", text: warning };
    const s = taskReminderState(task, spec);
    if (s.state === "no-date") return null;
    if (s.state === "missed") {
        return {
            tone: "warn",
            text: t(
                "The deadline has already passed — no reminder will be sent.",
                "Termín už uplynul — upozornenie sa neodošle.",
                "A határidő már lejárt — nem küldünk emlékeztetőt.",
            ),
        };
    }
    if (s.state === "due-now") {
        return {
            tone: "info",
            text: t(
                `The reminder time has passed, so it goes out right away to ${myEmail}.`,
                `Čas upozornenia už prešiel, odošle sa hneď na ${myEmail}.`,
                `Az emlékeztető ideje már elmúlt, azonnal elküldjük ide: ${myEmail}.`,
            ),
        };
    }
    const locale = LOCALES[systemLanguage] || LOCALES.en;
    const day = s.at.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "numeric" });
    const time = s.at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    const noTime = spec.kind === "1h" && spec.anchor === "deadline" && !task.deadlineTime;
    return {
        tone: "info",
        text:
            t(`Sent ${day} at ${time} to ${myEmail}.`, `Príde ${day} o ${time} na ${myEmail}.`, `Érkezik: ${day} ${time}, ide: ${myEmail}.`) +
            (noTime
                ? " " +
                  t(
                      "The task has no deadline time, so it goes out in the morning.",
                      "Úloha nemá čas termínu, preto príde ráno.",
                      "A feladatnak nincs határidő-időpontja, ezért reggel érkezik.",
                  )
                : ""),
    };
};

const testKey = (spec: TaskReminderSpec) => taskReminderSpecKey(spec).replace(/[^a-z0-9]+/gi, "-");

const readLastCustom = (userName: string): CustomSpec | null => {
    if (!userName || typeof window === "undefined") return null;
    try {
        const spec = normalizeTaskReminderSpec(JSON.parse(window.localStorage.getItem(lastCustomReminderStorageKey(userName)) || "null"));
        return spec && spec.kind === "custom" ? spec : null;
    } catch {
        return null;
    }
};

const rememberLastCustom = (userName: string, spec: CustomSpec) => {
    try {
        window.localStorage.setItem(lastCustomReminderStorageKey(userName), JSON.stringify(spec));
    } catch {
        /* private mode or full storage: the suggestion falls back to other tasks */
    }
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500";

/** The small Start | Deadline switch of one row. */
const AnchorSwitch: React.FC<{
    value: TaskReminderAnchor;
    onChange: (anchor: TaskReminderAnchor) => void;
    hasStart: boolean;
    disabled: boolean;
    t: Translate;
    testId: string;
}> = ({ value, onChange, hasStart, disabled, t, testId }) => {
    const noStart = t("The task has no start date", "Úloha nemá dátum začiatku", "A feladatnak nincs kezdési dátuma");
    return (
        <div
            role="radiogroup"
            aria-label={t("Count from", "Počítať od", "Viszonyítás")}
            className="inline-flex shrink-0 rounded-md border border-indigo-100 bg-white p-0.5"
        >
            {(["start", "deadline"] as const).map((anchor) => {
                const off = disabled || (anchor === "start" && !hasStart);
                const active = value === anchor;
                return (
                    <button
                        key={anchor}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-disabled={off || undefined}
                        title={anchor === "start" && !hasStart ? noStart : undefined}
                        data-testid={`${testId}-${anchor}`}
                        onClick={() => !off && onChange(anchor)}
                        className={`px-1.5 py-0.5 rounded text-micro font-semibold leading-tight transition-all ${focusRing} ${
                            active
                                ? "bg-indigo-600 text-white shadow-sm"
                                : off
                                  ? "text-slate-300 cursor-not-allowed"
                                  : "text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 active:scale-95"
                        }`}
                    >
                        {anchor === "start" ? t("Start", "Začiatok", "Kezdés") : t("Deadline", "Termín", "Határidő")}
                    </button>
                );
            })}
        </div>
    );
};

/**
 * "Remind me" — a multi-select list of reminders for the signed-in user: the
 * three presets (each counted from the start date or the deadline), the user's
 * custom reminders, an inline editor for a new one, and a one-click suggestion
 * of the last custom reminder they set. Each user's list is their own: editing
 * it here never touches a colleague's reminders. The server does the sending,
 * through the user's notification settings.
 */
export const TaskEmailReminderField: React.FC<TaskEmailReminderFieldProps> = ({
    task,
    onChange,
    currentUserName,
    users,
    systemLanguage,
    t,
    disabled = false,
    mailConfigured = true,
    knownTasks,
    bare = false,
}) => {
    const reminders = task.emailReminders || {};
    const mine = currentUserName ? taskReminderSpecs(reminders[currentUserName]) : [];
    const mineKeys = new Set(mine.map(taskReminderSpecKey));
    const others = Object.keys(reminders).filter((name) => name !== currentUserName && taskReminderSpecs(reminders[name]).length > 0);
    const myEmail = users.find((u) => u.name === currentUserName)?.email || "";
    const hasStart = !!task.startDate;
    const off = disabled || !currentUserName;

    // The anchor a preset row shows while it is unticked, so the switch can be
    // set before or after ticking.
    const [presetAnchor, setPresetAnchor] = useState<Record<TaskEmailReminder, TaskReminderAnchor>>({
        morning: "deadline",
        "1h": "deadline",
        "1d": "deadline",
    });
    // Custom reminders seen while the card is open stay listed when unticked,
    // so an accidental click can be undone; the remove button drops them.
    const [seenCustoms, setSeenCustoms] = useState<CustomSpec[]>([]);
    const [lastCustom, setLastCustom] = useState<CustomSpec | null>(() => readLastCustom(currentUserName));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState<{ amount: string; unit: TaskReminderUnit; direction: "before" | "after"; anchor: TaskReminderAnchor; time: string }>({
        amount: "2",
        unit: "hours",
        direction: "before",
        anchor: "deadline",
        time: "",
    });

    const save = (list: TaskReminderSpec[]) => onChange(withTaskReminder(task.emailReminders, currentUserName, list));

    const myCustoms = mine.filter((s): s is CustomSpec => s.kind === "custom");
    const customRows = [...myCustoms, ...seenCustoms.filter((s) => !mineKeys.has(taskReminderSpecKey(s)))];
    const suggestion = lastCustom ?? firstCustomTaskReminder(knownTasks, currentUserName);
    const suggestionShown =
        !!suggestion && suggestion.kind === "custom" && !customRows.some((s) => taskReminderSpecKey(s) === taskReminderSpecKey(suggestion));

    const addCustom = (spec: CustomSpec) => {
        if (!mineKeys.has(taskReminderSpecKey(spec))) save([...mine, spec]);
        setSeenCustoms((prev) => (prev.some((s) => taskReminderSpecKey(s) === taskReminderSpecKey(spec)) ? prev : [...prev, spec]));
        rememberLastCustom(currentUserName, spec);
        setLastCustom(spec);
    };

    const draftSpec = normalizeTaskReminderSpec({ kind: "custom", ...draft, amount: Number(draft.amount), time: draft.time || undefined });
    const draftCustom = draftSpec && draftSpec.kind === "custom" ? draftSpec : null;
    const submitDraft = () => {
        if (!draftCustom) return;
        addCustom(draftCustom);
        setEditing(false);
    };

    const statusLine = (spec: TaskReminderSpec) => {
        const s = specStatus(task, spec, systemLanguage, t);
        return (
            <span
                data-testid={`task-email-reminder-when-${testKey(spec)}`}
                className={`block text-micro font-semibold leading-snug ${
                    s.tone === "warn" ? "text-amber-700" : s.tone === "now" ? "text-indigo-600" : "text-slate-500"
                }`}
            >
                {s.text}
            </span>
        );
    };

    const rowClass = (on: boolean) =>
        `flex items-center gap-2 rounded-lg border px-2 py-1.5 transition-all duration-150 ${
            on ? "bg-white border-indigo-200 shadow-sm" : "bg-white/60 border-indigo-100 hover:bg-white hover:border-indigo-200"
        }`;

    const toggleButton = (on: boolean, label: string, onToggle: () => void, status: React.ReactNode, testId: string) => (
        <button
            type="button"
            role="checkbox"
            aria-checked={on}
            data-testid={testId}
            disabled={off}
            onClick={onToggle}
            className={`group flex-1 min-w-0 flex items-start gap-2 text-left rounded-md transition-transform active:scale-[0.99] disabled:cursor-not-allowed disabled:active:scale-100 ${focusRing}`}
        >
            <span
                aria-hidden="true"
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                    on ? "bg-indigo-600 border-indigo-600 text-white" : "bg-indigo-50 border-2 border-indigo-400 group-hover:border-indigo-600"
                }`}
            >
                {on && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
            <span className="min-w-0">
                <span className={`block text-ui font-semibold leading-tight ${on ? "text-slate-800" : "text-slate-600"}`}>{label}</span>
                {on && status}
            </span>
        </button>
    );

    const warning = mine.length > 0 ? deliveryWarning(myEmail, mailConfigured, t) : null;
    const selectClass = `h-8 rounded-md border border-indigo-100 bg-white px-1.5 text-ui text-slate-700 hover:border-indigo-200 transition-colors ${focusRing}`;

    return (
        <div data-testid="task-email-reminder" className={bare ? "space-y-2.5" : "p-3 rounded-xl bg-indigo-50/50 border border-indigo-100 space-y-2.5"}>
            {!bare && <div className="flex items-center justify-between gap-3">
                <span className="type-overline text-indigo-700 flex items-center gap-1">
                    <Bell className="h-3 w-3 shrink-0" />
                    {t("Remind me", "Pripomenúť mi", "Emlékeztess")}
                </span>
                {mine.length > 0 && (
                    <span data-testid="task-email-reminder-count" className="text-micro font-semibold text-indigo-700 bg-indigo-100 rounded-full px-1.5">
                        {mine.length}
                    </span>
                )}
            </div>}

            <div role="group" aria-label={t("Reminders", "Pripomienky", "Emlékeztetők")} className="space-y-1.5">
                {TASK_EMAIL_REMINDERS.map((kind) => {
                    const chosen = mine.find((s) => s.kind === kind);
                    const anchor = chosen?.anchor ?? presetAnchor[kind];
                    const spec: TaskReminderSpec = { kind, anchor };
                    return (
                        <div key={kind} data-testid={`task-email-reminder-row-${kind}`} className={rowClass(!!chosen)}>
                            {toggleButton(
                                !!chosen,
                                presetLabel(kind, t),
                                () => save(chosen ? mine.filter((s) => s.kind !== kind) : [...mine, spec]),
                                statusLine(spec),
                                `task-email-reminder-${kind}`,
                            )}
                            <AnchorSwitch
                                value={anchor}
                                hasStart={hasStart}
                                disabled={off}
                                t={t}
                                testId={`task-email-reminder-anchor-${kind}`}
                                onChange={(next) => {
                                    setPresetAnchor((prev) => ({ ...prev, [kind]: next }));
                                    // Switching the anchor means "this one, counted from there".
                                    save([...mine.filter((s) => s.kind !== kind), { kind, anchor: next }]);
                                }}
                            />
                        </div>
                    );
                })}

                {customRows.map((spec) => {
                    const key = taskReminderSpecKey(spec);
                    const on = mineKeys.has(key);
                    return (
                        <div key={key} data-testid={`task-email-reminder-row-${testKey(spec)}`} className={`${rowClass(on)} animate-in fade-in slide-in-from-top-1 duration-200`}>
                            {toggleButton(
                                on,
                                customReminderLabel(spec, t),
                                () => save(on ? mine.filter((s) => taskReminderSpecKey(s) !== key) : [...mine, spec]),
                                statusLine(spec),
                                `task-email-reminder-toggle-${testKey(spec)}`,
                            )}
                            <button
                                type="button"
                                disabled={off}
                                aria-label={t("Remove reminder", "Odstrániť pripomienku", "Emlékeztető törlése")}
                                title={t("Remove reminder", "Odstrániť pripomienku", "Emlékeztető törlése")}
                                data-testid={`task-email-reminder-remove-${testKey(spec)}`}
                                onClick={() => {
                                    setSeenCustoms((prev) => prev.filter((s) => taskReminderSpecKey(s) !== key));
                                    if (on) save(mine.filter((s) => taskReminderSpecKey(s) !== key));
                                }}
                                className={`shrink-0 p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-90 transition-all disabled:cursor-not-allowed ${focusRing}`}
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    );
                })}

                {editing ? (
                    <div
                        role="group"
                        aria-label={t("New custom reminder", "Nová vlastná pripomienka", "Új egyéni emlékeztető")}
                        data-testid="task-email-reminder-custom-editor"
                        onKeyDown={(e) => {
                            if (e.key === "Escape") {
                                e.stopPropagation();
                                setEditing(false);
                            } else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
                                e.preventDefault();
                                submitDraft();
                            }
                        }}
                        className="rounded-lg border border-indigo-200 bg-white p-2 space-y-2 shadow-sm animate-in fade-in slide-in-from-top-1 duration-200"
                    >
                        <div className="flex flex-wrap items-center gap-1.5">
                            <input
                                type="number"
                                min={1}
                                max={TASK_REMINDER_AMOUNT_MAX}
                                autoFocus
                                value={draft.amount}
                                aria-label={t("Amount", "Počet", "Mennyiség")}
                                data-testid="task-email-reminder-custom-amount"
                                onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
                                className={`h-8 w-14 rounded-md border border-indigo-100 bg-white px-1.5 text-ui tabular-nums text-slate-700 hover:border-indigo-200 transition-colors ${focusRing}`}
                            />
                            <select
                                value={draft.unit}
                                aria-label={t("Unit", "Jednotka", "Egység")}
                                data-testid="task-email-reminder-custom-unit"
                                onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value as TaskReminderUnit }))}
                                className={selectClass}
                            >
                                {TASK_REMINDER_UNITS.map((unit) => (
                                    <option key={unit} value={unit}>
                                        {
                                            {
                                                minutes: t("minutes", "minúty", "perc"),
                                                hours: t("hours", "hodiny", "óra"),
                                                days: t("days", "dni", "nap"),
                                                weeks: t("weeks", "týždne", "hét"),
                                            }[unit]
                                        }
                                    </option>
                                ))}
                            </select>
                            <select
                                value={draft.direction}
                                aria-label={t("Before or after", "Pred alebo po", "Előtte vagy utána")}
                                data-testid="task-email-reminder-custom-direction"
                                onChange={(e) => setDraft((d) => ({ ...d, direction: e.target.value as "before" | "after" }))}
                                className={selectClass}
                            >
                                <option value="before">{t("before", "pred", "előtte")}</option>
                                <option value="after">{t("after", "po", "utána")}</option>
                            </select>
                            <AnchorSwitch
                                value={draft.anchor}
                                hasStart={hasStart}
                                disabled={false}
                                t={t}
                                testId="task-email-reminder-custom-anchor"
                                onChange={(anchor) => setDraft((d) => ({ ...d, anchor }))}
                            />
                            {(draft.unit === "days" || draft.unit === "weeks") && (
                                <input
                                    type="time"
                                    value={draft.time}
                                    aria-label={t("At (optional)", "O (nepovinné)", "Időpont (nem kötelező)")}
                                    title={t("At (optional)", "O (nepovinné)", "Időpont (nem kötelező)")}
                                    data-testid="task-email-reminder-custom-time"
                                    onChange={(e) => setDraft((d) => ({ ...d, time: e.target.value }))}
                                    className={`h-8 rounded-md border border-indigo-100 bg-white px-1.5 text-ui tabular-nums text-slate-700 hover:border-indigo-200 transition-colors ${focusRing}`}
                                />
                            )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0">{draftCustom ? statusLine(draftCustom) : null}</span>
                            <div className="flex shrink-0 gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setEditing(false)}
                                    className={`h-8 px-2.5 rounded-md text-caption font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 active:scale-95 transition-all ${focusRing}`}
                                >
                                    {t("Cancel", "Zrušiť", "Mégse")}
                                </button>
                                <button
                                    type="button"
                                    disabled={!draftCustom}
                                    data-testid="task-email-reminder-custom-save"
                                    onClick={submitDraft}
                                    className={`h-8 px-2.5 rounded-md text-caption font-semibold bg-indigo-600 text-white shadow-sm hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${focusRing}`}
                                >
                                    {t("Add", "Pridať", "Hozzáadás")}
                                </button>
                            </div>
                        </div>
                    </div>
                ) : (
                    <button
                        type="button"
                        disabled={off}
                        data-testid="task-email-reminder-add-custom"
                        onClick={() => setEditing(true)}
                        className={`w-full flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-ui font-semibold text-indigo-600 hover:bg-indigo-100/60 hover:text-indigo-700 active:scale-[0.99] transition-all disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
                    >
                        <Plus className="h-4 w-4 shrink-0" />
                        {t("Add custom reminder", "Pridať vlastnú pripomienku", "Egyéni emlékeztető hozzáadása")}
                    </button>
                )}

                {suggestionShown && suggestion && suggestion.kind === "custom" && (
                    <button
                        type="button"
                        disabled={off}
                        data-testid="task-email-reminder-last-custom"
                        title={t("Add the last custom reminder you set", "Pridať poslednú vlastnú pripomienku", "Az utolsó egyéni emlékeztető hozzáadása")}
                        onClick={() => addCustom(suggestion)}
                        className={`w-full flex items-center gap-2 rounded-lg border border-dashed border-indigo-300 px-2 py-1.5 text-left opacity-60 hover:opacity-100 hover:bg-white active:scale-[0.99] transition-all disabled:cursor-not-allowed disabled:hover:opacity-60 ${focusRing}`}
                    >
                        <History className="h-4 w-4 shrink-0 text-indigo-500" />
                        <span className="min-w-0 text-ui font-semibold text-slate-600 truncate">{customReminderLabel(suggestion, t)}</span>
                    </button>
                )}
            </div>

            {mine.length > 0 && (
                <p
                    data-testid="task-email-reminder-hint"
                    className={`text-micro font-semibold leading-snug ${warning ? "text-amber-700" : "text-slate-500"}`}
                >
                    {warning ??
                        t(
                            `E-mails go to ${myEmail}; what you get follows your notification settings.`,
                            `E-maily chodia na ${myEmail}; čo dostanete, určujú vaše nastavenia upozornení.`,
                            `Az e-mailek ide mennek: ${myEmail}; hogy mit kap, az értesítési beállításaitól függ.`,
                        )}
                </p>
            )}

            {others.length > 0 && (
                <p className="text-micro font-semibold text-slate-500 leading-snug">
                    {t("Also reminded:", "Pripomenie sa aj:", "Emlékeztetjük még:")} {others.join(", ")}
                </p>
            )}
        </div>
    );
};
