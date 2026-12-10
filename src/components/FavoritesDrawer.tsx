import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Heart,
  X,
  Search,
  ChevronRight,
  FolderKanban,
  Building2,
  UserCheck,
  FileBox,
  LayoutGrid,
  List,
} from "lucide-react";
import * as Icons from "lucide-react";
import type { FavoriteEntityType } from "../types";
import {
  useFavorites,
  getFavoriteTypeLabel,
  DEFAULT_ENTITY_COLORS,
} from "../utils/favorites";
import { sortFavorites } from "../utils/favoritesSort";
import { useUserPref } from "../utils/userPrefs";
import { formatDateLocalized, localeCodeFor } from "../utils/localTime";
import { favoriteCreatedAt, type FavoriteSources } from "../utils/favoriteCreatedAt";
import { entityAccentStyle } from "../utils/entityAccent";
import { EntityBadge } from "./tremor/EntityBadge";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";

/** Segmented-control button: one option of a small two-way switch. */
const segmentClass = (active: boolean) =>
  `h-7 px-2 rounded-[5px] text-caption font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
    active ? "bg-gray-900 text-white shadow-2xs" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
  }`;

interface FavoritesDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  systemLanguage?: "en" | "sk" | "hu";
  /** Loaded leads and projects, to show and sort by when each favorite's record was created. */
  sources?: FavoriteSources | null;
}

export const FavoritesDrawer: React.FC<FavoritesDrawerProps> = ({
  isOpen,
  onClose,
  systemLanguage = "en",
  sources,
}) => {
  const { favorites, removeFavorite } = useFavorites();
  const [selectedFilter, setSelectedFilter] = useState<"all" | FavoriteEntityType>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [storedViewMode, setViewMode] = useUserPref("favoritesViewMode");
  const [storedSort, setSort] = useUserPref("favoritesSort");
  const viewMode = storedViewMode === "list" ? "list" : "grid";
  const isListView = viewMode === "list";
  const sort = storedSort === "oldest" ? "oldest" : "newest";

  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Focus search input when drawer opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    } else {
      setSearchQuery("");
      setSelectedFilter("all");
    }
  }, [isOpen]);

  // Filtered favorites
  const filteredFavorites = useMemo(() => {
    const matching = favorites.filter((fav) => {
      if (selectedFilter !== "all" && fav.type !== selectedFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesTitle = fav.title?.toLowerCase().includes(q);
        const matchesSubtitle = fav.subtitle?.toLowerCase().includes(q);
        return matchesTitle || matchesSubtitle;
      }
      return true;
    });
    return sortFavorites(matching, sort, (fav) => favoriteCreatedAt(fav, sources));
  }, [favorites, selectedFilter, searchQuery, sort, sources]);

  /** A UTC stamp (Z or offset) is shown as the local day; a bare date or a local
   *  "YYYY-MM-DD HH:MM" by its calendar day, which new Date() could shift. */
  const formatCreated = (raw: string | undefined) => {
    if (!raw) return "";
    if (/(Z|[+-]\d\d:?\d\d)$/.test(raw.trim())) {
      const ms = Date.parse(raw);
      return Number.isNaN(ms) ? "" : new Date(ms).toLocaleDateString(localeCodeFor(systemLanguage));
    }
    return /^\d{4}-\d{2}-\d{2}/.test(raw) ? formatDateLocalized(raw, systemLanguage) : "";
  };

  // Counts by type
  const counts = useMemo(() => {
    const c: Record<"all" | FavoriteEntityType, number> = {
      all: favorites.length,
      project: 0,
      client: 0,
      lead: 0,
      entry: 0,
    };
    favorites.forEach((f) => {
      if (c[f.type] !== undefined) {
        c[f.type]++;
      }
    });
    return c;
  }, [favorites]);

  const handleCardClick = (url: string) => {
    onClose();
    if (url.startsWith("#")) {
      window.location.hash = url.substring(1);
    } else {
      window.location.href = url;
    }
  };

  const getEntityDefaultIcon = (type: FavoriteEntityType) => {
    switch (type) {
      case "project":
        return FolderKanban;
      case "client":
        return Building2;
      case "lead":
        return UserCheck;
      case "entry":
        return FileBox;
      default:
        return FileBox;
    }
  };

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="favorites-drawer-root"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-50 pointer-events-none"
        >
          {/* Backdrop scrim */}
          <div
            className="fixed inset-0 top-14.25 sm:top-16.25 bg-slate-950/60 backdrop-blur-xs pointer-events-auto"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Top Roll-Down Card / Drawer with rounded corners and margins */}
          <motion.div
            key="favorites-card"
            role="dialog"
            aria-modal="true"
            aria-label={t("Favorites Drawer", "Panel obľúbených položiek", "Kedvencek panel")}
            initial={{ opacity: 0, y: -120, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -120, scale: 0.98 }}
            transition={{
              type: "spring",
              damping: 28,
              stiffness: 300,
              mass: 0.8,
            }}
            className={`fixed top-15.5 sm:top-18 inset-x-3 sm:inset-x-6 lg:left-80 lg:right-8 mx-auto z-50 rounded-lg bg-white border border-gray-200 shadow-2xl flex flex-col overflow-hidden max-h-[calc(100vh-85px)] sm:max-h-[calc(100vh-100px)] pointer-events-auto ${
              // List view: one narrow, full-height column with everything stacked.
              isListView ? "max-w-xl h-[calc(100vh-85px)] sm:h-[calc(100vh-100px)]" : "max-w-(--drawer-xl)"
            }`}
          >
        {/* Top Control Bar */}
        <div
          className={`px-4 sm:px-6 py-3.5 sm:py-4 border-b border-gray-200 flex flex-col justify-between gap-3.5 shrink-0 bg-gray-50/90 ${
            isListView ? "" : "md:flex-row md:items-center"
          }`}
        >
          {/* Title & Count */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="h-9 w-9 rounded-md bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shadow-2xs">
              <Heart className="h-4.5 w-4.5 fill-rose-600" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-title-sm font-heading font-bold text-gray-900 tracking-tight">
                  {t("Favorites", "Moje obľúbené", "Kedvenceim")}
                </h3>
                <span className="px-2 py-0.5 rounded-full text-caption font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                  {favorites.length}
                </span>
              </div>
              <p className="text-caption text-gray-500 font-medium">
                {t(
                  "Quick access to your pinned entities",
                  "Rýchly prístup k pripnutým položkám",
                  "Gyors hozzáférés a rögzített elemekhez"
                )}
              </p>
            </div>
          </div>

          {/* Filter Pills */}
          <div
            className={`flex items-center gap-1.5 select-none ${
              isListView ? "flex-wrap" : "overflow-x-auto pb-1 md:pb-0 scrollbar-none"
            }`}
          >
            <button
              type="button"
              onClick={() => setSelectedFilter("all")}
              className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer shrink-0 border ${
                selectedFilter === "all"
                  ? "bg-gray-900 border-gray-900 text-white shadow-2xs"
                  : "bg-white text-gray-600 hover:bg-gray-50 border-gray-300"
              }`}
            >
              {t("All", "Všetko", "Összes")} ({counts.all})
            </button>
            <button
              type="button"
              onClick={() => setSelectedFilter("project")}
              style={entityAccentStyle("project") as React.CSSProperties}
              className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border ${
                selectedFilter === "project"
                  ? "bg-entity-solid border-transparent text-white shadow-2xs"
                  : "bg-white text-gray-600 hover:bg-entity-subtle hover:text-entity-text border-gray-300"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              {t("Projects", "Projekty", "Projektek")} ({counts.project})
            </button>
            <button
              type="button"
              onClick={() => setSelectedFilter("client")}
              style={entityAccentStyle("client") as React.CSSProperties}
              className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border ${
                selectedFilter === "client"
                  ? "bg-entity-solid border-transparent text-white shadow-2xs"
                  : "bg-white text-gray-600 hover:bg-entity-subtle hover:text-entity-text border-gray-300"
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              {t("Clients", "Klienti", "Ügyfelek")} ({counts.client})
            </button>
            <button
              type="button"
              onClick={() => setSelectedFilter("lead")}
              style={entityAccentStyle("lead") as React.CSSProperties}
              className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border ${
                selectedFilter === "lead"
                  ? "bg-entity-solid border-transparent text-white shadow-2xs"
                  : "bg-white text-gray-600 hover:bg-entity-subtle hover:text-entity-text border-gray-300"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              {t("Leads", "Leady", "Érdeklődők")} ({counts.lead})
            </button>
            <button
              type="button"
              onClick={() => setSelectedFilter("entry")}
              style={entityAccentStyle("unified_entry") as React.CSSProperties}
              className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border ${
                selectedFilter === "entry"
                  ? "bg-entity-solid border-transparent text-white shadow-2xs"
                  : "bg-white text-gray-600 hover:bg-entity-subtle hover:text-entity-text border-gray-300"
              }`}
            >
              <FileBox className="h-3.5 w-3.5" />
              {t("Entities", "Entity", "Entitások")} ({counts.entry})
            </button>
          </div>

          {/* Search & Close */}
          <div className={`flex items-center gap-2 shrink-0 ${isListView ? "w-full" : ""}`}>
            <div className={`relative ${isListView ? "flex-1" : "w-full sm:w-56"}`}>
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery} {...NO_AUTOCORRECT}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("Filter favorites...", "Filtrovať...", "Keresés...")}
                className="w-full pl-8 pr-7 py-1.5 text-ui font-semibold rounded-xl bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="h-8.5 w-8.5 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              title={t("Close", "Zavrieť", "Bezárás")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sort & View toolbar */}
        {favorites.length > 0 && (
          <div className="px-4 sm:px-6 py-2 border-b border-gray-100 flex items-center justify-end gap-2 shrink-0">
            <div
              role="group"
              aria-label={t("Sort", "Zoradenie", "Rendezés")}
              className="flex items-center p-0.5 rounded-md border border-gray-300 bg-white shrink-0"
            >
              <button
                type="button"
                aria-pressed={sort === "newest"}
                onClick={() => setSort("newest")}
                className={segmentClass(sort === "newest")}
              >
                {t("Newest", "Najnovšie", "Legújabb")}
              </button>
              <button
                type="button"
                aria-pressed={sort === "oldest"}
                onClick={() => setSort("oldest")}
                className={segmentClass(sort === "oldest")}
              >
                {t("Oldest", "Najstaršie", "Legrégebbi")}
              </button>
            </div>

            <div
              role="group"
              aria-label={t("View", "Zobrazenie", "Nézet")}
              className="flex items-center p-0.5 rounded-md border border-gray-300 bg-white shrink-0"
            >
              <button
                type="button"
                aria-pressed={viewMode === "grid"}
                onClick={() => setViewMode("grid")}
                className={segmentClass(viewMode === "grid")}
                title={t("Grid", "Mriežka", "Rács")}
                aria-label={t("Grid", "Mriežka", "Rács")}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "list"}
                onClick={() => setViewMode("list")}
                className={segmentClass(viewMode === "list")}
                title={t("List", "Zoznam", "Lista")}
                aria-label={t("List", "Zoznam", "Lista")}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Content Body / Cards Grid */}
        <div className={`p-3.5 sm:p-5 overflow-y-auto ${isListView ? "flex-1 min-h-0" : "max-h-[65vh]"}`}>
          {filteredFavorites.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center justify-center">
              <div className="h-16 w-16 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-500 mb-3 animate-pulse">
                <Heart className="h-8 w-8" />
              </div>
              {favorites.length === 0 ? (
                <>
                  <h4 className="text-body font-heading font-extrabold text-slate-800">
                    {t("No favorites yet", "Zatiaľ žiadne obľúbené", "Még nincsenek kedvencek")}
                  </h4>
                  <p className="text-ui text-slate-400 max-w-sm mt-1 leading-relaxed">
                    {t(
                      "Click the heart icon on any project, client, lead, or custom entity to pin it here for instant one-click access.",
                      "Kliknutím na ikonu srdca pri akomkoľvek projekte, klientovi, leade alebo entite si položku pripnete sem pre rýchly prístup.",
                      "Kattintson a szív ikonra bármely projekt, ügyfél, érdeklődő vagy entitás mellett a gyors eléréshez."
                    )}
                  </p>
                </>
              ) : (
                <>
                  <h4 className="text-body font-heading font-extrabold text-slate-800">
                    {t("No matches found", "Žiadna zhoda", "Nincs találat")}
                  </h4>
                  <p className="text-ui text-slate-400 max-w-sm mt-1">
                    {t(
                      'No favorite items matched your search query or filter.',
                      'Žiadne obľúbené položky nezodpovedajú vášmu vyhľadávaniu.',
                      'Egyetlen kedvenc elem sem felel meg a keresési feltételnek.'
                    )}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div
              className={
                viewMode === "list"
                  ? "flex flex-col gap-2"
                  : "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-2.5"
              }
            >
              {filteredFavorites.map((item) => {
                const entityColor = item.color || DEFAULT_ENTITY_COLORS[item.type] || "#4f46e5";
                const entityRefKey = item.type === "entry" ? "unified_entry" : item.type;
                const DefaultIcon = getEntityDefaultIcon(item.type);
                const CustomIcon = item.icon ? (Icons as any)[item.icon] : null;
                const IconComponent = CustomIcon || DefaultIcon;
                const open = () => handleCardClick(item.url);
                const onKeyDown = (e: React.KeyboardEvent) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    open();
                  }
                };
                const isList = viewMode === "list";

                const iconChip = (
                  <div className="p-1.5 rounded-md bg-entity-subtle text-entity-text border border-entity-border flex items-center justify-center shrink-0">
                    <IconComponent className="h-3.5 w-3.5" />
                  </div>
                );
                const typeBadge = (
                  <EntityBadge
                    entity={entityRefKey}
                    color={item.color}
                    label={getFavoriteTypeLabel(item.type, systemLanguage)}
                    showIcon={false}
                    size="sm"
                  />
                );
                const removeButton = (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFavorite(item.id);
                    }}
                    className="p-1 rounded-md bg-gray-100 text-rose-500 hover:bg-rose-500 hover:text-white transition-colors cursor-pointer shrink-0 opacity-80 group-hover:opacity-100"
                    title={t("Remove from favorites", "Odstrániť z obľúbených", "Eltávolítás a kedvencek közül")}
                  >
                    <Heart className="h-3 w-3 fill-current" />
                  </button>
                );
                const titleBlock = (
                  <div className="min-w-0 text-left">
                    <h4
                      className={`font-heading font-bold text-ui text-gray-900 leading-snug ${isList ? "truncate" : "line-clamp-2"}`}
                      title={item.title}
                    >
                      {item.title}
                    </h4>
                    {item.subtitle && (
                      <p
                        className={`text-micro text-gray-500 font-medium mt-0.5 ${isList ? "truncate" : "line-clamp-1"}`}
                        title={item.subtitle}
                      >
                        {item.subtitle}
                      </p>
                    )}
                  </div>
                );
                const openPrompt = (
                  <div className="flex items-center gap-1 type-overline text-entity-text shrink-0">
                    <span className="group-hover:underline">{t("Open", "Otvoriť", "Megnyitás")}</span>
                    <ChevronRight className="h-3 w-3 transform group-hover:translate-x-0.5 transition-transform" />
                  </div>
                );
                const cardProps = {
                  role: "button" as const,
                  tabIndex: 0,
                  onClick: open,
                  onKeyDown,
                  style: {
                    ...(entityAccentStyle(entityRefKey, item.color || entityColor) as React.CSSProperties),
                    borderTopColor: "var(--entity-accent-solid)",
                  },
                };
                const cardClass =
                  "group relative rounded-lg transition-all duration-150 cursor-pointer bg-white border border-gray-200 border-t-2 shadow-xs hover:shadow-md hover:border-entity-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-border select-none overflow-hidden";

                if (isList) {
                  const created = formatCreated(favoriteCreatedAt(item, sources));
                  return (
                    <div
                      key={`${item.type}-${item.id}`}
                      data-favorite-item="list"
                      {...cardProps}
                      className={`${cardClass} px-3 py-2.5 flex items-center gap-3`}
                    >
                      {iconChip}
                      <div className="min-w-0 flex-1">{titleBlock}</div>
                      <div className="hidden sm:block shrink-0">{typeBadge}</div>
                      {created && (
                        <span
                          data-favorite-created
                          className="hidden sm:block shrink-0 text-caption text-gray-500 tabular-nums"
                          title={t("Created", "Vytvorené", "Létrehozva")}
                        >
                          {created}
                        </span>
                      )}
                      {removeButton}
                      <div className="pl-3 border-l border-gray-100 self-stretch flex items-center">{openPrompt}</div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`${item.type}-${item.id}`}
                    data-favorite-item="grid"
                    {...cardProps}
                    className={`${cardClass} p-3 flex flex-col justify-between active:scale-[0.98]`}
                  >
                    {/* Card Header: Type Badge + Icon + Remove Button */}
                    <div className="flex items-center justify-between gap-1.5 mb-2.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {iconChip}
                        {typeBadge}
                      </div>
                      {removeButton}
                    </div>

                    {/* Card Body: Title & Subtitle */}
                    <div className="mb-2.5">{titleBlock}</div>

                    {/* Card Footer: Open link prompt */}
                    <div className="pt-2 border-t border-gray-100 flex items-center justify-between type-overline text-entity-text">
                      <span className="flex items-center gap-1 group-hover:underline">
                        {t("Open", "Otvoriť", "Megnyitás")}
                      </span>
                      <ChevronRight className="h-3 w-3 transform group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  )}
</AnimatePresence>,
document.body
);
};
