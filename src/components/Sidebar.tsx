import { PRODUCT_NAME } from "../utils/brand";
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { getNavIcon } from "../utils/navIcons";
import { AI_MODEL_TERRA } from "../utils/aiModels";
import {
  LayoutDashboard,
  ChevronLeft,
  ChevronRight,
  Settings,
  LogOut,
  TableProperties,
  Users,
  FolderOpen,
  BarChart3,
  Mail,
  Brain,
  PencilLine,
  Pencil,
  X,
  Sparkles,
  Coins,
  ListTodo,
  Timer,
  MessageCircle,
  Briefcase,
  LifeBuoy,
  FileText,
  ShoppingCart,
  Package,
  UserCheck,
  DoorOpen,
  Send,
  Workflow,
  Share2,
  Cpu
} from "lucide-react";
import { getTranslation } from "../utils/translations";
import type { Language } from "../utils/translations";
import { cn } from "../utils/cn";
import { SOCIAL_MEDIA_ENABLED } from "../utils/featureFlags";
import type { UserProfile, RolePermission, UnifiedEntryRegistry, CustomDashboard } from "../types";
import { StartMenu } from "./StartMenu";
import { FlockIcon } from "./icons/FlockIcon";
import { EmployeeTieIcon } from "./icons/EmployeeTieIcon";
import { isHomeDashboard } from "../utils/dashboardWidgets";
import { useUserPref } from "../utils/userPrefs";
import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  type MotionValue
} from "framer-motion";
import { normalizeSidebarGroups, flattenSidebarGroups, type SidebarGroup } from "../utils/sidebarLayout";
import { applySectionVisual } from "../utils/sectionVisuals";
import { runUndoable } from "../utils/undoable";
import { MobileMenuEditor } from "./menuEdit/MobileMenuEditor";
import { DragGhostLayer } from "./menuEdit/dragGhost";
import { isInsideMenuEditLayer } from "./menuEdit/primitives";
import { menuEditStrings } from "./menuEdit/menuEditStrings";
import { SidebarEditPanel } from "./menuEdit/SidebarEditPanel";
import { DASHBOARD_SECTION_LABEL_KEY, isRetiredSectionId } from "../utils/dashboardSection";
import { isNavItemActive } from "../utils/navActive";
import { backdropDismiss } from "../hooks/useOutsideDismiss";
import { foldQuery, foldSearch } from "../utils/searchText";
import {
  SHELL_WIDGET_CATALOG,
  getShellDragPayload,
  isShellWidgetId,
  setShellDragPayload,
} from "../utils/shellWidgets";
import { useShellWidgets } from "./shell/ShellWidgetsContext";
import { ShellWidgetItem } from "./shell/ShellWidgetItem";

/**
 * `dashboard` used to BE the task panel — the tasks section was split out of it
 * and the id now belongs to the widget dashboard. A navigation layout saved
 * before the split lists only "dashboard", which would leave its owner with no
 * way back to their tasks, so the new item is slotted in right behind it.
 */
const withTasksSection = (layout: string[]): string[] => {
  let next = layout;
  if (!next.includes("tasks")) {
    const at = next.indexOf("dashboard");
    if (at !== -1) {
      next = [...next];
      next.splice(at + 1, 0, "tasks");
    }
  }
  // Time tracking arrived after many layouts were saved: slot it in behind Tasks. Admins hide it
  // for everyone in Settings -> Visible modules, which is what `disabledModules` is for.
  if (!next.includes("time-tracking")) {
    next = [...next];
    const at = next.indexOf("tasks");
    next.splice(at === -1 ? next.length : at + 1, 0, "time-tracking");
  }
  // WhatsApp arrived later still: behind Time tracking. Roles without the `whatsapp` permission never see it
  // (canOpenRoute), and admins can hide it for everyone in Settings -> Visible modules.
  if (!next.includes("whatsapp")) {
    next = [...next];
    const at = next.indexOf("time-tracking");
    next.splice(at === -1 ? next.length : at + 1, 0, "whatsapp");
  }
  // Unified Communications (`email`) arrived as a top-level channel hub: slot it in behind WhatsApp.
  if (!next.includes("email")) {
    next = [...next];
    const at = next.indexOf("whatsapp");
    next.splice(at === -1 ? next.length : at + 1, 0, "email");
  }
  // Newsletter: behind Mail. Only roles granted the `newsletter` permission see it (canOpenRoute), and admins
  // can hide it for everyone in Settings -> Visible modules.
  if (!next.includes("newsletter")) {
    next = [...next];
    const at = next.indexOf("email");
    next.splice(at === -1 ? next.length : at + 1, 0, "newsletter");
  }
  // My employment used to be its own nav item; it now lives as a tab of People (`employees`).
  if (next.includes("my-employment")) {
    next = next.filter((id) => id !== "my-employment");
    if (!next.includes("employees")) {
      const at = next.indexOf("tasks");
      next.splice(at === -1 ? next.length : at + 1, 0, "employees");
    }
  }
  // Agency & Workforce Leasing is opt-in (disabledModules includes "agency" by default);
  // slot it behind Employees so enabling the module shows it without resetting layouts.
  if (!next.includes("agency")) {
    next = [...next];
    const at = next.indexOf("employees");
    next.splice(at === -1 ? next.length : at + 1, 0, "agency");
  }
  // Meeting rooms ("Zasadačky") arrived after the layouts were saved: behind Meetings.
  if (!next.includes("rooms")) {
    next = [...next];
    const at = next.indexOf("meetings");
    next.splice(at === -1 ? next.length : at + 1, 0, "rooms");
  }
  // External Devices: behind Automation (near Files & Updates).
  if (!next.includes("devices")) {
    next = [...next];
    const at = next.indexOf("automation");
    next.splice(at === -1 ? next.length : at + 1, 0, "devices");
  }
  return next;
};

type LucideIconModule = Record<string, React.ComponentType<{ className?: string }>>;

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  showSettings?: boolean;
  onLogout?: () => void;
  systemLanguage: Language;
  showRagAi?: boolean;
  currentUser: UserProfile | null;
  roles: RolePermission[];
  canEditNav: boolean;
  /** Route gate from the permission resolver — the sidebar never reads roles itself. */
  canOpenRoute: (routeId: string) => boolean;
  onSaveUserLayout: (layout: string[], hidden?: string[], groups?: SidebarGroup[]) => void;
  unifiedEntries?: UnifiedEntryRegistry[];
  customDashboards?: CustomDashboard[];
  onSaveCustomDashboards?: (dashboards: CustomDashboard[]) => void;
  defaultPage?: string;
  onSaveDefaultPage?: (pageId: string) => void;
  disabledModules?: string[];
  /** Unread counts by module id (WhatsApp: chats with something unread). */
  badges?: Record<string, number>;
}

export const getSidebarItemColors = (item: any, isActive: boolean) => {
  const color = item.customColor || item.color || "#64748b";
  if (isActive) {
    return {
      className: "text-white font-bold shadow-2xs border",
      style: { backgroundColor: color, borderColor: color },
      iconColor: "#ffffff",
    };
  }
  return {
    className: "bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100",
    style: {},
    iconColor: color,
  };
};

interface SidebarDockButtonProps {
  entry: {
    type: "item";
    item: any;
    group: SidebarGroup;
    indexInGroup: number;
    totalInGroup: number;
  };
  isActive: boolean;
  isExpanded: boolean;
  isDockMode: boolean;
  /** A count on the icon (0 or absent = none). */
  badge?: number;
  mouseY: MotionValue<number>;
  widthClasses: {
    collapsed: string;
    expanded: string;
    itemPad: string;
    itemHeight: string;
    iconSize: string;
    textSize: string;
    spacing: string;
    headerHeight: string;
  };
  dragOverIndex: number | null;
  onItemClick: (itemId: string) => void;
  onHoverStart: (itemId: string) => void;
  onDrop: (e: React.DragEvent, groupId: string, indexInGroup: number) => void;
  onDragOver: (e: React.DragEvent, indexInGroup: number) => void;
}

const getSidebarButtonClass = (
  widthClasses: SidebarDockButtonProps["widthClasses"],
  dragOverIndex: number | null,
  indexInGroup: number,
  isActive: boolean,
) =>
  cn(
    "w-full flex items-center gap-2 rounded-md transition-colors duration-150 group text-left relative select-none",
    "cursor-pointer",
    widthClasses.itemPad,
    // Fixed height: a badge or label taller than the icon must not resize the row when the
    // sidebar expands on hover (the buttons below would jump away from the cursor).
    widthClasses.itemHeight,
    "shrink-0",
    dragOverIndex === indexInGroup && "ring-2 ring-indigo-400 bg-indigo-50/50",
    isActive
      ? "bg-gray-100 text-gray-900 font-semibold ring-1 ring-gray-200"
      : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
  );

const renderSidebarButtonContent = (
  item: any,
  isActive: boolean,
  isExpanded: boolean,
  badge: number | undefined,
  widthClasses: SidebarDockButtonProps["widthClasses"],
) => {
  const Icon = item.icon;
  const badgeStyle =
    item.id !== "whatsapp" && (item.color || item.customColor)
      ? { backgroundColor: item.color || item.customColor }
      : undefined;
  const badgeText = badge ? (badge > 99 ? "99+" : badge) : null;

  return (
    <>
      <span className="relative shrink-0 inline-flex">
        <Icon
          className={cn(
            widthClasses.iconSize,
            "shrink-0 transition-transform duration-200",
          )}
          style={{ color: item.color || item.customColor }}
        />
        {badgeText && !isExpanded ? (
          <span
            aria-label={String(badge)}
            style={badgeStyle}
            className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-emerald-600 text-white text-micro font-bold leading-4 text-center shadow-sm tabular-nums"
          >
            {badgeText}
          </span>
        ) : null}
      </span>
      {isExpanded && (
        <span
          className={cn(
            "font-heading font-medium truncate min-w-0 flex-1 normal-case",
            widthClasses.textSize,
            isActive ? "text-slate-900 font-semibold" : "text-slate-600"
          )}
        >
          {item.label}
        </span>
      )}
      {badgeText && isExpanded ? (
        <span
          aria-label={String(badge)}
          style={badgeStyle}
          className="ml-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-emerald-600 text-white text-micro font-bold leading-5 text-center shadow-2xs tabular-nums"
        >
          {badgeText}
        </span>
      ) : null}
    </>
  );
};

const SidebarPlainNavButton: React.FC<SidebarDockButtonProps> = React.memo(({
  entry,
  isActive,
  isExpanded,
  badge,
  widthClasses,
  dragOverIndex,
  onItemClick,
  onDrop,
  onDragOver,
}) => {
  const item = entry.item;
  return (
    <button
      type="button"
      onClick={() => onItemClick(item.id)}
      data-dock-id={item.id}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        onDragOver(e, entry.indexInGroup);
      }}
      onDrop={(e) => {
        e.stopPropagation();
        onDrop(e, entry.group.id, entry.indexInGroup);
      }}
      className={getSidebarButtonClass(widthClasses, dragOverIndex, entry.indexInGroup, isActive)}
      title={item.label}
      aria-current={isActive ? "page" : undefined}
      data-nav-id={item.id}
    >
      {renderSidebarButtonContent(item, isActive, isExpanded, badge, widthClasses)}
    </button>
  );
});

const SidebarMagnifiedDockButton: React.FC<SidebarDockButtonProps> = React.memo(({
  entry,
  isActive,
  isExpanded,
  badge,
  mouseY,
  widthClasses,
  dragOverIndex,
  onItemClick,
  onHoverStart,
  onDrop,
  onDragOver,
}) => {
  const item = entry.item;
  const btnRef = useRef<any>(null);
  // Magic UI Framer Motion distance & physics spring animation
  const distanceCalc = useTransform(mouseY, (val: number) => {
    if (val === Infinity) return Infinity;
    const bounds = btnRef.current?.getBoundingClientRect();
    if (!bounds) return Infinity;
    return val - (bounds.y + bounds.height / 2);
  });

  const scaleTransform = useTransform(
    distanceCalc,
    [-140, 0, 140],
    [1.0, 1.85, 1.0]
  );

  const springScale = useSpring(scaleTransform, {
    mass: 0.1,
    stiffness: 150,
    damping: 12,
  });

  // Lateral projection (moves slightly out into canvas when magnified)
  const xTransform = useTransform(springScale, (s) => (s > 1.02 ? (s - 1) * 8 : 0));
  const zIndexTransform = useTransform(springScale, (s) => (s > 1.02 ? Math.round(s * 100) : 1));

  // Dynamic push-away displacement: moves items above cursor upward (-y) and items below downward (+y)
  const yDisplacement = useTransform(
    distanceCalc,
    [-140, -70, 0, 70, 140],
    [0, 16, 0, -16, 0]
  );

  const springY = useSpring(yDisplacement, {
    mass: 0.1,
    stiffness: 150,
    damping: 12,
  });

  const commonStyle = {
    scale: springScale,
    x: xTransform,
    y: springY,
    zIndex: zIndexTransform,
    transformOrigin: "center left" as const,
  };

  return (
    <motion.button
      type="button"
      ref={btnRef}
      onClick={() => onItemClick(item.id)}
      data-dock-id={item.id}
      onMouseEnter={() => onHoverStart(item.id)}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        onDragOver(e, entry.indexInGroup);
      }}
      onDrop={(e) => {
        e.stopPropagation();
        onDrop(e, entry.group.id, entry.indexInGroup);
      }}
      style={commonStyle}
      className={getSidebarButtonClass(widthClasses, dragOverIndex, entry.indexInGroup, isActive)}
      aria-current={isActive ? "page" : undefined}
      data-nav-id={item.id}
    >
      {renderSidebarButtonContent(item, isActive, isExpanded, badge, widthClasses)}
    </motion.button>
  );
});

const SidebarDockButton: React.FC<SidebarDockButtonProps> = React.memo((props) => {
  if (!props.isDockMode || props.isExpanded) {
    return <SidebarPlainNavButton {...props} />;
  }
  return <SidebarMagnifiedDockButton {...props} />;
});

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeTab,
  setActiveTab,
  showSettings = true,
  onLogout,
  systemLanguage,
  showRagAi = false,
  currentUser,
  roles,
  canEditNav,
  canOpenRoute,
  onSaveUserLayout,
  unifiedEntries = [],
  customDashboards = [],
  onSaveCustomDashboards,
  defaultPage,
  onSaveDefaultPage,
  disabledModules = [],
  badges
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
  const shell = useShellWidgets();

  // Preferences
  const [sidebarPinned] = useUserPref("sidebarPinned");
  const [sidebarPinnedCollapsed, setSidebarPinnedCollapsed] = useUserPref("sidebarPinnedCollapsed");
  const [sidebarCompactness] = useUserPref("sidebarCompactness");
  const [sidebarUnpinnedStyle] = useUserPref("sidebarUnpinnedStyle");
  const [storedSidebarGroups] = useUserPref("sidebarGroups");
  const [storedDefaultPage, setStoredDefaultPage] = useUserPref("defaultPage");

  const [isCollapsed, setIsCollapsed] = useState(true);
  const [isStartMenuOpen, setIsStartMenuOpen] = useState(false);
  const [startMenuEditMode, setStartMenuEditMode] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupTitle, setEditingGroupTitle] = useState<string>("");
  const sidebarRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);

  // Magic UI Dynamic Dock states
  const dockMouseY = useMotionValue(Infinity);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const dockTipRef = useRef<HTMLDivElement>(null);

  // Drag states
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Mobile Drawer states
  const [startY, setStartY] = useState(0);

  // Custom Dashboard Modal
  const [isDashModalOpen, setIsDashModalOpen] = useState(false);
  const [dashName, setDashName] = useState("");
  const [dashIcon, setDashIcon] = useState("LayoutDashboard");
  const [dashColor, setDashColor] = useState("#4f46e5");
  const [isIconSearchOpen, setIsIconSearchOpen] = useState(false);
  const [iconSearchQuery, setIconSearchQuery] = useState("");
  const [pickerIcons, setPickerIcons] = useState<LucideIconModule | null>(null);

  useEffect(() => {
    if (!isIconSearchOpen || pickerIcons) return;
    let cancelled = false;
    import("../utils/allLucideIcons").then((mod) => {
      if (!cancelled) setPickerIcons(mod.ALL_LUCIDE_ICON_MAP);
    });
    return () => {
      cancelled = true;
    };
  }, [isIconSearchOpen, pickerIcons]);

  const dashColors = [
    "#2563eb",
    "#4f46e5",
    "#059669",
    "#8b5cf6",
    "#b45309",
    "#e11d48",
    "#0891b2",
    "#db2777"
  ];

  // Dynamic Dashboards
  const dynamicDashItems = useMemo(() => {
    return (customDashboards || [])
      .filter((dash) => !dash.archived && !isHomeDashboard(dash.id))
      .map((dash) => {
        const IconComponent = getNavIcon(dash.icon, LayoutDashboard);
        return {
          id: `dash_${dash.id}`,
          label: dash.name,
          icon: IconComponent,
          isCustomDash: true,
          customColor: dash.color
        };
      });
  }, [customDashboards]);

  // Dynamic Unified Entries
  const dynamicUeItems = useMemo(() => {
    return (unifiedEntries || [])
      .filter((ue) => !ue.archived)
      .map((ue) => {
        const IconComponent = getNavIcon(ue.icon, FolderOpen);
        return {
          id: `ue_${ue.id}`,
          label: ue.name,
          icon: IconComponent,
          isCustomUE: true,
          customColor: ue.color
        };
      });
  }, [unifiedEntries]);

  // Default system layout
  const defaultSystemLayout = useMemo(() => {
    return [
      "dashboard",
      "tasks",
      "time-tracking",
      "whatsapp",
      "email",
      "newsletter",
      "overview",
      "projects",
      "tickets",
      "rag_ai",
      "sai",
      "leads",
      "clients",
      "invoices",
      "orders",
      "warehouse",
      "financial",
      "employees",
      "agency",
      "meetings",
      "rooms",
      ...dynamicUeItems.map((item) => item.id),
      ...dynamicDashItems.map((item) => item.id),
      "files",
      "automation",
      "devices",
      "social_media",
      "updates"
    ];
  }, [dynamicUeItems, dynamicDashItems]);

  const userMetadata = useMemo(() => {
    if (!currentUser?.metadata_json) return null;
    try {
      return typeof currentUser.metadata_json === "string"
        ? JSON.parse(currentUser.metadata_json)
        : currentUser.metadata_json;
    } catch (e) {
      return null;
    }
  }, [currentUser]);

  const userRole = useMemo(() => {
    return roles.find((r) => r.name === currentUser?.role);
  }, [roles, currentUser]);

  const resolvedLayout = useMemo(() => {
    if (canEditNav && Array.isArray(userMetadata?.navLayout) && userMetadata.navLayout.length > 0) {
      const stored: string[] = userMetadata.navLayout;
      return withTasksSection(stored);
    }
    if (userRole?.defaultNavLayout && Array.isArray(userRole.defaultNavLayout) && userRole.defaultNavLayout.length > 0) {
      return withTasksSection(userRole.defaultNavLayout);
    }
    return defaultSystemLayout;
  }, [canEditNav, userMetadata, userRole, defaultSystemLayout]);

  const allPossibleItems = useMemo(() => {
    return [
      { id: "dashboard", label: getTranslation(systemLanguage, DASHBOARD_SECTION_LABEL_KEY), icon: LayoutDashboard, color: "var(--color-indigo-600)" },
      { id: "tasks", label: getTranslation(systemLanguage, "sidebar.tasks"), icon: ListTodo, color: "#ff5d00" },
      { id: "time-tracking", label: systemLanguage === "sk" ? "Evidencia času" : systemLanguage === "hu" ? "Időkövetés" : "Time tracking", icon: Timer, color: "#0d9488" },
      { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, color: "#16a34a" },
      { id: "overview", label: getTranslation(systemLanguage, "sidebar.analytics"), icon: BarChart3, color: "var(--color-cyan-600)" },
      { id: "projects", label: systemLanguage === "sk" ? "Projekty" : systemLanguage === "hu" ? "Projektek" : "Projects", icon: Briefcase, color: "var(--color-purple-500)" },
      { id: "tickets", label: getTranslation(systemLanguage, "sidebar.tickets"), icon: LifeBuoy, color: "#6366f1" },
      { id: "rag_ai", label: systemLanguage === "sk" ? "RAG AI Asistent" : systemLanguage === "hu" ? "RAG AI Asszisztens" : "RAG AI Assistant", icon: Brain, color: "var(--color-violet-500)" },
      { id: "sai", label: "SAI", icon: FlockIcon, color: "#8b5cf6" },
      { id: "leads", label: getTranslation(systemLanguage, "sidebar.leads"), icon: TableProperties, color: "var(--color-blue-600)" },
      { id: "clients", label: getTranslation(systemLanguage, "sidebar.clients"), icon: Users, color: "var(--color-emerald-600)" },
      { id: "invoices", label: systemLanguage === "sk" ? "Cenové ponuky" : systemLanguage === "hu" ? "Árajánlatok" : "Price Offers", icon: FileText, color: "var(--color-indigo-500)" },
      { id: "orders", label: systemLanguage === "sk" ? "Objednávky" : systemLanguage === "hu" ? "Rendelések" : "Orders", icon: ShoppingCart, color: "#0284c7" },
      { id: "warehouse", label: getTranslation(systemLanguage, "sidebar.warehouse"), icon: Package, color: "var(--color-blue-900)" },
      { id: "financial", label: getTranslation(systemLanguage, "sidebar.financial"), icon: Coins, color: "var(--color-emerald-500)" },
      { id: "employees", label: getTranslation(systemLanguage, "sidebar.employees"), icon: EmployeeTieIcon, color: "#c29b62" },
      { id: "agency", label: systemLanguage === "sk" ? "Personálna agentúra" : systemLanguage === "hu" ? "Munkaerő-közvetítés" : "Agency", icon: UserCheck, color: "#5c6f28" },
      { id: "meetings", label: getTranslation(systemLanguage, "sidebar.meetings"), icon: PencilLine, color: "var(--color-indigo-600)" },
      { id: "rooms", label: systemLanguage === "sk" ? "Zasadačky" : systemLanguage === "hu" ? "Tárgyalók" : "Meeting rooms", icon: DoorOpen, color: "#d9480f" },
      ...dynamicUeItems,
      ...dynamicDashItems,
      { id: "files", label: getTranslation(systemLanguage, "sidebar.files"), icon: FolderOpen, color: "var(--color-amber-700)" },
      { id: "email", label: systemLanguage === "sk" ? "Komunikácia" : systemLanguage === "hu" ? "Kommunikáció" : "Communications", icon: Mail, color: "var(--color-pink-600)" },
      { id: "newsletter", label: systemLanguage === "hu" ? "Hírlevél" : "Newsletter", icon: Send, color: "#0284c7" },
      { id: "automation", label: systemLanguage === "sk" ? "Automatizácia" : systemLanguage === "hu" ? "Automatizálás" : "Automation", icon: Workflow, color: "var(--color-purple-800)" },
      { id: "social_media", label: systemLanguage === "sk" ? "Sociálne siete" : systemLanguage === "hu" ? "Közösségi média" : "Social Media", icon: Share2, color: "var(--color-rose-500)" },
      { id: "devices", label: systemLanguage === "sk" ? "Externé zariadenia" : systemLanguage === "hu" ? "Külső eszközök" : "External Devices", icon: Cpu, color: "#2ec492" },
      { id: "updates", label: systemLanguage === "sk" ? "Novinky" : systemLanguage === "hu" ? "Újdonságok" : "Updates", icon: Sparkles, color: "var(--color-amber-600)" }
    ].filter((item) => !isRetiredSectionId(item.id)).map(applySectionVisual);
  }, [systemLanguage, dynamicUeItems, dynamicDashItems]);

  const isItemVisibleInSystem = (id: string) => {
    if (isRetiredSectionId(id)) return false;
    if (disabledModules.includes(id)) return false;
    if (!canOpenRoute(id)) return false;
    // RAG AI and Mail used to vanish until their setup was done, which left no
    // hint that the module exists or what it needs. They stay listed; the view
    // itself says what is missing (ModuleSetupRequired in App).
    if (id === "rag_ai") {
      return showRagAi;
    }
    if (id === "social_media") {
      return SOCIAL_MEDIA_ENABLED;
    }
    return true;
  };

  const activeVisibleLayout = useMemo(() => {
    return resolvedLayout.filter(isItemVisibleInSystem);
  }, [resolvedLayout, canOpenRoute, showRagAi, disabledModules]);

  const sidebarWidgetItems = useMemo(
    () =>
      SHELL_WIDGET_CATALOG.filter((w) => shell.isWidgetVisible(w.id)).map((w) => ({
        id: w.id,
        label: w.label(systemLanguage),
        icon: getNavIcon(w.iconName, Cpu),
        color: w.color,
        isShellWidget: true as const,
      })),
    [shell.isWidgetVisible, systemLanguage]
  );

  const allowedSidebarWidgetIds = useMemo(
    () => sidebarWidgetItems.map((w) => w.id),
    [sidebarWidgetItems]
  );

  const allEditItems = useMemo(
    () => [...allPossibleItems, ...sidebarWidgetItems],
    [allPossibleItems, sidebarWidgetItems]
  );

  // Normalized Groups (preserves explicitly placed `widget:*` items without auto-inserting unplaced ones)
  const sidebarGroups = useMemo(() => {
    return normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
  }, [storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds]);

  const saveGroupsAndLayout = (nextGroups: SidebarGroup[], explicitModules?: string[], explicitHidden?: string[]) => {
    const modules = (explicitModules ?? flattenSidebarGroups(nextGroups)).filter((id) => !isShellWidgetId(id));
    onSaveUserLayout(modules, explicitHidden, nextGroups);
  };

  // Dimensions & Density Tokens
  const compactness = sidebarCompactness || "comfortable";
  const isPinned = sidebarPinned === true;
  const isPinnedRail = isPinned && sidebarPinnedCollapsed === true;
  const isDockMode = !isPinned && sidebarUnpinnedStyle === "dock";

  const isEditing = isStartMenuOpen && startMenuEditMode;

  useEffect(() => {
    shell.setIsShellEditOpen(isEditing);
    return () => {
      if (isEditing) shell.setIsShellEditOpen(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing]);

  // When pinned (and not narrowed to a rail) or editing navigation, sidebar stays expanded
  const isExpanded = (isPinned && !isPinnedRail) || (!isPinned && !isCollapsed) || (isStartMenuOpen && startMenuEditMode);

  // The dock label follows the magnified icon on the animation frame, without
  // re-rendering the sidebar on every mouse move and without fading in again
  // each time the pointer crosses onto the next button.
  useLayoutEffect(() => {
    if (!hoveredItemId || !isDockMode || isExpanded) return;
    const place = () => {
      const btn = navRef.current?.querySelector<HTMLElement>(`[data-dock-id="${hoveredItemId}"]`);
      const tip = dockTipRef.current;
      if (!btn || !tip) return;
      const rect = btn.getBoundingClientRect();
      tip.style.top = `${rect.top + rect.height / 2}px`;
      tip.style.left = `${rect.right + 14}px`;
    };
    place();
    let frame = requestAnimationFrame(function loop() {
      place();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [hoveredItemId, isDockMode, isExpanded]);

  const widthClasses = {
    compact: {
      collapsed: "w-16",
      expanded: "w-60",
      itemPad: "px-2.5 py-1.5",
      itemHeight: "h-7",
      iconSize: "h-4 w-4",
      textSize: "text-xs",
      spacing: "space-y-1",
      headerHeight: "h-16"
    },
    comfortable: {
      collapsed: "w-20",
      expanded: "w-72",
      itemPad: "px-3 py-2.5",
      itemHeight: "h-10",
      iconSize: "h-5 w-5",
      textSize: "text-sm",
      spacing: "space-y-2",
      headerHeight: "h-20"
    },
    spacious: {
      collapsed: "w-24",
      expanded: "w-80",
      itemPad: "px-4 py-3.5",
      itemHeight: "h-[3.25rem]",
      iconSize: "h-6 w-6",
      textSize: "text-base",
      spacing: "space-y-3",
      headerHeight: "h-24"
    }
  }[compactness];


  // Click outside to collapse unpinned overlay
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (isPinned) return;
      if (isStartMenuOpen && startMenuEditMode) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("[data-start-menu]") || target.closest("[data-module-picker]") || target.closest("[data-shell-popover]") || target.closest("[data-topbar]"))) return;
      if (isInsideMenuEditLayer(event.target)) return;
      if (!isCollapsed && sidebarRef.current && !sidebarRef.current.contains(event.target as Node)) {
        setIsCollapsed(true);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isCollapsed, isPinned, isStartMenuOpen, startMenuEditMode]);

  // Touch Swipe for Mobile Menu / Start Menu
  const handleTouchStart = (e: React.TouchEvent) => {
    setStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const endY = e.changedTouches[0].clientY;
    // Swipe up on mobile bottom bar opens Start Menu
    if (startY - endY > 30) {
      setStartMenuEditMode(false);
      setIsStartMenuOpen(true);
    }
  };

  // Toggle Pin item to Sidebar (for `widget:*` items, removes from groups without touching navHidden)
  const handleTogglePinItem = (itemId: string) => {
    if (isShellWidgetId(itemId)) {
      const currentGroups = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
      const exists = currentGroups.some((g) => g.items.includes(itemId));
      const nextGroups = exists
        ? currentGroups.map((g) => ({ ...g, items: g.items.filter((id) => id !== itemId) }))
        : currentGroups.map((g, i) => (i === 0 ? { ...g, items: [...g.items, itemId] } : g));
      saveGroupsAndLayout(nextGroups, activeVisibleLayout);
      return;
    }

    const currentActive = resolvedLayout;
    const isAlreadyPinned = currentActive.includes(itemId);
    let newActive: string[];
    let newHidden: string[];

    if (isAlreadyPinned) {
      newActive = currentActive.filter((id: string) => id !== itemId);
      const currentHidden = userMetadata?.navHidden || defaultSystemLayout.filter((id: string) => !newActive.includes(id));
      newHidden = Array.from(new Set([...currentHidden, itemId]));
    } else {
      newActive = [...currentActive, itemId];
      const currentHidden = userMetadata?.navHidden || [];
      newHidden = currentHidden.filter((id: string) => id !== itemId);
    }

    const updatedGroups = normalizeSidebarGroups(storedSidebarGroups, newActive, allowedSidebarWidgetIds);
    saveGroupsAndLayout(updatedGroups, newActive, newHidden);
  };

  // Move item within group
  const handleMoveItemInGroup = (groupId: string, indexInGroup: number, direction: -1 | 1) => {
    const currentGroups = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
    const grp = currentGroups.find((g) => g.id === groupId);
    if (!grp) return;
    const newIndex = indexInGroup + direction;
    if (newIndex < 0 || newIndex >= grp.items.length) return;

    const nextItems = [...grp.items];
    const [moved] = nextItems.splice(indexInGroup, 1);
    nextItems.splice(newIndex, 0, moved);

    const nextGroups = currentGroups.map((g) => (g.id === groupId ? { ...g, items: nextItems } : g));
    saveGroupsAndLayout(nextGroups);
  };

  // Move item directly to another group
  const handleMoveItemToGroup = (itemId: string, targetGroupId: string) => {
    const currentGroups = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
    const nextGroups = currentGroups.map((g) => ({
      ...g,
      items: g.items.filter((id) => id !== itemId)
    }));
    const target = nextGroups.find((g) => g.id === targetGroupId);
    if (target) {
      target.items.push(itemId);
    }
    saveGroupsAndLayout(nextGroups);
  };

  // Add module or widget directly to a group (from "+ Add" button)
  const handleAddItemToGroup = (itemId: string, targetGroupId: string) => {
    const currentGroups = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
    const nextGroups = currentGroups.map((g) => ({
      ...g,
      items: g.items.filter((id) => id !== itemId)
    }));
    const target = nextGroups.find((g) => g.id === targetGroupId);
    if (target) {
      if (!target.items.includes(itemId)) {
        target.items.push(itemId);
      }
    } else if (nextGroups.length > 0) {
      nextGroups[0].items.push(itemId);
    }
    const currentHidden = Array.isArray(userMetadata?.navHidden) ? userMetadata.navHidden : [];
    const newHidden = isShellWidgetId(itemId) ? undefined : currentHidden.filter((id: string) => id !== itemId);
    saveGroupsAndLayout(nextGroups, undefined, newHidden);
  };

  // Move entire group up or down in sidebar
  const handleMoveSidebarGroup = (groupId: string, direction: -1 | 1) => {
    const current = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
    const idx = current.findIndex((g) => g.id === groupId);
    if (idx === -1) return;
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= current.length) return;

    const nextGroups = [...current];
    const [moved] = nextGroups.splice(idx, 1);
    nextGroups.splice(newIdx, 0, moved);

    saveGroupsAndLayout(nextGroups);
  };

  const handleItemDragStart = (e: React.DragEvent, id: string, fromGroupId?: string) => {
    setDraggedItemId(id);
    (window as any).__draggedModuleId = id;
    try {
      e.dataTransfer.setData("application/json", JSON.stringify({ type: "module", id, fromGroup: fromGroupId }));
    } catch (err) {}
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleItemDragEnd = () => {
    setDraggedItemId(null);
    (window as any).__draggedModuleId = null;
    setDragOverIndex(null);
  };

  /**
   * Put `itemId` into a group at an index (pinning it if it was not pinned).
   * Shared by the desktop drop handler and the mobile editor's touch drag.
   */
  const handleInsertItem = (itemId: string, targetGroupId?: string, targetIndex?: number) => {
    const isWidget = isShellWidgetId(itemId);
    if (isWidget ? !shell.isWidgetVisible(itemId) : !isItemVisibleInSystem(itemId)) return;
    const currentGroups = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout, allowedSidebarWidgetIds);
    const grpId = targetGroupId || currentGroups[0]?.id || "group_main";

    const nextGroups = currentGroups.map((g) => ({
      ...g,
      items: g.items.filter((id) => id !== itemId)
    }));

    const targetGrp = nextGroups.find((g) => g.id === grpId);
    if (targetGrp) {
      let insertAt = targetIndex !== undefined && targetIndex >= 0 ? targetIndex : targetGrp.items.length;
      if (insertAt > targetGrp.items.length) insertAt = targetGrp.items.length;
      targetGrp.items.splice(insertAt, 0, itemId);
    } else if (nextGroups.length > 0) {
      nextGroups[0].items.push(itemId);
    }

    const currentHidden = Array.isArray(userMetadata?.navHidden) ? userMetadata.navHidden : [];
    const newHidden = isWidget ? undefined : currentHidden.filter((id: string) => id !== itemId);
    saveGroupsAndLayout(nextGroups, undefined, newHidden);
  };

  // Drag & Drop onto sidebar
  const handleDropOnSidebar = (
    e: React.DragEvent,
    targetGroupId?: string,
    targetIndex?: number,
    explicitSource?: "topbar" | "sidebar" | "gallery"
  ) => {
    e.preventDefault();
    const payload = getShellDragPayload();
    let droppedId = payload?.id || draggedItemId || (window as any).__draggedModuleId;
    const source = explicitSource ?? payload?.source;

    if (!droppedId) {
      try {
        const json = e.dataTransfer.getData("application/json");
        if (json) {
          const parsed = JSON.parse(json);
          if (parsed.id) droppedId = parsed.id;
        }
      } catch (err) {}
    }
    if (!droppedId) {
      droppedId = e.dataTransfer.getData("text/plain");
    }

    const valid = droppedId
      ? isShellWidgetId(droppedId)
        ? shell.isWidgetVisible(droppedId)
        : isItemVisibleInSystem(droppedId)
      : false;

    if (!droppedId || !valid) {
      setDraggedItemId(null);
      setShellDragPayload(null);
      setDragOverIndex(null);
      return;
    }

    handleInsertItem(droppedId, targetGroupId, targetIndex);
    if (source === "topbar") {
      shell.removeFromTopBar(droppedId);
    }

    setDraggedItemId(null);
    setShellDragPayload(null);
    setDragOverIndex(null);
  };

  // Register live nav items & sidebar mutation bridge with ShellWidgetsContext
  const sidebarBridgeRef = useRef({
    pinToSidebar: (id: string, groupId?: string, index?: number) => handleInsertItem(id, groupId, index),
    removeFromSidebar: (id: string) => handleTogglePinItem(id),
    openEditFromShell: () => {
      setIsCollapsed(false);
      setStartMenuEditMode(true);
      setIsStartMenuOpen(true);
    },
  });
  sidebarBridgeRef.current = {
    pinToSidebar: (id: string, groupId?: string, index?: number) => handleInsertItem(id, groupId, index),
    removeFromSidebar: (id: string) => handleTogglePinItem(id),
    openEditFromShell: () => {
      setIsCollapsed(false);
      setStartMenuEditMode(true);
      setIsStartMenuOpen(true);
    },
  };

  useEffect(() => {
    shell.registerSidebarBridge({
      allNavItems: allPossibleItems as any[],
      sidebarItemIds: sidebarGroups.flatMap((g) => g.items),
      pinToSidebar: (id, groupId, index) => sidebarBridgeRef.current.pinToSidebar(id, groupId, index),
      removeFromSidebar: (id) => sidebarBridgeRef.current.removeFromSidebar(id),
      openEditFromShell: () => sidebarBridgeRef.current.openEditFromShell(),
    });
  }, [shell.registerSidebarBridge, allPossibleItems, sidebarGroups]);

  const handleStartClick = () => {
    if (isStartMenuOpen) {
      setIsStartMenuOpen(false);
      setStartMenuEditMode(false);
      if (!isPinned) setIsCollapsed(true);
    } else {
      setStartMenuEditMode(false);
      setIsStartMenuOpen(true);
    }
  };

  const handleCreateDashboard = () => {
    if (!dashName.trim()) {
      alert(t("Name is required", "Názov je povinný", "A név megadása kötelező"));
      return;
    }
    const safeId =
      dashName.toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^[^a-z]+/, "") ||
      "dash_" + Date.now();
    if ((customDashboards || []).some((d) => d.id === safeId)) {
      alert(
        t(
          "A dashboard with this name/id already exists.",
          "Nástenka s týmto názvom/ID už existuje.",
          "Ilyen nevű/azonosítójú irányítópult már létezik."
        )
      );
      return;
    }

    const newDash: CustomDashboard = {
      id: safeId,
      name: dashName.trim(),
      icon: dashIcon,
      color: dashColor,
      prompts: [],
      layout: { widgets: [] },
      activeModel: AI_MODEL_TERRA,
      archived: false
    };

    const nextDashboards = [...(customDashboards || []), newDash];
    if (onSaveCustomDashboards) {
      onSaveCustomDashboards(nextDashboards);
    }

    const itemNavId = `dash_${safeId}`;
    const storedLayout: unknown = userMetadata?.navLayout;
    if (
      canEditNav &&
      Array.isArray(storedLayout) &&
      storedLayout.length > 0 &&
      !storedLayout.includes(itemNavId)
    ) {
      onSaveUserLayout([...storedLayout, itemNavId]);
    }

    setDashName("");
    setIsDashModalOpen(false);
    setIsStartMenuOpen(false);
    setActiveTab(itemNavId);
  };

  const handleAddNewSidebarGroup = (customTitle?: string) => {
    const current = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout);
    const newId = `group_${Date.now()}`;
    const nextNum = current.length + 1;
    const title = customTitle || `${t("Group", "Skupina", "Csoport")} ${nextNum}`;
    const newGroup: SidebarGroup = {
      id: newId,
      title,
      items: []
    };
    const nextGroups = [...current, newGroup];
    setEditingGroupId(newId);
    setEditingGroupTitle(title);
    onSaveUserLayout(activeVisibleLayout, undefined, nextGroups);
  };

  const handleRenameSidebarGroup = (groupId: string, newTitle: string) => {
    if (!newTitle.trim()) {
      setEditingGroupId(null);
      return;
    }
    const current = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout);
    const nextGroups = current.map((g) =>
      g.id === groupId ? { ...g, title: newTitle.trim() } : g
    );
    setEditingGroupId(null);
    setEditingGroupTitle("");
    onSaveUserLayout(activeVisibleLayout, undefined, nextGroups);
  };

  const handleDeleteSidebarGroup = (groupId: string) => {
    const current = normalizeSidebarGroups(storedSidebarGroups, activeVisibleLayout);
    if (current.length <= 1) return;
    const toDelete = current.find((g) => g.id === groupId);
    if (!toDelete) return;
    // Built without touching `current`, which is also the snapshot Undo writes back.
    const remaining = current
      .filter((g) => g.id !== groupId)
      .map((g, index) =>
        index === 0 && toDelete.items.length > 0
          ? { ...g, items: Array.from(new Set([...g.items, ...toDelete.items])) }
          : g
      );
    const write = (groups: typeof current) => {
      onSaveUserLayout(flattenSidebarGroups(groups), undefined, groups);
    };
    runUndoable({
      message: menuEditStrings(systemLanguage).groupDeleted,
      undoLabel: menuEditStrings(systemLanguage).undo,
      apply: () => write(remaining),
      revert: () => write(current),
    });
  };

  // Flattened active items with group boundaries for direct nav button rendering
  const flattenedNavItems = useMemo(() => {
    const list: Array<
      | { type: "item"; item: any; group: SidebarGroup; indexInGroup: number; totalInGroup: number }
      | { type: "header"; title: string; groupId: string; groupIndex: number }
      | { type: "divider"; groupId: string; hidden?: boolean }
    > = [];

    sidebarGroups.forEach((group, gIdx) => {
      const groupItemObjs = group.items
        .map((id) => allEditItems.find((i) => i.id === id))
        .filter(Boolean) as any[];

      if (groupItemObjs.length === 0) return;

      // One separator row per group in BOTH states, with the same fixed height, so the
      // buttons below never move when the sidebar expands on hover.
      if (!isExpanded && (gIdx > 0 || group.title)) {
        list.push({ type: "divider", groupId: group.id, hidden: gIdx === 0 });
      }

      if (isExpanded && (gIdx > 0 || group.title)) {
        list.push({ type: "header", title: group.title || "", groupId: group.id, groupIndex: gIdx });
      }

      groupItemObjs.forEach((item, iIdx) => {
        list.push({ type: "item", item, group, indexInGroup: iIdx, totalInGroup: groupItemObjs.length });
      });
    });

    return list;
  }, [sidebarGroups, allEditItems, isExpanded]);

  return (
    <>
      {/* DESKTOP VIEWPORT SPACER:
          - box-content px-2 reserves 8px outer left margin + card width + 8px right gap. */}
      <div
        className={cn(
          "view-size-fixed relative box-content px-2 h-screen shrink-0 select-none hidden lg:block transition-all duration-300",
          isPinned && !isPinnedRail ? widthClasses.expanded : widthClasses.collapsed
        )}
      />

      {/* DESKTOP SIDEBAR */}
      <aside
        ref={sidebarRef}
        data-sidebar="true"
        onMouseEnter={() => {
          // While the Start menu is open the dock must not hover-expand over it (it
          // would animate through a too-narrow width and show clipped labels).
          if (!isPinned && sidebarUnpinnedStyle === "overlay" && !isStartMenuOpen) {
            setIsCollapsed(false);
          }
        }}
        onMouseMove={(e) => {
          if (isDockMode && !isExpanded) {
            dockMouseY.set(e.clientY);
          }
        }}
        onMouseLeave={() => {
          if (!isPinned && !(isStartMenuOpen && startMenuEditMode)) {
            setIsCollapsed(true);
          }
          if (isDockMode && !isExpanded) {
            dockMouseY.set(Infinity);
            setHoveredItemId(null);
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        className={cn(
          "view-size-fixed fixed left-2 top-2 bottom-2 bg-white flex flex-col transition-all duration-300 select-none shrink-0 hidden lg:flex",
          "rounded-2xl border border-gray-200/90",
          isStartMenuOpen ? "z-[100001]" : "z-[1000]",
          isDockMode && !isExpanded ? "overflow-visible" : "overflow-hidden",
          isEditing ? "w-66" : isExpanded ? widthClasses.expanded : widthClasses.collapsed,
          isEditing
            ? "shadow-[0_14px_40px_rgb(15_23_42/0.16)] dark:shadow-[0_14px_40px_rgb(0_0_0/0.55)] ring-1 ring-indigo-500/15"
            : isPinned || isCollapsed
              ? "shadow-[0_8px_30px_rgb(15_23_42/0.10)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.45)]"
              : "shadow-[0_18px_48px_rgb(15_23_42/0.18)] dark:shadow-[0_18px_48px_rgb(0_0_0/0.6)] border-gray-200"
        )}
      >
        {isEditing ? (
          <SidebarEditPanel
            language={systemLanguage}
            groups={sidebarGroups}
            allItems={allEditItems as any[]}
            availableModules={allPossibleItems
              .filter((i) => isItemVisibleInSystem(i.id))
              .map((i) => ({
                id: i.id,
                label: i.label,
                icon: i.icon,
                color: (i as any).color || (i as any).customColor,
                kind: (i as any).isCustomDash ? ("dashboard" as const) : (i as any).isCustomUE ? ("table" as const) : undefined
              }))}
            onStartClick={handleStartClick}
            renamingId={editingGroupId}
            renameValue={editingGroupTitle}
            onRenameValue={setEditingGroupTitle}
            onStartRename={(id, title) => {
              setEditingGroupId(id);
              setEditingGroupTitle(title);
            }}
            onCancelRename={() => setEditingGroupId(null)}
            onSaveRename={handleRenameSidebarGroup}
            onMoveGroup={handleMoveSidebarGroup}
            onDeleteGroup={handleDeleteSidebarGroup}
            onAddGroup={() => handleAddNewSidebarGroup()}
            onMoveItem={handleMoveItemInGroup}
            onMoveItemToGroup={handleMoveItemToGroup}
            onUnpin={handleTogglePinItem}
            onMoveToTopBar={(id) => {
              shell.pinToTopBar(id);
              handleTogglePinItem(id);
            }}
            onAddItem={handleAddItemToGroup}
            onSetDefault={(id) => {
              onSaveDefaultPage?.(id);
              setStoredDefaultPage(id);
            }}
            onCreateDashboard={() => setIsDashModalOpen(true)}
            onItemDragStart={handleItemDragStart}
            onItemDragEnd={handleItemDragEnd}
            onDrop={handleDropOnSidebar}
          />
        ) : (
        <>
        {/* Brand Header / Start Menu Launcher */}
        <div
          className={cn(
            "flex items-center relative select-none transition-all duration-300 rounded-t-2xl",
            widthClasses.headerHeight,
            !isExpanded ? "justify-center px-0" : "px-3"
          )}
        >
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              handleStartClick();
            }}
            className={cn(
              "flex items-center gap-3 p-2 rounded-2xl bg-slate-50 border border-slate-200/90 shadow-xs hover:border-slate-300 hover:bg-slate-100 active:scale-[0.98] transition-all cursor-pointer group mx-auto focus:outline-none focus:ring-2 focus:ring-indigo-500/30",
              !isExpanded ? "justify-center flex-col gap-1.5 w-[82%]" : "text-left w-[90%]"
            )}
            title={t("Start Menu (All Modules)", "Štart menu (Všetky moduly)", "Start menü (Összes modul)")}
          >
            {/* 3 Dots with START label */}
            <div
              className={cn(
                "flex items-center justify-center",
                !isExpanded ? "flex-col gap-1" : "gap-1 flex-col shrink-0"
              )}
            >
              <div className="flex items-center justify-center gap-1">
                <span className="h-2 w-2 rounded-full bg-orange-500 transition-transform" />
                <span className="h-2 w-2 rounded-full bg-emerald-500 transition-transform" />
                <span className="h-2 w-2 rounded-full bg-indigo-500 transition-transform" />
              </div>
              <span className="text-[7.5px] font-semibold text-slate-600 group-hover:text-slate-800 transition-colors leading-none">
                Start
              </span>
            </div>

            {isExpanded && (
              <div className="flex flex-col animate-in fade-in duration-300 min-w-0 flex-1">
                <span className="font-heading font-bold text-sm leading-snug text-slate-800 truncate group-hover:text-slate-950 transition-colors">
                  {PRODUCT_NAME}
                </span>
                <span className="text-[10px] text-slate-500 font-medium mt-0.5 truncate">
                  {getTranslation(systemLanguage, "sidebar.command_center")}
                </span>
              </div>
            )}
          </button>
        </div>

        {/* Nav List with Direct Button Children for e2e test compatibility */}
        <nav
          ref={navRef}
          onMouseMove={(e) => {
            if (isDockMode && !isExpanded) {
              dockMouseY.set(e.clientY);
            }
          }}
          onMouseLeave={() => {
            if (isDockMode && !isExpanded) {
              dockMouseY.set(Infinity);
              setHoveredItemId(null);
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => handleDropOnSidebar(e)}
          className={cn(
            "flex-1 flex flex-col min-h-0 px-3 py-3",
            // Dock: the nav must scroll, but a scroll container clips both axes, so it is
            // widened past the sidebar edge (-mr/pr) to leave room for magnified icons.
            // The extra strip is click-through; only the items themselves take pointer events.
            isDockMode && !isExpanded
              ? "overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mr-16 pr-[calc(0.75rem+4rem)] pointer-events-none [&>*]:pointer-events-auto"
              : "overflow-y-auto scrollbar-thin",
            widthClasses.spacing
          )}
        >
          {flattenedNavItems.map((entry, idx) => {
            if (entry.type === "divider") {
              return (
                <div
                  key={`div_${entry.groupId}_${idx}`}
                  className="h-5 shrink-0 flex items-center justify-center"
                >
                  {!entry.hidden && <div className="w-8 h-px bg-slate-200/80" />}
                </div>
              );
            }

            if (entry.type === "header") {
              return (
                <div key={`hdr_${entry.groupId}_${idx}`} className="h-5 shrink-0 px-3 pb-0.5 flex items-end select-none">
                  <span className="text-[10px] font-semibold text-slate-500 truncate block">{entry.title}</span>
                </div>
              );
            }


            const item = entry.item;
            if (isShellWidgetId(item.id)) {
              return (
                <div
                  key={item.id}
                  className="w-full shrink-0"
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    setDragOverIndex(entry.indexInGroup);
                  }}
                  onDrop={(e) => {
                    e.stopPropagation();
                    handleDropOnSidebar(e, entry.group.id, entry.indexInGroup);
                  }}
                >
                  <ShellWidgetItem
                    id={item.id}
                    surface={isExpanded ? "sidebar-expanded" : "sidebar-collapsed"}
                    sidebarHeightClass={widthClasses.itemHeight}
                    dockId={item.id}
                  />
                </div>
              );
            }
            const isActive =
              isNavItemActive(item.id, activeTab);

            return (
              <SidebarDockButton
                key={item.id}
                entry={entry}
                isActive={isActive}
                isExpanded={isExpanded}
                isDockMode={isDockMode}
                badge={badges?.[item.id]}
                mouseY={dockMouseY}
                widthClasses={widthClasses}
                dragOverIndex={dragOverIndex}
                onItemClick={(id) => {
                  setActiveTab(id);
                  if (!isPinned) setIsCollapsed(true);
                }}
                onHoverStart={(id) => {
                  setHoveredItemId(id);
                }}
                onDragOver={(e, indexInGrp) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  setDragOverIndex(indexInGrp);
                }}
                onDrop={(e, grpId, indexInGrp) => {
                  e.stopPropagation();
                  handleDropOnSidebar(e, grpId, indexInGrp);
                }}
              />
            );
          })}

          {/* Dynamic Dock Floating Tooltip */}
          {hoveredItemId && isDockMode && !isExpanded && (
            <div
              ref={dockTipRef}
              className="fixed z-[3000] px-3.5 py-2 rounded-xl bg-slate-900/95 text-white text-xs font-semibold shadow-2xl border border-white/10 pointer-events-none -translate-y-1/2 flex items-center gap-2 whitespace-nowrap"
            >
              {(() => {
                const item = allPossibleItems.find((i) => i.id === hoveredItemId);
                if (!item) return null;
                return (
                  <>
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: (item as any).color || (item as any).customColor || "#6366f1" }}
                    />
                    <span>{item.label}</span>
                  </>
                );
              })()}
            </div>
          )}

        </nav>

          {/* Bottom Actions Footer (sibling of the scrolling nav, so it is always visible) */}
          <div className="p-3 flex flex-col gap-1 shrink-0 border-t border-gray-200 bg-gray-50/80 relative z-10 rounded-b-2xl">
            {/* Collapse/Expand Toggle Caret Button (in place of Pin) */}
            <button
              type="button"
              onClick={() => {
                // Pinned: only narrow/widen the column, the pin mode stays as the user set it.
                if (isPinned) setSidebarPinnedCollapsed(!isPinnedRail);
                else setIsCollapsed(!isCollapsed);
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-md transition-all duration-150 text-gray-500 hover:text-gray-900 hover:bg-gray-100 text-left cursor-pointer group"
              aria-label={t("Toggle Navigation Sidebar", "Prepnúť navigačný panel", "Navigációs oldalsáv váltása")}
              title={
                !isExpanded
                  ? t("Expand navigation sidebar", "Rozbaliť bočné menu", "Oldalsáv kibontása")
                  : t("Collapse navigation sidebar", "Zbaliť bočné menu", "Oldalsáv összecsukása")
              }
            >
              {!isExpanded ? (
                <ChevronRight className="h-4.5 w-4.5 shrink-0 text-slate-400 transition-transform group-hover:scale-110 group-hover:text-slate-600" />
              ) : (
                <ChevronLeft className="h-4.5 w-4.5 shrink-0 text-slate-400 transition-transform group-hover:scale-110 group-hover:text-slate-600" />
              )}
              {isExpanded && (
                <span className="text-xs font-semibold tracking-wide truncate min-w-0 flex-1">
                  {getTranslation(systemLanguage, "sidebar.collapse")}
                </span>
              )}
            </button>

            {/* Edit Navigation Button -> Opens Start Menu in Edit Mode */}
            {canEditNav && (
              <button
                type="button"
                onClick={() => {
                  setIsCollapsed(false);
                  setStartMenuEditMode(true);
                  setIsStartMenuOpen(true);
                }}
                className="w-full flex items-center gap-3.5 px-3 py-2 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50/50 transition-all duration-200 group text-left cursor-pointer"
                title={t("Edit navigation layout", "Upraviť štruktúru menu", "Navigációs elrendezés szerkesztése")}
              >
                <Pencil className="h-4.5 w-4.5 shrink-0 transition-transform group-hover:scale-110" />
                {isExpanded && (
                  <span className="text-xs font-semibold tracking-wide truncate min-w-0 flex-1">
                    {t("Edit Navigation", "Upraviť menu", "Navigáció szerkesztése")}
                  </span>
                )}
              </button>
            )}

            {/* Settings Button */}
            {showSettings && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("settings");
                  if (!isPinned) setIsCollapsed(true);
                }}
                aria-current={isNavItemActive("settings", activeTab) ? "page" : undefined}
                data-nav-id="settings"
                className={cn(
                  "w-full flex items-center gap-3.5 px-3 py-2 rounded-xl transition-all duration-200 group text-left cursor-pointer",
                  isNavItemActive("settings", activeTab)
                    ? "bg-indigo-600 text-white font-bold shadow-md shadow-indigo-600/20"
                    : "text-slate-400 hover:text-slate-700 hover:bg-slate-100/50"
                )}
              >
                <Settings
                  className={cn(
                    "h-4.5 w-4.5 shrink-0 transition-transform",
                    isNavItemActive("settings", activeTab)
                      ? "text-white"
                      : "text-slate-400 group-hover:rotate-45"
                  )}
                />
                {isExpanded && (
                  <span className="text-xs font-semibold tracking-wide truncate min-w-0 flex-1">
                    {getTranslation(systemLanguage, "sidebar.settings")}
                  </span>
                )}
              </button>
            )}

            {/* Logout Button */}
            <button
              type="button"
              onClick={() => {
                if (onLogout) {
                  onLogout();
                } else {
                  (window as any).showToast(
                    t(
                      "Sign out simulation active. Workspace locked.",
                      "Simulácia odhlásenia je aktívna. Pracovný priestor je uzamknutý.",
                      "Kijelentkezési szimuláció aktív. A munkaterület zárolva."
                    )
                  );
                }
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50/50 transition-all duration-200 text-left group cursor-pointer"
              title={getTranslation(systemLanguage, "sidebar.logout")}
            >
              <LogOut className="h-4.5 w-4.5 shrink-0 text-slate-400 group-hover:text-rose-500 transition-colors" />
              {isExpanded && (
                <span className="text-xs font-semibold tracking-wide truncate min-w-0 flex-1">
                  {getTranslation(systemLanguage, "sidebar.logout")}
                </span>
              )}
            </button>
          </div>
        </>
        )}
      </aside>

      {/* MOBILE BOTTOM DOCK */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="view-size-fixed lg:hidden fixed left-0 right-0 bottom-0 h-16 w-full px-2 sm:px-4 py-2 bg-white/95 backdrop-blur-md z-[20000] border-t border-slate-200/80 shadow-[0_-15px_42px_rgba(0,0,0,0.18)] select-none shrink-0 flex flex-col justify-center"
      >
        <button
          type="button"
          onClick={() => {
            setStartMenuEditMode(false);
            setIsStartMenuOpen(true);
          }}
          className="w-12 h-1 bg-slate-300 hover:bg-slate-400 active:bg-indigo-500 rounded-full mx-auto mb-1.5 outline-none cursor-pointer transition-all shrink-0 active:scale-95"
          aria-label={t("Open Start Menu", "Otvoriť Štart menu", "Start menü megnyitása")}
          title={t("Swipe up or tap to open Start Menu", "Potiahnutím nahor alebo klepnutím otvoríte Štart menu", "Húzza fel vagy kattintson a Start menü megnyitásához")}
        />

        <div className="flex flex-row items-center justify-between gap-1 w-full">
          <div className="flex flex-row items-center gap-1.5 sm:gap-2 flex-1 pr-1 sm:pr-2 overflow-x-auto scrollbar-none">
            {activeVisibleLayout.map((id) => {
              const item = allPossibleItems.find((i) => i.id === id);
              if (!item) return null;
              const Icon = item.icon;
              const isActive =
                isNavItemActive(item.id, activeTab);

              const colorInfo = getSidebarItemColors(item, isActive);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                  }}
                  style={colorInfo.style}
                  aria-current={isActive ? "page" : undefined}
                  data-nav-id={item.id}
                  className={cn(
                    "transition-all duration-300 flex items-center shrink-0 border select-none h-10 w-10 sm:h-11 sm:w-11 rounded-xl justify-center active:scale-95",
                    colorInfo.className
                  )}
                  title={item.label}
                >
                  <Icon
                    className="h-4.5 w-4.5 shrink-0 transition-transform"
                    style={!isActive ? { color: colorInfo.iconColor } : undefined}
                  />
                </button>
              );
            })}
          </div>

          {/* Bottom Actions for Mobile */}
          <div className="flex flex-row items-center gap-1 sm:gap-2 shrink-0">
            {showSettings && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("settings");
                }}
                aria-current={isNavItemActive("settings", activeTab) ? "page" : undefined}
                data-nav-id="settings"
                className={cn(
                  "transition-all duration-300 flex items-center shrink-0 border select-none h-10 w-10 sm:h-11 sm:w-11 rounded-xl justify-center active:scale-95",
                  isNavItemActive("settings", activeTab)
                    ? "bg-indigo-600 border-indigo-700 text-white shadow-md shadow-indigo-600/30"
                    : "bg-slate-50/70 border-slate-200/90 text-slate-500 hover:text-slate-700 hover:bg-slate-100"
                )}
                title={getTranslation(systemLanguage, "sidebar.settings")}
              >
                <Settings className={cn("h-4.5 w-4.5 shrink-0", !isNavItemActive("settings", activeTab) && "text-slate-500")} />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (onLogout) onLogout();
              }}
              className="transition-all duration-300 flex items-center shrink-0 border select-none h-10 w-10 sm:h-11 sm:w-11 rounded-xl justify-center bg-slate-50/70 border-slate-200/90 text-slate-500 hover:text-rose-600 hover:bg-rose-50/50 active:scale-95"
              title={getTranslation(systemLanguage, "sidebar.logout")}
            >
              <LogOut className="h-4.5 w-4.5 shrink-0 text-slate-500 hover:text-rose-500 transition-colors" />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile "Upraviť menu" (below lg): edits the sidebar / bottom bar groups */}
      <MobileMenuEditor
        open={isStartMenuOpen && startMenuEditMode}
        language={systemLanguage}
        groups={sidebarGroups}
        items={allPossibleItems
          .filter((i) => isItemVisibleInSystem(i.id))
          .map((i) => ({
            id: i.id,
            label: i.label,
            icon: i.icon,
            color: (i as any).color || (i as any).customColor,
            kind: (i as any).isCustomDash ? ("dashboard" as const) : (i as any).isCustomUE ? ("table" as const) : undefined
          }))}
        defaultPage={defaultPage || storedDefaultPage || "dashboard"}
        onSetDefaultPage={(id) => {
          onSaveDefaultPage?.(id);
          setStoredDefaultPage(id);
        }}
        onDone={() => {
          setIsStartMenuOpen(false);
          setStartMenuEditMode(false);
        }}
        onMoveItemInGroup={handleMoveItemInGroup}
        onMoveItemToGroup={handleMoveItemToGroup}
        onInsertItem={(itemId, groupId, index) => handleInsertItem(itemId, groupId, index)}
        onUnpinItem={handleTogglePinItem}
        onAddItemToGroup={handleAddItemToGroup}
        onAddGroup={() => handleAddNewSidebarGroup()}
        onRenameGroup={handleRenameSidebarGroup}
        onMoveGroup={handleMoveSidebarGroup}
        onDeleteGroup={handleDeleteSidebarGroup}
        onCreateCustomDashboard={() => setIsDashModalOpen(true)}
      />

      {/* The card that follows the pointer while a module or widget is dragged */}
      <DragGhostLayer
        pinLabel={menuEditStrings(systemLanguage).pin}
        topBarLabel={menuEditStrings(systemLanguage).topBarDropChip}
      />

      {/* Start Menu Modal Launcher */}
      <StartMenu
        isOpen={isStartMenuOpen}
        onClose={() => {
          setIsStartMenuOpen(false);
          setStartMenuEditMode(false);
        }}
        onEditModeChange={setStartMenuEditMode}
        activeTab={activeTab}
        onSelectTab={(tabId) => {
          setActiveTab(tabId);
          if (!isPinned) setIsCollapsed(true);
        }}
        systemLanguage={systemLanguage}
        currentUser={currentUser}
        roles={roles}
        showSettings={showSettings}
        showRagAi={showRagAi}
        canOpenRoute={canOpenRoute}
        customDashboards={customDashboards}
        unifiedEntries={unifiedEntries}
        onOpenCreateDashboard={() => setIsDashModalOpen(true)}
        pinnedSidebarItems={resolvedLayout}
        onTogglePinToSidebar={handleTogglePinItem}
        initialEditing={startMenuEditMode}
        onAddSidebarGroup={() => handleAddNewSidebarGroup()}
        defaultPage={defaultPage}
        onSaveDefaultPage={onSaveDefaultPage}
        disabledModules={disabledModules}
      />

      {/* New Custom Dashboard Modal */}
      {isDashModalOpen && (
        <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-[100000] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-lg shadow-2xl border border-gray-200 w-full max-w-md overflow-hidden flex flex-col p-6 space-y-5 animate-in zoom-in-95 duration-200 text-left">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
                  <Brain className="h-4.5 w-4.5 animate-pulse" />
                </div>
                <span className="text-sm font-semibold text-slate-800">
                  {t("Create New Dashboard", "Vytvoriť nový panel", "Új irányítópult létrehozása")}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsDashModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">
                  {t("Dashboard Name", "Názov panela", "Irányítópult neve")}
                </label>
                <input
                  type="text"
                  value={dashName}
                  onChange={(e) => setDashName(e.target.value)}
                  placeholder={t("Enter dashboard name...", "Zadajte názov panela...", "Adja meg az irányítópult nevét...")}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 text-sm font-semibold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">
                  {t("Select Icon", "Vybrať ikonu", "Ikon kiválasztása")}
                </label>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-center text-slate-700 shrink-0">
                    {(() => {
                      const IconComp = pickerIcons?.[dashIcon] || getNavIcon(dashIcon, LayoutDashboard);
                      return <IconComp className="h-6 w-6" />;
                    })()}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsIconSearchOpen(true)}
                    className="flex-1 px-4 py-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-600 tracking-wide text-center transition-colors cursor-pointer"
                  >
                    {t("Choose from 1000+ icons...", "Vybrať z 1000+ ikon...", "Válasszon több mint 1000 ikon közül...")}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-2">
                  {t("Select Color", "Vybrať farbu", "Szín kiválasztása")}
                </label>
                <div className="grid grid-cols-8 gap-2">
                  {dashColors.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setDashColor(color)}
                      className={cn(
                        "h-6 w-6 rounded-full transition-all cursor-pointer relative flex items-center justify-center scale-95 hover:scale-100",
                        dashColor === color ? "ring-2 ring-indigo-500/30 scale-105" : ""
                      )}
                      style={{ backgroundColor: color }}
                    >
                      {dashColor === color && (
                        <span className="block h-2 w-2 rounded-full bg-white shadow-sm" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-2.5 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setIsDashModalOpen(false)}
                className="flex-1 px-4 py-2 border border-gray-300 rounded-md bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs transition-colors cursor-pointer"
              >
                {t("Cancel", "Zrušiť", "Mégse")}
              </button>
              <button
                type="button"
                onClick={handleCreateDashboard}
                className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-xs font-semibold transition-all shadow-2xs cursor-pointer"
              >
                {t("Create", "Vytvoriť", "Létrehozás")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Icon Search Modal */}
      {isIconSearchOpen && (
        <div className="fixed inset-0 z-[100005] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200" {...backdropDismiss(() => setIsIconSearchOpen(false))}>
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col text-left overflow-hidden m-4 animate-in zoom-in-95 duration-200">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-800">
                  {t("Select Icon", "Výber ikony", "Ikon kiválasztása")}
                </h3>
                <p className="text-[10px] font-bold text-slate-400 mt-0.5">
                  {t("Search from over 1000+ icons", "Prehliadajte a hľadajte z viac ako 1000+ ikon", "Böngésszen és keressen több mint 1000 ikon között")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsIconSearchOpen(false);
                  setIconSearchQuery("");
                }}
                className="p-2 rounded-xl hover:bg-slate-50 text-slate-400 hover:text-slate-600 transition-all cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50/50 border-b border-slate-100">
              <input
                type="text"
                value={iconSearchQuery}
                onChange={(e) => setIconSearchQuery(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold focus:outline-none focus:border-indigo-500"
                placeholder={t("Search icons (e.g. settings, chart, file)...", "Vyhľadajte ikonu (napr. settings, chart, file)...", "Ikonok keresése...")}
                autoFocus
              />
            </div>

            <div className="p-6 overflow-y-auto flex-1 bg-white">
              {(() => {
                if (!pickerIcons) {
                  return (
                    <div className="py-8 text-center text-slate-400">
                      <p className="text-xs font-semibold">{t("Loading icons...", "Načítavam ikony...", "Ikonok betöltése...")}</p>
                    </div>
                  );
                }
                const allNames = Object.keys(pickerIcons).filter((key) =>
                  /^[A-Z][a-zA-Z0-9]*$/.test(key) && key !== "createReactComponent" && key !== "Icon"
                );
                const query = foldQuery(iconSearchQuery);
                const filtered = allNames.filter((name) => foldSearch(name).includes(query));
                const displayed = filtered.slice(0, 100);

                if (displayed.length === 0) {
                  return (
                    <div className="py-8 text-center text-slate-400">
                      <p className="text-xs font-semibold">{t("No icons found", "Nenašli sa žiadne ikony", "Nem található ikon")}</p>
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-3">
                    {displayed.map((name) => {
                      const IconComponent = pickerIcons[name];
                      if (!IconComponent) return null;
                      const isSelected = dashIcon === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => {
                            setDashIcon(name);
                            setIsIconSearchOpen(false);
                            setIconSearchQuery("");
                          }}
                          className={`p-2.5 rounded-xl flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                            isSelected
                              ? "bg-purple-600 border-purple-600 text-white"
                              : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50 hover:scale-[1.03]"
                          }`}
                          title={name}
                        >
                          <IconComponent className="h-5 w-5" />
                          <span className="text-[8px] font-semibold truncate w-full text-center">{name}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </>
  );
});
