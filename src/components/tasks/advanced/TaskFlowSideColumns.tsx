import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  Clock,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Unlink,
} from "lucide-react";
import type { Task } from "../../../types";
import type { Language } from "../../../utils/translations";
import { blockNotesToPlainText } from "../../../utils/blockNotes";
import {
  formatDeadlineRuleLabel,
  type AdvancedTaskNode,
  type TaskChainRule,
} from "../../../utils/advancedTasksApi";
import { flattenChainTrack } from "../../../utils/taskChainModel";

const snippetOf = (raw: string | undefined | null): string =>
  blockNotesToPlainText(raw || "")
    .replace(/\s+/g, " ")
    .trim();

const priorityBadgeClass = (priority: "low" | "medium" | "high") =>
  priority === "high"
    ? "bg-rose-50 text-rose-700 border-rose-200"
    : priority === "low"
      ? "bg-slate-50 text-slate-600 border-slate-200"
      : "bg-amber-50 text-amber-700 border-amber-200";

interface PrerequisitesColumnProps {
  rootId: string;
  subtaskIds: Set<string>;
  prerequisites: AdvancedTaskNode[];
  allTasks: Task[];
  selectedPrereqId: string | null;
  systemLanguage: Language;
  setRef: (key: string) => (el: HTMLElement | null) => void;
  onChooseExisting: (taskId: string) => void;
  onCreateOnSpot: () => void;
  onSelectPrereq: (id: string) => void;
  onRemovePrereq: (id: string) => void;
}

export const PrerequisitesColumn: React.FC<PrerequisitesColumnProps> = ({
  rootId,
  subtaskIds,
  prerequisites,
  allTasks,
  selectedPrereqId,
  systemLanguage,
  setRef,
  onChooseExisting,
  onCreateOnSpot,
  onSelectPrereq,
  onRemovePrereq,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");

  const candidates = useMemo(() => {
    const excluded = new Set([rootId, ...subtaskIds, ...prerequisites.map((p) => p.id)]);
    const q = query.trim().toLowerCase();
    return allTasks
      .filter((tk) => tk.externalSource !== "clickup" && !excluded.has(tk.id))
      .filter((tk) => !q || tk.title.toLowerCase().includes(q) || tk.id.toLowerCase().includes(q))
      .slice(0, 14);
  }, [allTasks, rootId, subtaskIds, prerequisites, query]);

  return (
    <div className="space-y-3" data-testid="prerequisites-column">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="type-overline text-gray-500">
          {t("Prerequisites", "Predchádzajúce", "Előfeltételek")} ({prerequisites.length})
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="choose-prerequisite-button"
            onClick={() => setPickerOpen((v) => !v)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-caption font-semibold text-gray-700 shadow-2xs hover:bg-gray-50"
          >
            <Search className="size-3" />
            {t("Choose", "Vybrať", "Választ")}
          </button>
          <button
            type="button"
            data-testid="create-prerequisite-button"
            onClick={onCreateOnSpot}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-2 text-caption font-semibold text-entity-text shadow-2xs hover:opacity-90"
          >
            <Plus className="size-3" />
            {t("Create", "Vytvoriť", "Új")}
          </button>
        </div>
      </div>

      {pickerOpen && (
        <div className="rounded-xl border border-gray-200 bg-white p-2.5 shadow-md">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-gray-400" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search existing task…", "Hľadať úlohu…", "Feladat keresése…")}
              className="w-full rounded-lg border border-gray-200 py-1.5 pl-7 pr-2 text-ui outline-none focus:border-entity-solid"
            />
          </div>
          <div className="max-h-52 space-y-1 overflow-y-auto">
            {candidates.map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => {
                  onChooseExisting(tk.id);
                  setPickerOpen(false);
                  setQuery("");
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-ui hover:bg-entity-subtle"
              >
                <span className="truncate font-medium text-gray-800">{tk.title}</span>
                <span className="shrink-0 text-micro text-gray-400">{tk.status}</span>
              </button>
            ))}
            {candidates.length === 0 && (
              <p className="py-2 text-center text-caption text-gray-400">
                {t("No matching tasks", "Žiadne úlohy", "Nincs találat")}
              </p>
            )}
          </div>
        </div>
      )}

      {prerequisites.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white/70 p-4 text-center text-caption text-gray-500">
          {t(
            "No blocking prerequisites. Choose an existing task or create one on the spot.",
            "Žiadne blokujúce úlohy. Vyberte existujúcu alebo vytvorte novú.",
            "Nincs blokkoló előfeltétel. Válasszon meglévőt vagy hozzon létre újat.",
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {prerequisites.map((p) => {
            const isDraft = p.id.startsWith("tmp-");
            const desc = snippetOf(p.description);
            const active = selectedPrereqId === p.id;
            return (
              <div
                key={p.id}
                ref={setRef(`prereq:${p.id}`)}
                data-testid={`prereq-card-${p.id}`}
                onClick={() => onSelectPrereq(p.id)}
                className={`group relative cursor-pointer rounded-xl border bg-white p-3 shadow-2xs transition ${
                  active
                    ? "border-entity-solid ring-2 ring-entity-ring"
                    : "border-gray-200 hover:border-gray-300 hover:shadow-xs"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-micro font-bold uppercase ${
                        isDraft
                          ? "bg-entity-subtle text-entity-text"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {isDraft ? t("New draft", "Nový návrh", "Új vázlat") : p.status}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-micro font-semibold capitalize ${priorityBadgeClass(p.priority)}`}>
                      {p.priority}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemovePrereq(p.id);
                    }}
                    title={isDraft ? t("Remove draft", "Odstrániť návrh", "Vázlat törlése") : t("Remove link", "Odobrať väzbu", "Kapcsolat törlése")}
                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-gray-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    {isDraft ? <Trash2 className="size-3.5" /> : <Unlink className="size-3.5" />}
                  </button>
                </div>

                <h4 className="mt-1.5 line-clamp-2 text-ui font-bold text-gray-900">
                  {p.title || t("Untitled prerequisite", "Predchádzajúca úloha bez názvu", "Névtelen előfeltétel")}
                </h4>

                {desc && (
                  <p className="mt-1 line-clamp-2 text-caption leading-snug text-gray-500">
                    {desc}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-micro text-gray-500">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="size-3" />
                    {p.deadline}
                  </span>
                  {p.assignees?.[0] && (
                    <span className="truncate font-medium text-gray-600">{p.assignees[0]}</span>
                  )}
                </div>

                {/* Anchor dot for xl Bézier arrow */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-1.5 top-1/2 hidden size-3 -translate-y-1/2 rounded-full border-2 border-white bg-slate-500 shadow-xs xl:block"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface OnDoneChainsColumnProps {
  dependents: AdvancedTaskNode[];
  queuedFollowups: TaskChainRule[];
  selectedStepId: string | null;
  selectedDependentId: string | null;
  systemLanguage: Language;
  setRef: (key: string) => (el: HTMLElement | null) => void;
  onAddParallelChain: () => void;
  onAddNextInChain: (ruleId: string) => void;
  onSelectStep: (ruleId: string, stepId: string) => void;
  onDeleteStep: (ruleId: string, stepId: string) => void;
  onSelectDependent: (id: string) => void;
}

export const OnDoneChainsColumn: React.FC<OnDoneChainsColumnProps> = ({
  dependents,
  queuedFollowups,
  selectedStepId,
  selectedDependentId,
  systemLanguage,
  setRef,
  onAddParallelChain,
  onAddNextInChain,
  onSelectStep,
  onDeleteStep,
  onSelectDependent,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  // Deduplicate dependents whose task already appears on a fired rule card
  const spawnedIds = useMemo(
    () => new Set(queuedFollowups.map((r) => r.spawned_task_id).filter(Boolean) as string[]),
    [queuedFollowups],
  );
  const visibleDependents = useMemo(
    () => dependents.filter((d) => !spawnedIds.has(d.id)),
    [dependents, spawnedIds],
  );

  const hasChains = queuedFollowups.length > 0;
  const showTrackHeaders = queuedFollowups.length > 1;

  return (
    <div className="space-y-3" data-testid="on-done-column">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="type-overline text-gray-500">
          {t("On Done chains", "Po dokončení", "Kész után")} ({visibleDependents.length + queuedFollowups.length})
        </h3>
        <button
          type="button"
          data-testid={hasChains ? "add-parallel-chain-button" : "add-followup-button"}
          onClick={onAddParallelChain}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 text-caption font-semibold text-indigo-700 shadow-2xs hover:bg-indigo-100"
        >
          <Sparkles className="size-3" />
          {hasChains
            ? t("Parallel chain", "Paralelný reťazec", "Párhuzamos lánc")
            : t("Add on done", "Pridať po dokončení", "Hozzáadás")}
        </button>
      </div>

      {/* Active downstream dependents not spawned from a visible fired rule */}
      {visibleDependents.length > 0 && (
        <div className="space-y-2">
          {visibleDependents.map((d) => {
            const desc = snippetOf(d.description);
            const active = selectedDependentId === d.id;
            return (
              <div
                key={d.id}
                ref={setRef(`dep:${d.id}`)}
                onClick={() => onSelectDependent(d.id)}
                className={`relative cursor-pointer rounded-xl border bg-white p-3 shadow-2xs transition ${
                  active
                    ? "border-sky-500 ring-2 ring-sky-200"
                    : "border-sky-200 hover:border-sky-400"
                }`}
              >
                <span className="rounded bg-sky-50 px-1.5 py-0.5 text-micro font-bold uppercase text-sky-700">
                  {t("Active", "Aktívna", "Aktív")} · {d.status}
                </span>
                <h4 className="mt-1.5 line-clamp-2 text-ui font-bold text-gray-900">{d.title}</h4>
                {desc && <p className="mt-1 line-clamp-2 text-caption leading-snug text-gray-500">{desc}</p>}
                <div className="mt-2 text-micro text-gray-500 tabular-nums">{d.deadline}</div>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -left-1.5 top-1/2 hidden size-3 -translate-y-1/2 rounded-full border-2 border-white bg-sky-500 shadow-xs xl:block"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Parallel On-Done Chains */}
      {queuedFollowups.length === 0 && visibleDependents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-indigo-200 bg-white/70 p-4 text-center text-caption text-gray-500">
          {t(
            "No on-done tasks yet. Add one to auto-create tasks sequentially or in parallel when this task is completed.",
            "Zatiaľ žiadne úlohy po dokončení. Pridajte sekvenčný alebo paralelný reťazec.",
            "Még nincs kész utáni feladat. Adjon hozzá szekvenciális vagy párhuzamos láncot.",
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {queuedFollowups.map((rule, chainIdx) => {
            const track = flattenChainTrack(rule);
            const isLocked = Boolean(rule.fired_at);
            return (
              <div
                key={rule.id}
                data-testid={`parallel-chain-${chainIdx}`}
                className={`rounded-xl border p-2.5 ${
                  showTrackHeaders
                    ? "border-indigo-200/80 bg-indigo-50/30"
                    : "border-transparent bg-transparent p-0"
                }`}
              >
                {showTrackHeaders && (
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="inline-flex items-center gap-1 text-micro font-bold uppercase tracking-wide text-indigo-700">
                      <Layers className="size-3" />
                      {t(`Parallel chain ${chainIdx + 1}`, `Paralelný reťazec ${chainIdx + 1}`, `${chainIdx + 1}. párhuzamos lánc`)}
                    </span>
                    <span className="text-micro text-indigo-500">
                      {track.length} {t(track.length === 1 ? "step" : "steps", "krok", "lépés")}
                    </span>
                  </div>
                )}

                <div className="flex flex-col">
                  {track.map((step, stepIdx) => {
                    const isHead = stepIdx === 0;
                    const active = selectedStepId === step.id;
                    const desc = snippetOf(step.description);
                    const subCount = step.subtasks_blueprint?.length || 0;
                    return (
                      <React.Fragment key={step.id}>
                        {stepIdx > 0 && (
                          <div className="flex items-center justify-center gap-1.5 py-1.5 text-micro font-medium text-indigo-600">
                            <ArrowDown className="size-3.5" />
                            <span className="rounded-full border border-indigo-100 bg-white px-2 py-0.5">
                              {t("then", "potom", "majd")} · {formatDeadlineRuleLabel(step, systemLanguage)}
                            </span>
                          </div>
                        )}
                        <div
                          ref={isHead ? setRef(`rule:${rule.id}`) : undefined}
                          data-testid={`flow-rule-${step.id}`}
                          onClick={() => onSelectStep(rule.id, step.id)}
                          className={`relative cursor-pointer rounded-xl border-2 p-3 transition ${
                            isLocked
                              ? "border-emerald-300 bg-emerald-50/60"
                              : active
                                ? "border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-200"
                                : "border-dashed border-indigo-200 bg-white hover:border-indigo-400"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1">
                              <span
                                className={`rounded px-1.5 py-0.5 text-micro font-bold uppercase ${
                                  isLocked
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-indigo-100 text-indigo-700"
                                }`}
                              >
                                {isLocked
                                  ? t("Spawned", "Vytvorená", "Létrejött")
                                  : isHead
                                    ? t("On Done", "Po dokončení", "Kész után")
                                    : `${t("Step", "Krok", "Lépés")} ${stepIdx + 1}`}
                              </span>
                              {isHead && rule.prerequisite_task_ids.length > 1 && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-micro font-semibold text-amber-800">
                                  {t(
                                    `Waits for ${rule.prerequisite_task_ids.length}`,
                                    `Čaká na ${rule.prerequisite_task_ids.length}`,
                                    `${rule.prerequisite_task_ids.length} előf.`,
                                  )}
                                </span>
                              )}
                            </div>
                            {!isLocked && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteStep(rule.id, step.id);
                                }}
                                title={t("Delete step", "Odstrániť krok", "Lépés törlése")}
                                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-gray-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </div>

                          <h4 className="mt-1.5 line-clamp-2 text-ui font-bold text-gray-900">
                            {step.title || t("Untitled follow-up", "Nadväzujúca úloha", "Követő feladat")}
                          </h4>

                          {desc && (
                            <p className="mt-1 line-clamp-2 text-caption leading-snug text-gray-500">
                              {desc}
                            </p>
                          )}

                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-micro text-gray-500">
                            {isHead && (
                              <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                                <Clock className="size-3" />
                                {formatDeadlineRuleLabel(step, systemLanguage)}
                              </span>
                            )}
                            {subCount > 0 && (
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">
                                +{subCount} {t("sub", "pod.", "alf.")}
                              </span>
                            )}
                            {step.assignees?.[0] && (
                              <span className="ml-auto truncate font-medium text-gray-600">
                                {step.assignees[0]}
                              </span>
                            )}
                          </div>

                          {isHead && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -left-1.5 top-1/2 hidden size-3 -translate-y-1/2 rounded-full border-2 border-white bg-indigo-500 shadow-xs xl:block"
                            />
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })}

                  {!isLocked && (
                    <button
                      type="button"
                      data-testid={`add-chain-next-${chainIdx}`}
                      onClick={() => onAddNextInChain(rule.id)}
                      className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-indigo-200 bg-white/80 px-2.5 py-1.5 text-caption font-semibold text-indigo-700 transition hover:border-indigo-400 hover:bg-indigo-50"
                    >
                      <Plus className="size-3.5" />
                      {t("Add next in chain", "Pridať ďalší krok", "Következő lépés")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="add-parallel-chain-bottom"
            onClick={onAddParallelChain}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-indigo-300 bg-white/70 px-3 py-2 text-ui font-semibold text-indigo-700 transition hover:bg-indigo-50"
          >
            <Plus className="size-4" />
            {t("Add parallel chain", "Pridať paralelný reťazec", "Új párhuzamos lánc")}
          </button>
        </div>
      )}
    </div>
  );
};
