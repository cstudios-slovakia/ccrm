import React from "react";
import {
  Building2,
  CheckSquare,
  ChevronDown,
  FileText,
  FileUp,
  FolderKanban,
  LifeBuoy,
  Mail,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  Plus,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  QUICK_ADD_DEFS,
  startQuickAdd,
  type QuickAddDef,
  type QuickAddEntity,
  type QuickAddGroup,
} from "../../utils/quickAdd";
import { sectionVisual } from "../../utils/sectionVisuals";
import { entityAccentStyle } from "../../utils/entityAccent";
import { useQuickAddClient } from "../ui/QuickAddClient";
import { cx, focusRing } from "../../lib/tremorUtils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../tremor/DropdownMenu";

type Triple = readonly [en: string, sk: string, hu: string];

const ITEMS: Record<QuickAddEntity, { icon: LucideIcon; label: Triple }> = {
  task: { icon: CheckSquare, label: ["Task", "Úloha", "Feladat"] },
  ticket: { icon: LifeBuoy, label: ["Support ticket", "Tiket podpory", "Támogatási jegy"] },
  email: { icon: Mail, label: ["Email", "E-mail", "E-mail"] },
  document: { icon: FileUp, label: ["Document", "Dokument", "Dokumentum"] },
  lead: { icon: UserPlus, label: ["Lead", "Lead", "Lead"] },
  client: { icon: Building2, label: ["Client", "Klient", "Ügyfél"] },
  project: { icon: FolderKanban, label: ["Project", "Projekt", "Projekt"] },
  price_offer: { icon: FileText, label: ["Price offer", "Cenová ponuka", "Árajánlat"] },
  order: { icon: ShoppingCart, label: ["Order", "Objednávka", "Rendelés"] },
  warehouse_item: { icon: PackagePlus, label: ["Warehouse item", "Skladová položka", "Raktári termék"] },
  goods_receipt: { icon: PackageCheck, label: ["Goods receipt", "Príjemka", "Bevételezés"] },
  goods_issue: { icon: PackageMinus, label: ["Goods issue", "Výdajka", "Kiadás"] },
  income: { icon: TrendingUp, label: ["Income", "Príjem", "Bevétel"] },
  expense: { icon: TrendingDown, label: ["Expense", "Výdavok", "Költség"] },
};

const GROUPS: Record<QuickAddGroup, Triple> = {
  work: ["Work", "Práca", "Munka"],
  sales: ["Sales", "Obchod", "Értékesítés"],
  warehouse: ["Warehouse", "Sklad", "Raktár"],
  finance: ["Finance", "Financie", "Pénzügyek"],
};

/** Two columns of about equal height: Work + Warehouse | Sales + Finance. */
const COLUMNS: QuickAddGroup[][] = [
  ["work", "warehouse"],
  ["sales", "finance"],
];

const pick = (lang: Language, triple: Triple) => (lang === "sk" ? triple[1] : lang === "hu" ? triple[2] : triple[0]);

interface QuickAddProps {
  allowed: readonly QuickAddEntity[];
  language: Language;
  /** Opens the task composer, the one form the header owns; it grows out of `anchor`. */
  onAddTask?: (anchor?: HTMLElement | null) => void;
  display?: "icon" | "icon-label";
  surface?: "topbar" | "sidebar-expanded" | "sidebar-collapsed";
  sidebarHeightClass?: string;
}

/** Runs one entry: opens its form in place or goes to the view that owns it. */
const useRunQuickAdd = (onAddTask?: (anchor?: HTMLElement | null) => void) => {
  const quickAddClient = useQuickAddClient();
  return (def: QuickAddDef, anchor?: HTMLElement | null) => {
    if (def.id === "task") onAddTask?.(anchor);
    else if (def.id === "lead" || def.id === "client") quickAddClient.open(undefined, def.id);
    else startQuickAdd(def);
  };
};

const groupsFor = (allowed: readonly QuickAddEntity[]) => {
  const set = new Set(allowed);
  const byGroup = new Map<QuickAddGroup, QuickAddDef[]>();
  for (const def of QUICK_ADD_DEFS) {
    if (!set.has(def.id)) continue;
    byGroup.set(def.group, [...(byGroup.get(def.group) ?? []), def]);
  }
  return byGroup;
};

const ItemIcon: React.FC<{ def: QuickAddDef }> = ({ def }) => {
  const Icon = ITEMS[def.id].icon;
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-gray-200 bg-white shadow-2xs">
      <Icon className="h-4 w-4" style={{ color: sectionVisual(def.route)?.color }} aria-hidden="true" />
    </span>
  );
};

/** Desktop: "+ Add new" with its menu (adapts for topbar / sidebar / icon-only). */
export const HeaderQuickAdd: React.FC<QuickAddProps> = ({
  allowed,
  language,
  onAddTask,
  display = "icon-label",
  surface = "topbar",
  sidebarHeightClass = "h-10",
}) => {
  const run = useRunQuickAdd(onAddTask);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  if (allowed.length === 0) return null;
  const byGroup = groupsFor(allowed);
  const columns = COLUMNS.map((col) => col.filter((g) => byGroup.has(g))).filter((col) => col.length > 0);
  const label = pick(language, ["Add new", "Pridať nové", "Új hozzáadása"]);
  const isSidebar = surface === "sidebar-expanded" || surface === "sidebar-collapsed";
  const showLabel = surface === "sidebar-expanded" || (surface === "topbar" && display === "icon-label");

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          data-testid="header-quick-add"
          aria-label={label}
          title={label}
          className={cx(
            "group inline-flex shrink-0 items-center transition-colors duration-100 cursor-pointer",
            surface === "sidebar-collapsed"
              ? cx("w-full justify-center rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900", sidebarHeightClass)
              : surface === "sidebar-expanded"
                ? cx("w-full gap-2 rounded-md px-3 text-ui font-semibold text-gray-700 hover:bg-gray-100 hover:text-gray-900", sidebarHeightClass)
                : display === "icon"
                  ? "h-9 w-9 justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-2xs hover:bg-gray-50 data-[state=open]:bg-gray-50"
                  : "h-9 gap-1.5 rounded-xl border border-gray-200 bg-white pl-2.5 pr-2 text-ui font-semibold text-gray-900 shadow-2xs hover:bg-gray-50 data-[state=open]:bg-gray-50",
            ...focusRing,
          )}
        >
          <Plus className="h-4.5 w-4.5 shrink-0 text-indigo-600" aria-hidden="true" />
          {showLabel && <span className="truncate">{label}</span>}
          {!isSidebar && display === "icon-label" && (
            <ChevronDown
              className="h-3.5 w-3.5 text-gray-400 transition-transform duration-150 group-data-[state=open]:rotate-180"
              aria-hidden="true"
            />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={isSidebar ? "right" : "bottom"}
        align={isSidebar ? "start" : "end"}
        className={cx("p-1.5 z-[100020]", columns.length > 1 ? "w-[30rem]" : "w-60")}
        // The form that opens next takes the focus; handing it back to the trigger would steal it.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <div className={cx("grid gap-x-1.5", columns.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {columns.map((col) => (
            <div key={col.join("-")} className="flex flex-col">
              {col.map((group) => (
                <div key={group} className="flex flex-col pb-1">
                  <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-gray-400">{pick(language, GROUPS[group])}</DropdownMenuLabel>
                  {(byGroup.get(group) ?? []).map((def) => (
                    <DropdownMenuItem
                      key={def.id}
                      data-testid={`quick-add-${def.id}`}
                      style={entityAccentStyle(def.route) as React.CSSProperties}
                      className="gap-2.5 rounded-md px-2 py-1.5 font-medium text-gray-700"
                      onSelect={() => run(def, triggerRef.current)}
                    >
                      <ItemIcon def={def} />
                      <span className="truncate">{pick(language, ITEMS[def.id].label)}</span>
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Mobile: the same entries as a grid inside the header's slide-down panel. */
export const MobileQuickAddGrid: React.FC<QuickAddProps & { onDone: () => void }> = ({
  allowed,
  language,
  onAddTask,
  onDone,
}) => {
  const run = useRunQuickAdd(onAddTask);
  if (allowed.length === 0) return null;
  const byGroup = groupsFor(allowed);
  const defs = (["work", "sales", "warehouse", "finance"] as QuickAddGroup[]).flatMap((g) => byGroup.get(g) ?? []);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-2.5 shadow-2xs" data-testid="mobile-quick-add">
      <div className="flex items-center gap-1.5 px-1 pb-2 type-overline text-gray-400">
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{pick(language, ["Add new", "Pridať nové", "Új hozzáadása"])}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {defs.map((def) => (
          <button
            key={def.id}
            type="button"
            onClick={(e) => {
              const anchor = e.currentTarget;
              onDone();
              run(def, anchor);
            }}
            className="flex items-center gap-2 rounded-md border border-gray-200 bg-white px-2 py-2 text-left text-ui font-medium text-gray-700 active:bg-gray-50 cursor-pointer"
          >
            <ItemIcon def={def} />
            <span className="truncate">{pick(language, ITEMS[def.id].label)}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
