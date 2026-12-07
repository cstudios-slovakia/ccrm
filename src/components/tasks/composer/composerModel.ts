import type React from "react";
import type { TaskEmailReminder } from "../../../types";
import type { Translate } from "../../../utils/taskLabels";

/** Shared types and small pure helpers of the new task window (`QuickTaskModal` and its sections). */

export type { Translate };
export type Priority = "low" | "medium" | "high";

/** The fields a dictation can fill; each shows a "from dictation" mark until the person edits it. */
export type DictField = "title" | "description" | "deadline" | "time" | "priority" | "assignee" | "lead";

/**
 * The button that opened the composer, so the card can grow out of it (and
 * shrink back into it): its rect and the click point, in viewport pixels.
 * `create` and `mic` are the two buttons of the closed bar, whose colour and
 * label the card wears while it grows; `plain` is any other opener.
 */
export interface ComposerOrigin {
  kind: "create" | "mic" | "plain";
  rect: { left: number; top: number; width: number; height: number };
  x: number;
  y: number;
}

/** The origin of a click on `e.currentTarget`. Keyboard clicks (no pointer position) land in its centre. */
export const composerOriginFrom = (
  e: React.MouseEvent<HTMLElement> | undefined | null,
  kind: ComposerOrigin["kind"],
  el?: HTMLElement | null,
): ComposerOrigin | undefined => {
  const target = (e?.currentTarget as HTMLElement | undefined) || el || undefined;
  if (!target || typeof target.getBoundingClientRect !== "function") return undefined;
  const r = target.getBoundingClientRect();
  const hasPoint = !!e && (e.clientX !== 0 || e.clientY !== 0);
  return {
    kind,
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    x: hasPoint ? e!.clientX : r.left + r.width / 2,
    y: hasPoint ? e!.clientY : r.top + r.height / 2,
  };
};

/**
 * The "Task created" pill from the motion board. Lives outside React so it
 * outlasts the composer that triggered it.
 */
export const showComposerToast = (text: string, at?: { x: number; y: number }) => {
  if (typeof document === "undefined") return;
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.className =
    "nt-toast fixed z-[100002] h-11 pl-3 pr-4 rounded-full bg-slate-900 text-white text-ui font-semibold flex items-center gap-2.5 shadow-[0_10px_25px_-8px_rgba(0,0,0,0.35)] whitespace-nowrap pointer-events-none";
  el.style.left = `${at ? at.x : window.innerWidth / 2}px`;
  el.style.top = `${at ? at.y : 104}px`;
  const badge = document.createElement("span");
  badge.className = "w-5.5 h-5.5 rounded-full bg-green-600 flex items-center justify-center shrink-0";
  badge.innerHTML =
    '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"></path></svg>';
  const label = document.createElement("span");
  label.textContent = text;
  el.append(badge, label);
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 2600);
};

// Task deadlines are plain local dates, so never go through toISOString() (UTC).
export const toLocalDateStr = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const parseLocalDate = (s: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** Slovak "1 úloha / 3 úlohy / 5 úloh". */
export const skTasks = (n: number) => `${n} ${n === 1 ? "úloha" : n >= 2 && n <= 4 ? "úlohy" : "úloh"}`;
export const countLabel = (n: number, t: Translate) => t(`${n} ${n === 1 ? "task" : "tasks"}`, skTasks(n), `${n} feladat`);

/** "Created" toast of one or several tasks. */
export const createdToast = (t: Translate, n: number) =>
  n > 1 ? t(`${n} tasks created`, `${skTasks(n)} vytvorené`, `${n} feladat létrehozva`) : t("Task created", "Úloha vytvorená", "Feladat létrehozva");

/** Toast of one or several recurring tasks. */
export const createdRecurringToast = (t: Translate, n: number) =>
  n > 1
    ? t(`${n} recurring tasks created`, `${skTasks(n)} opakované vytvorené`, `${n} ismétlődő feladat létrehozva`)
    : t("Recurring task created", "Opakovaná úloha vytvorená", "Ismétlődő feladat létrehozva");

/** Accent-insensitive, lower-cased text for matching dictated names. */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export const reminderTiming = (when: TaskEmailReminder, t: Translate) =>
  when === "morning"
    ? t("Morning of the due day", "Ráno v deň termínu", "A határidő napján reggel")
    : when === "1h"
      ? t("1 hour before the deadline", "1 hodinu pred termínom", "1 órával a határidő előtt")
      : t("1 day before the deadline", "1 deň pred termínom", "1 nappal a határidő előtt");

/** Label of the create button: it says how many tasks and whether they repeat. */
export const createLabelFor = (t: Translate, count: number, many: boolean, repeat: boolean) =>
  repeat
    ? many
      ? t(`Create ${count} recurring tasks`, `Vytvoriť ${skTasks(count)} s opakovaním`, `${count} ismétlődő feladat létrehozása`)
      : t("Create recurring task", "Vytvoriť opakovanú úlohu", "Ismétlődő feladat létrehozása")
    : many
      ? t(`Create ${count} tasks`, `Vytvoriť ${skTasks(count)}`, `${count} feladat létrehozása`)
      : t("Create task", "Vytvoriť úlohu", "Feladat létrehozása");
