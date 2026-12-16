import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, ChevronDown, Info, Loader2, Plus, Search, X } from "lucide-react";
import type { Translate } from "../../utils/taskLabels";
import { fetchTaskFollow, toggleTaskFollow } from "../../utils/notifications";
import {
  fetchTaskFollowers,
  setTaskFollower,
  type TaskFollowersState,
  type TaskFollowersUnavailable,
} from "../../utils/taskFollowersApi";
import { NO_AUTOCORRECT } from "../../utils/noAutocorrect";

type Unavailable = TaskFollowersUnavailable["unavailable"];
import { initials } from "../timeTracking/shared";
import { Switch } from "../ui/Switch";
import { AnchoredPopover } from "./detail/AnchoredPopover";
import { foldQuery, foldSearch } from "../../utils/searchText";

const Avatar: React.FC<{ name: string; me?: boolean }> = ({ name, me }) => (
  <span
    aria-hidden="true"
    className={`grid size-6 shrink-0 place-items-center rounded-full text-micro font-bold ${
      me ? "bg-entity-subtle text-entity-text" : "bg-gray-100 text-gray-600"
    }`}
  >
    {initials(name)}
  </span>
);

/**
 * "Following · 3" in the task's Activity & Chat header. Opens a menu with the viewer's own
 * follow switch, the followers (removable by someone who can edit the task, except assignees)
 * and a search to add someone who can see the task. Against a backend without the followers
 * list it falls back to the plain follow toggle.
 */
export const TaskFollowersMenu: React.FC<{
  taskId: string;
  currentUserName: string;
  /** The viewer may edit the task here (false for ClickUp tasks): needed to change other followers. */
  canEdit: boolean;
  t: Translate;
}> = ({ taskId, currentUserName, canEdit, t }) => {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TaskFollowersState | null>(null);
  /** Only the viewer's own flag, when the server has no followers list. */
  const [legacyFollowing, setLegacyFollowing] = useState(false);
  /** Why the server gave no followers list; explained in the menu. */
  const [unavailable, setUnavailable] = useState<Unavailable | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const next = await fetchTaskFollowers(taskId, signal).catch(() => null);
      if (signal?.aborted) return;
      const reason = next && "unavailable" in next ? next.unavailable : null;
      const list = next && !("unavailable" in next) ? next : null;
      setState(list);
      setUnavailable(reason);
      if (!list) setLegacyFollowing(await fetchTaskFollow(taskId, signal).catch(() => false));
    },
    [taskId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    setUnavailable(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Assignees may have changed since the count was fetched.
  useEffect(() => {
    if (open) void load();
    else setQuery("");
  }, [open, load]);

  const following = state ? state.following : legacyFollowing;
  const canManage = Boolean(state?.canManage && canEdit);
  const count = state?.followers.length ?? null;
  // Where the server would refuse, the switch is off-limits; someone who lost access may still stop following.
  const switchLocked =
    unavailable === "not_saved" || unavailable === "error" || (unavailable === "no_access" && !following);
  const explanation: Record<Unavailable, string> = {
    not_saved: t(
      "This task is not saved on the server yet. Once it is, you can follow it and add followers.",
      "Táto úloha ešte nie je uložená na serveri. Keď sa uloží, môžete ju sledovať a pridávať sledujúcich.",
      "Ez a feladat még nincs elmentve a szerveren. Mentés után követheti, és követőket adhat hozzá.",
    ),
    no_access: following
      ? t(
          "You no longer have access to this task, so its followers are hidden. You can still stop following it.",
          "K tejto úlohe už nemáte prístup, preto sú jej sledujúci skrytí. Sledovanie však môžete vypnúť.",
          "Már nincs hozzáférése ehhez a feladathoz, ezért a követői rejtve vannak. A követést még kikapcsolhatja.",
        )
      : t(
          "You do not have access to this task, so you cannot follow it or see who follows it.",
          "K tejto úlohe nemáte prístup, preto ju nemôžete sledovať ani vidieť, kto ju sleduje.",
          "Nincs hozzáférése ehhez a feladathoz, ezért nem követheti, és nem láthatja, ki követi.",
        ),
    error: t(
      "The followers could not be loaded. Close this menu and open it again to retry.",
      "Sledujúcich sa nepodarilo načítať. Zavrite toto menu a otvorte ho znova.",
      "A követőket nem sikerült betölteni. Zárja be a menüt, majd nyissa meg újra.",
    ),
  };

  const fail = (err: unknown) =>
    (window as any).showToast?.(
      err instanceof Error && err.message ? err.message : t("Could not change the followers.", "Sledujúcich sa nepodarilo zmeniť.", "A követőket nem sikerült módosítani."),
      "error",
    );

  const toggleSelf = async () => {
    if (busy) return;
    setBusy("self");
    const prev = following;
    if (state) setState({ ...state, following: !prev });
    else setLegacyFollowing(!prev);
    try {
      const next = await toggleTaskFollow(taskId);
      if (state) await load();
      else setLegacyFollowing(next);
    } catch (err) {
      if (state) setState({ ...state, following: prev });
      else setLegacyFollowing(prev);
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const change = async (userId: string, follow: boolean) => {
    if (busy) return;
    setBusy(userId);
    try {
      setState(await setTaskFollower(taskId, userId, follow));
      if (follow) setQuery("");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const isMe = (name: string) => name.trim().toLowerCase() === currentUserName.trim().toLowerCase();
  const matches = useMemo(() => {
    const q = foldQuery(query);
    const list = state?.candidates ?? [];
    return (q ? list.filter((c) => foldSearch(c.name).includes(q)) : list).slice(0, 8);
  }, [state, query]);

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        data-testid="task-followers-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          count === null
            ? following
              ? t("Following", "Sledujem", "Követem")
              : t("Follow", "Sledovať", "Követés")
            : t(`${following ? "Following" : "Follow"}, ${count} followers`, `${following ? "Sledujem" : "Sledovať"}, sledujúci: ${count}`, `${following ? "Követem" : "Követés"}, ${count} követő`)
        }
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-caption font-semibold transition-all active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
          following ? "bg-entity-subtle text-entity-text" : "text-gray-500 hover:bg-gray-100 hover:text-gray-800"
        } ${open ? "ring-1 ring-entity-border" : ""}`}
      >
        {following ? <Bell className="size-3.5" /> : <BellOff className="size-3.5" />}
        <span>{following ? t("Following", "Sledujem", "Követem") : t("Follow", "Sledovať", "Követés")}</span>
        {count !== null && <span className="tabular-nums opacity-75">{count}</span>}
        <ChevronDown className={`size-3 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      <AnchoredPopover
        anchorRef={anchorRef}
        open={open}
        onClose={() => setOpen(false)}
        role="dialog"
        aria-label={t("Followers", "Sledujúci", "Követők")}
        data-testid="task-followers-menu"
        className="w-80 max-w-[calc(100vw-1rem)] text-ui"
      >
        <label className={`flex items-center gap-3 px-3.5 py-3 ${switchLocked ? "cursor-not-allowed" : "cursor-pointer"}`}>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-gray-900">{t("Follow this task", "Sledovať túto úlohu", "A feladat követése")}</span>
            <span className="block type-meta text-gray-500">
              {t("You are notified about every new activity.", "Upozorníme vás na každú novú aktivitu.", "Minden új tevékenységről értesítjük.")}
            </span>
          </span>
          <Switch
            checked={following}
            onChange={() => void toggleSelf()}
            disabled={busy === "self" || switchLocked}
            label={t("Follow this task", "Sledovať túto úlohu", "A feladat követése")}
            testId="task-follow-toggle"
          />
        </label>

        {unavailable && (
          <p
            role="status"
            data-testid="task-followers-unavailable"
            className="flex items-start gap-2 border-t border-gray-200 bg-amber-50 px-3.5 py-2.5 type-meta text-amber-800"
          >
            <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {explanation[unavailable]}
          </p>
        )}

        {state && (
          <div className="flex flex-col gap-0.5 border-t border-gray-200 px-2 pb-2 pt-2.5">
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="type-overline text-gray-500">{t("Followers", "Sledujúci", "Követők")}</span>
              <span className="type-meta font-semibold tabular-nums text-gray-500">{state.followers.length}</span>
            </div>
            {state.followers.length === 0 && (
              <p className="px-2 py-1.5 type-meta text-gray-500">{t("Nobody follows this task yet.", "Túto úlohu zatiaľ nikto nesleduje.", "Ezt a feladatot még senki sem követi.")}</p>
            )}
            {state.followers.map((f) => {
              const me = isMe(f.name);
              const removable = canManage && !me && !f.assignee;
              return (
                <div key={f.id} data-testid="task-follower-row" className="flex min-h-9 items-center gap-2.5 rounded-md pl-2 pr-1.5 hover:bg-gray-50">
                  <Avatar name={f.name} me={me} />
                  <span className="min-w-0 flex-1 truncate font-medium text-gray-800">
                    {f.name}
                    {me && <span className="font-normal text-gray-500"> ({t("you", "vy", "Ön")})</span>}
                  </span>
                  {f.assignee && (
                    <span className="rounded-md border border-gray-200 bg-gray-100 px-1.5 py-px text-micro font-semibold text-gray-600">
                      {t("Assignee", "Riešiteľ", "Felelős")}
                    </span>
                  )}
                  {removable && (
                    <button
                      type="button"
                      data-testid="task-follower-remove"
                      disabled={busy !== null}
                      onClick={() => void change(f.id, false)}
                      aria-label={t(`Remove: ${f.name}`, `Odobrať: ${f.name}`, `Eltávolítás: ${f.name}`)}
                      title={t("Remove follower", "Odobrať sledujúceho", "Követő eltávolítása")}
                      className="grid size-6 shrink-0 place-items-center rounded-md text-gray-400 transition-all hover:bg-gray-100 hover:text-gray-700 active:scale-90 disabled:opacity-50 cursor-pointer"
                    >
                      {busy === f.id ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canManage && (
          <div className="flex flex-col gap-0.5 border-t border-gray-200 px-2 pb-2 pt-2.5">
            <label className="mx-1.5 mb-1.5 flex h-8 items-center gap-2 rounded-md border border-gray-200 bg-white px-2.5 text-gray-400 focus-within:border-entity-solid focus-within:ring-2 focus-within:ring-entity-ring">
              <Search className="size-3.5 shrink-0" />
              <input
                type="text"
                value={query} {...NO_AUTOCORRECT}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches[0]) {
                    e.preventDefault();
                    void change(matches[0].id, true);
                  }
                }}
                data-testid="task-follower-search"
                aria-label={t("Add follower", "Pridať sledujúceho", "Követő hozzáadása")}
                placeholder={t("Add follower…", "Pridať sledujúceho…", "Követő hozzáadása…")}
                className="min-w-0 flex-1 bg-transparent text-ui text-gray-800 outline-none placeholder:text-gray-400"
              />
            </label>
            {matches.map((c) => (
              <button
                key={c.id}
                type="button"
                data-testid="task-follower-add"
                disabled={busy !== null}
                onClick={() => void change(c.id, true)}
                className="flex min-h-9 items-center gap-2.5 rounded-md pl-2 pr-1.5 text-left transition-colors hover:bg-gray-50 disabled:opacity-60 cursor-pointer"
              >
                <Avatar name={c.name} />
                <span className="min-w-0 flex-1 truncate font-medium text-gray-800">{c.name}</span>
                <span className="grid size-6 shrink-0 place-items-center text-entity-text">
                  {busy === c.id ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                </span>
              </button>
            ))}
            {matches.length === 0 && (
              <p className="px-2 py-1.5 type-meta text-gray-500">
                {query.trim()
                  ? t("Nobody else matches.", "Nikto ďalší nevyhovuje.", "Nincs más találat.")
                  : t("Everyone who can see the task already follows it.", "Všetci, ktorí úlohu vidia, ju už sledujú.", "Mindenki, aki látja a feladatot, már követi.")}
              </p>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 border-t border-gray-200 bg-gray-50 px-3.5 py-2 type-meta text-gray-500">
          <Bell className="size-3.5 shrink-0 text-gray-400" />
          {t("Followers are notified about every new activity.", "Sledujúci dostanú upozornenie na každú novú aktivitu.", "A követők minden új tevékenységről értesítést kapnak.")}
        </div>
      </AnchoredPopover>
    </>
  );
};
