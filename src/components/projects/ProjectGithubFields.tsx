import React, { useEffect, useId, useState } from "react";
import { ChevronDown, GitBranch } from "lucide-react";
import type { Language } from "../../utils/translations";
import { normalizeGithubBranch, normalizeGithubRepo } from "../../utils/githubRepo";

const inputCls =
  "h-9 w-full min-w-0 px-2.5 rounded-md border border-slate-200 bg-slate-50/70 text-ui font-medium text-slate-800 placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 transition-[border-color,background-color,box-shadow] duration-150 read-only:bg-transparent read-only:border-transparent read-only:px-0 aria-[invalid=true]:border-rose-400";

/**
 * Contractable "GitHub" group in the project detail's left card: the repository ("owner/name")
 * the project is paired with and the server branch whose pushes count (empty = default branch).
 * Starts collapsed so non-development or unpaired projects stay uncluttered. Each field keeps
 * its own draft and hands a value up only on blur / Enter once valid or empty, so autosave never
 * writes half a repository name; a pasted URL is reduced to owner/name first.
 */
export const ProjectGithubFields: React.FC<{
  projectId?: string;
  userLanguage: Language;
  repo: string;
  branch: string;
  canEdit: boolean;
  onRepoChange: (repo: string) => void;
  onBranchChange: (branch: string) => void;
}> = ({ projectId, userLanguage, repo, branch, canEdit, onRepoChange, onBranchChange }) => {
  const t = (en: string, sk: string, hu: string) => (userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en);
  const id = useId();
  const panelId = `${id}-panel`;
  const [open, setOpen] = useState(false);
  const [repoDraft, setRepoDraft] = useState(repo);
  const [branchDraft, setBranchDraft] = useState(branch);
  const [repoInvalid, setRepoInvalid] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);

  // Reset disclosure to collapsed when switching projects.
  useEffect(() => {
    setOpen(false);
  }, [projectId]);

  // The project (re)loaded or was saved: what is stored replaces the draft.
  useEffect(() => {
    setRepoDraft(repo);
    setRepoInvalid(false);
  }, [repo]);
  useEffect(() => {
    setBranchDraft(branch);
    setBranchInvalid(false);
  }, [branch]);

  // Ensure invalid inputs are never hidden behind a closed disclosure.
  useEffect(() => {
    if (repoInvalid || branchInvalid) setOpen(true);
  }, [repoInvalid, branchInvalid]);

  const commitRepo = () => {
    if (repoDraft.trim() === "") {
      setRepoInvalid(false);
      setRepoDraft("");
      onRepoChange("");
      return;
    }
    const normalized = normalizeGithubRepo(repoDraft);
    setRepoInvalid(normalized === null);
    if (normalized === null) return;
    setRepoDraft(normalized);
    onRepoChange(normalized);
  };
  const commitBranch = () => {
    if (branchDraft.trim() === "") {
      setBranchInvalid(false);
      setBranchDraft("");
      onBranchChange("");
      return;
    }
    const normalized = normalizeGithubBranch(branchDraft);
    setBranchInvalid(normalized === null);
    if (normalized === null) return;
    setBranchDraft(normalized);
    onBranchChange(normalized);
  };
  const enterCommits = (commit: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    }
  };

  const summary = repo
    ? `${repo}${branch ? ` · ${branch}` : ""}`
    : t("Not connected", "Nepripojené", "Nincs csatlakoztatva");

  return (
    <section className="border-t border-slate-100 pt-3.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="project-github-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="group flex w-full items-center justify-between gap-3 rounded-md py-0.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-slate-600 transition-colors duration-150" />
          <span className="text-ui font-semibold text-slate-800">GitHub</span>
        </span>
        <span className="inline-flex items-center gap-2 min-w-0 shrink-0">
          {!open && (
            <span
              className={`text-caption font-medium truncate max-w-[14rem] ${
                repo ? "text-slate-600" : "text-slate-400"
              }`}
              title={repo ? summary : undefined}
            >
              {summary}
            </span>
          )}
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      <div
        id={panelId}
        aria-hidden={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className={`overflow-hidden ${open ? "" : "invisible"}`}>
          <fieldset className="m-0 min-w-0 border-0 p-0 pt-3">
            <legend className="sr-only">GitHub</legend>
            <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label htmlFor={`${id}-repo`} className="block type-label text-slate-600 mb-1.5">
                  {t("Repository", "Repozitár", "Repozitórium")}
                </label>
                <input
                  id={`${id}-repo`}
                  type="text"
                  value={repoDraft}
                  readOnly={!canEdit}
                  onChange={(e) => setRepoDraft(e.target.value)}
                  onBlur={commitRepo}
                  onKeyDown={enterCommits(commitRepo)}
                  placeholder={canEdit ? "owner/name" : "—"}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={repoInvalid}
                  aria-describedby={repoInvalid ? `${id}-repo-error` : undefined}
                  className={inputCls}
                />
                {repoInvalid && (
                  <p id={`${id}-repo-error`} className="mt-1.5 text-caption text-rose-600">
                    {t("Enter the repository as owner/name.", "Zadajte repozitár v tvare vlastník/názov.", "Adja meg a repozitóriumot tulajdonos/név alakban.")}
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <label htmlFor={`${id}-branch`} className="block type-label text-slate-600 mb-1.5">
                  {t("Branch", "Vetva", "Ág")}
                </label>
                <input
                  id={`${id}-branch`}
                  type="text"
                  value={branchDraft}
                  readOnly={!canEdit}
                  onChange={(e) => setBranchDraft(e.target.value)}
                  onBlur={commitBranch}
                  onKeyDown={enterCommits(commitBranch)}
                  placeholder={canEdit ? t("default branch", "predvolená vetva", "alapértelmezett ág") : "—"}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={branchInvalid}
                  aria-describedby={branchInvalid ? `${id}-branch-error` : undefined}
                  className={inputCls}
                />
                {branchInvalid && (
                  <p id={`${id}-branch-error`} className="mt-1.5 text-caption text-rose-600">
                    {t("A branch name has no spaces.", "Názov vetvy nesmie obsahovať medzery.", "Az ág neve nem tartalmazhat szóközt.")}
                  </p>
                )}
              </div>
            </div>
            {canEdit && (
              <p className="mt-2 text-caption text-slate-500 leading-relaxed">
                {t(
                  "Pushes to this branch count as deployments to the server.",
                  "Pushe do tejto vetvy sa počítajú ako nasadenia na server.",
                  "Az erre az ágra érkező pushok szerver-telepítésnek számítanak.",
                )}
              </p>
            )}
          </fieldset>
        </div>
      </div>
    </section>
  );
};
