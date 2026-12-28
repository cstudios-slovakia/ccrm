import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Database,
  FileText,
  Loader2,
  Mail,
  Package,
  PencilLine,
  Search,
  User,
  UserCheck,
  X,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { EntityBadge } from "../tremor/EntityBadge";
import { entityAccentStyle } from "../../utils/entityAccent";
import { NO_AUTOCORRECT } from "../../utils/noAutocorrect";

interface GlobalSearchPaletteProps {
  open: boolean;
  onClose: () => void;
  systemLanguage: Language;
  canOpenRoute: (routeId: string) => boolean;
}

/**
 * Centered Command Search Palette opened from the floating top-left Search pill
 * or via Cmd+K / Ctrl+K. Reuses `/api/universal_search.php`.
 */
export const GlobalSearchPalette: React.FC<GlobalSearchPaletteProps> = ({
  open,
  onClose,
  systemLanguage,
  canOpenRoute,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canOpenHit = (item: any) =>
    typeof item?.url === "string" && canOpenRoute(item.url.replace(/^#/, ""));

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const runSearch = async (val: string) => {
    if (val.trim().length < 2) {
      setResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    try {
      const res = await fetch(
        `/api/universal_search.php?query=${encodeURIComponent(val)}`
      );
      if (res.ok) {
        const data = await res.json();
        setResults((Array.isArray(data) ? data : []).filter(canOpenHit));
        setSelectedIndex(-1);
      } else {
        setResults([]);
      }
    } catch (err) {
      console.error("Error running universal search", err);
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (val.trim().length < 2) {
      setResults([]);
      setIsSearching(false);
      return;
    }
    timeoutRef.current = setTimeout(() => {
      void runSearch(val);
    }, 250);
  };

  const selectResult = (item: any) => {
    if (!canOpenHit(item)) return;
    window.location.hash = item.url;
    setQuery("");
    setResults([]);
    setSelectedIndex(-1);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1 < results.length ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : results.length - 1));
    } else if (e.key === "Enter" && selectedIndex >= 0 && selectedIndex < results.length) {
      e.preventDefault();
      selectResult(results[selectedIndex]);
    }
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
        return t("Client", "Klient", "Ügyfél");
      case "lead":
        return t("Lead", "Záujemca", "Érdeklődő");
      case "product":
        return t("Product", "Tovar", "Termék");
      case "email":
        return "Email";
      case "meeting":
        return t("Meeting", "Stretnutie", "Megbeszélés");
      case "unified_entry":
        return t("Registry", "Záznam", "Bejegyzés");
      case "agency_worker":
        return t("Worker", "Pracovník", "Dolgozó");
      default:
        return t("Item", "Položka", "Elem");
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100002] flex items-start justify-center bg-slate-950/35 backdrop-blur-xs pt-24 px-4 animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Global Search", "Globálne hľadanie", "Globális keresés")}
        data-testid="global-search-palette"
        className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="relative flex items-center border-b border-gray-200 px-3.5">
          {isSearching ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin text-indigo-500 shrink-0" />
          ) : (
            <Search className="h-4.5 w-4.5 text-slate-400 shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            {...NO_AUTOCORRECT}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={t("Search... (Cmd + K)", "Hľadať... (Cmd + K)", "Keresés... (Cmd + K)")}
            className="w-full h-12 px-3 bg-transparent text-body font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setResults([]);
                inputRef.current?.focus();
              }}
              aria-label={t("Clear search", "Vymazať hľadanie", "Keresés törlése")}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-gray-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-gray-200 bg-gray-50 text-micro font-semibold text-gray-500 shrink-0">
              ESC
            </kbd>
          )}
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {query.trim().length < 2 ? (
            <div className="py-10 text-center text-ui text-gray-400 font-medium">
              {t(
                "Type at least 2 characters to search clients, leads, projects, emails and more.",
                "Zadajte aspoň 2 znaky pre vyhľadávanie klientov, leadov, projektov, e-mailov a ďalších záznamov.",
                "Írjon be legalább 2 karaktert ügyfelek, leadek, projektek, e-mailek kereséséhez."
              )}
            </div>
          ) : results.length === 0 && !isSearching ? (
            <div className="py-10 text-center text-ui text-gray-400 font-medium">
              {t(
                `No results found for "${query}"`,
                `Žiadne výsledky pre "${query}"`,
                `Nincs találat a következőre: "${query}"`
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {results.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={item.id || idx}
                    type="button"
                    onClick={() => selectResult(item)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`w-full px-3 py-2 rounded-lg cursor-pointer transition-all flex items-start gap-3 border text-left ${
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
                    <div className="flex-1 min-w-0">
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
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
