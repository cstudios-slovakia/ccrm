import React, { useMemo, useRef, useState } from "react";
import { SectionCard } from "./settings/SectionCard";
import { CornerLeftUp, GripVertical, Pencil, Trash2 } from "lucide-react";
import type { FinancialCategory, FinancialRecord, FinancialType } from "../types";
import { CustomSelect } from "./ui/CustomSelect";
import { ColorPicker } from "./ui/ColorPicker";
import { ListIcon } from "./ui/ListIcon";
import { ListIconPicker } from "./ui/ListIconPicker";
import { inheritedColor, nextCategoryColor } from "../utils/color";
import type { Language } from "../utils/translations";
import {
  categoryChildren,
  categoryDescendantIds,
  moveCategory,
  nextCategorySortOrder,
  promoteCategory,
  renameCategory,
  resolveCategoryPointerDrop,
  type CategoryDropTarget
} from "../utils/financialCategoryTree";
import { useDragAutoScroll } from "../hooks/useDragAutoScroll";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { singleMessage } from "../utils/undoMessages";
import { entityAccentStyle } from "../utils/entityAccent";

interface FinancialCategoriesManagerProps {
  financialCategories: FinancialCategory[];
  setFinancialCategories: React.Dispatch<React.SetStateAction<FinancialCategory[]>>;
  /** Deleting a category un-files the movements that sat under it, so this has to reach them. */
  setFinancialRecords: React.Dispatch<React.SetStateAction<FinancialRecord[]>>;
  userLanguage: Language;
  /** Finance edit rights: without them the tree is read-only. */
  canEdit: boolean;
  canDelete: boolean;
}

const CATEGORY_ROW_STYLES = {
  1: {
    row: "p-3.5 bg-gray-50 border-b border-gray-200",
    swatch: "h-3.5 w-3.5",
    name: "font-semibold text-ui text-gray-900",
    badge: "px-2 py-0.5 rounded-md text-micro font-semibold bg-gray-200 text-gray-700",
    badgeText: ["Level 1", "Úroveň 1", "1. szint"] as const,
    trash: "h-3.5 w-3.5"
  },
  2: {
    row: "p-2 rounded-md bg-white border border-gray-200",
    swatch: "h-3 w-3",
    name: "font-semibold text-ui text-gray-900",
    badge: "px-1.5 py-0.5 rounded-md text-micro bg-gray-100 text-gray-600",
    badgeText: ["Level 2", "Úroveň 2", "2. szint"] as const,
    trash: "h-3 w-3"
  },
  3: {
    row: "p-1.5 px-3 rounded-md bg-gray-50 border border-gray-200 text-ui",
    swatch: "h-2.5 w-2.5",
    name: "text-gray-800 font-medium",
    badge: "text-micro text-gray-500",
    badgeText: ["(Level 3)", "(Úroveň 3)", "(3. szint)"] as const,
    trash: "h-3 w-3"
  }
} as const;

/**
 * The 3-level income / expense category tree: add, recolour, drag to reorder or
 * re-parent, delete.
 *
 * It used to be a tab of the Finance screen. It lives under Settings → Finance
 * now, because what the categories *are* is configuration; the Finance screen
 * only picks from them.
 */
export const FinancialCategoriesManager: React.FC<FinancialCategoriesManagerProps> = ({
  financialCategories,
  setFinancialCategories: setFinancialCategoriesRaw,
  setFinancialRecords: setFinancialRecordsRaw,
  userLanguage,
  canEdit,
  canDelete
}) => {
  const t = (en: string, sk: string, hu: string) =>
    userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;

  // Without edit rights a write is dropped, so a handler that would then say
  // "saved" asks first and says it was not.
  const setFinancialCategories: typeof setFinancialCategoriesRaw = (updater) => {
    if (!canEdit) return;
    setFinancialCategoriesRaw(updater);
  };
  const setFinancialRecords: typeof setFinancialRecordsRaw = (updater) => {
    if (!canEdit) return;
    setFinancialRecordsRaw(updater);
  };
  const refuseWithoutEdit = (): boolean => {
    if (canEdit) return false;
    (window as any).showToast?.(t(
      "You can view finances but not change them — nothing was saved.",
      "Financie môžete prezerať, ale nie meniť — nič sa neuložilo.",
      "A pénzügyeket megtekintheti, de nem módosíthatja — semmi sem lett mentve."
    ));
    return true;
  };

  const [catTreeType, setCatTreeType] = useState<FinancialType>("expense");
  const [newCatName, setNewCatName] = useState("");
  const [newCatParentId, setNewCatParentId] = useState<string>("");
  const [newCatColor, setNewCatColor] = useState("");
  // Until a colour is picked on purpose, a subcategory inherits its parent's and
  // a main category gets the next colour no other main category of its type has.
  const [newCatColorTouched, setNewCatColorTouched] = useState(false);

  // Dragging a row rewrites its position, level and parent together.
  const [draggedCategoryId, setDraggedCategoryId] = useState<string | null>(null);
  const [categoryDropTarget, setCategoryDropTarget] = useState<CategoryDropTarget | null>(null);
  const categoryTreeRef = useRef<HTMLDivElement | null>(null);
  useDragAutoScroll(draggedCategoryId !== null, categoryTreeRef);

  // Inline rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const startRename = (cat: FinancialCategory) => {
    if (!canEdit) return;
    setRenamingId(cat.id);
    setRenameDraft(cat.name);
  };

  const commitRename = () => {
    const id = renamingId;
    const draft = renameDraft;
    setRenamingId(null);
    if (!canEdit || !id || !draft.trim()) return;
    setFinancialCategories((prev) => renameCategory(prev, id, draft));
  };

  const handlePromoteCategory = (id: string) => {
    if (refuseWithoutEdit()) return;
    const next = promoteCategory(financialCategories, id);
    if (!next || next === financialCategories) return;
    setFinancialCategories((prev) => promoteCategory(prev, id) ?? prev);
    (window as any).showToast?.(t("Category moved outside group", "Kategória bola presunutá mimo skupiny", "Kategória áthelyezve a csoporton kívülre"));
  };

  // A colour picker fires on every pixel the pointer crosses, so the swatch
  // previews a local draft and only the colour the user settles on is saved.
  const [categoryColorDrafts, setCategoryColorDrafts] = useState<Record<string, string>>({});
  const categoryColorTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const categoryTree = useMemo(() => {
    const buildTree = (type: FinancialType) =>
      categoryChildren(financialCategories, type, null).map((root) => ({
        ...root,
        children: categoryChildren(financialCategories, type, root.id).map((l2) => ({
          ...l2,
          children: categoryChildren(financialCategories, type, l2.id)
        }))
      }));

    return {
      incomeTree: buildTree("income"),
      expenseTree: buildTree("expense")
    };
  }, [financialCategories]);

  const suggestedRootCatColor = useMemo(
    () => nextCategoryColor(financialCategories.filter((c) => c.type === catTreeType && !c.parentId).map((c) => c.color)),
    [financialCategories, catTreeType]
  );
  const newCatFormColor = newCatColorTouched
    ? newCatColor
    : newCatParentId
      ? inheritedColor(financialCategories, newCatParentId) || suggestedRootCatColor
      : suggestedRootCatColor;

  const handleCreateCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseWithoutEdit()) return;
    if (!newCatName.trim()) return;

    let parentLevel = 1;
    if (newCatParentId) {
      const parent = financialCategories.find((c) => c.id === newCatParentId);
      // A parent from the other side of the ledger (stale selection left over
      // from the Expense/Income switcher) is treated the same as no parent found
      // at all — the new category is created as a root of its own type instead
      // of silently nesting under the wrong section.
      if (parent && parent.type === catTreeType) {
        parentLevel = parent.level + 1;
      }
    }

    if (parentLevel > 3) {
      alert(t("Maximum category depth is 3 levels.", "Maximálna hĺbka kategórií je 3 úrovne.", "A maximális kategóriamélység 3 szint."));
      return;
    }

    const newCat: FinancialCategory = {
      id: `fc-${catTreeType}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      type: catTreeType,
      name: newCatName.trim(),
      parentId: newCatParentId || null,
      level: parentLevel as 1 | 2 | 3,
      sortOrder: nextCategorySortOrder(financialCategories, catTreeType, newCatParentId || null),
      color: newCatColorTouched ? newCatColor : newCatParentId ? null : suggestedRootCatColor,
      icon: parentLevel === 1 ? "Layers" : parentLevel === 2 ? "Folder" : "Tag",
      createdAt: new Date().toISOString()
    };

    setFinancialCategories((prev) => [...prev, newCat]);
    setNewCatName("");
    setNewCatParentId("");
    setNewCatColorTouched(false);
    (window as any).showToast?.(t("Category added!", "Kategória bola pridaná!", "Kategória hozzáadva!"));
  };

  const handleDeleteCategory = (id: string) => {
    if (!canDelete) return;
    const target = financialCategories.find((c) => c.id === id);
    if (!target) return;
    // Find all nested child ids recursively
    const toDeleteIds = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      financialCategories.forEach((c) => {
        if (c.parentId && toDeleteIds.has(c.parentId) && !toDeleteIds.has(c.id)) {
          toDeleteIds.add(c.id);
          changed = true;
        }
      });
    }
    const children = financialCategories.filter((c) => toDeleteIds.has(c.id) && c.id !== id);
    // The movements filed under them stay, now uncategorized, so every tab keeps
    // counting them. How each was filed is noted as they are re-filed, so Undo
    // files it back exactly.
    const refiled = new Map<string, { categoryId?: string | null; categoryPath?: string | null; updatedAt?: string }>();
    deleteRecordsWithUndo({
      collection: "financialCategories",
      allRecords: financialCategories,
      targets: [target, ...children],
      setRecords: setFinancialCategories,
      lang: userLanguage,
      entity: "category",
      titleOf: (c) => c.name,
      message: singleMessage(userLanguage, "category", "delete", target.name),
      applyExtra: () => {
        const stamp = new Date().toISOString();
        setFinancialRecords((prev) =>
          prev.some((r) => r.categoryId && toDeleteIds.has(r.categoryId))
            ? prev.map((r) => {
                if (!r.categoryId || !toDeleteIds.has(r.categoryId)) return r;
                refiled.set(r.id, { categoryId: r.categoryId, categoryPath: r.categoryPath, updatedAt: r.updatedAt });
                return { ...r, categoryId: null, categoryPath: null, updatedAt: stamp };
              })
            : prev
        );
      },
      revertExtra: () => {
        if (refiled.size === 0) return;
        setFinancialRecords((prev) =>
          prev.map((r) => {
            const was = refiled.get(r.id);
            if (!was || r.categoryId) return r;
            const back: any = { ...r, categoryId: was.categoryId, categoryPath: was.categoryPath };
            if (was.updatedAt === undefined) delete back.updatedAt;
            else back.updatedAt = was.updatedAt;
            return back;
          })
        );
      },
    });
  };

  const endCategoryDrag = () => {
    setDraggedCategoryId(null);
    setCategoryDropTarget(null);
  };

  const handleCategoryDragStart = (e: React.DragEvent<HTMLElement>, id: string) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id); // Firefox will not start a drag without data
    setDraggedCategoryId(id);
  };

  /**
   * Resolves pointer coordinates on a row into a drop target. Dragging along the
   * left handle gutter or top/bottom 35% reorders; dragging onto the category's
   * own parent header promotes it outside that group.
   */
  const categoryDropFromPointer = (e: React.DragEvent<HTMLElement>, targetId: string | null): CategoryDropTarget | null => {
    if (!draggedCategoryId) return null;
    if (targetId === null) {
      return resolveCategoryPointerDrop(financialCategories, draggedCategoryId, null);
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const ratioY = (e.clientY - rect.top) / Math.max(rect.height, 1);
    const preferEdge = e.clientX - rect.left < 40;
    return resolveCategoryPointerDrop(financialCategories, draggedCategoryId, targetId, ratioY, preferEdge);
  };

  const applyDropTarget = (e: React.DragEvent<HTMLElement>, drop: CategoryDropTarget | null) => {
    if (!drop) {
      e.dataTransfer.dropEffect = "none";
      if (categoryDropTarget) setCategoryDropTarget(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (categoryDropTarget?.targetId !== drop.targetId || categoryDropTarget?.position !== drop.position) {
      setCategoryDropTarget(drop);
    }
  };

  const handleCategoryDragOver = (e: React.DragEvent<HTMLElement>, targetId: string | null) => {
    if (!draggedCategoryId) return;
    e.stopPropagation();
    applyDropTarget(e, categoryDropFromPointer(e, targetId));
  };

  /**
   * Dropping in the gaps between L1 group cards (or outside rows inside the tree
   * container) resolves to the nearest L1 boundary so a subcategory dragged into
   * the space between groups becomes a Level 1 main category there.
   */
  const handleTreeGapDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!draggedCategoryId || !categoryTreeRef.current) return;
    const groupNodes = Array.from(categoryTreeRef.current.querySelectorAll<HTMLElement>("[data-l1-group-id]"));
    let drop: CategoryDropTarget | null = null;
    for (const node of groupNodes) {
      const groupId = node.dataset.l1GroupId;
      if (!groupId) continue;
      const rect = node.getBoundingClientRect();
      const midY = (rect.top + rect.bottom) / 2;
      if (e.clientY < midY) {
        drop = resolveCategoryPointerDrop(financialCategories, draggedCategoryId, groupId, 0, true);
        if (drop) break;
      } else {
        const afterDrop = resolveCategoryPointerDrop(financialCategories, draggedCategoryId, groupId, 1, true);
        if (afterDrop) drop = afterDrop;
      }
    }
    if (!drop) {
      drop = resolveCategoryPointerDrop(financialCategories, draggedCategoryId, null);
    }
    applyDropTarget(e, drop);
  };

  const handleCategoryDrop = (e: React.DragEvent<HTMLElement>) => {
    if (!canEdit) {
      e.preventDefault();
      endCategoryDrag();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const dragId = draggedCategoryId;
    const drop = categoryDropTarget;
    endCategoryDrag();
    if (!dragId || !drop) return;

    const next = moveCategory(financialCategories, dragId, drop);
    if (!next || next === financialCategories) return;
    setFinancialCategories((prev) => moveCategory(prev, dragId, drop) ?? prev);
    (window as any).showToast?.(t("Category moved", "Kategória bola presunutá", "Kategória áthelyezve"));
  };

  const categoryColor = (cat: FinancialCategory | undefined | null): string | null =>
    cat ? categoryColorDrafts[cat.id] ?? cat.color ?? null : null;

  const handleCategoryColorChange = (id: string, color: string) => {
    if (!canEdit) return;
    setCategoryColorDrafts((drafts) => ({ ...drafts, [id]: color }));
    clearTimeout(categoryColorTimers.current[id]);
    categoryColorTimers.current[id] = setTimeout(() => {
      delete categoryColorTimers.current[id];
      setFinancialCategories((prev) => prev.map((c) => (c.id === id && c.color !== color ? { ...c, color } : c)));
      setCategoryColorDrafts((drafts) => {
        const rest = { ...drafts };
        delete rest[id];
        return rest;
      });
    }, 400);
  };

  /** One draggable row of the category tree; `inherited` is shown while the category has none of its own. */
  const renderCategoryRow = (cat: FinancialCategory, level: 1 | 2 | 3, inherited?: string | null, hasRenderedChildren = false) => {
    const styles = CATEGORY_ROW_STYLES[level];
    const drop = draggedCategoryId && categoryDropTarget?.targetId === cat.id ? categoryDropTarget.position : null;
    const shownColor = categoryColor(cat) || inherited || "#6366f1";
    const isRenaming = renamingId === cat.id;

    return (
      <div
        key={cat.id}
        data-financial-category-row={cat.id}
        draggable={canEdit && !isRenaming}
        onDragStart={(e) => handleCategoryDragStart(e, cat.id)}
        onDragEnd={endCategoryDrag}
        onDragOver={(e) => handleCategoryDragOver(e, cat.id)}
        onDrop={handleCategoryDrop}
        title={canEdit && !isRenaming ? t("Drag to reorder or move under another category; double-click name to rename", "Potiahnutím zmeníte poradie alebo nadradenú kategóriu; dvojklikom premenujete", "Húzza az átrendezéshez vagy áthelyezéshez; dupla kattintás az átnevezéshez") : undefined}
        className={`group relative flex items-center justify-between gap-2 transition-[opacity,background-color,box-shadow] duration-150 ${
          canEdit && !isRenaming ? "cursor-grab active:cursor-grabbing select-none" : ""
        } ${styles.row} ${
          draggedCategoryId === cat.id ? "opacity-40" : ""
        } ${drop === "inside" ? "ring-2 ring-inset ring-entity !bg-entity-subtle" : ""}`}
      >
        {drop === "before" && (
          <span className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
        )}
        {drop === "after" && !hasRenderedChildren && (
          <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
        )}

        <div className="flex items-center gap-2 min-w-0 flex-1">
          <GripVertical className="h-3.5 w-3.5 shrink-0 text-gray-300 group-hover:text-entity-text transition-colors duration-150" />
          <ColorPicker
            value={shownColor}
            onChange={(color) => handleCategoryColorChange(cat.id, color)}
            title={t("Change color", "Zmeniť farbu", "Szín módosítása")}
            className={styles.swatch}
          />
          {canEdit ? <ListIconPicker kind="financialCategories" itemKey={cat.id} /> : <ListIcon kind="financialCategories" itemKey={cat.id} />}
          {isRenaming && canEdit ? (
            <input
              autoFocus
              type="text"
              maxLength={150}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  commitRename();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setRenamingId(null);
                }
              }}
              data-testid={`rename-category-input-${cat.id}`}
              className="min-w-0 flex-1 max-w-80 px-2 py-0.5 rounded-md border border-entity bg-white text-ui font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-entity-ring"
            />
          ) : (
            <span
              className={`truncate ${styles.name} ${canEdit ? "cursor-text" : ""}`}
              onDoubleClick={(e) => {
                if (!canEdit) return;
                e.stopPropagation();
                startRename(cat);
              }}
            >
              {cat.name}
            </span>
          )}
          {canEdit && !isRenaming && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startRename(cat);
              }}
              data-testid={`rename-category-${cat.id}`}
              className="p-1 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-colors duration-150 cursor-pointer shrink-0"
              title={t("Rename category", "Premenovať kategóriu", "Kategória átnevezése")}
            >
              <Pencil className={styles.trash} />
            </button>
          )}
          {canEdit && !isRenaming && level > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handlePromoteCategory(cat.id);
              }}
              data-testid={`promote-category-${cat.id}`}
              className="p-1 rounded-md text-gray-400 hover:text-entity-text hover:bg-entity-subtle transition-colors duration-150 cursor-pointer shrink-0"
              title={t(
                "Move outside group (promote one level up)",
                "Presunúť mimo skupiny (o úroveň vyššie)",
                "Áthelyezés a csoporton kívülre (egy szinttel feljebb)"
              )}
            >
              <CornerLeftUp className={styles.trash} />
            </button>
          )}
          <span className={`shrink-0 ${styles.badge}`}>{t(styles.badgeText[0], styles.badgeText[1], styles.badgeText[2])}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {canDelete && (
            <HoldToConfirmButton
                tone="danger"
                lang={userLanguage}
                what={cat.name}
                onConfirm={() => handleDeleteCategory(cat.id)}
                className="p-1 text-gray-400 hover:text-rose-600 transition-colors duration-150"
                title={t("Delete category", "Vymazať", "Törlés")}
            >
              <Trash2 className={styles.trash} />
            </HoldToConfirmButton>
          )}
        </div>
      </div>
    );
  };

  const activeTree = catTreeType === "expense" ? categoryTree.expenseTree : categoryTree.incomeTree;
  const draggedCategory = useMemo(
    () => (draggedCategoryId ? financialCategories.find((c) => c.id === draggedCategoryId) ?? null : null),
    [financialCategories, draggedCategoryId]
  );

  return (
    <div style={entityAccentStyle("financial") as React.CSSProperties}>
    <SectionCard
      title={t("Movement Categories", "Kategórie finančných pohybov", "Mozgási kategóriák")}
      description={t("Organize your financial movement categories across Main Category (L1) ➔ Subcategory (L2) ➔ Sub-subcategory (L3).", "Organizácia finančných tokov a nákladov v 3 úrovniach: Hlavná kategória (L1) ➔ Podkategória (L2) ➔ Pod-podkategória (L3).", "Pénzügyi tételek 3 szintű rendszerezése: Főkategória (L1) ➔ Alkategória (L2) ➔ Al-alkategória (L3).")}
      action={
<div className="flex items-center gap-1.5 bg-gray-100 border border-gray-200 p-1 rounded-md">
          <button
            type="button"
            onClick={() => {
              // A parent id from the tree just left behind must not survive the
              // switch — it would be silently invisible in the "Parent Category"
              // select (its option belongs to the other type) while still being
              // submitted, putting the new category's money on the wrong side of
              // the ledger.
              setCatTreeType("expense");
              setNewCatParentId("");
            }}
            className={`px-3.5 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
              catTreeType === "expense" ? "bg-white text-rose-600 shadow-2xs" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {t("Expense Categories", "Kategórie výdavkov", "Kiadási kategóriák")}
          </button>
          <button
            type="button"
            onClick={() => {
              setCatTreeType("income");
              setNewCatParentId("");
            }}
            className={`px-3.5 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
              catTreeType === "income" ? "bg-white text-entity-text shadow-2xs" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {t("Income Categories", "Kategórie príjmov", "Bevételi kategóriák")}
          </button>
        </div>
}
    >
      {/* Quick Add Category Form */}
      {canEdit && (
        <form onSubmit={handleCreateCategory} className="p-4 rounded-lg bg-gray-50 border border-gray-200 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-50">
            <label className="text-caption font-semibold text-gray-600 block mb-1">
              {t("Category Name", "Názov kategórie", "Kategória neve")}
            </label>
            <input
              type="text"
              maxLength={150}
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder={t("e.g. Meta Ads, Truck Transport, LAM 5+...", "napr. Meta Ads, Preprava, LAM 5+...", "pl. Google Ads, Szállítás...")}
              className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
            />
          </div>

          <div className="min-w-55">
            <label className="text-caption font-semibold text-gray-600 block mb-1">
              {t("Parent Category (optional)", "Nadradená kategória (voliteľné)", "Szülő kategória (opcionális)")}
            </label>
            <CustomSelect
              value={newCatParentId}
              onChange={(val) => setNewCatParentId(val)}
              options={[
                { value: "", label: t("★ None (Create as Level 1 Root)", "★ Žiadna (Vytvoriť ako Hlavnú L1)", "★ Nincs (Fő L1 kategória)") },
                ...activeTree.flatMap((l1) => [
                  { value: l1.id, label: `● ${l1.name} (L1)` },
                  ...l1.children.map((l2) => ({ value: l2.id, label: `  ↳ ${l2.name} (L2)` })),
                ]),
              ]}
              size="sm"
              className="w-full text-ui font-semibold rounded-md bg-white border-gray-200"
            />
          </div>

          <div>
            <label className="text-caption font-semibold text-gray-600 block mb-1">
              {newCatParentId && !newCatColorTouched ? t("Color (inherited)", "Farba (zdedená)", "Szín (örökölt)") : t("Color", "Farba", "Szín")}
            </label>
            <ColorPicker
              variant="field"
              value={newCatFormColor}
              onChange={(color) => {
                setNewCatColor(color);
                setNewCatColorTouched(true);
              }}
            />
          </div>

          <button
            type="submit"
            className="px-4 py-2 bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md cursor-pointer shadow-xs transition-colors"
          >
            {t("Add Category", "Pridať kategóriu", "Kategória hozzáadása")}
          </button>
        </form>
      )}

      {/* Tree: every row drags — onto a row's edge to sit beside it, onto its middle to go under it */}
      {canEdit && (
        <p className="-mt-3 text-caption text-gray-500 flex items-center gap-1.5">
          <GripVertical className="h-3.5 w-3.5 shrink-0" />
          {t(
            "Drag a category to reorder it or move it outside/under another group; double-click its name or click the pencil to rename it.",
            "Potiahnutím kategórie zmeníte poradie alebo ju presuniete mimo/pod inú skupinu; dvojklikom na názov alebo ceruzkou ju premenujete.",
            "Húzással átrendezheti vagy csoporton kívülre/alá helyezheti; dupla kattintással vagy a ceruzával átnevezheti."
          )}
        </p>
      )}
      <div
        ref={categoryTreeRef}
        className="space-y-3"
        onDragOver={handleTreeGapDragOver}
        onDrop={handleCategoryDrop}
        onDragLeave={(e) => {
          const rt = e.relatedTarget as Node | null;
          if (rt && !e.currentTarget.contains(rt)) {
            setCategoryDropTarget(null);
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          ) {
            setCategoryDropTarget(null);
          }
        }}
      >
        {activeTree.map((l1) => {
          const isDraggingDescendantOfL1 = Boolean(
            draggedCategory && categoryDescendantIds(financialCategories, l1.id).has(draggedCategory.id)
          );
          const l1DropAfter = draggedCategoryId && categoryDropTarget?.targetId === l1.id && categoryDropTarget.position === "after";

          return (
            <div
              key={l1.id}
              data-l1-group-id={l1.id}
              className="relative border border-gray-200 rounded-lg overflow-hidden bg-white shadow-2xs"
            >
              {/* Level 1 Header */}
              {renderCategoryRow(l1, 1, null, l1.children.length > 0)}

              {/* Level 2 Children */}
              {l1.children.length > 0 && (
                <div className="p-3 space-y-2 bg-gray-50">
                  {l1.children.map((l2) => {
                    const isDraggingChildOfL2 = Boolean(draggedCategory && draggedCategory.parentId === l2.id);
                    const l2DropAfter = draggedCategoryId && categoryDropTarget?.targetId === l2.id && categoryDropTarget.position === "after";

                    return (
                      <div key={l2.id} className="relative pl-4 border-l-2 border-gray-200 space-y-2">
                        {renderCategoryRow(l2, 2, categoryColor(l1), l2.children.length > 0)}

                        {/* Level 3 Children */}
                        {l2.children.length > 0 && (
                          <div className="pl-6 space-y-1">
                            {l2.children.map((l3) => renderCategoryRow(l3, 3, categoryColor(l2) || categoryColor(l1)))}
                          </div>
                        )}

                        {isDraggingChildOfL2 && (
                          <div
                            data-testid={`drop-outside-group-${l2.id}`}
                            onDragOver={(e) => {
                              e.stopPropagation();
                              applyDropTarget(e, resolveCategoryPointerDrop(financialCategories, draggedCategoryId!, l2.id, 1, true));
                            }}
                            onDrop={handleCategoryDrop}
                            className={`flex items-center justify-center gap-1.5 rounded-md border border-dashed px-2.5 py-1 text-micro font-semibold transition-colors ${
                              l2DropAfter
                                ? "border-entity-border bg-entity-subtle text-entity-text"
                                : "border-gray-300 bg-white/80 text-gray-500"
                            }`}
                          >
                            <CornerLeftUp className="h-3 w-3 shrink-0" />
                            <span>
                              {t(
                                `Drop here to move outside "${l2.name}" (Level 2)`,
                                `Pustite sem pre presun mimo „${l2.name}“ (Podkategória L2)`,
                                `Engedje el ide a(z) „${l2.name}” csoporton kívülre helyezéshez (L2)`
                              )}
                            </span>
                          </div>
                        )}
                        {l2DropAfter && l2.children.length > 0 && !isDraggingChildOfL2 && (
                          <span className="pointer-events-none block h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
                        )}
                      </div>
                    );
                  })}

                  {isDraggingDescendantOfL1 && (
                    <div
                      data-testid={`drop-outside-group-${l1.id}`}
                      onDragOver={(e) => {
                        e.stopPropagation();
                        applyDropTarget(e, resolveCategoryPointerDrop(financialCategories, draggedCategoryId!, l1.id, 1, true));
                      }}
                      onDrop={handleCategoryDrop}
                      className={`mt-2 flex items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-1.5 text-caption font-semibold transition-colors ${
                        l1DropAfter
                          ? "border-entity-border bg-entity-subtle text-entity-text"
                          : "border-gray-300 bg-white text-gray-600"
                      }`}
                    >
                      <CornerLeftUp className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {t(
                          `Drop here to move outside "${l1.name}" (make Level 1)`,
                          `Pustite sem pre presun mimo „${l1.name}“ (Hlavná kategória L1)`,
                          `Engedje el ide a(z) „${l1.name}” csoporton kívülre helyezéshez (L1)`
                        )}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {l1DropAfter && l1.children.length > 0 && !isDraggingDescendantOfL1 && (
                <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
              )}
            </div>
          );
        })}

        {/* Drop zone: the end of the main categories */}
        {draggedCategoryId && (
          <div
            onDragOver={(e) => handleCategoryDragOver(e, null)}
            onDrop={handleCategoryDrop}
            className={`animate-in fade-in slide-in-from-bottom-1 duration-200 rounded-lg border-2 border-dashed px-4 py-3 text-center text-ui font-semibold transition-colors ${
              categoryDropTarget?.targetId === null
                ? "border-entity-border bg-entity-subtle text-entity-text"
                : "border-gray-200 text-gray-500"
            }`}
          >
            {t(
              "Drop here to make it a main category (L1) at the end",
              "Pustite sem — stane sa hlavnou kategóriou (L1) na konci zoznamu",
              "Engedje el ide — fő kategória (L1) lesz a lista végén"
            )}
          </div>
        )}
      </div>
    </SectionCard>
    </div>
  );
};
