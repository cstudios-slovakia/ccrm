import React, { useRef, useState } from "react";
import {
  Bell,
  Heart,
  List,
  Loader2,
  Mic,
  PencilLine,
  Play,
  Plus,
  ShieldAlert,
  Workflow,
} from "lucide-react";
import { cn } from "../../utils/cn";
import { getNavIcon } from "../../utils/navIcons";
import { isNavItemActive } from "../../utils/navActive";
import { getShellWidgetMeta, isShellWidgetId, type TopBarItemDisplay } from "../../utils/shellWidgets";
import { headerMenuItem, headerMenuLabel } from "../header/headerStyles";
import { HeaderQuickAdd } from "../header/HeaderQuickAdd";
import { HeaderTimerPill } from "../timeTracking/HeaderTimerPill";
import { HeaderTeamTimers } from "../timeTracking/HeaderTeamTimers";
import { RoomsHeaderWidget, RoomsMenuGroup } from "../rooms/RoomsOccupancy";
import { AnchoredPopover } from "./AnchoredPopover";
import { useShellWidgets } from "./ShellWidgetsContext";

export type ShellSurface = "topbar" | "sidebar-expanded" | "sidebar-collapsed";

interface ShellWidgetItemProps {
  id: string;
  surface: ShellSurface;
  display?: TopBarItemDisplay;
  sidebarHeightClass?: string;
  /** Used in sidebar dock / hover stability tests to preserve offsetTop tracking. */
  dockId?: string;
}

const topBarIconBtn = (active: boolean) =>
  cn(
    "relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer",
    active
      ? "border-gray-900 bg-gray-900 text-white shadow-inner"
      : "border-gray-200/80 bg-white/70 text-gray-700 shadow-2xs hover:bg-white/95 hover:border-gray-300"
  );

const topBarPillBtn = (active: boolean) =>
  cn(
    "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-ui font-semibold transition-colors cursor-pointer",
    active
      ? "border-gray-900 bg-gray-900 text-white shadow-inner"
      : "border-gray-200/80 bg-white/70 text-gray-700 shadow-2xs hover:bg-white/95 hover:border-gray-300"
  );

/**
 * Adaptive renderer for both built-in Shell Widgets (`widget:*`) and navigable
 * module shortcuts placed on the floating Top-Right Bar or inside the Sidebar.
 */
export const ShellWidgetItem: React.FC<ShellWidgetItemProps> = ({
  id,
  surface,
  display = "icon",
  sidebarHeightClass = "h-10",
  dockId,
}) => {
  const shell = useShellWidgets();
  const { systemLanguage } = shell;
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [meetingsOpen, setMeetingsOpen] = useState(false);
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const meetingsBtnRef = useRef<HTMLButtonElement>(null);
  const workflowsBtnRef = useRef<HTMLButtonElement>(null);

  const isSidebar = surface === "sidebar-expanded" || surface === "sidebar-collapsed";
  const showLabel = surface === "sidebar-expanded" || (surface === "topbar" && display === "icon-label");
  const placement = isSidebar ? "right-start" : "bottom-end";

  const sidebarRowClass = (active = false) =>
    cn(
      "relative flex w-full shrink-0 items-center gap-2 rounded-md text-left transition-colors cursor-pointer",
      surface === "sidebar-collapsed" ? "justify-center px-2" : "px-3",
      sidebarHeightClass,
      active
        ? "bg-gray-100 text-gray-900 font-semibold ring-1 ring-gray-200"
        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
    );

  // --- Built-in Shell Widgets ---
  if (isShellWidgetId(id)) {
    const meta = getShellWidgetMeta(id);
    const label = meta ? meta.label(systemLanguage) : id;

    switch (id) {
      case "widget:favorites": {
        const active = shell.isFavoritesOpen;
        const count = shell.favoritesCount;
        return (
          <button
            type="button"
            data-dock-id={dockId}
            onClick={() => shell.setIsFavoritesOpen(!active)}
            aria-expanded={active}
            aria-label={t("Favorites", "Obľúbené položky", "Kedvencek")}
            title={t("Favorites", "Obľúbené položky", "Kedvencek")}
            className={
              isSidebar
                ? sidebarRowClass(active)
                : showLabel
                  ? topBarPillBtn(active)
                  : topBarIconBtn(active)
            }
          >
            <span className="relative inline-flex shrink-0">
              <Heart
                className={cn(
                  "h-4.5 w-4.5 transition-colors",
                  count > 0 ? "text-rose-500 fill-rose-500" : active ? "text-rose-400" : "text-gray-600"
                )}
              />
              {count > 0 && !showLabel && (
                <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-micro font-bold leading-none text-white shadow-xs tabular-nums">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </span>
            {showLabel && <span className="truncate flex-1">{label}</span>}
            {showLabel && count > 0 && (
              <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-micro font-bold leading-none text-white tabular-nums">
                {count > 99 ? "99+" : count}
              </span>
            )}
          </button>
        );
      }

      case "widget:rooms": {
        if (!shell.roomsEnabled) return null;
        return (
          <div data-dock-id={dockId} className={isSidebar ? "w-full min-w-0" : "min-w-0 shrink-0"}>
            <RoomsHeaderWidget
              lang={systemLanguage}
              onBook={shell.openRoomBooking}
              today={shell.roomsToday}
              display={display}
              surface={surface}
              sidebarHeightClass={sidebarHeightClass}
            />
          </div>
        );
      }

      case "widget:team_timers": {
        return (
          <div data-dock-id={dockId} className={isSidebar ? "w-full min-w-0" : "shrink-0"}>
            <HeaderTeamTimers
              deps={shell.timeDeps}
              display={display}
              surface={surface}
              sidebarHeightClass={sidebarHeightClass}
            />
          </div>
        );
      }

      case "widget:timer": {
        return (
          <div data-dock-id={dockId} className={isSidebar ? "w-full min-w-0" : "min-w-0 shrink-0"}>
            <HeaderTimerPill
              deps={shell.timeDeps}
              display={display}
              surface={surface}
              sidebarHeightClass={sidebarHeightClass}
            />
          </div>
        );
      }

      case "widget:quick_add": {
        if (shell.quickAdd.length === 0) return null;
        return (
          <div data-dock-id={dockId} className={isSidebar ? "w-full min-w-0" : "shrink-0"}>
            <HeaderQuickAdd
              allowed={shell.quickAdd}
              language={systemLanguage}
              onAddTask={(anchor) => shell.onAddTask?.(undefined, anchor)}
              display={display}
              surface={surface}
              sidebarHeightClass={sidebarHeightClass}
            />
          </div>
        );
      }

      case "widget:meetings": {
        if (!shell.canOpenRoute("meetings") && !shell.roomsEnabled) return null;
        return (
          <>
            <button
              ref={meetingsBtnRef}
              type="button"
              data-dock-id={dockId}
              onClick={() => setMeetingsOpen((v) => !v)}
              aria-expanded={meetingsOpen}
              aria-haspopup="menu"
              aria-label={t("Meetings menu", "Menu stretnutí", "Megbeszélések menü")}
              title={label}
              className={
                isSidebar
                  ? sidebarRowClass(meetingsOpen)
                  : showLabel
                    ? topBarPillBtn(meetingsOpen)
                    : topBarIconBtn(meetingsOpen)
              }
            >
              <PencilLine className="h-4.5 w-4.5 shrink-0" />
              {showLabel && <span className="truncate">{label}</span>}
            </button>

            <AnchoredPopover
              open={meetingsOpen}
              anchorEl={meetingsBtnRef.current}
              onClose={() => setMeetingsOpen(false)}
              placement={placement}
              role="menu"
              ariaLabel={t("Meetings menu", "Menu stretnutí", "Megbeszélések menü")}
              className="w-64 p-1.5 flex flex-col gap-0.5"
            >
              {shell.canOpenRoute("meetings") && (
                <>
                  <div className={headerMenuLabel}>
                    {t("Meeting quick actions", "Rýchle akcie stretnutí", "Gyors megbeszélés-műveletek")}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMeetingsOpen(false);
                      shell.onNavigateMeetings?.("record");
                    }}
                    className={headerMenuItem}
                  >
                    <Mic className="h-4 w-4 shrink-0 text-rose-500" />
                    <div className="flex flex-col">
                      <span>{t("Record Meeting", "Nahrať stretnutie", "Megbeszélés rögzítése")}</span>
                      <span className="text-micro text-gray-400 font-normal">
                        {t("Quick audio recording", "Rýchly hlasový záznam", "Gyors hangfelvétel")}
                      </span>
                    </div>
                  </button>
                  {shell.canCreateMeeting && (
                    <button
                      type="button"
                      onClick={() => {
                        setMeetingsOpen(false);
                        shell.onNavigateMeetings?.("new");
                      }}
                      className={headerMenuItem}
                    >
                      <Plus className="h-4 w-4 shrink-0 text-gray-500" />
                      <span>{t("New Meeting", "Nové stretnutie", "Új megbeszélés")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMeetingsOpen(false);
                      shell.onNavigateMeetings?.("list");
                    }}
                    className={headerMenuItem}
                  >
                    <List className="h-4 w-4 shrink-0 text-gray-500" />
                    <span>{t("Show Meetings", "Zobraziť stretnutia", "Megbeszélések mutatása")}</span>
                  </button>
                </>
              )}
              {shell.roomsEnabled && (
                <RoomsMenuGroup
                  lang={systemLanguage}
                  itemClass={headerMenuItem}
                  labelClass={headerMenuLabel}
                  onBook={() => {
                    setMeetingsOpen(false);
                    shell.openRoomBooking();
                  }}
                  onDone={() => setMeetingsOpen(false)}
                  today={shell.roomsToday}
                />
              )}
            </AnchoredPopover>
          </>
        );
      }

      case "widget:workflows": {
        if (!shell.canRunWorkflows) return null;
        return (
          <>
            <button
              ref={workflowsBtnRef}
              type="button"
              data-dock-id={dockId}
              onClick={() => {
                const next = !workflowsOpen;
                setWorkflowsOpen(next);
                if (next) shell.loadManualWorkflows();
              }}
              aria-expanded={workflowsOpen}
              aria-haspopup="menu"
              aria-label={label}
              title={label}
              className={
                isSidebar
                  ? sidebarRowClass(workflowsOpen)
                  : showLabel
                    ? topBarPillBtn(workflowsOpen)
                    : topBarIconBtn(workflowsOpen)
              }
            >
              <Workflow className="h-4.5 w-4.5 shrink-0" />
              {showLabel && <span className="truncate">{label}</span>}
            </button>

            <AnchoredPopover
              open={workflowsOpen}
              anchorEl={workflowsBtnRef.current}
              onClose={() => setWorkflowsOpen(false)}
              placement={placement}
              role="menu"
              ariaLabel={label}
              className="w-64 flex flex-col gap-1.5 p-2"
            >
              <div className={`${headerMenuLabel} flex items-center justify-between`}>
                <span>{t("Manual Triggers", "Manuálne spúšťače", "Kézi indítók")}</span>
                <Workflow className="h-3 w-3 text-gray-400" />
              </div>
              {shell.manualWorkflows.length === 0 ? (
                <div className="py-6 text-center text-ui text-gray-400 font-medium">
                  {t(
                    "No active manual workflows.",
                    "Žiadne aktívne manuálne spúšťače.",
                    "Nincsenek aktív kézi indítók."
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 max-h-60 overflow-y-auto pr-0.5">
                  {shell.manualWorkflows.map((wf) => {
                    const cfg = wf.trigger_config || {};
                    const btnColor = cfg.buttonColor || "#6b21a8";
                    const btnStyle = cfg.buttonStyle || "full";
                    const IconComponent = getNavIcon(cfg.buttonIcon || "Play", Play);
                    const cls =
                      btnStyle === "skeleton"
                        ? "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border-2 text-ui font-bold transition-all cursor-pointer"
                        : btnStyle === "icon_only"
                          ? "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-100 text-ui font-bold hover:bg-slate-50 cursor-pointer"
                          : "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-white text-ui font-bold hover:opacity-90 cursor-pointer";
                    const style: React.CSSProperties =
                      btnStyle === "skeleton"
                        ? { borderColor: btnColor, color: btnColor }
                        : btnStyle === "icon_only"
                          ? { color: btnColor }
                          : { backgroundColor: btnColor };
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={async () => {
                          await shell.runWorkflow(wf);
                          setWorkflowsOpen(false);
                        }}
                        disabled={shell.runningWfId === wf.id}
                        className={cls}
                        style={style}
                        title={wf.description}
                      >
                        {shell.runningWfId === wf.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <IconComponent className="h-4 w-4 shrink-0" />
                        )}
                        {btnStyle !== "icon_only" && (
                          <span className="min-w-0 line-clamp-2 break-words text-left">{wf.name}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </AnchoredPopover>
          </>
        );
      }

      case "widget:security_health": {
        const { backupHealth, isAdminUser } = shell;
        if (!isAdminUser || backupHealth.lockdownActive) return null;
        const hasSecurity = backupHealth.securityAlerts.length > 0;
        const totalCount = backupHealth.securityAlerts.length + backupHealth.unhealthyCount;
        if (totalCount <= 0) return null;
        const isError =
          backupHealth.worstStatus === "error" ||
          backupHealth.securityAlerts.some((x) => x.severity === "error");
        const titleLines = [
          ...backupHealth.securityAlerts.map((x) => x.message),
          ...backupHealth.targets.map((x) => `${x.name}: ${x.message}`),
        ].filter(Boolean);
        return (
          <a
            href={hasSecurity ? "#settings/system/security" : "#settings/system/backups"}
            data-dock-id={dockId}
            data-testid="header-backup-alert-badge"
            title={titleLines.join("\n") || t("Attention needed", "Vyžaduje pozornosť", "Figyelmet igényel")}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1.5 border font-bold no-underline shadow-2xs transition-colors",
              surface === "sidebar-collapsed"
                ? cn("w-full rounded-md", sidebarHeightClass)
                : surface === "sidebar-expanded"
                  ? cn("w-full rounded-md px-2.5 text-caption", sidebarHeightClass)
                  : showLabel
                    ? "h-9 rounded-xl px-2.5 text-caption"
                    : "h-9 w-9 rounded-xl",
              isError
                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
            )}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" />
            {showLabel && (
              <span className="tabular-nums truncate">{totalCount}</span>
            )}
          </a>
        );
      }

      case "widget:notifications": {
        if (!shell.onToggleNotificationSidebar) return null;
        const active = shell.isNotificationSidebarOpen;
        const unread = shell.unreadNotifications;
        return (
          <button
            type="button"
            data-dock-id={dockId}
            onClick={shell.onToggleNotificationSidebar}
            aria-expanded={active}
            aria-label={label}
            data-testid="notification-sidebar-toggle"
            title={label}
            className={
              isSidebar
                ? sidebarRowClass(active)
                : showLabel
                  ? topBarPillBtn(active)
                  : topBarIconBtn(active)
            }
          >
            <span className="relative inline-flex shrink-0">
              <Bell className="h-4.5 w-4.5 shrink-0" />
              {unread > 0 && !showLabel && (
                <span
                  data-testid="notification-bell-badge"
                  className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-micro font-bold leading-none text-white shadow-xs tabular-nums"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </span>
            {showLabel && <span className="truncate flex-1">{label}</span>}
            {showLabel && unread > 0 && (
              <span
                data-testid="notification-bell-badge"
                className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-micro font-bold leading-none text-white tabular-nums"
              >
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </button>
        );
      }
    }
  }

  // --- Navigation Module Shortcut placed on the Top Bar ---
  const nav = shell.navItemsById.get(id);
  if (!nav) return null;
  const Icon = nav.icon;
  const isActive = isNavItemActive(nav.id, shell.activeTab);
  const badge = shell.badges[nav.id];
  const badgeText = badge && badge > 0 ? (badge > 99 ? "99+" : String(badge)) : null;
  const color = nav.color || nav.customColor;

  return (
    <button
      type="button"
      onClick={() => shell.setActiveTab(nav.id)}
      aria-current={isActive ? "page" : undefined}
      data-nav-id={nav.id}
      title={nav.label}
      className={cn(
        showLabel ? topBarPillBtn(false) : topBarIconBtn(false),
        isActive && "bg-gray-100 text-gray-900 border-gray-300 ring-1 ring-gray-200"
      )}
    >
      <span className="relative inline-flex shrink-0">
        <Icon className="h-4.5 w-4.5 shrink-0" style={{ color }} />
        {badgeText && !showLabel && (
          <span
            style={nav.id !== "whatsapp" && color ? { backgroundColor: color } : undefined}
            className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-micro font-bold leading-none text-white shadow-xs tabular-nums"
          >
            {badgeText}
          </span>
        )}
      </span>
      {showLabel && <span className="truncate max-w-36">{nav.label}</span>}
      {badgeText && showLabel && (
        <span
          style={nav.id !== "whatsapp" && color ? { backgroundColor: color } : undefined}
          className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-micro font-bold leading-none text-white tabular-nums"
        >
          {badgeText}
        </span>
      )}
    </button>
  );
};
