import { PRODUCT_NAME } from "../utils/brand";
import React from "react";
import { createPortal } from "react-dom";
import {
    User,
    PencilLine,
    Plus,
    List,
    Search,
    Loader2,
    Workflow,
    Play,
    ChevronDown,
    ChevronUp,
    ChevronRight,
    Bell,
    Heart,
    ShieldAlert,
    Mic,
    SlidersHorizontal,
    ArrowLeft,
} from "lucide-react";
import { getNavIcon } from "../utils/navIcons";
import type { UserProfile } from "../types";
import { getTranslation } from "../utils/translations";
import type { Language } from "../utils/translations";
import type { QuickAddEntity } from "../utils/quickAdd";
import { MobileQuickAddGrid } from "./header/HeaderQuickAdd";
import { headerIconButton } from "./header/headerStyles";
import type { FavoriteSources } from "../utils/favoriteCreatedAt";
import { HeaderTimerPill } from "./timeTracking/HeaderTimerPill";
import { HeaderTeamTimers } from "./timeTracking/HeaderTeamTimers";
import type { TimeDeps } from "./timeTracking/shared";
import { RoomsHeaderWidget, RoomsMobileCard } from "./rooms/RoomsOccupancy";
import { SidebarSettings } from "./SidebarSettings";
import { ViewSizeSettings } from "./ViewSizeSettings";
import { cn } from "../utils/cn";
import { useShellWidgets } from "./shell/ShellWidgetsContext";
import { useStickyBack } from "./shell/StickyBackContext";
import { ShellWidgetItem } from "./shell/ShellWidgetItem";
import { TopBarScrollTrack } from "./shell/TopBarScrollTrack";
import { TopBarEditSurface } from "./menuEdit/TopBarEditSurface";
import { menuEditStrings } from "./menuEdit/menuEditStrings";

interface HeaderProps {
    systemName: string;
    currentUser?: UserProfile;
    onLogout?: () => void;
    systemLanguage: Language;
    setSystemLanguage: (lang: Language) => void;
    isDemoMode?: boolean;
    onOpenPersonalSettings: () => void;
    onNavigateMeetings?: (action: "list" | "new" | "record") => void;
    onAddTask?: (e?: React.MouseEvent<HTMLElement>, anchor?: HTMLElement | null) => void;
    quickAddItems?: QuickAddEntity[];
    releaseNotifications?: boolean;
    canOpenRoute?: (routeId: string) => boolean;
    canCreateTask?: boolean;
    canCreateMeeting?: boolean;
    canRunWorkflows?: boolean;
    timeDeps?: TimeDeps | null;
    unreadNotifications?: number;
    isNotificationSidebarOpen?: boolean;
    onToggleNotificationSidebar?: () => void;
    roomsEnabled?: boolean;
    favoriteSources?: FavoriteSources | null;
}

export const Header: React.FC<HeaderProps> = ({
    systemName,
    currentUser,
    onLogout,
    systemLanguage,
    setSystemLanguage,
    isDemoMode,
    onOpenPersonalSettings,
    onNavigateMeetings: onNavigateMeetingsProp,
    onAddTask: onAddTaskProp,
    canOpenRoute: canOpenRouteProp,
    canCreateMeeting: canCreateMeetingProp,
    canRunWorkflows: canRunWorkflowsProp,
    timeDeps: timeDepsProp,
    unreadNotifications: unreadNotificationsProp,
    isNotificationSidebarOpen: isNotificationSidebarOpenProp,
    onToggleNotificationSidebar: onToggleNotificationSidebarProp,
    roomsEnabled: roomsEnabledProp,
}) => {
    const shell = useShellWidgets();
    const stickyBack = useStickyBack();
    const onNavigateMeetings = onNavigateMeetingsProp ?? shell.onNavigateMeetings;
    const onAddTask = onAddTaskProp ?? shell.onAddTask;
    const canOpenRoute = canOpenRouteProp ?? shell.canOpenRoute;
    const canCreateMeeting = canCreateMeetingProp ?? shell.canCreateMeeting;
    const canRunWorkflows = canRunWorkflowsProp ?? shell.canRunWorkflows;
    const timeDeps = timeDepsProp !== undefined ? timeDepsProp : shell.timeDeps;
    const unreadNotifications = unreadNotificationsProp ?? shell.unreadNotifications;
    const isNotificationSidebarOpen = isNotificationSidebarOpenProp ?? shell.isNotificationSidebarOpen;
    const onToggleNotificationSidebar = onToggleNotificationSidebarProp ?? shell.onToggleNotificationSidebar;
    const roomsEnabled = roomsEnabledProp ?? shell.roomsEnabled;
    const editStrings = React.useMemo(() => menuEditStrings(systemLanguage), [systemLanguage]);
    const t = (en: string, sk: string, hu: string) =>
        systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

    const [isClosing, setIsClosing] = React.useState(false);
    const [isFloatingLane, setIsFloatingLane] = React.useState(() =>
        typeof window !== "undefined" ? window.matchMedia("(min-width: 680px)").matches : true
    );
    const [isFullDesktop, setIsFullDesktop] = React.useState(() =>
        typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true
    );
    const [isTabletOrUp, setIsTabletOrUp] = React.useState(() =>
        typeof window !== "undefined" ? window.matchMedia("(min-width: 640px)").matches : true
    );
    const [isMobileSliderOpen, setIsMobileSliderOpen] = React.useState(false);
    const [isMobileSliderClosing, setIsMobileSliderClosing] = React.useState(false);
    const mobileSliderRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        if (typeof window === "undefined") return;
        const mqRail = window.matchMedia("(min-width: 680px)");
        const mqLg = window.matchMedia("(min-width: 1024px)");
        const mqSm = window.matchMedia("(min-width: 640px)");
        const sync = () => {
            setIsFloatingLane(mqRail.matches);
            setIsFullDesktop(mqLg.matches);
            setIsTabletOrUp(mqSm.matches);
        };
        sync();
        mqRail.addEventListener("change", sync);
        mqLg.addEventListener("change", sync);
        mqSm.addEventListener("change", sync);
        return () => {
            mqRail.removeEventListener("change", sync);
            mqLg.removeEventListener("change", sync);
            mqSm.removeEventListener("change", sync);
        };
    }, []);

    const handleCloseMobileSlider = React.useCallback(() => {
        if (!isMobileSliderOpen || isMobileSliderClosing) return;
        setIsMobileSliderClosing(true);
        setTimeout(() => {
            setIsMobileSliderOpen(false);
            setIsMobileSliderClosing(false);
        }, 320);
    }, [isMobileSliderOpen, isMobileSliderClosing]);

    const handleToggleMobileSlider = React.useCallback(() => {
        if (isMobileSliderOpen) handleCloseMobileSlider();
        else setIsMobileSliderOpen(true);
    }, [isMobileSliderOpen, handleCloseMobileSlider]);

    React.useEffect(() => {
        if (isMobileSliderOpen) shell.loadManualWorkflows();
    }, [isMobileSliderOpen, shell.loadManualWorkflows]);

    React.useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                mobileSliderRef.current &&
                !mobileSliderRef.current.contains(event.target as Node) &&
                !(event.target as HTMLElement).closest("[data-mobile-slider-trigger]")
            ) {
                handleCloseMobileSlider();
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [handleCloseMobileSlider]);

    const handleCloseProfile = () => {
        setIsClosing(true);
        setTimeout(() => {
            shell.setIsProfileOpen(false);
            setIsClosing(false);
        }, 350);
    };

    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && shell.isProfileOpen) handleCloseProfile();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shell.isProfileOpen]);

    const showCustomTitle = Boolean(systemName && systemName.trim() && systemName.trim() !== PRODUCT_NAME);
    const hasFixedAlerts = Boolean(isDemoMode || (shell.isAdminUser && shell.backupHealth.lockdownActive));
    const isDesktopEditing = shell.isShellEditOpen && shell.canEditNav && isFullDesktop;

    const topBarTrackItems = React.useMemo(
        () =>
            shell.resolvedTopBarItems.map((entry) => ({
                entry,
                notification: shell.getNotificationState(entry.id),
                node: (
                    <ShellWidgetItem
                        id={entry.id}
                        surface="topbar"
                        display={entry.display}
                    />
                ),
            })),
        [shell.resolvedTopBarItems, shell.getNotificationState]
    );

    const hasLeftOfProfile = topBarTrackItems.length > 0 || hasFixedAlerts;

    return (
        <header
            className={cn(
                "app-header absolute top-0 inset-x-0 select-none transition-[z-index] duration-150 pointer-events-none",
                isDesktopEditing ? "z-[100001]" : "z-50",
                // All viewports: transparent floating lane so content scrolls and blurs underneath.
                "h-auto border-b-0 bg-transparent backdrop-blur-none px-2 mobile-header-safe pb-1 flex items-start justify-between"
            )}
        >
            {/* Mobile progressive frosted blur/fade curtain behind the floating top pills */}
            <div
                aria-hidden="true"
                data-testid="mobile-top-safezone"
                className="mobile-top-safezone pointer-events-none absolute top-0 inset-x-0 z-0 shell-rail:hidden"
            />
            <style>{`
                @keyframes slideInRight {
                    from { transform: translateX(100%); }
                    to { transform: translateX(0); }
                }
                .animate-slide-in-right {
                    animation: slideInRight 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                }
            `}</style>

            {/* ==================== FLOATING LANE (unfolded foldable & desktop >= 680px) ==================== */}
            {isFloatingLane ? (
            <div className="relative z-10 flex w-full items-start justify-between gap-2 lg:gap-3 min-w-0">
                {/* Top-Left: Floating Search Trigger Pill (compact icon-only on foldables 680-1023px) + optional custom systemName + sticky back slot */}
                <div className="flex flex-col items-start gap-2 shrink-0">
                    <div data-shell-title-anchor="true" className="pointer-events-auto flex items-center gap-2.5 shrink-0">
                        <button
                            type="button"
                            data-testid="desktop-search-trigger"
                            onClick={shell.openSearch}
                            aria-label={t("Search", "Hľadať", "Keresés")}
                            title={t("Search (Cmd + K)", "Hľadať (Cmd + K)", "Keresés (Cmd + K)")}
                            className={cn(
                                "floating-shell-card h-12 rounded-2xl bg-white/55 dark:bg-slate-900/55 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.10)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.45)] flex items-center gap-2.5 text-gray-600 hover:text-gray-900 hover:bg-white/70 dark:hover:bg-slate-900/70 transition-all cursor-pointer",
                                isFullDesktop ? "px-3.5" : "w-12 px-0 justify-center"
                            )}
                        >
                            <Search className="h-4.5 w-4.5 shrink-0" />
                            {isFullDesktop && (
                                <>
                                    <span className="text-ui font-medium">{editStrings.searchLabel}</span>
                                    <kbd className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-gray-200/80 bg-white/70 dark:bg-slate-800/70 text-micro font-semibold text-gray-600 dark:text-gray-300 shrink-0">
                                        ⌘K
                                    </kbd>
                                </>
                            )}
                        </button>

                        {showCustomTitle && isFullDesktop && (
                            <h1 className="floating-shell-card h-12 px-3.5 rounded-2xl bg-white/55 dark:bg-slate-900/55 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.08)] flex items-center text-body font-heading font-extrabold text-slate-900 leading-none truncate max-w-48">
                                {systemName}
                            </h1>
                        )}
                    </div>

                    {stickyBack?.stuck && (
                        <button
                            type="button"
                            data-testid="sticky-back-button"
                            onClick={stickyBack.trigger}
                            title={stickyBack.label}
                            aria-label={stickyBack.text ? undefined : stickyBack.label}
                            className={cn(
                                "pointer-events-auto floating-shell-card h-10 rounded-2xl bg-white/90 dark:bg-slate-900/85 backdrop-blur-xl backdrop-saturate-150 border border-slate-200/85 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_24px_rgb(15_23_42/0.14)] dark:shadow-[0_10px_28px_rgb(0_0_0/0.5)] text-slate-700 dark:text-slate-200 hover:text-slate-950 hover:bg-white dark:hover:bg-slate-900 inline-flex items-center justify-center transition-[transform,background-color,color] duration-150 active:scale-95 cursor-pointer",
                                stickyBack.text ? "px-3 gap-1.5 max-w-44 text-ui font-semibold" : "w-10"
                            )}
                        >
                            <ArrowLeft className="h-4 w-4 shrink-0" />
                            {stickyBack.text && <span className="truncate">{stickyBack.text}</span>}
                        </button>
                    )}
                </div>

                {/* Top-Right: Content-sized Editable Floating Widget Bar */}
                <div className="pointer-events-auto flex items-center justify-end min-w-0 max-w-[calc(100%-3.75rem)] lg:max-w-[calc(100%-15rem)]">
                    <div
                        data-topbar="true"
                        className={cn(
                            "floating-shell-card h-12 rounded-2xl backdrop-blur-xl backdrop-saturate-150 border px-1.5 flex items-center gap-1.5 min-w-0 w-fit max-w-full transition-all",
                            isDesktopEditing
                                ? "bg-white/80 dark:bg-slate-900/80 border-indigo-300 ring-2 ring-indigo-500/25 shadow-[0_14px_40px_rgb(15_23_42/0.16)] dark:shadow-[0_14px_40px_rgb(0_0_0/0.55)]"
                                : "bg-white/55 dark:bg-slate-900/55 border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.10)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.45)]"
                        )}
                    >
                        {isDesktopEditing ? (
                            <TopBarEditSurface />
                        ) : (
                            <>
                                {topBarTrackItems.length > 0 && (
                                    <TopBarScrollTrack items={topBarTrackItems} className="min-w-0" />
                                )}

                                {/* Fixed Safety Badges (DEMO MODE & LOCKDOWN always stay next to Profile) */}
                                {isDemoMode && (
                                    <a
                                        href="#settings/system/reset"
                                        className="px-2.5 h-9 rounded-xl bg-amber-500 hover:bg-amber-600 border border-amber-600 text-white type-overline shadow-xs transition-all inline-flex items-center gap-1.5 shrink-0"
                                    >
                                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                                        <span>{t("DEMO MODE", "DEMO REŽIM", "DEMÓ MÓD")}</span>
                                    </a>
                                )}

                                {shell.isAdminUser && shell.backupHealth.lockdownActive && (
                                    <a
                                        href="#settings/system/security"
                                        data-testid="header-lockdown-banner"
                                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-600 bg-rose-600 hover:bg-rose-700 px-2.5 text-caption font-bold text-white no-underline shadow-2xs transition-colors shrink-0"
                                        title={shell.backupHealth.securityAlerts.map((x) => x.message).join("\n") || t("System lockdown active", "Uzamknutie systému aktívne", "Rendszerzárolás aktív")}
                                    >
                                        <span className="h-2 w-2 rounded-full bg-white animate-pulse shrink-0" />
                                        <ShieldAlert className="h-4 w-4 shrink-0" />
                                        <span>{t("LOCKDOWN", "UZAMKNUTÉ", "ZÁROLVA")}</span>
                                    </a>
                                )}

                                {hasLeftOfProfile && (
                                    <span aria-hidden="true" className="h-5 w-px bg-gray-200 shrink-0" />
                                )}

                                {/* Fixed Profile Button (always anchored far right, never removable) */}
                                <button
                                    type="button"
                                    onClick={() => shell.setIsProfileOpen(true)}
                                    className={cn(
                                        headerIconButton(shell.isProfileOpen),
                                        "h-9 w-9 rounded-xl shrink-0",
                                        !shell.isProfileOpen && "bg-white/70 hover:bg-white/90"
                                    )}
                                    aria-label={t(
                                        "User Profile Menu",
                                        "Menu používateľského profilu",
                                        "Felhasználói profil menü"
                                    )}
                                >
                                    <User />
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
            ) : (
            /* ==================== MOBILE & TABLET FLOATING LANE (< 680px) ==================== */
            <div className="relative z-10 flex w-full items-start justify-between gap-2 min-w-0">
                {/* Left: Title on its own frosted floating pill + sticky back button underneath when scrolled */}
                <div className="flex flex-col items-start gap-2 min-w-0 shrink">
                    <div
                        data-shell-title-anchor="true"
                        className="pointer-events-auto floating-shell-card h-12 px-3.5 rounded-2xl bg-white/60 dark:bg-slate-900/60 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.14)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.5)] flex items-center min-w-0 shrink max-w-44"
                    >
                        <span className="text-body font-heading font-extrabold text-slate-900 leading-none truncate">
                            {systemName}
                        </span>
                    </div>

                    {stickyBack?.stuck && (
                        <button
                            type="button"
                            data-testid="sticky-back-button"
                            onClick={stickyBack.trigger}
                            title={stickyBack.label}
                            aria-label={stickyBack.text ? undefined : stickyBack.label}
                            className={cn(
                                "pointer-events-auto floating-shell-card h-10 rounded-2xl bg-white/90 dark:bg-slate-900/85 backdrop-blur-xl backdrop-saturate-150 border border-slate-200/85 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_24px_rgb(15_23_42/0.14)] dark:shadow-[0_10px_28px_rgb(0_0_0/0.5)] text-slate-700 dark:text-slate-200 hover:text-slate-950 hover:bg-white dark:hover:bg-slate-900 inline-flex items-center justify-center transition-[transform,background-color,color] duration-150 active:scale-95 cursor-pointer",
                                stickyBack.text ? "px-3 gap-1.5 max-w-44 text-ui font-semibold" : "w-10"
                            )}
                        >
                            <ArrowLeft className="h-4 w-4 shrink-0" />
                            {stickyBack.text && <span className="truncate">{stickyBack.text}</span>}
                        </button>
                    )}
                </div>

                {/* Right: Icons on a matching right-aligned frosted floating rail */}
                <div className="pointer-events-auto floating-shell-card h-12 rounded-2xl bg-white/60 dark:bg-slate-900/60 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.14)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.5)] px-1.5 flex items-center justify-end gap-1 min-w-0 w-fit max-w-full shrink-0">
                    {roomsEnabled && (
                        <div className="hidden sm:block w-48 shrink hdr-narrow:hidden">
                            <RoomsHeaderWidget lang={systemLanguage} onBook={shell.openRoomBooking} today={shell.roomsToday} />
                        </div>
                    )}
                    <div className="hidden sm:flex items-center gap-1.5">
                        <HeaderTeamTimers deps={timeDeps} />
                        <HeaderTimerPill deps={timeDeps} />
                    </div>

                    {/* Mobile Search Button */}
                    <button
                        type="button"
                        onClick={shell.openSearch}
                        className="h-9 w-9 rounded-xl border bg-white/75 border-gray-200/80 text-slate-900 hover:bg-white/95 flex items-center justify-center transition-all active:scale-95 shadow-2xs cursor-pointer shrink-0"
                        title={t("Search", "Hľadať", "Keresés")}
                    >
                        <Search className="h-4 w-4 text-slate-600" />
                    </button>

                    {isDemoMode && (
                        <a
                            href="#settings/system/reset"
                            className="px-2 h-9 rounded-xl bg-amber-500 hover:bg-amber-600 border border-amber-600 text-white type-overline shadow-xs flex items-center gap-1 shrink-0"
                        >
                            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                            <span>DEMO</span>
                        </a>
                    )}

                    {onToggleNotificationSidebar && (
                        <button
                            type="button"
                            onClick={() => {
                                if (isMobileSliderOpen) handleCloseMobileSlider();
                                onToggleNotificationSidebar();
                            }}
                            aria-expanded={isNotificationSidebarOpen}
                            aria-label={t("Notifications", "Upozornenia", "Értesítések")}
                            data-testid="notification-sidebar-toggle-mobile"
                            className={cn(
                                "h-9 w-9 rounded-xl border flex items-center justify-center transition-all active:scale-95 shadow-2xs cursor-pointer relative shrink-0",
                                isNotificationSidebarOpen
                                    ? "bg-slate-900 border-slate-900 text-white"
                                    : "bg-white/75 border-gray-200/80 text-slate-900 hover:bg-white/95"
                            )}
                            title={t("Notifications", "Upozornenia", "Értesítések")}
                        >
                            <Bell className="h-4 w-4" />
                            {unreadNotifications > 0 && (
                                <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 px-0.5 items-center justify-center rounded-full bg-rose-500 text-micro font-bold text-white shadow-xs">
                                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                                </span>
                            )}
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => {
                            if (isMobileSliderOpen) handleCloseMobileSlider();
                            shell.setIsFavoritesOpen(!shell.isFavoritesOpen);
                        }}
                        aria-expanded={shell.isFavoritesOpen}
                        aria-label={t("Favorites", "Obľúbené položky", "Kedvencek")}
                        className={cn(
                            "h-9 w-9 rounded-xl border flex items-center justify-center transition-all active:scale-95 shadow-2xs cursor-pointer relative shrink-0",
                            shell.isFavoritesOpen
                                ? "bg-slate-900 border-slate-900 text-rose-500"
                                : "bg-white/75 border-gray-200/80 text-slate-900 hover:bg-white/95"
                        )}
                        title={t("Favorites", "Obľúbené položky", "Kedvencek")}
                    >
                        <Heart
                            className={cn(
                                "h-4 w-4 transition-colors",
                                shell.favoritesCount > 0 ? "text-rose-500 fill-rose-500" : "text-slate-600"
                            )}
                        />
                        {shell.favoritesCount > 0 && (
                            <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 px-0.5 items-center justify-center rounded-full bg-rose-500 text-micro font-bold text-white shadow-xs">
                                {shell.favoritesCount}
                            </span>
                        )}
                    </button>

                    {isTabletOrUp && (
                        <button
                            type="button"
                            onClick={() => shell.setIsProfileOpen(true)}
                            className={cn(headerIconButton(shell.isProfileOpen), "inline-flex h-9 w-9 rounded-xl shrink-0")}
                            aria-label={t(
                                "User Profile Menu",
                                "Menu používateľského profilu",
                                "Felhasználói profil menü"
                            )}
                        >
                            <User />
                        </button>
                    )}

                    <button
                        type="button"
                        data-mobile-slider-trigger="true"
                        onClick={handleToggleMobileSlider}
                        className={cn(
                            "h-9 w-9 rounded-xl border flex items-center justify-center transition-all active:scale-95 shadow-2xs cursor-pointer relative shrink-0",
                            isMobileSliderOpen
                                ? "bg-slate-900 border-slate-900 text-white"
                                : "bg-white/75 border-gray-200/80 text-slate-700 hover:bg-white/95"
                        )}
                        aria-expanded={isMobileSliderOpen}
                        aria-label={t("Toggle quick options", "Prepnúť rýchle možnosti", "Gyors beállítások váltása")}
                        title={t("Quick options", "Rýchle možnosti", "Gyors beállítások")}
                    >
                        {isMobileSliderOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                </div>
            </div>
            )}

            {/* Mobile Top Slider Dropdown Drawer */}
            {(isMobileSliderOpen || isMobileSliderClosing) && typeof document !== "undefined" && (
                <>
                    {createPortal(
                        <div
                            className={`fixed inset-0 top-[var(--header-sticky-offset)] bg-slate-950/40 backdrop-blur-xs z-30 shell-rail:hidden ${
                                isMobileSliderClosing ? "animate-fade-out" : "animate-fade-in"
                            }`}
                            onClick={handleCloseMobileSlider}
                            aria-hidden="true"
                        />,
                        document.body
                    )}
                    {createPortal(
                        <div
                            ref={mobileSliderRef}
                            className={`fixed top-[var(--header-sticky-offset)] left-0 right-0 z-40 shell-rail:hidden bg-white/95 backdrop-blur-xl border-b border-slate-200/90 shadow-2xl p-4 max-h-[80vh] overflow-y-auto flex flex-col gap-3.5 select-none ${
                                isMobileSliderClosing ? "animate-slide-out-top" : "animate-slide-in-top"
                            }`}
                        >
                            <MobileQuickAddGrid
                                allowed={shell.quickAdd}
                                language={systemLanguage}
                                onAddTask={(anchor) => onAddTask?.(undefined, anchor)}
                                onDone={handleCloseMobileSlider}
                            />

                            <div className="flex items-center gap-2 w-full">
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleCloseMobileSlider();
                                        shell.setIsFavoritesOpen(true);
                                    }}
                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-md bg-white border border-gray-300 text-gray-800 text-ui font-semibold shadow-2xs active:bg-gray-50 transition-colors cursor-pointer"
                                >
                                    <Heart className={`h-4 w-4 ${shell.favoritesCount > 0 ? "fill-rose-500 text-rose-500" : "text-rose-500"}`} />
                                    <span>{t("Favorites", "Obľúbené", "Kedvencek")}</span>
                                    {shell.favoritesCount > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-micro font-bold text-white">
                                            {shell.favoritesCount}
                                        </span>
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        handleCloseMobileSlider();
                                        shell.setIsProfileOpen(true);
                                    }}
                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-md bg-white border border-gray-300 text-gray-800 text-ui font-semibold shadow-2xs active:bg-gray-50 transition-colors cursor-pointer min-w-0"
                                >
                                    <User className="h-4 w-4 text-indigo-600" />
                                    <span>{currentUser?.name?.split(" ")[0] || t("Profile", "Profil", "Profil")}</span>
                                </button>
                            </div>

                            {canOpenRoute("meetings") && (
                                <div className="bg-slate-50/90 rounded-2xl border border-slate-200/90 p-3.5 flex flex-col gap-2.5 shadow-2xs">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 rounded-lg bg-indigo-100 text-indigo-700">
                                            <PencilLine className="h-3.5 w-3.5" />
                                        </div>
                                        <span className="text-ui font-bold text-slate-800">
                                            {t("Meetings & Notes", "Stretnutia a poznámky", "Megbeszélések és jegyzetek")}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        {canCreateMeeting && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleCloseMobileSlider();
                                                    onNavigateMeetings?.("new");
                                                }}
                                                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-slate-200 text-slate-800 text-ui font-bold shadow-2xs cursor-pointer"
                                            >
                                                <Plus className="h-3.5 w-3.5 text-indigo-600" />
                                                <span>{t("New Meeting", "Nové stretnutie", "Új megbeszélés")}</span>
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleCloseMobileSlider();
                                                onNavigateMeetings?.("list");
                                            }}
                                            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-slate-200 text-slate-800 text-ui font-bold shadow-2xs cursor-pointer ${
                                                !canCreateMeeting ? "col-span-2" : ""
                                            }`}
                                        >
                                            <List className="h-3.5 w-3.5 text-slate-600" />
                                            <span>{t("Show Meetings", "Zoznam stretnutí", "Megbeszélések")}</span>
                                        </button>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleCloseMobileSlider();
                                            onNavigateMeetings?.("record");
                                        }}
                                        className="flex items-center justify-between py-2.5 px-3 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-ui font-bold cursor-pointer"
                                    >
                                        <div className="flex items-center gap-2">
                                            <Mic className="h-4 w-4 text-rose-600 fill-rose-600/20" />
                                            <span>{t("Record Meeting", "Nahrať stretnutie", "Megbeszélés rögzítése")}</span>
                                        </div>
                                        <span className="type-overline text-rose-600 bg-rose-200/60 px-2 py-0.5 rounded-md">
                                            {t("Record", "Nahrať", "Rögzítés")}
                                        </span>
                                    </button>
                                </div>
                            )}

                            {roomsEnabled && (
                                <RoomsMobileCard
                                    lang={systemLanguage}
                                    onBook={() => {
                                        handleCloseMobileSlider();
                                        shell.openRoomBooking();
                                    }}
                                    onDone={handleCloseMobileSlider}
                                    today={shell.roomsToday}
                                />
                            )}

                            {canRunWorkflows && shell.manualWorkflows.length > 0 && (
                                <div className="bg-purple-50/70 rounded-2xl border border-purple-200/90 p-3.5 flex flex-col gap-2.5 shadow-2xs">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <div className="p-1.5 rounded-lg bg-purple-100 text-purple-700">
                                                <Workflow className="h-3.5 w-3.5" />
                                            </div>
                                            <span className="text-ui font-bold text-purple-950">
                                                {t("Manual Triggers", "Manuálne spúšťače", "Kézi indítók")}
                                            </span>
                                        </div>
                                        <span className="type-overline text-purple-600 bg-purple-100/80 px-2 py-0.5 rounded-full border border-purple-200">
                                            {shell.manualWorkflows.length} {t("Active", "Aktívne", "Aktív")}
                                        </span>
                                    </div>
                                    <div className="flex flex-col gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                                        {shell.manualWorkflows.map((wf) => {
                                            const cfg = wf.trigger_config || {};
                                            const btnColor = cfg.buttonColor || "#6b21a8";
                                            const btnStyle = cfg.buttonStyle || "full";
                                            const IconComponent = getNavIcon(cfg.buttonIcon || "Play", Play);
                                            const cls =
                                                btnStyle === "skeleton"
                                                    ? "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border-2 text-ui font-bold"
                                                    : btnStyle === "icon_only"
                                                      ? "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-ui font-bold"
                                                      : "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-white text-ui font-bold shadow-xs";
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
                                                        handleCloseMobileSlider();
                                                    }}
                                                    disabled={shell.runningWfId === wf.id}
                                                    className={cls}
                                                    style={style}
                                                    title={wf.description}
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        {shell.runningWfId === wf.id ? (
                                                            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                                                        ) : (
                                                            <IconComponent className="h-4 w-4 shrink-0" />
                                                        )}
                                                        <span className="truncate">{wf.name}</span>
                                                    </div>
                                                    <ChevronRight className="h-3.5 w-3.5 opacity-60 shrink-0" />
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>,
                        document.body
                    )}
                </>
            )}

            {/* User Account Right Slideout Drawer */}
            {(shell.isProfileOpen || isClosing) && typeof document !== "undefined" && (
                <>
                    {createPortal(
                        <div
                            className={`fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[100010] ${isClosing ? "animate-fade-out" : "animate-fade-in"}`}
                            onClick={handleCloseProfile}
                        />,
                        document.body
                    )}
                    {createPortal(
                        <div
                            className={`fixed top-0 lg:top-2 lg:right-2 lg:bottom-2 bottom-0 right-0 w-full max-w-85 sm:max-w-md md:w-105 bg-white border-l lg:border lg:rounded-2xl border-gray-200 shadow-2xl flex flex-col justify-between overflow-hidden p-0 z-[100011] ${isClosing ? "animate-slide-out-right" : "animate-slide-in-right"}`}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex-1 overflow-y-auto">
                                <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div
                                            className="h-10 w-10 rounded-full flex items-center justify-center font-heading font-extrabold text-body shadow-lg border"
                                            style={{
                                                backgroundColor: `${currentUser?.color || "#6366f1"}15`,
                                                color: currentUser?.color || "#6366f1",
                                                borderColor: `${currentUser?.color || "#6366f1"}35`,
                                            }}
                                        >
                                            {currentUser ? currentUser.name.substring(0, 2).toUpperCase() : "US"}
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="text-body font-bold text-slate-800">
                                                {currentUser ? currentUser.name : "—"}
                                            </span>
                                            <span className="type-overline text-indigo-600">
                                                {currentUser ? currentUser.role : "Global Systems Admin"}
                                            </span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleCloseProfile}
                                        className="text-slate-400 hover:text-slate-700 transition-colors p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer"
                                        title={t("Close Drawer", "Zatvoriť panel", "Fiók bezárása")}
                                    >
                                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                </div>

                                <div className="p-5 space-y-3 border-b border-slate-100">
                                    <div className="type-overline text-slate-400 px-1">
                                        {getTranslation(systemLanguage, "header.drawer_title")}
                                    </div>
                                    <div className="flex bg-slate-100 p-1 rounded-2xl border border-slate-200/60 gap-1 select-none w-full">
                                        {(["en", "sk", "hu"] as const).map((code) => (
                                            <button
                                                key={code}
                                                type="button"
                                                onClick={() => setSystemLanguage(code)}
                                                className={`flex-1 py-3 rounded-xl text-ui font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                                    systemLanguage === code
                                                        ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20"
                                                        : "text-slate-500 hover:text-slate-800 hover:bg-white/60"
                                                }`}
                                            >
                                                {code === "en" ? "English" : code === "sk" ? "Slovenčina" : "Magyar"}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="p-5 border-b border-slate-100 space-y-2.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onOpenPersonalSettings();
                                            handleCloseProfile();
                                        }}
                                        className="w-full py-3.5 px-4 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 hover:text-indigo-800 transition-all text-ui font-bold flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                                    >
                                        {t("Personal Settings", "Osobné nastavenia", "Személyes beállítások")}
                                    </button>

                                    {shell.canEditNav && (
                                        <button
                                            type="button"
                                            data-testid="profile-edit-shell-btn"
                                            onClick={() => {
                                                handleCloseProfile();
                                                shell.openShellEdit();
                                            }}
                                            className="w-full py-3 px-4 rounded-xl bg-white hover:bg-slate-50 border border-gray-200 text-gray-800 transition-all text-ui font-semibold flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
                                        >
                                            <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
                                            <span>{editStrings.editNavigationAndWidgets}</span>
                                        </button>
                                    )}
                                </div>

                                <div className="p-5 pb-0">
                                    <ViewSizeSettings systemLanguage={systemLanguage} />
                                </div>
                                <div className="p-5">
                                    <SidebarSettings systemLanguage={systemLanguage} compact />
                                </div>
                            </div>

                            <div className="p-5 bg-slate-50 border-t border-slate-100 flex justify-between items-center type-overline text-slate-400 select-none">
                                <span>{PRODUCT_NAME}</span>
                                {onLogout ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onLogout();
                                            handleCloseProfile();
                                        }}
                                        className="text-rose-600 hover:text-rose-700 transition-colors uppercase font-bold tracking-wider cursor-pointer"
                                    >
                                        {getTranslation(systemLanguage, "sidebar.logout")}
                                    </button>
                                ) : (
                                    <span>{getTranslation(systemLanguage, "header.active_node")}</span>
                                )}
                            </div>
                        </div>,
                        document.body
                    )}
                </>
            )}
        </header>
    );
};
