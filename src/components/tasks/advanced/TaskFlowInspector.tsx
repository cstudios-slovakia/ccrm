import React, { useEffect, useState } from "react";
import { ExternalLink, FileCode2, Plus, Trash2, Unlink } from "lucide-react";
import type { Lead, Project, Ticket, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type {
  AdvancedTaskNode,
  ChainDeadlineMode,
  TaskChainRule,
} from "../../../utils/advancedTasksApi";
import { listDevSpecs, type DevSpecSummary } from "../../../utils/devSpecsApi";
import type { SelectedFlowNode } from "./TaskFlowCanvas";

interface TaskFlowInspectorProps {
  selected: SelectedFlowNode;
  root: AdvancedTaskNode;
  subtasks: AdvancedTaskNode[];
  prerequisites: AdvancedTaskNode[];
  dependents: AdvancedTaskNode[];
  queuedFollowups: TaskChainRule[];
  leads: Lead[];
  projects: Project[];
  tickets: Ticket[];
  users: UserProfile[];
  taskStates: string[];
  canManageSpecs: boolean;
  systemLanguage: Language;
  onUpdateRoot: (patch: Partial<AdvancedTaskNode>) => void;
  onUpdateSubtask: (id: string, patch: Partial<AdvancedTaskNode>) => void;
  onDeleteSubtask: (id: string) => void;
  onAddSubtask: (parentId: string) => void;
  onUpdateRule: (id: string, patch: Partial<TaskChainRule>) => void;
  onDeleteRule: (id: string) => void;
  onRemovePrerequisite: (id: string) => void;
  onOpenTask: (id: string) => void;
}

export const TaskFlowInspector: React.FC<TaskFlowInspectorProps> = ({
  selected,
  root,
  subtasks,
  prerequisites,
  dependents,
  queuedFollowups,
  leads,
  projects,
  tickets,
  users,
  taskStates,
  canManageSpecs,
  systemLanguage,
  onUpdateRoot,
  onUpdateSubtask,
  onDeleteSubtask,
  onAddSubtask,
  onUpdateRule,
  onDeleteRule,
  onRemovePrerequisite,
  onOpenTask,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [availableSpecs, setAvailableSpecs] = useState<DevSpecSummary[]>([]);
  useEffect(() => {
    if (!canManageSpecs) return;
    listDevSpecs({ status: "active" })
      .then((res) => setAvailableSpecs(res.items || []))
      .catch(() => setAvailableSpecs([]));
  }, [canManageSpecs]);

  const toggleSpec = (current: string[], specId: string): string[] =>
    current.includes(specId) ? current.filter((x) => x !== specId) : [...current, specId];

  const toggleAssignee = (current: string[], name: string): string[] =>
    current.includes(name) ? current.filter((x) => x !== name) : [...current, name];

  if (selected.kind === "prereq" || selected.kind === "dependent") {
    const list = selected.kind === "prereq" ? prerequisites : dependents;
    const node = list.find((n) => n.id === selected.id);
    if (!node) return null;
    return (
      <div className="space-y-4 p-4">
        <div>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-caption font-bold uppercase text-slate-600">
            {selected.kind === "prereq"
              ? t("Upstream prerequisite", "Predchádzajúca úloha", "Előfeltétel")
              : t("Downstream dependent", "Nadväzujúca úloha", "Követő feladat")}
          </span>
          <h3 className="mt-2 text-title-sm font-bold text-slate-900">{node.title}</h3>
          <p className="mt-1 text-ui text-slate-500">
            {node.status} · {node.deadline}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onOpenTask(node.id)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-ui font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <ExternalLink className="size-3.5" />
            {t("Open task", "Otvoriť úlohu", "Feladat megnyitása")}
          </button>
          {selected.kind === "prereq" && (
            <button
              type="button"
              onClick={() => onRemovePrerequisite(node.id)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-ui font-medium text-rose-700 hover:bg-rose-50"
            >
              <Unlink className="size-3.5" />
              {t("Remove link", "Odobrať väzbu", "Kapcsolat törlése")}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (selected.kind === "rule") {
    const rule = queuedFollowups.find((r) => r.id === selected.id);
    if (!rule) return null;
    const isLocked = Boolean(rule.fired_at);
    const fanInOptions: Array<{ id: string; title: string }> = [
      { id: root.id, title: `${t("Root", "Hlavná", "Fő")}: ${root.title || t("Untitled", "Bez názvu", "Névtelen")}` },
      ...prerequisites.map((p) => ({ id: p.id, title: p.title })),
      ...subtasks.map((s) => ({ id: s.id, title: `↳ ${s.title || t("Subtask", "Podúloha", "Alfeladat")}` })),
    ];

    return (
      <div className="space-y-4 p-4" data-testid="flow-inspector-rule">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded bg-indigo-100 px-2 py-0.5 text-caption font-bold uppercase text-indigo-700">
            {isLocked
              ? t("Already spawned", "Už vytvorená", "Már létrejött")
              : t("Queued follow-up rule", "Pravidlo po dokončení", "Követő feladat szabály")}
          </span>
          {!isLocked && (
            <button
              type="button"
              onClick={() => onDeleteRule(rule.id)}
              className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              title={t("Delete rule", "Odstrániť pravidlo", "Szabály törlése")}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>

        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">
            {t("Task title", "Názov úlohy", "Feladat címe")}
          </label>
          <input
            type="text"
            disabled={isLocked}
            value={rule.title}
            onChange={(e) => onUpdateRule(rule.id, { title: e.target.value })}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-body font-medium outline-none focus:border-indigo-400"
          />
        </div>

        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">
            {t("Description", "Popis", "Leírás")}
          </label>
          <textarea
            disabled={isLocked}
            rows={3}
            value={rule.description}
            onChange={(e) => onUpdateRule(rule.id, { description: e.target.value })}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-ui outline-none focus:border-indigo-400"
          />
        </div>

        {/* Relative Due Date */}
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
          <div className="text-caption font-bold uppercase text-indigo-800">
            {t("Relative due date", "Relatívny termín", "Relatív határidő")}
          </div>
          <select
            disabled={isLocked}
            value={rule.deadline_mode}
            onChange={(e) => onUpdateRule(rule.id, { deadline_mode: e.target.value as ChainDeadlineMode })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui outline-none"
          >
            <option value="after_completion_workdays">{t("Workdays after completion (default)", "Pracovné dni po dokončení", "Munkanap a befejezés után")}</option>
            <option value="after_completion_days">{t("Calendar days after completion", "Kalendárne dni po dokončení", "Naptári nap a befejezés után")}</option>
            <option value="after_parent_deadline_workdays">{t("Workdays after parent deadline", "Pracovné dni po termíne", "Munkanap a szülő határideje után")}</option>
            <option value="after_parent_deadline_days">{t("Calendar days after parent deadline", "Kalendárne dni po termíne", "Naptári nap a szülő határideje után")}</option>
            <option value="fixed_date">{t("Fixed date", "Pevný dátum", "Fix dátum")}</option>
          </select>
          {rule.deadline_mode === "fixed_date" ? (
            <input
              type="date"
              disabled={isLocked}
              value={rule.fixed_deadline || ""}
              onChange={(e) => onUpdateRule(rule.id, { fixed_deadline: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui outline-none"
            />
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-ui text-slate-600">+</span>
              <input
                type="number"
                min={0}
                max={365}
                disabled={isLocked}
                value={rule.deadline_offset_days}
                onChange={(e) => onUpdateRule(rule.id, { deadline_offset_days: Math.max(0, Number(e.target.value) || 0) })}
                className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui tabular-nums outline-none"
              />
              <span className="text-caption text-slate-500">
                {rule.deadline_mode.includes("workdays")
                  ? t("workdays (skips holidays)", "prac. dní (bez sviatkov)", "munkanap (ünnepnapok nélkül)")
                  : t("days", "dní", "nap")}
              </span>
            </div>
          )}
        </div>

        {/* Multi-Prerequisite Fan-In */}
        <div className="space-y-2">
          <div className="text-caption font-semibold text-slate-600">
            {t("Wait for ALL selected tasks (fan-in)", "Čakať na VŠETKY označené úlohy", "Várakozás MINDEN kijelölt feladatra")}
          </div>
          <div className="space-y-1">
            {fanInOptions.map((opt) => {
              const checked = rule.prerequisite_task_ids.includes(opt.id);
              return (
                <label
                  key={opt.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
                >
                  <input
                    type="checkbox"
                    disabled={isLocked || (checked && rule.prerequisite_task_ids.length === 1)}
                    checked={checked}
                    onChange={() => {
                      const next = checked
                        ? rule.prerequisite_task_ids.filter((x) => x !== opt.id)
                        : [...rule.prerequisite_task_ids, opt.id];
                      onUpdateRule(rule.id, { prerequisite_task_ids: next });
                    }}
                  />
                  <span className="truncate">{opt.title}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Priority & Assignees */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Priority", "Priorita", "Prioritás")}</label>
            <select
              disabled={isLocked}
              value={rule.priority}
              onChange={(e) => onUpdateRule(rule.id, { priority: e.target.value as "low" | "medium" | "high" })}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
            >
              <option value="low">{t("Low", "Nízka", "Alacsony")}</option>
              <option value="medium">{t("Medium", "Stredná", "Közepes")}</option>
              <option value="high">{t("High", "Vysoká", "Magas")}</option>
            </select>
          </div>
          <label className="mt-5 flex items-center gap-2 text-ui text-slate-700">
            <input
              type="checkbox"
              disabled={isLocked}
              checked={Boolean(rule.requires_conclusion)}
              onChange={(e) => onUpdateRule(rule.id, { requires_conclusion: e.target.checked })}
            />
            {t("Requires conclusion", "Vyžaduje záver", "Kötelező összegzés")}
          </label>
        </div>

        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Assignees", "Riešitelia", "Felelősök")}</label>
          <div className="flex flex-wrap gap-1.5">
            {users.map((u) => {
              const active = rule.assignees.includes(u.name);
              return (
                <button
                  key={u.id}
                  type="button"
                  disabled={isLocked}
                  onClick={() => onUpdateRule(rule.id, { assignees: toggleAssignee(rule.assignees, u.name) })}
                  className={`rounded-full px-2.5 py-1 text-caption font-medium transition ${
                    active ? "bg-indigo-600 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {u.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inheritance Toggle */}
        <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-ui">
          <input
            type="checkbox"
            disabled={isLocked}
            className="mt-0.5"
            checked={rule.inherit_links}
            onChange={(e) => onUpdateRule(rule.id, { inherit_links: e.target.checked })}
          />
          <span>
            <span className="block font-semibold text-slate-800">
              {t("Inherit Project, Client, Ticket & Specs", "Zdediť projekt, klienta, tiket a špecifikácie", "Projekt, ügyfél, jegy és specifikációk öröklése")}
            </span>
            <span className="text-caption text-slate-500">
              {t("Copies links automatically when spawned.", "Pri vytvorení automaticky prenesie väzby.", "Létrejöttekor automatikusan átveszi a kapcsolatokat.")}
            </span>
          </span>
        </label>

        {/* Subtask blueprint */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-caption font-semibold text-slate-600">
              {t("Subtasks to create with it", "Podúlohy vytvorené spolu s ňou", "Együtt létrehozandó alfeladatok")}
            </span>
            {!isLocked && (
              <button
                type="button"
                onClick={() =>
                  onUpdateRule(rule.id, {
                    subtasks_blueprint: [...(rule.subtasks_blueprint || []), { title: "" }],
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-caption font-semibold text-slate-700"
              >
                <Plus className="size-3" /> {t("Add", "Pridať", "Új")}
              </button>
            )}
          </div>
          {(rule.subtasks_blueprint || []).map((bp, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input
                type="text"
                disabled={isLocked}
                value={bp.title}
                onChange={(e) => {
                  const next = [...rule.subtasks_blueprint];
                  next[i] = { ...bp, title: e.target.value };
                  onUpdateRule(rule.id, { subtasks_blueprint: next });
                }}
                placeholder={t("Subtask title…", "Názov podúlohy…", "Alfeladat címe…")}
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1 text-ui outline-none"
              />
              {!isLocked && (
                <button
                  type="button"
                  onClick={() => {
                    const next = rule.subtasks_blueprint.filter((_, idx) => idx !== i);
                    onUpdateRule(rule.id, { subtasks_blueprint: next });
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Chained next steps */}
        {(rule.next_rules_blueprint?.length ?? 0) > 0 && (
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <span className="text-caption font-semibold text-indigo-700">
              {t("Chained next steps", "Ďalšie kroky reťazca", "Láncolt következő lépések")}
            </span>
            {rule.next_rules_blueprint.map((nr, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={isLocked}
                  value={nr.title}
                  onChange={(e) => {
                    const next = [...rule.next_rules_blueprint];
                    next[i] = { ...nr, title: e.target.value };
                    onUpdateRule(rule.id, { next_rules_blueprint: next });
                  }}
                  placeholder={t("Next follow-up title…", "Názov ďalšej úlohy…", "Következő feladat címe…")}
                  className="flex-1 rounded-lg border border-indigo-200 px-2.5 py-1 text-ui outline-none"
                />
                {!isLocked && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRule(rule.id, {
                        next_rules_blueprint: rule.next_rules_blueprint.filter((_, idx) => idx !== i),
                      })
                    }
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Root or Subtask node editor
  const isRoot = selected.kind === "root";
  const node = isRoot ? root : subtasks.find((s) => s.id === selected.id);
  if (!node) return null;
  const update = (patch: Partial<AdvancedTaskNode>) => {
    if (isRoot) onUpdateRoot(patch);
    else onUpdateSubtask(node.id, patch);
  };
  const selectedSpecIds = node.dev_spec_ids ?? (node.dev_specs?.map((s) => s.id) ?? []);

  return (
    <div className="space-y-4 p-4" data-testid={isRoot ? "flow-inspector-root" : "flow-inspector-subtask"}>
      <div className="flex items-center justify-between gap-2">
        <span className="rounded bg-indigo-50 px-2 py-0.5 text-caption font-bold uppercase text-indigo-700">
          {isRoot ? t("Root task", "Hlavná úloha", "Fő feladat") : t("Subtask", "Podúloha", "Alfeladat")}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onAddSubtask(node.id)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-caption font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="size-3" />
            {t("Subtask", "Podúloha", "Alfeladat")}
          </button>
          {!isRoot && (
            <button
              type="button"
              onClick={() => onDeleteSubtask(node.id)}
              className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              title={t("Remove subtask", "Odobrať podúlohu", "Alfeladat törlése")}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-caption font-semibold text-slate-600">
          {t("Title", "Názov", "Cím")}
        </label>
        <input
          type="text"
          value={node.title}
          onChange={(e) => update({ title: e.target.value })}
          data-testid="inspector-title-input"
          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-body font-medium outline-none focus:border-indigo-400"
        />
      </div>

      <div>
        <label className="mb-1 block text-caption font-semibold text-slate-600">
          {t("Description", "Popis", "Leírás")}
        </label>
        <textarea
          rows={4}
          value={node.description}
          onChange={(e) => update({ description: e.target.value })}
          data-testid="inspector-description-input"
          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-ui outline-none focus:border-indigo-400"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Status", "Stav", "Állapot")}</label>
          <select
            value={node.status}
            onChange={(e) => update({ status: e.target.value })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          >
            {taskStates.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Priority", "Priorita", "Prioritás")}</label>
          <select
            value={node.priority}
            onChange={(e) => update({ priority: e.target.value as "low" | "medium" | "high" })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          >
            <option value="low">{t("Low", "Nízka", "Alacsony")}</option>
            <option value="medium">{t("Medium", "Stredná", "Közepes")}</option>
            <option value="high">{t("High", "Vysoká", "Magas")}</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Deadline", "Termín", "Határidő")}</label>
          <input
            type="date"
            value={node.deadline}
            onChange={(e) => update({ deadline: e.target.value })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          />
        </div>
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Time", "Čas", "Idő")}</label>
          <input
            type="time"
            value={node.deadline_time || "16:00"}
            onChange={(e) => update({ deadline_time: e.target.value })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          />
        </div>
      </div>

      <div>
        <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Assignees", "Riešitelia", "Felelősök")}</label>
        <div className="flex flex-wrap gap-1.5">
          {users.map((u) => {
            const active = node.assignees.includes(u.name);
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => update({ assignees: toggleAssignee(node.assignees, u.name) })}
                className={`rounded-full px-2.5 py-1 text-caption font-medium transition ${
                  active ? "bg-indigo-600 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {u.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-200 pt-3">
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Project", "Projekt", "Projekt")}</label>
          <select
            value={node.related_project_id || ""}
            onChange={(e) => update({ related_project_id: e.target.value || null })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          >
            <option value="">{t("— None —", "— Žiadny —", "— Nincs —")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Lead / Client", "Lead / Klient", "Lead / Ügyfél")}</label>
          <select
            value={node.related_lead_id || ""}
            onChange={(e) => update({ related_lead_id: e.target.value || null })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          >
            <option value="">{t("— None —", "— Žiadny —", "— Nincs —")}</option>
            {leads.slice(0, 200).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-caption font-semibold text-slate-600">{t("Ticket", "Tiket", "Jegy")}</label>
          <select
            value={node.related_ticket_id || ""}
            onChange={(e) => update({ related_ticket_id: e.target.value || null })}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui"
          >
            <option value="">{t("— None —", "— Žiadny —", "— Nincs —")}</option>
            {tickets.slice(0, 150).map((tk) => (
              <option key={tk.id} value={tk.id}>
                {tk.ticketNumber} {tk.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {canManageSpecs && (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <div className="flex items-center gap-1.5 text-caption font-bold uppercase text-indigo-700">
            <FileCode2 className="size-3.5" />
            {t("Linked developer specs", "Pripojené špecifikácie", "Kapcsolt specifikációk")}
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {availableSpecs.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-ui">
                <input
                  type="checkbox"
                  checked={selectedSpecIds.includes(s.id)}
                  onChange={() => update({ dev_spec_ids: toggleSpec(selectedSpecIds, s.id) })}
                />
                <span className="font-mono text-caption font-semibold text-indigo-700">{s.code}</span>
                <span className="truncate">{s.title}</span>
              </label>
            ))}
            {availableSpecs.length === 0 && (
              <p className="text-caption text-slate-400">
                {t("No active specs available.", "Žiadne aktívne špecifikácie.", "Nincs aktív specifikáció.")}
              </p>
            )}
          </div>
        </div>
      )}

      <label className="flex items-center gap-2 text-ui text-slate-700">
        <input
          type="checkbox"
          checked={Boolean(node.requires_conclusion)}
          onChange={(e) => update({ requires_conclusion: e.target.checked })}
        />
        {t("Requires conclusion", "Vyžaduje záver", "Kötelező összegzés")}
      </label>
    </div>
  );
};
