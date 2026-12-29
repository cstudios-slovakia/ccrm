import React, { useMemo, useRef } from "react";
import { cn } from "../../utils/cn";
import { isNavItemActive } from "../../utils/navActive";
import type { Language } from "../../utils/translations";
import { useShellWidgets } from "./ShellWidgetsContext";
import { TopBarScrollTrack, type TopBarTrackItem } from "./TopBarScrollTrack";

interface MobileBottomBarProps {
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  onOpenStartMenu: () => void;
  systemLanguage: Language;
  badges?: Record<string, number>;
}

/**
 * Floating frosted-glass bottom navigation pill for phones and narrow foldable
 * cover screens (`< 680px`, hidden from `shell-rail:` up where unfolded
 * foldables and tablets switch to the compacted left floating Sidebar rail).
 *
 * - Icon-only navigation modules (never `widget:*`).
 * - Content-sized (`w-fit max-w-full`) with horizontal scroll + directional
 *   notification edge glow via `TopBarScrollTrack`.
 * - Fixed 3-dot Start menu launcher on the far right (tap or swipe up).
 */
export const MobileBottomBar: React.FC<MobileBottomBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenStartMenu,
  systemLanguage,
  badges = {},
}) => {
  const shell = useShellWidgets();
  const touchStartY = useRef(0);
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const trackItems: TopBarTrackItem[] = useMemo(() => {
    const out: TopBarTrackItem[] = [];
    for (const id of shell.resolvedMobileNavItems) {
      const nav = shell.navItemsById.get(id);
      if (!nav) continue;
      const Icon = nav.icon;
      const isActive = isNavItemActive(nav.id, activeTab);
      const color = nav.customColor || nav.color || "#64748b";
      const badge = badges[nav.id];
      const badgeText = badge && badge > 0 ? (badge > 99 ? "99+" : String(badge)) : null;

      out.push({
        entry: { id: nav.id, display: "icon" },
        notification: shell.getNotificationState(nav.id),
        node: (
          <button
            type="button"
            onClick={() => onSelectTab(nav.id)}
            style={isActive ? { backgroundColor: color, borderColor: color } : undefined}
            aria-current={isActive ? "page" : undefined}
            data-nav-id={nav.id}
            title={nav.label}
            aria-label={nav.label}
            className={cn(
              "relative inline-flex h-9 w-9 xs:h-10 xs:w-10 shrink-0 items-center justify-center rounded-xl border transition-all active:scale-95 cursor-pointer",
              isActive
                ? "text-white font-bold shadow-xs"
                : "border-gray-200/80 bg-white/75 text-gray-600 hover:bg-white/95 dark:border-slate-700/80 dark:bg-slate-800/75"
            )}
          >
            <Icon
              className="h-4.5 w-4.5 shrink-0"
              style={!isActive ? { color } : undefined}
            />
            {badgeText && (
              <span
                style={nav.id !== "whatsapp" ? { backgroundColor: color } : undefined}
                className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-micro font-bold leading-none text-white shadow-xs tabular-nums"
              >
                {badgeText}
              </span>
            )}
          </button>
        ),
      });
    }
    return out;
  }, [shell.resolvedMobileNavItems, shell.navItemsById, shell.getNotificationState, activeTab, badges, onSelectTab]);

  return (
    <div
      className="view-size-fixed shell-rail:hidden fixed inset-x-0 px-2 z-[20000] pointer-events-none flex justify-center mobile-bottom-bar-safe select-none"
      onTouchStart={(e) => {
        touchStartY.current = e.touches[0]?.clientY ?? 0;
      }}
      onTouchEnd={(e) => {
        const endY = e.changedTouches[0]?.clientY ?? 0;
        if (touchStartY.current - endY > 30) onOpenStartMenu();
      }}
    >
      <div
        data-mobile-bottom-bar="true"
        className="pointer-events-auto floating-shell-card rounded-2xl bg-white/60 dark:bg-slate-900/60 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-slate-700/70 ring-1 ring-gray-900/5 dark:ring-white/10 shadow-[0_8px_30px_rgb(15_23_42/0.14)] dark:shadow-[0_10px_36px_rgb(0_0_0/0.5)] px-1.5 py-1.5 flex items-center gap-1.5 w-fit max-w-full"
      >
        {trackItems.length > 0 && (
          <>
            <TopBarScrollTrack items={trackItems} className="min-w-0" />
            <span aria-hidden="true" className="h-5 w-px bg-gray-300/70 dark:bg-slate-700 shrink-0" />
          </>
        )}

        {/* Fixed Start Menu Launcher (always anchored far right, tap or swipe up) */}
        <button
          type="button"
          onClick={onOpenStartMenu}
          aria-label={t("Open Start Menu", "Otvoriť Štart menu", "Start menü megnyitása")}
          title={t(
            "Swipe up or tap to open Start Menu",
            "Potiahnutím nahor alebo klepnutím otvoríte Štart menu",
            "Húzza fel vagy kattintson a Start menü megnyitásához"
          )}
          className="h-9 w-10 xs:h-10 xs:w-11 shrink-0 rounded-xl border border-gray-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-800/80 hover:bg-white active:scale-95 transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer shadow-2xs"
        >
          <span className="flex items-center justify-center gap-0.5">
            <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
          </span>
          <span className="text-micro font-semibold text-slate-600 dark:text-slate-300 leading-none">
            Start
          </span>
        </button>
      </div>
    </div>
  );
};
