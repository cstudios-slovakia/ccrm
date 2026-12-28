import { PRODUCT_NAME } from "../utils/brand";
import { EntityBadge } from "./tremor/EntityBadge";
import { entityAccentStyle } from "../utils/entityAccent";
import React from "react";
import { createPortal } from "react-dom";
import {
    User,
    UserCheck,
    PencilLine,
    Mic,
    Plus,
    List,
    Search,
    Mail,
    Database,
    FileText,
    Loader2,
    X,
    Workflow,
    Play,
    Package,
    ChevronDown,
    ChevronUp,
    ChevronRight,
    Bell,
    Heart,
    ShieldAlert,
} from "lucide-react";
import { getNavIcon } from "../utils/navIcons";
import type { UserProfile } from "../types";
import { getTranslation } from "../utils/translations";
import type { Language } from "../utils/translations";
import { useReleaseNotifier } from "../hooks/useReleaseNotifier";
import { useBackupHealthBadge } from "../hooks/useBackupHealthBadge";
import type { QuickAddEntity } from "../utils/quickAdd";
import { HeaderQuickAdd, MobileQuickAddGrid } from "./header/HeaderQuickAdd";
import { headerBadge, headerIconButton, headerMenuItem, headerMenuLabel, headerMenuPanel } from "./header/headerStyles";
import { useFavorites } from "../utils/favorites";
import { FavoritesDrawer } from "./FavoritesDrawer";
import type { FavoriteSources } from "../utils/favoriteCreatedAt";
import { HeaderTimerPill } from "./timeTracking/HeaderTimerPill";
import { HeaderTeamTimers } from "./timeTracking/HeaderTeamTimers";
import type { TimeDeps } from "./timeTracking/shared";
import { RoomsHeaderWidget, RoomsMenuGroup, RoomsMobileCard, useRoomsShortcut, useRoomsToday } from "./rooms/RoomsOccupancy";
import { openRoomBooking } from "./rooms/RoomsDialogHost";
import { SidebarSettings } from "./SidebarSettings";
import { ViewSizeSettings } from "./ViewSizeSettings";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";

interface HeaderProps {
    systemName: string;
    currentUser?: UserProfile;
    onLogout?: () => void;
    systemLanguage: Language;
    setSystemLanguage: (lang: Language) => void;
    isDemoMode?: boolean;
    onOpenPersonalSettings: () => void;
    onNavigateMeetings?: (action: "list" | "new" | "record") => void;
    /** Gets the click or the button it came from, so the new-task composer can grow out of it. */
    onAddTask?: (e?: React.MouseEvent<HTMLElement>, anchor?: HTMLElement | null) => void;
    /** Entries of the "Add new" menu this user may create (utils/quickAdd.ts allowedQuickAdd). */
    quickAddItems?: QuickAddEntity[];
    /** Whether release notes arrive as notifications: Updates open to the user and visible, not demo mode. */
    releaseNotifications?: boolean;
    /** Route gate from the permission resolver; search hits and shortcuts into closed modules are dropped. */
    canOpenRoute?: (routeId: string) => boolean;
    /** Quick-create shortcuts appear only when the role may edit the module. */
    canCreateTask?: boolean;
    canCreateMeeting?: boolean;
    /** Manual workflow triggers run automations, so they follow automation edit rights. */
    canRunWorkflows?: boolean;
    /** Lets the running-timer pill open the full timer bar under itself. */
    timeDeps?: TimeDeps | null;
    unreadNotifications?: number;
    isNotificationSidebarOpen?: boolean;
    onToggleNotificationSidebar?: () => void;
    /** Meeting rooms module on and readable: occupancy chip, menu group and the "R" shortcut. */
    roomsEnabled?: boolean;
    /** Leads and projects, so the favorites panel can show when each favorite was created. */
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
    onNavigateMeetings,
    onAddTask,
    quickAddItems,
    releaseNotifications,
    canOpenRoute = () => true,
    canCreateTask = true,
    canCreateMeeting = true,
    canRunWorkflows = true,
    timeDeps,
    unreadNotifications = 0,
    isNotificationSidebarOpen = false,
    onToggleNotificationSidebar,
    roomsEnabled = false,
    favoriteSources,
}) => {
    const t = (en: string, sk: string, hu: string) =>
        systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
    const [isProfileOpen, setIsProfileOpen] = React.useState(false);
    const [isClosing, setIsClosing] = React.useState(false);
    const [isMeetingsOpen, setIsMeetingsOpen] = React.useState(false);
    const bookRoom = React.useCallback(() => openRoomBooking(), []);
    useRoomsShortcut(roomsEnabled, bookRoom);
    const roomsToday = useRoomsToday(roomsEnabled);
    const [isFavoritesOpen, setIsFavoritesOpen] = React.useState(false);
    const { favoritesCount } = useFavorites();
    const [isMobileSearchOpen, setIsMobileSearchOpen] = React.useState(false);
    const [isMobileSliderOpen, setIsMobileSliderOpen] = React.useState(false);
    const [isMobileSliderClosing, setIsMobileSliderClosing] = React.useState(false);
    const dropdownRef = React.useRef<HTMLDivElement>(null);
    const meetingsDropdownRef = React.useRef<HTMLDivElement>(null);
    const mobileSliderRef = React.useRef<HTMLDivElement>(null);

    const handleCloseMobileSlider = React.useCallback(() => {
        if (!isMobileSliderOpen || isMobileSliderClosing) return;
        setIsMobileSliderClosing(true);
        setTimeout(() => {
            setIsMobileSliderOpen(false);
            setIsMobileSliderClosing(false);
        }, 320);
    }, [isMobileSliderOpen, isMobileSliderClosing]);

    const handleToggleMobileSlider = React.useCallback(() => {
        if (isMobileSliderOpen) {
            handleCloseMobileSlider();
        } else {
            setIsMobileSliderOpen(true);
        }
    }, [isMobileSliderOpen, handleCloseMobileSlider]);

    // Automation Toolbox States
    const [manualWorkflows, setManualWorkflows] = React.useState<any[]>([]);
    const [isToolboxOpen, setIsToolboxOpen] = React.useState(false);
    const [runningWfId, setRunningWfId] = React.useState<string | null>(null);
    const toolboxDropdownRef = React.useRef<HTMLDivElement>(null);

    const loadManualWorkflows = React.useCallback(() => {
        if (!canRunWorkflows) return;
        fetch("/api/workflows.php?action=list")
            .then((res) => res.json())
            .then((data) => {
                if (data.success) {
                    const manualOnly = (data.workflows || []).filter(
                        (w: any) =>
                            w.trigger_type === "manual" &&
                            w.is_active === 1,
                    );
                    setManualWorkflows(manualOnly);
                }
            })
            .catch((err) =>
                console.error("Error loading manual triggers", err),
            );
    }, [canRunWorkflows]);

    React.useEffect(() => {
        loadManualWorkflows();
    }, [loadManualWorkflows]);

    React.useEffect(() => {
        if (isToolboxOpen || isMobileSliderOpen) {
            loadManualWorkflows();
        }
    }, [isToolboxOpen, isMobileSliderOpen, loadManualWorkflows]);

    React.useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                toolboxDropdownRef.current &&
                !toolboxDropdownRef.current.contains(event.target as Node)
            ) {
                setIsToolboxOpen(false);
            }
            if (
                mobileSliderRef.current &&
                !mobileSliderRef.current.contains(event.target as Node) &&
                !(event.target as HTMLElement).closest("[data-mobile-slider-trigger]")
            ) {
                handleCloseMobileSlider();
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () =>
            document.removeEventListener("mousedown", handleClickOutside);
    }, [handleCloseMobileSlider]);

    // The old Updates button is gone: a release with its Craft note arrives as an in-app notification.
    useReleaseNotifier(systemLanguage, releaseNotifications ?? canOpenRoute("updates"));
    const isAdminUser = String(currentUser?.role || "").toLowerCase() === "admin";
    const backupHealth = useBackupHealthBadge(isAdminUser);
    const quickAdd = quickAddItems ?? (canCreateTask ? (["task"] as QuickAddEntity[]) : []);

    // Search hits carry their hash ("#lead-42", "#meetings/7"); the gate wants the route id.
    const canOpenSearchHit = (item: any) =>
        typeof item?.url === "string" && canOpenRoute(item.url.replace(/^#/, ""));

    const handleRunWorkflow = async (wf: any) => {
        setRunningWfId(wf.id);
        try {
            const res = await fetch(
                "/api/workflows.php?action=trigger_manual",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: wf.id }),
                },
            );
            const data = await res.json();
            if (data.success) {
                if (typeof (window as any).showToast === "function") {
                    (window as any).showToast(
                        t(
                            "Automation executed successfully!",
                            "Automatizácia prebehla úspešne!",
                            "Az automatizálás sikeresen lefutott!",
                        ),
                    );
                }
            } else {
                if (typeof (window as any).showToast === "function") {
                    (window as any).showToast(
                        data.message || "Execution failed",
                        "error",
                    );
                }
            }
        } catch (err) {
            console.error(err);
        } finally {
            setRunningWfId(null);
            setIsToolboxOpen(false);
        }
    };

    // Universal Search states
    const [searchQuery, setSearchQuery] = React.useState("");
    const [searchResults, setSearchResults] = React.useState<any[]>([]);
    const [isSearching, setIsSearching] = React.useState(false);
    const [showSearchDropdown, setShowSearchDropdown] = React.useState(false);
    const [selectedIndex, setSelectedIndex] = React.useState(-1);

    const searchInputRef = React.useRef<HTMLInputElement>(null);
    const searchContainerRef = React.useRef<HTMLDivElement>(null);
    const searchTimeoutRef = React.useRef<any>(null);

    const handleClose = () => {
        setIsClosing(true);
        setTimeout(() => {
            setIsProfileOpen(false);
            setIsClosing(false);
        }, 350);
    };

    React.useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (
                dropdownRef.current &&
                !dropdownRef.current.contains(event.target as Node)
            ) {
                setIsProfileOpen(false);
            }
            if (
                meetingsDropdownRef.current &&
                !meetingsDropdownRef.current.contains(event.target as Node)
            ) {
                setIsMeetingsOpen(false);
            }
            if (
                searchContainerRef.current &&
                !searchContainerRef.current.contains(event.target as Node)
            ) {
                setShowSearchDropdown(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () =>
            document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // Hotkey listener (Cmd+K or Ctrl+K) and escape key listener
    React.useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "k") {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
            if (e.key === "Escape") {
                setShowSearchDropdown(false);
                setIsMeetingsOpen(false);
                setIsToolboxOpen(false);
                searchInputRef.current?.blur();
                if (isProfileOpen) handleClose();
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- handleClose only calls setters
    }, [isProfileOpen]);

    const fetchSearchResults = async (val: string) => {
        if (val.trim().length < 2) {
            setSearchResults([]);
            setIsSearching(false);
            return;
        }
        setIsSearching(true);
        try {
            const res = await fetch(
                `/api/universal_search.php?query=${encodeURIComponent(val)}`,
            );
            if (res.ok) {
                const data = await res.json();
                setSearchResults((Array.isArray(data) ? data : []).filter(canOpenSearchHit));
                setShowSearchDropdown(true);
                setSelectedIndex(-1);
            } else {
                setSearchResults([]);
            }
        } catch (err) {
            console.error("Error running universal search", err);
            setSearchResults([]);
        } finally {
            setIsSearching(false);
        }
    };

    const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setSearchQuery(val);
        if (val.trim().length < 2) {
            setSearchResults([]);
            setShowSearchDropdown(false);
            return;
        }

        if (searchTimeoutRef.current) {
            clearTimeout(searchTimeoutRef.current);
        }

        searchTimeoutRef.current = setTimeout(() => {
            fetchSearchResults(val);
        }, 250);
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!showSearchDropdown || searchResults.length === 0) return;

        if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIndex((prev) =>
                prev + 1 < searchResults.length ? prev + 1 : 0,
            );
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIndex((prev) =>
                prev - 1 >= 0 ? prev - 1 : searchResults.length - 1,
            );
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (selectedIndex >= 0 && selectedIndex < searchResults.length) {
                handleSelectSearchResult(searchResults[selectedIndex]);
            }
        }
    };

    const handleSelectSearchResult = (item: any) => {
        if (!canOpenSearchHit(item)) return;
        window.location.hash = item.url;
        setShowSearchDropdown(false);
        setSearchQuery("");
        setSearchResults([]);
        searchInputRef.current?.blur();
    };

    const getSearchIcon = (type: string) => {
        switch (type) {
            case "client":
                return <User className="h-4 w-4 text-emerald-600" />;
            case "lead":
                return <User className="h-4 w-4 text-indigo-500" />;
            case "product":
                return <Package className="h-4 w-4 text-blue-900" />;
            case "email":
                return <Mail className="h-4 w-4 text-pink-500" />;
            case "meeting":
                return <PencilLine className="h-4 w-4 text-amber-500" />;
            case "unified_entry":
                return <Database className="h-4 w-4 text-purple-500" />;
            case "agency_worker":
                return <UserCheck className="h-4 w-4 text-amber-600" />;
            default:
                return <FileText className="h-4 w-4 text-slate-400" />;
        }
    };

    const getSearchTypeLabel = (type: string) => {
        switch (type) {
            case "client":
                return systemLanguage === "sk"
                    ? "Klient"
                    : systemLanguage === "hu"
                      ? "Ügyfél"
                      : "Client";
            case "lead":
                return systemLanguage === "sk"
                    ? "Záujemca"
                    : systemLanguage === "hu"
                      ? "Érdeklődő"
                      : "Lead";
            case "product":
                return systemLanguage === "sk"
                    ? "Tovar"
                    : systemLanguage === "hu"
                      ? "Termék"
                      : "Product";
            case "email":
                return "Email";
            case "meeting":
                return systemLanguage === "sk"
                    ? "Stretnutie"
                    : systemLanguage === "hu"
                      ? "Megbeszélés"
                      : "Meeting";
            case "unified_entry":
                return systemLanguage === "sk"
                    ? "Záznam"
                    : systemLanguage === "hu"
                      ? "Bejegyzés"
                      : "Registry";
            case "agency_worker":
                return systemLanguage === "sk"
                    ? "Pracovník"
                    : systemLanguage === "hu"
                      ? "Dolgozó"
                      : "Worker";
            default:
                return t("Item", "Položka", "Elem");
        }
    };

    return (
        <header className="app-header h-20 border-b border-gray-200 bg-white/90 backdrop-blur-md px-2.5 sm:px-4 md:px-6 flex items-center justify-between sticky top-0 z-50 select-none">
            <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
        .animate-slide-in-right {
          animation: slideInRight 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>
            {isMobileSearchOpen ? (
                /* Mobile Search Overlay Bar */
                <div ref={searchContainerRef} className="flex-1 flex items-center gap-2 animate-in fade-in duration-200">
                    <div className="relative flex-1">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                            {isSearching ? (
                                <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                            ) : (
                                <Search className="h-4 w-4 text-slate-400" />
                            )}
                        </div>
                        <input
                            ref={searchInputRef}
                            type="text"
                            autoFocus
                            value={searchQuery} {...NO_AUTOCORRECT}
                            onChange={handleSearchChange}
                            onKeyDown={handleSearchKeyDown}
                            onFocus={() => {
                                if (searchQuery.trim().length >= 2) {
                                    setShowSearchDropdown(true);
                                }
                            }}
                            placeholder={
                                systemLanguage === "sk"
                                    ? "Hľadať..."
                                    : systemLanguage === "hu"
                                      ? "Keresés..."
                                      : "Search..."
                            }
                            className="w-full pl-9 pr-8 py-2 text-ui font-medium rounded-md bg-white border border-gray-300 shadow-2xs focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring transition-all text-gray-900 placeholder:text-gray-400"
                        />
                        {searchQuery && (
                            <button
                                onClick={() => {
                                    setSearchQuery("");
                                    setSearchResults([]);
                                    setShowSearchDropdown(false);
                                }}
                                className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                    <button
                        onClick={() => {
                            setIsMobileSearchOpen(false);
                            setShowSearchDropdown(false);
                        }}
                        className="h-9 px-3 rounded-xl border bg-white/80 border-slate-200 text-ui font-semibold text-slate-600 hover:bg-slate-50 flex items-center justify-center shrink-0 shadow-sm"
                    >
                        {t("Cancel", "Zrušiť", "Mégse")}
                    </button>

                    {/* Dropdown Suggestions */}
                    {showSearchDropdown && (
                        <div className="absolute left-2 right-2 top-full mt-1.5 bg-white rounded-lg border border-gray-200 shadow-xl max-h-95 overflow-y-auto z-[999] p-1.5 animate-in fade-in slide-in-from-top-2 duration-200">
                            {searchResults.length === 0 ? (
                                <div className="py-6 text-center text-ui text-gray-400 font-medium">
                                    {systemLanguage === "sk"
                                        ? 'Žiadne výsledky pre "' + searchQuery + '"'
                                        : systemLanguage === "hu"
                                          ? 'Nincs találat a következőre: "' + searchQuery + '"'
                                          : 'No results found for "' + searchQuery + '"'}
                                </div>
                            ) : (
                                <div className="flex flex-col gap-0.5">
                                    {searchResults.map((item, idx) => {
                                        const isSelected = idx === selectedIndex;
                                        return (
                                            <div
                                                key={item.id || idx}
                                                onClick={() => {
                                                    handleSelectSearchResult(item);
                                                    setIsMobileSearchOpen(false);
                                                }}
                                                onMouseEnter={() => setSelectedIndex(idx)}
                                                className={`px-3 py-2 rounded-md cursor-pointer transition-all flex items-start gap-3 border ${
                                                    isSelected
                                                        ? "bg-entity-subtle border-entity-border text-gray-900"
                                                        : "bg-transparent border-transparent text-gray-700 hover:bg-gray-50"
                                                }`}
                                            >
                                                <div
                                                  style={entityAccentStyle(item.type) as React.CSSProperties}
                                                  className="mt-0.5 shrink-0 bg-entity-subtle text-entity-text p-1.5 rounded-md border border-entity-border"
                                                >
                                                    {getSearchIcon(item.type)}
                                                </div>
                                                <div className="flex-1 min-w-0 text-left">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-semibold text-ui truncate text-gray-900">
                                                            {item.title}
                                                        </span>
                                                        <EntityBadge
                                                            entity={item.type || "dashboard"}
                                                            label={getSearchTypeLabel(item.type)}
                                                            showIcon={false}
                                                            size="sm"
                                                        />
                                                    </div>
                                                    {item.subtitle && (
                                                        <div className="text-micro text-gray-400 font-medium mt-0.5 truncate">
                                                            {item.subtitle}
                                                        </div>
                                                    )}
                                                    {item.excerpt && (
                                                        <div className="text-micro text-gray-500 mt-1 leading-relaxed border-l-2 border-gray-200 pl-2 italic truncate">
                                                            {item.excerpt}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <>
                    {/* Brand Title */}
                    <div className="flex flex-col min-w-0 shrink-0 max-w-48">
                        <h1 className="text-body xs:text-title-sm font-heading font-extrabold text-slate-900 leading-none truncate">
                            {systemName}
                        </h1>
                    </div>

                    {/* Universal Search bar & Favorites in the center (Desktop & Tablet) */}
                    {/* The group takes the slack between brand and utilities and the search
                        gives way first, so the utilities (profile last) are never pushed off screen. */}
                    <div className="hidden sm:flex flex-1 min-w-0 items-center justify-center gap-1.5 sm:gap-2 mx-2 sm:mx-4">
                        <div
                            ref={searchContainerRef}
                            className="relative flex-1 min-w-24 sm:max-w-48 md:max-w-72 lg:max-w-96"
                        >
                        <div className="relative">
                            <div className="absolute inset-y-0 left-0 pl-2.5 sm:pl-3 flex items-center pointer-events-none">
                                {isSearching ? (
                                    <Loader2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 animate-spin text-indigo-500" />
                                ) : (
                                    <Search className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-400" />
                                )}
                            </div>
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={searchQuery} {...NO_AUTOCORRECT}
                                onChange={handleSearchChange}
                                onKeyDown={handleSearchKeyDown}
                                onFocus={() => {
                                    if (searchQuery.trim().length >= 2) {
                                        setShowSearchDropdown(true);
                                    }
                                }}
                                placeholder={
                                    systemLanguage === "sk"
                                        ? "Hľadať... (Cmd + K)"
                                        : systemLanguage === "hu"
                                          ? "Keresés... (Cmd + K)"
                                          : "Search... (Cmd + K)"
                                }
                                className="w-full h-9 sm:h-10 pl-7 sm:pl-9 pr-6 sm:pr-10 py-1.5 sm:py-2 text-caption font-medium rounded-md bg-white border border-gray-300 shadow-2xs focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring transition-all text-gray-900 placeholder:text-gray-400"
                            />
                            {searchQuery && (
                                <button
                                    onClick={() => {
                                        setSearchQuery("");
                                        setSearchResults([]);
                                        setShowSearchDropdown(false);
                                    }}
                                    className="absolute inset-y-0 right-0 pr-2 sm:pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                                >
                                    <X className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                </button>
                            )}
                        </div>

                        {/* Dropdown Suggestions */}
                        {showSearchDropdown && (
                            <div className="absolute left-0 right-0 min-w-80 max-w-[min(28rem,calc(100vw-2rem))] top-full mt-1.5 bg-white rounded-lg border border-gray-200 shadow-xl max-h-95 overflow-y-auto z-[999] p-1.5 animate-in fade-in slide-in-from-top-2 duration-200">
                                {searchResults.length === 0 ? (
                                    <div className="py-6 text-center text-ui text-gray-400 font-medium">
                                        {systemLanguage === "sk"
                                            ? 'Žiadne výsledky pre "' + searchQuery + '"'
                                            : systemLanguage === "hu"
                                              ? 'Nincs találat a következőre: "' + searchQuery + '"'
                                              : 'No results found for "' + searchQuery + '"'}
                                    </div>
                                ) : (
                                    <div className="flex flex-col gap-0.5">
                                        {searchResults.map((item, idx) => {
                                            const isSelected = idx === selectedIndex;
                                            return (
                                                <div
                                                    key={item.id || idx}
                                                    onClick={() => handleSelectSearchResult(item)}
                                                    onMouseEnter={() => setSelectedIndex(idx)}
                                                    className={`px-3 py-2 rounded-md cursor-pointer transition-all flex items-start gap-3 border ${
                                                        isSelected
                                                            ? "bg-entity-subtle border-entity-border text-gray-900"
                                                            : "bg-transparent border-transparent text-gray-700 hover:bg-gray-50"
                                                    }`}
                                                >
                                                    <div
                                                      style={entityAccentStyle(item.type) as React.CSSProperties}
                                                      className="mt-0.5 shrink-0 bg-entity-subtle text-entity-text p-1.5 rounded-md border border-entity-border"
                                                    >
                                                        {getSearchIcon(item.type)}
                                                    </div>
                                                    <div className="flex-1 min-w-0 text-left">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span className="font-semibold text-ui truncate text-gray-900">
                                                                {item.title}
                                                            </span>
                                                            <EntityBadge
                                                                entity={item.type || "dashboard"}
                                                                label={getSearchTypeLabel(item.type)}
                                                                showIcon={false}
                                                                size="sm"
                                                            />
                                                        </div>
                                                        {item.subtitle && (
                                                            <div className="text-micro text-gray-400 font-medium mt-0.5 truncate">
                                                                {item.subtitle}
                                                            </div>
                                                        )}
                                                        {item.excerpt && (
                                                            <div className="text-micro text-gray-500 mt-1 leading-relaxed border-l-2 border-gray-200 pl-2 italic truncate">
                                                                {item.excerpt}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                        {/* Desktop Favorites Button - right next to searchbar */}
                        <div className="relative shrink-0">
                            <button
                                type="button"
                                onClick={() => setIsFavoritesOpen(!isFavoritesOpen)}
                                aria-expanded={isFavoritesOpen}
                                aria-label={t("Favorites", "Obľúbené položky", "Kedvencek")}
                                className={`h-9 sm:h-10 w-9 sm:w-10 rounded-md border flex items-center justify-center transition-all shadow-2xs cursor-pointer relative ${
                                    isFavoritesOpen
                                        ? "bg-gray-900 border-gray-900 text-rose-500 shadow-inner"
                                        : "bg-white border-gray-300 text-gray-700 hover:border-rose-300 hover:bg-rose-50"
                                }`}
                                title={t("Favorites", "Obľúbené položky", "Kedvencek")}
                            >
                                <Heart
                                    className={`h-4.5 w-4.5 sm:h-5 sm:w-5 transition-colors ${
                                        favoritesCount > 0
                                            ? "text-rose-500 fill-rose-500"
                                            : "hover:text-rose-500"
                                    }`}
                                />
                                {favoritesCount > 0 && (
                                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-rose-500 text-micro font-bold text-white shadow-xs">
                                        {favoritesCount}
                                    </span>
                                )}
                            </button>
                        </div>
                    </div>

                    {/* Utilities */}
                    {/* Shrinks rather than overflowing the header: the room chip and the running
                        timer give way (they truncate), the icon buttons keep their size. */}
                    <div className="flex items-center gap-1 xs:gap-1.5 sm:gap-2 lg:gap-2.5 xl:gap-4 min-w-0 shrink">
                        {roomsEnabled && (
                            /* A fixed width, not the content's: switching rooms must not move the arrows. */
                            <div className="min-w-[6.5rem] w-[8.5rem] xs:w-[10.5rem] sm:w-48 xl:w-56 shrink hdr-narrow:hidden">
                                <RoomsHeaderWidget lang={systemLanguage} onBook={openRoomBooking} today={roomsToday} />
                            </div>
                        )}
                        <HeaderTeamTimers deps={timeDeps} />
                        <HeaderTimerPill deps={timeDeps} />

                        {/* Mobile Search Button */}
                        <button
                            onClick={() => {
                                setIsMobileSearchOpen(true);
                                setTimeout(() => searchInputRef.current?.focus(), 50);
                            }}
                            className="h-8.5 w-8.5 xs:h-9 xs:w-9 sm:hidden rounded-xl border bg-white/80 border-slate-200 text-[#0b1329] hover:border-slate-300 hover:bg-slate-50 flex items-center justify-center transition-colors shadow-sm cursor-pointer shrink-0"
                            title={t("Search", "Hľadať", "Keresés")}
                        >
                            <Search className="h-4 w-4 text-slate-600" />
                        </button>

                        {/* Pulsing DEMO MODE badge */}
                        {isDemoMode && (
                            <a
                                href="#settings/system/reset"
                                className="px-1.5 xs:px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 border border-amber-600 text-white type-overline xs:text-micro shadow-md shadow-amber-500/25 transition-all flex items-center gap-1 hover:scale-[1.02] shrink-0"
                            >
                                <span className="h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full bg-white animate-pulse" />
                                <span className="hidden sm:inline">{t("DEMO MODE", "DEMO REŽIM", "DEMÓ MÓD")}</span>
                                <span className="inline sm:hidden">DEMO</span>
                            </a>
                        )}

                        {/* Mobile Notifications Bell Button */}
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
                                className={`h-8.5 w-8.5 xs:h-9 xs:w-9 sm:hidden rounded-xl border flex items-center justify-center transition-all shadow-sm cursor-pointer relative shrink-0 ${
                                    isNotificationSidebarOpen
                                        ? "bg-[#0b1329] border-[#0b1329] text-white shadow-inner"
                                        : "bg-white/80 border-slate-200 text-[#0b1329] hover:border-slate-300 hover:bg-slate-50"
                                }`}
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

                        {/* Mobile Favorites Button (Always visible outside the menu drawer) */}
                        <button
                            type="button"
                            onClick={() => {
                                if (isMobileSliderOpen) handleCloseMobileSlider();
                                setIsFavoritesOpen(!isFavoritesOpen);
                            }}
                            aria-expanded={isFavoritesOpen}
                            aria-label={t("Favorites", "Obľúbené položky", "Kedvencek")}
                            className={`h-8.5 w-8.5 xs:h-9 xs:w-9 sm:hidden rounded-xl border flex items-center justify-center transition-all shadow-sm cursor-pointer relative shrink-0 ${
                                isFavoritesOpen
                                    ? "bg-[#0b1329] border-[#0b1329] text-rose-500 shadow-inner"
                                    : "bg-white/80 border-slate-200 text-[#0b1329] hover:border-rose-300 hover:bg-rose-50/50"
                            }`}
                            title={t("Favorites", "Obľúbené položky", "Kedvencek")}
                        >
                            <Heart
                                className={`h-4 w-4 transition-colors ${
                                    favoritesCount > 0
                                        ? "text-rose-500 fill-rose-500"
                                        : "text-slate-600 hover:text-rose-500"
                                }`}
                            />
                            {favoritesCount > 0 && (
                                <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 px-0.5 items-center justify-center rounded-full bg-rose-500 text-micro font-bold text-white shadow-xs">
                                    {favoritesCount}
                                </span>
                            )}
                        </button>

                        {/* Mobile Down Caret Trigger Button */}
                        <button
                            type="button"
                            data-mobile-slider-trigger="true"
                            onClick={handleToggleMobileSlider}
                            className={`h-8.5 w-8.5 xs:h-9 xs:w-9 sm:hidden rounded-xl border flex items-center justify-center transition-all shadow-sm cursor-pointer relative shrink-0 ${
                                isMobileSliderOpen
                                    ? "bg-[#0b1329] border-[#0b1329] text-white"
                                    : "bg-white/80 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                            }`}
                            aria-expanded={isMobileSliderOpen}
                            aria-label={t("Toggle quick options", "Prepnúť rýchle možnosti", "Gyors beállítások váltása")}
                            title={t("Quick options", "Rýchle možnosti", "Gyors beállítások")}
                        >
                            {isMobileSliderOpen ? (
                                <ChevronUp className="h-4 w-4" />
                            ) : (
                                <ChevronDown className="h-4 w-4" />
                            )}
                        </button>

                        {/* Desktop "Add new" menu: the first button, where "New task" used to be */}
                        <HeaderQuickAdd
                            allowed={quickAdd}
                            language={systemLanguage}
                            onAddTask={(anchor) => onAddTask?.(undefined, anchor)}
                        />

                        {/* Desktop Meetings Button */}
                        {(canOpenRoute("meetings") || roomsEnabled) && (
                        <div className="relative hidden sm:block" ref={meetingsDropdownRef}>
                            <button
                                onClick={() => setIsMeetingsOpen(!isMeetingsOpen)}
                                aria-expanded={isMeetingsOpen}
                                aria-haspopup="menu"
                                className={headerIconButton(isMeetingsOpen)}
                                aria-label={t(
                                    "Meetings menu",
                                    "Menu stretnutí",
                                    "Megbeszélések menü",
                                )}
                                title={
                                    systemLanguage === "sk"
                                        ? "Stretnutia a poznámky"
                                        : systemLanguage === "hu"
                                          ? "Megbeszélések és jegyzetek"
                                          : "Meetings & Notes"
                                }
                            >
                                <PencilLine />
                            </button>

                            {/* Popover Dropdown Panel */}
                            {isMeetingsOpen && (
                                <div role="menu" className={`${headerMenuPanel} w-64 flex flex-col gap-0.5`}>
                                    {canOpenRoute("meetings") && (<>
                                    <div className={headerMenuLabel}>
                                        {systemLanguage === "sk"
                                            ? "Rýchle akcie stretnutí"
                                            : systemLanguage === "hu"
                                              ? "Gyors megbeszélés-műveletek"
                                              : "Meeting quick actions"}
                                    </div>

                                    {/* Record Meeting */}
                                    <button
                                        onClick={() => {
                                            setIsMeetingsOpen(false);
                                            if (onNavigateMeetings) {
                                                onNavigateMeetings("record");
                                            }
                                        }}
                                        className={headerMenuItem}
                                    >
                                        <Mic className="h-4 w-4 shrink-0 text-rose-500" />
                                        <div className="flex flex-col">
                                            <span>
                                                {systemLanguage === "sk"
                                                    ? "Nahrať stretnutie"
                                                    : systemLanguage === "hu"
                                                      ? "Megbeszélés rögzítése"
                                                      : "Record Meeting"}
                                            </span>
                                            <span className="text-micro text-gray-400 font-normal">
                                                {systemLanguage === "sk"
                                                    ? "Rýchly hlasový záznam"
                                                    : systemLanguage === "hu"
                                                      ? "Gyors hangfelvétel"
                                                      : "Quick audio recording"}
                                            </span>
                                        </div>
                                    </button>

                                    {canCreateMeeting && (
                                    <button
                                        onClick={() => {
                                            setIsMeetingsOpen(false);
                                            if (onNavigateMeetings) {
                                                onNavigateMeetings("new");
                                            }
                                        }}
                                        className={headerMenuItem}
                                    >
                                        <Plus className="h-4 w-4 shrink-0 text-gray-500" />
                                        <span>
                                            {systemLanguage === "sk"
                                                ? "Nové stretnutie"
                                                : systemLanguage === "hu"
                                                  ? "Új megbeszélés"
                                                  : "New Meeting"}
                                        </span>
                                    </button>
                                    )}

                                    {/* Show Meetings */}
                                    <button
                                        onClick={() => {
                                            setIsMeetingsOpen(false);
                                            if (onNavigateMeetings) {
                                                onNavigateMeetings("list");
                                            }
                                        }}
                                        className={headerMenuItem}
                                    >
                                        <List className="h-4 w-4 shrink-0 text-gray-500" />
                                        <span>
                                            {systemLanguage === "sk"
                                                ? "Zobraziť stretnutia"
                                                : systemLanguage === "hu"
                                                  ? "Megbeszélések mutatása"
                                                  : "Show Meetings"}
                                        </span>
                                    </button>
                                    </>)}
                                    {roomsEnabled && (
                                        <RoomsMenuGroup
                                            lang={systemLanguage}
                                            itemClass={headerMenuItem}
                                            labelClass={headerMenuLabel}
                                            onBook={() => {
                                                setIsMeetingsOpen(false);
                                                openRoomBooking();
                                            }}
                                            onDone={() => setIsMeetingsOpen(false)}
                                            today={roomsToday}
                                        />
                                    )}
                                </div>
                            )}
                        </div>
                        )}


                        {/* Desktop Automation Toolbox Button */}
                        {canRunWorkflows && (
                        <div className="relative hidden sm:block" ref={toolboxDropdownRef}>
                            <button
                                onClick={() => setIsToolboxOpen(!isToolboxOpen)}
                                aria-expanded={isToolboxOpen}
                                aria-haspopup="menu"
                                className={headerIconButton(isToolboxOpen)}
                                title={t(
                                    "Automation Toolbox",
                                    "Automatizačný panel",
                                    "Automatizálási eszköztár",
                                )}
                            >
                                <Workflow />
                            </button>

                            {isToolboxOpen && (
                                <div role="menu" className={`${headerMenuPanel} w-64 flex flex-col gap-1.5 p-2`}>
                                    <div className={`${headerMenuLabel} flex items-center justify-between`}>
                                        <span>
                                            {t(
                                                "Manual Triggers",
                                                "Manuálne spúšťače",
                                                "Kézi indítók",
                                            )}
                                        </span>
                                        <Workflow className="h-3 w-3 text-gray-400" />
                                    </div>

                                    {manualWorkflows.length === 0 ? (
                                        <div className="py-6 text-center text-ui text-gray-400 font-medium">
                                            {t(
                                                "No active manual workflows.",
                                                "Žiadne aktívne manuálne spúšťače.",
                                                "Nincsenek aktívny kézi indítók.",
                                            )}
                                        </div>
                                    ) : (
                                        <div className="flex flex-col gap-1.5 max-h-60 overflow-y-auto pr-0.5">
                                            {manualWorkflows.map((wf) => {
                                                const cfg = wf.trigger_config || {};
                                                const btnColor =
                                                    cfg.buttonColor || "#6b21a8";
                                                const btnIconName =
                                                    cfg.buttonIcon || "Play";
                                                const btnStyle =
                                                    cfg.buttonStyle || "full";

                                                const IconComponent =
                                                    getNavIcon(btnIconName, Play);

                                                let buttonClass = "";
                                                let inlineStyle: React.CSSProperties =
                                                    {};

                                                if (btnStyle === "skeleton") {
                                                    buttonClass =
                                                        "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border-2 text-ui font-bold transition-all hover:scale-[1.01] active:scale-[0.99]";
                                                    inlineStyle = {
                                                        borderColor: btnColor,
                                                        color: btnColor,
                                                    };
                                                } else if (btnStyle === "icon_only") {
                                                    buttonClass =
                                                        "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-slate-100 text-ui font-bold transition-all hover:bg-slate-50 hover:scale-[1.01] active:scale-[0.99]";
                                                    inlineStyle = { color: btnColor };
                                                } else {
                                                    buttonClass =
                                                        "w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-white text-ui font-bold transition-all hover:opacity-90 hover:scale-[1.01] active:scale-[0.99]";
                                                    inlineStyle = {
                                                        backgroundColor: btnColor,
                                                    };
                                                }

                                                return (
                                                    <button
                                                        key={wf.id}
                                                        onClick={() =>
                                                            handleRunWorkflow(wf)
                                                        }
                                                        disabled={runningWfId === wf.id}
                                                        className={buttonClass}
                                                        style={inlineStyle}
                                                        title={wf.description}
                                                    >
                                                        {runningWfId === wf.id ? (
                                                            <Loader2 className="h-4 w-4 animate-spin" />
                                                        ) : (
                                                            <IconComponent className="h-4 w-4 shrink-0" />
                                                        )}
                                                        {btnStyle !== "icon_only" && (
                                                            <span className="min-w-0 line-clamp-2 break-words text-left">
                                                                {wf.name}
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                        )}

                        {/* Admin Lockdown / Security & Backup Health Alert Badge */}
                        {isAdminUser && backupHealth.lockdownActive && (
                            <a
                                href="#settings/system/security"
                                data-testid="header-lockdown-banner"
                                className="hidden sm:inline-flex h-10 items-center gap-1.5 rounded-md border border-rose-600 bg-rose-600 hover:bg-rose-700 px-2.5 text-caption font-bold text-white no-underline shadow-2xs transition-colors shrink-0"
                                title={backupHealth.securityAlerts.map((x) => x.message).join("\n") || t("System lockdown active", "Uzamknutie systému aktívne", "Rendszerzárolás aktív")}
                            >
                                <span className="h-2 w-2 rounded-full bg-white animate-pulse shrink-0" />
                                <ShieldAlert className="h-4 w-4 shrink-0" />
                                <span className="hidden md:inline">{t("LOCKDOWN", "UZAMKNUTÉ", "ZÁROLVA")}</span>
                            </a>
                        )}
                        {isAdminUser && !backupHealth.lockdownActive && (backupHealth.securityAlerts.length > 0 || backupHealth.unhealthyCount > 0) && (() => {
                            const hasSecurity = backupHealth.securityAlerts.length > 0;
                            const totalCount = backupHealth.securityAlerts.length + backupHealth.unhealthyCount;
                            const isError = backupHealth.worstStatus === "error" || backupHealth.securityAlerts.some((x) => x.severity === "error");
                            const titleLines = [
                                ...backupHealth.securityAlerts.map((x) => x.message),
                                ...backupHealth.targets.map((x) => `${x.name}: ${x.message}`),
                            ].filter(Boolean);
                            return (
                                <a
                                    href={hasSecurity ? "#settings/system/security" : "#settings/system/backups"}
                                    data-testid="header-backup-alert-badge"
                                    className={`hidden sm:inline-flex h-10 items-center gap-1.5 rounded-md border px-2.5 text-caption font-bold no-underline shadow-2xs transition-colors shrink-0 ${
                                        isError
                                            ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                            : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                    }`}
                                    title={titleLines.join("\n") || t("Attention needed", "Vyžaduje pozornosť", "Figyelmet igényel")}
                                >
                                    <ShieldAlert className="h-4 w-4 shrink-0" />
                                    <span className="tabular-nums">{totalCount}</span>
                                </a>
                            );
                        })()}

                        {/* Desktop Notifications Sidebar Toggle Button */}
                        {onToggleNotificationSidebar && (
                            <div className="relative hidden sm:block">
                                <button
                                    type="button"
                                    onClick={onToggleNotificationSidebar}
                                    aria-expanded={isNotificationSidebarOpen}
                                    aria-label={t("Notifications", "Upozornenia", "Értesítések")}
                                    data-testid="notification-sidebar-toggle"
                                    className={headerIconButton(isNotificationSidebarOpen)}
                                    title={t("Notifications", "Upozornenia", "Értesítések")}
                                >
                                    <Bell />
                                    {unreadNotifications > 0 && (
                                        <span
                                            data-testid="notification-bell-badge"
                                            className={headerBadge}
                                        >
                                            {unreadNotifications > 99 ? "99+" : unreadNotifications}
                                        </span>
                                    )}
                                </button>
                            </div>
                        )}

                        {/* Desktop User Account Trigger Button */}
                        <div className="hidden sm:block">
                            <button
                                onClick={() => setIsProfileOpen(true)}
                                className={headerIconButton(isProfileOpen)}
                                aria-label={t(
                                    "User Profile Menu",
                                    "Menu používateľského profilu",
                                    "Felhasználói profil menü",
                                )}
                            >
                                <User />
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* Mobile Top Slider Dropdown Drawer */}
            {(isMobileSliderOpen || isMobileSliderClosing) && typeof document !== "undefined" && (
                <>
                    {createPortal(
                        <div
                            className={`fixed inset-0 top-20 bg-slate-950/40 backdrop-blur-xs z-30 sm:hidden ${
                                isMobileSliderClosing ? "animate-fade-out" : "animate-fade-in"
                            }`}
                            onClick={handleCloseMobileSlider}
                            aria-hidden="true"
                        />,
                        document.body,
                    )}

                    {createPortal(
                        <div
                            ref={mobileSliderRef}
                            className={`fixed top-20 left-0 right-0 z-40 sm:hidden bg-white/95 backdrop-blur-xl border-b border-slate-200/90 shadow-[0_20px_50px_rgba(0,0,0,0.2)] p-4 max-h-[80vh] overflow-y-auto flex flex-col gap-3.5 select-none ${
                                isMobileSliderClosing
                                    ? "animate-slide-out-top"
                                    : "animate-slide-in-top"
                            }`}
                        >
                            {/* "Add new": the same entries as the desktop menu */}
                            <MobileQuickAddGrid
                                allowed={quickAdd}
                                language={systemLanguage}
                                onAddTask={(anchor) => onAddTask?.(undefined, anchor)}
                                onDone={handleCloseMobileSlider}
                            />

                            {/* Top Quick Action Buttons Row */}
                            <div className="flex items-center gap-2 w-full">
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleCloseMobileSlider();
                                        setIsFavoritesOpen(true);
                                    }}
                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-md bg-white border border-gray-300 text-gray-800 text-ui font-semibold shadow-2xs active:bg-gray-50 transition-colors cursor-pointer relative"
                                >
                                    <Heart className={`h-4 w-4 ${favoritesCount > 0 ? "fill-rose-500 text-rose-500" : "text-rose-500"}`} />
                                    <span>{t("Favorites", "Obľúbené", "Kedvencek")}</span>
                                    {favoritesCount > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-micro font-bold text-white">
                                            {favoritesCount}
                                        </span>
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        handleCloseMobileSlider();
                                        setIsProfileOpen(true);
                                    }}
                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-md bg-white border border-gray-300 text-gray-800 text-ui font-semibold shadow-2xs active:bg-gray-50 transition-colors cursor-pointer min-w-0"
                                >
                                    <User className="h-4 w-4 text-indigo-600" />
                                    <span>{currentUser?.name?.split(" ")[0] || t("Profile", "Profil", "Profil")}</span>
                                </button>
                            </div>

                            {/* Meeting Room Options Widget Box */}
                            {canOpenRoute("meetings") && (
                                <div className="bg-slate-50/90 rounded-2xl border border-slate-200/90 p-3.5 flex flex-col gap-2.5 shadow-2xs">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <div className="p-1.5 rounded-lg bg-indigo-100 text-indigo-700">
                                                <PencilLine className="h-3.5 w-3.5" />
                                            </div>
                                            <span className="text-ui font-bold text-slate-800">
                                                {t("Meetings & Notes", "Stretnutia a poznámky", "Megbeszélések és jegyzetek")}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2">
                                        {canCreateMeeting && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleCloseMobileSlider();
                                                    if (onNavigateMeetings) onNavigateMeetings("new");
                                                }}
                                                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-slate-200 text-slate-800 text-ui font-bold shadow-2xs hover:bg-slate-50 active:scale-98 transition-all cursor-pointer"
                                            >
                                                <Plus className="h-3.5 w-3.5 text-indigo-600" />
                                                <span>{t("New Meeting", "Nové stretnutie", "Új megbeszélés")}</span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleCloseMobileSlider();
                                                if (onNavigateMeetings) onNavigateMeetings("list");
                                            }}
                                            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-slate-200 text-slate-800 text-ui font-bold shadow-2xs hover:bg-slate-50 active:scale-98 transition-all cursor-pointer ${
                                                !canCreateMeeting ? "col-span-2" : ""
                                            }`}
                                        >
                                            <List className="h-3.5 w-3.5 text-slate-600" />
                                            <span>{t("Show Meetings", "Zoznam stretnutí", "Megbeszélések")}</span>
                                        </button>
                                    </div>

                                    {/* Record Meeting Option */}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleCloseMobileSlider();
                                            if (onNavigateMeetings) onNavigateMeetings("record");
                                        }}
                                        className="flex items-center justify-between py-2.5 px-3 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-ui font-bold hover:bg-rose-100/80 active:scale-98 transition-all cursor-pointer"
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
                                        openRoomBooking();
                                    }}
                                    onDone={handleCloseMobileSlider}
                                    today={roomsToday}
                                />
                            )}

                            {/* Manual Triggers Widget Box (if configured) */}
                            {canRunWorkflows && manualWorkflows.length > 0 && (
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
                                            {manualWorkflows.length} {t("Active", "Aktívne", "Aktív")}
                                        </span>
                                    </div>

                                    <div className="flex flex-col gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                                        {manualWorkflows.map((wf) => {
                                            const cfg = wf.trigger_config || {};
                                            const btnColor = cfg.buttonColor || "#6b21a8";
                                            const btnIconName = cfg.buttonIcon || "Play";
                                            const btnStyle = cfg.buttonStyle || "full";
                                            const IconComponent = getNavIcon(btnIconName, Play);

                                            let buttonClass = "";
                                            let inlineStyle: React.CSSProperties = {};

                                            if (btnStyle === "skeleton") {
                                                buttonClass =
                                                    "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border-2 text-ui font-bold transition-all active:scale-98";
                                                inlineStyle = {
                                                    borderColor: btnColor,
                                                    color: btnColor,
                                                };
                                            } else if (btnStyle === "icon_only") {
                                                buttonClass =
                                                    "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-ui font-bold transition-all active:scale-98";
                                                inlineStyle = { color: btnColor };
                                            } else {
                                                buttonClass =
                                                    "w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-white text-ui font-bold transition-all active:scale-98 shadow-xs";
                                                inlineStyle = {
                                                    backgroundColor: btnColor,
                                                };
                                            }

                                            return (
                                                <button
                                                    key={wf.id}
                                                    onClick={() => {
                                                        handleRunWorkflow(wf);
                                                        handleCloseMobileSlider();
                                                    }}
                                                    disabled={runningWfId === wf.id}
                                                    className={buttonClass}
                                                    style={inlineStyle}
                                                    title={wf.description}
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        {runningWfId === wf.id ? (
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
                        document.body,
                    )}
                </>
            )}

                    {/* User Account Right Slideout Drawer */}
                    {(isProfileOpen || isClosing) &&
                        typeof document !== "undefined" &&
                        React.createElement(React.Fragment, null, [
                            createPortal(
                                <div
                                    className={`fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-40 ${isClosing ? "animate-fade-out" : "animate-fade-in"}`}
                                    onClick={handleClose}
                                    key="drawer-backdrop"
                                />,
                                document.body,
                            ),
                            createPortal(
                                <div
                                    className={`fixed top-20 right-0 bottom-0 w-full max-w-85 sm:max-w-md md:w-105 bg-white border-l border-gray-200 shadow-2xl flex flex-col justify-between overflow-y-auto p-0 z-50 ${isClosing ? "animate-slide-out-right" : "animate-slide-in-right"}`}
                                    onClick={(e) => e.stopPropagation()}
                                    key="drawer-panel"
                                >
                                    {/* Upper Section */}
                                    <div className="flex-1 overflow-y-auto">
                                        {/* Header info with Close Trigger */}
                                        <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div
                                                    className="h-10 w-10 rounded-full flex items-center justify-center font-heading font-extrabold text-body shadow-lg border"
                                                    style={{
                                                        backgroundColor: `${currentUser?.color || "#6366f1"}15`,
                                                        color:
                                                            currentUser?.color ||
                                                            "#6366f1",
                                                        borderColor: `${currentUser?.color || "#6366f1"}35`,
                                                    }}
                                                >
                                                    {currentUser
                                                        ? currentUser.name
                                                              .substring(0, 2)
                                                              .toUpperCase()
                                                        : "US"}
                                                </div>
                                                <div className="flex flex-col">
                                                    <span className="text-body font-bold text-slate-800">
                                                        {currentUser
                                                            ? currentUser.name
                                                            : "—"}
                                                    </span>
                                                    <span className="type-overline text-indigo-600">
                                                        {currentUser
                                                            ? currentUser.role
                                                            : "Global Systems Admin"}
                                                    </span>
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={handleClose}
                                                className="text-slate-400 hover:text-slate-700 transition-colors p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer"
                                                title={t(
                                                    "Close Drawer",
                                                    "Zatvoriť panel",
                                                    "Fiók bezárása",
                                                )}
                                            >
                                                <svg
                                                    className="h-5 w-5"
                                                    fill="none"
                                                    viewBox="0 0 24 24"
                                                    stroke="currentColor"
                                                    strokeWidth={2}
                                                >
                                                    <path
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        d="M6 18L18 6M6 6l12 12"
                                                    />
                                                </svg>
                                            </button>
                                        </div>

                                        {/* Language Selector Section */}
                                        <div className="p-5 space-y-3 border-b border-slate-100">
                                            <div className="type-overline text-slate-400 px-1">
                                                {getTranslation(
                                                    systemLanguage,
                                                    "header.drawer_title",
                                                )}
                                            </div>
                                            <div className="flex bg-slate-100 p-1 rounded-2xl border border-slate-200/60 gap-1 select-none w-full">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setSystemLanguage("en")
                                                    }
                                                    className={`flex-1 py-3 rounded-xl text-ui font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                                        systemLanguage === "en"
                                                            ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 font-bold"
                                                            : "text-slate-500 hover:text-slate-800 hover:bg-white/60"
                                                    }`}
                                                >
                                                    English
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setSystemLanguage("sk")
                                                    }
                                                    className={`flex-1 py-3 rounded-xl text-ui font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                                        systemLanguage === "sk"
                                                            ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 font-bold"
                                                            : "text-slate-500 hover:text-slate-800 hover:bg-white/60"
                                                    }`}
                                                >
                                                    Slovenčina
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setSystemLanguage("hu")
                                                    }
                                                    className={`flex-1 py-3 rounded-xl text-ui font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                                        systemLanguage === "hu"
                                                            ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 font-bold"
                                                            : "text-slate-500 hover:text-slate-800 hover:bg-white/60"
                                                    }`}
                                                >
                                                    Magyar
                                                </button>
                                            </div>
                                        </div>

                                        {/* Personal Settings Button */}
                                        <div className="p-5 border-b border-slate-100">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onOpenPersonalSettings();
                                                    handleClose();
                                                }}
                                                className="w-full py-3.5 px-4 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 hover:text-indigo-800 transition-all text-ui font-bold flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                                            >
                                                <svg
                                                    className="h-4 w-4"
                                                    fill="none"
                                                    viewBox="0 0 24 24"
                                                    stroke="currentColor"
                                                    strokeWidth={2.5}
                                                >
                                                    <path
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                                                    />
                                                    <path
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                                                    />
                                                </svg>
                                                {systemLanguage === "sk"
                                                    ? "Osobné nastavenia"
                                                    : systemLanguage === "hu"
                                                      ? "Személyes beállítások"
                                                      : "Personal Settings"}
                                            </button>
                                        </div>

                                        {/* View size — text, spacing and layout everywhere except the sidebar */}
                                        <div className="p-5 pb-0">
                                            <ViewSizeSettings systemLanguage={systemLanguage} />
                                        </div>

                                        {/* Navigation / Sidebar Settings */}
                                        <div className="p-5">
                                            <SidebarSettings systemLanguage={systemLanguage} compact />
                                        </div>
                                    </div>

                                    {/* Lower Footer with Logout Option */}
                                    <div className="p-5 bg-slate-50 border-t border-slate-100 flex justify-between items-center type-overline text-slate-400 select-none">
                                        <span>{PRODUCT_NAME}</span>
                                        {onLogout ? (
                                            <button
                                                onClick={() => {
                                                    onLogout();
                                                    handleClose();
                                                }}
                                                className="text-rose-600 hover:text-rose-700 transition-colors uppercase font-bold tracking-wider cursor-pointer"
                                            >
                                                {getTranslation(
                                                    systemLanguage,
                                                    "sidebar.logout",
                                                )}
                                            </button>
                                        ) : (
                                            <span>
                                                {getTranslation(
                                                    systemLanguage,
                                                    "header.active_node",
                                                )}
                                            </span>
                                        )}
                                    </div>
                                </div>,
                                document.body,
                            ),
                        ])}

            {/* Top Roll-Down Favorites Drawer */}
            <FavoritesDrawer
                isOpen={isFavoritesOpen}
                onClose={() => setIsFavoritesOpen(false)}
                systemLanguage={systemLanguage}
                sources={favoriteSources}
            />
        </header>
    );
};
