import { useEffect, useRef, useState } from "react";
import { AlarmClock, ArrowRight, Play } from "lucide-react";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { useRecentProjects } from "../../hooks/useRecentProjects";
import { CycleRing } from "./CycleRing";
import { ClockDigits } from "./ClockDigits";
import { PulseDot } from "./PulseDot";
import { RoundTimerButton, roundButtonClass, roundButtonRadius } from "./RoundTimerButton";
import { TimerBar } from "./TimerBar";
import type { TimeDeps } from "./shared";
import { entityAccentStyle } from "../../utils/entityAccent";
import { elapsedSeconds, formatDuration, projectColor } from "../../utils/timeTracking.ts";
import { extraItemsLabel, workedClockSeconds } from "../../utils/timeContainer.ts";
import { claimLongRunningToast, longRunningStep, longWarnHours } from "../../utils/longRunningTimer.ts";
import { AnchoredPopover } from "../shell/AnchoredPopover";

/**
 * The global timer in the header: while a timer runs it shows what, how long, and a Stop button;
 * with none running it is a "Start timer" button. Hidden for people without the module.
 *
 * Clicking the running pill anywhere but Stop opens the full timer bar under it (title, project,
 * billable, description), so the running entry can be edited from any page.
 */
export function HeaderTimerPill({
  deps,
  display = "icon-label",
  surface = "topbar",
  sidebarHeightClass = "h-10",
}: {
  deps?: TimeDeps | null;
  display?: "icon" | "icon-label";
  surface?: "topbar" | "sidebar-expanded" | "sidebar-collapsed";
  sidebarHeightClass?: string;
}) {
  const { enabled, ready, primaryRunning: running, running: runningAll, paused, t, start, stop, resume, resumeAll, settings, notify } = useTimeTracking();
  const { nowMs } = useTimeTrackingClock();
  const several = runningAll.length > 1;
  // Long-running reminder: the pill turns amber and a toast says so once per item and step.
  const warnHours = longWarnHours(settings.longEntryWarnHours);
  const steps = runningAll.map((r) => ({ id: r.id, title: r.title, step: longRunningStep(r.startAt, nowMs, warnHours) }));
  const longStep = Math.max(0, ...steps.map((s) => s.step));
  const stepKey = steps.filter((s) => s.step > 0).map((s) => `${s.id}:${s.step}`).join(",");
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!running) setOpen(false);
  }, [running]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!enabled || !ready || !stepKey) return;
    const store = typeof sessionStorage === "undefined" ? null : sessionStorage;
    for (const s of steps) {
      if (s.step > 0 && claimLongRunningToast(s.id, s.step, store)) {
        const what = s.title ? `"${s.title}" ` : "";
        notify(
          t(`Timer ${what}has been running for ${s.step} h. Still on it?`, `Časovač ${what}beží už ${s.step} h. Stále na tom pracuješ?`, `Az időzítő ${what}már ${s.step} órája fut. Még dolgozol rajta?`),
          "warning",
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey, enabled, ready]);

  if (!enabled || !ready) return null;

  const toggle = () => {
    if (deps) setOpen((v) => !v);
    else window.location.hash = "time-tracking";
  };

  const isCompactIcon = surface === "sidebar-collapsed" || (surface === "topbar" && display === "icon");
  const isSidebar = surface === "sidebar-expanded" || surface === "sidebar-collapsed";
  const projectLine = running?.projectName || running?.clientName || "";
  const pill = running ? (
    isCompactIcon ? (
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="header-timer-running"
        data-long-running={longStep > 0 ? longStep : undefined}
        title={`${running.title || t("Timer running", "Časovač beží", "Az időzítő fut")} · ${formatDuration(several ? workedClockSeconds(runningAll, nowMs) : elapsedSeconds(running.startAt, nowMs), true)}`}
        className={`relative inline-flex shrink-0 items-center justify-center border transition-colors cursor-pointer ${
          surface === "sidebar-collapsed" ? `w-full rounded-md border-transparent ${sidebarHeightClass}` : "h-9 w-9 rounded-xl shadow-2xs"
        } ${longStep > 0 ? "border-amber-300 bg-amber-50 hover:border-amber-400" : "border-rose-200 bg-rose-50 hover:border-rose-300"}`}
      >
        <PulseDot
          className="size-3 shrink-0"
          style={{ backgroundColor: running.projectId ? projectColor(running.projectId) : "#e11d48" }}
          data-testid="header-timer-dot"
        />
      </button>
    ) : (
    <div
      data-testid="header-timer-running"
      onClick={toggle}
      data-long-running={longStep > 0 ? longStep : undefined}
      className={`inline-flex min-w-0 cursor-pointer items-center gap-2 border pl-2.5 pr-0.5 shadow-2xs transition-colors ${
        surface === "sidebar-expanded" ? `w-full rounded-md ${sidebarHeightClass}` : "h-9 max-w-[min(18rem,100%)] rounded-xl"
      } ${longStep > 0 ? (open ? "border-amber-400 bg-amber-100" : "border-amber-300 bg-amber-50 hover:border-amber-400") : open ? "border-rose-300 bg-rose-100" : "border-rose-200 bg-rose-50 hover:border-rose-300"}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="header-timer-toggle"
        title={running.title || undefined}
        className="flex min-w-0 items-center gap-2 text-left text-ui cursor-pointer"
      >
        {/* One dot: it pulses to say "recording" and takes the project's colour when there is one. */}
        <PulseDot
          className="size-2.5 shrink-0"
          style={{ backgroundColor: running.projectId ? projectColor(running.projectId) : "#e11d48" }}
          data-testid="header-timer-dot"
        />
        <span className="hidden min-w-0 flex-col leading-tight md:flex">
          <span className="truncate font-semibold text-gray-900">{running.title || t("Timer running", "Časovač beží", "Az időzítő fut")}</span>
          {projectLine && (
            <span className="flex items-center gap-1.5 type-meta text-gray-500" data-testid="header-timer-project">
              <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: running.projectId ? projectColor(running.projectId) : "#94a3b8" }} />
              <span className="truncate">{projectLine}</span>
            </span>
          )}
        </span>
        {longStep > 0 && (
          <span
            className="inline-flex shrink-0"
            data-testid="header-timer-long"
            title={t(`Running for over ${longStep} h. Still on it?`, `Beží viac ako ${longStep} h. Stále na tom pracuješ?`, `Több mint ${longStep} órája fut. Még dolgozol rajta?`)}
          >
            <AlarmClock className="size-4 text-amber-600" aria-hidden />
          </span>
        )}
        {several && (
          <span className="shrink-0 rounded-md bg-rose-100 px-1.5 type-meta font-bold text-rose-700" data-testid="header-timer-extra" title={t(`${runningAll.length} running`, `beží ${runningAll.length}`, `${runningAll.length} fut`)}>
            {extraItemsLabel(runningAll.length)}
          </span>
        )}
        <ClockDigits
          value={formatDuration(several ? workedClockSeconds(runningAll, nowMs) : elapsedSeconds(running.startAt, nowMs), true)}
          className="shrink-0 font-bold text-rose-700"
          data-testid="header-timer-elapsed"
        />
      </button>
      {!several && (
        <CycleRing swap radius={roundButtonRadius("pill")} buttonClass={roundButtonClass("pill")} className="shrink-0">
          <RoundTimerButton size="pill"
            kind="stop"
            label={t("Stop timer", "Zastaviť časovač", "Időzítő leállítása")}
            onClick={(e) => {
              e.stopPropagation();
              void stop(running.id);
            }}
            data-testid="header-timer-stop"
          />
        </CycleRing>
      )}
      {several && <span className="w-1" aria-hidden />}
    </div>
    )
  ) : null;

  return (
    <>
      {!running && paused.length > 0 ? (
        isCompactIcon ? (
          <button
            type="button"
            onClick={() => void (paused.length > 1 ? resumeAll() : resume(paused[0].id))}
            data-testid="header-timer-resume"
            title={t("Resume timer", "Pokračovať v časovači", "Időmérő folytatása")}
            className={`inline-flex shrink-0 items-center justify-center border border-amber-200 bg-amber-50 text-amber-800 transition-colors hover:border-amber-300 hover:bg-amber-100 cursor-pointer ${
              surface === "sidebar-collapsed" ? `w-full rounded-md border-transparent ${sidebarHeightClass}` : "h-9 w-9 rounded-xl shadow-2xs"
            }`}
          >
            <Play className="size-3.5 fill-current text-amber-600" />
          </button>
        ) : (
        <CycleRing radius={8}>
          <button
            type="button"
            onClick={() => void (paused.length > 1 ? resumeAll() : resume(paused[0].id))}
            data-testid="header-timer-resume"
            title={t("Resume", "Pokračovať", "Folytatás")}
            className={`inline-flex shrink-0 items-center justify-center gap-1.5 border border-amber-200 bg-amber-50 px-2.5 text-ui font-semibold text-amber-800 shadow-2xs transition-colors hover:border-amber-300 hover:bg-amber-100 cursor-pointer ${
              surface === "sidebar-expanded" ? `w-full rounded-md ${sidebarHeightClass}` : "h-9 rounded-xl"
            }`}
          >
            <Play className="size-3.5 fill-current text-amber-600" />
            <span className="truncate">{t("Paused", "Pozastavené", "Szüneteltetetve")} · {t("Resume", "Pokračovať", "Folytatás")}</span>
          </button>
        </CycleRing>
        )
      ) : !running ? (
        <button
          type="button"
          onClick={() => void start()}
          style={entityAccentStyle("time-tracking") as React.CSSProperties}
          data-testid="header-timer-start"
          title={t("Start timer", "Spustiť časovač", "Időzítő indítása")}
          className={`inline-flex shrink-0 items-center gap-2 text-ui font-semibold transition-colors cursor-pointer ${
            surface === "sidebar-collapsed"
              ? `w-full justify-center rounded-md text-gray-600 hover:bg-gray-100 ${sidebarHeightClass}`
              : surface === "sidebar-expanded"
                ? `w-full justify-start rounded-md border border-gray-200 bg-white px-2.5 text-gray-700 hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text ${sidebarHeightClass}`
                : display === "icon"
                  ? "h-9 w-9 justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-2xs hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
                  : "h-9 justify-center rounded-xl border border-gray-200 bg-white pl-1 pr-3 text-gray-700 shadow-2xs hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
          }`}
        >
          <span className="inline-flex size-7 items-center justify-center rounded-full bg-entity-solid text-white shrink-0">
            <Play className="ml-0.5 size-3 fill-current" />
          </span>
          {!isCompactIcon && <span className="truncate">{t("Start timer", "Spustiť časovač", "Időzítő indítása")}</span>}
        </button>
      ) : (
        <div ref={wrap} className={isSidebar ? "w-full min-w-0" : "min-w-0 shrink"} style={entityAccentStyle("time-tracking") as React.CSSProperties}>
          {several && !isCompactIcon ? <CycleRing radius={8} className="max-w-72">{pill}</CycleRing> : pill}
          {open && deps && (
            <AnchoredPopover
              open={open}
              anchorEl={wrap.current}
              onClose={() => setOpen(false)}
              placement={isSidebar ? "right-start" : "bottom-end"}
              ariaLabel={t("Running timer", "Bežiaci časovač", "Futó időzítő")}
              dataTestId="header-timer-panel"
              className="@container/workspace w-[min(46rem,calc(100vw-1rem))] p-0 border-0 bg-transparent shadow-none"
            >
              <HeaderTimerPanel deps={deps} onClose={() => setOpen(false)} />
            </AnchoredPopover>
          )}
        </div>
      )}
    </>
  );
}

/** The timer bar under the pill. Its own component so the recent-projects fetch runs only while open. */
function HeaderTimerPanel({ deps, onClose }: { deps: TimeDeps; onClose: () => void }) {
  const { t } = useTimeTracking();
  const { recentProjectIds, secondsByProject } = useRecentProjects();
  return (
    <div
      style={entityAccentStyle("time-tracking") as React.CSSProperties}
      className="@container/workspace w-full rounded-lg text-ui shadow-lg"
    >
      <TimerBar
        deps={deps}
        recentProjectIds={recentProjectIds}
        secondsByProject={secondsByProject}
        compact
        footer={
          <a
            href="#time-tracking"
            onClick={onClose}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-ui font-semibold text-entity-text hover:bg-gray-100"
          >
            {t("Open time tracking", "Otvoriť evidenciu času", "Időkövetés megnyitása")}
            <ArrowRight className="size-3.5" />
          </a>
        }
      />
    </div>
  );
}
