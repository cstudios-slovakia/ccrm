import React, { useState, useMemo, useRef, useEffect } from "react";
import { SectionIcon } from "./icons/SectionIcon";
import { StickyHScrollbar } from "./ui/StickyHScrollbar";
import { useStickyTableHead } from "../hooks/useStickyTableHead";
import { useProgressiveSlice } from "../hooks/useProgressiveSlice";
import {
  Package,
  Boxes,
  Truck,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  AlertTriangle,
  Clock,
  Search,
  Plus,
  CheckCircle2,
  Building2,
  Phone,
  Mail,
  FileText,
  DollarSign,
  TrendingUp,
  BarChart3,
  Layers,
  ChevronDown,
  ChevronRight,
  Printer,
  Sparkles,
  RefreshCw,
  Edit2,
  Trash2,
  X,
  MapPin,
  AlertCircle,
  Barcode,
  ArrowUpDown,
  ArrowLeft,
  Save,
  Check,
  Tag,
  Upload,
  Camera,
  Loader2,
  Lock,
  Unlock,
  Link2,
  ShoppingCart,
  Calculator,
  UserCheck,
  Star,
  Warehouse as WarehouseIcon
} from "lucide-react";
import { CustomSelect } from "./ui/CustomSelect";
import { ClientSelect } from "./ui/ClientSelect";
import { CompanyLookupSpinner, CompanySuggestions } from "./ui/CompanySuggestions";
import { useCompanyLookup } from "../utils/useCompanyLookup";
import { fetchCompanyDetailsByCompanyId } from "../utils/companyRegistryApi";
import { registryCountryOf } from "../utils/companyRegistry";
import type { CompanyDetails, CompanyLookupField, CompanySuggestion } from "../utils/companyRegistry";
import { formatMoney, formatNumber } from "../utils/currency";
import { WarehouseDocMenu } from "./warehouse/WarehouseDocMenu";
import { slPlural } from "../utils/slPlural";
import { formatDateLocalized, formatTimestampLocalized, todayLocal, nowLocalDateTime } from "../utils/localTime";
import { isoDaysBetween } from "../utils/recurringExpenses";
import { nextWeightedAveragePrice } from "../utils/warehousePricing";
import { matchesItemQuery, packHint, type PriceLevel } from "../utils/priceLevels";
import { emptyExtrasForm, extrasFormFromItem, extrasFromForm, type ItemExtrasForm } from "../utils/warehouseItemForm";
import { getAvailableVatRates, getDefaultVatRate } from "../utils/vat";
import { nextDocumentNumber } from "../utils/documentNumbering";
import type { Language } from "../utils/translations";
import { FULL_MODULE_ACCESS, type ModuleAccess } from "../utils/permissions";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";

const formatCurrency = (val: number, lang: Language, currency?: string | null) =>
  formatMoney(val, currency, lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDec = (v: number, lang: Language) => formatNumber(v, lang, { maximumFractionDigits: 1 });
const fmtQty = (v: number, lang: Language) => formatNumber(v, lang, { maximumFractionDigits: 3 });

const getExpirationStatus = (expirationDate: string): { status: "expired" | "warning" | "ok"; daysRemaining: number } => {
  const daysRemaining = isoDaysBetween(todayLocal(), expirationDate.slice(0, 10));

  let status: "expired" | "warning" | "ok" = "ok";
  if (daysRemaining <= 0) {
    status = "expired";
  } else if (daysRemaining <= 30) {
    status = "warning";
  }

  return { status, daysRemaining };
};
import type {
  Warehouse,
  Supplier,
  WarehouseItem,
  WarehouseStock,
  WarehouseBatch,
  WarehouseMovement,
  WarehouseMovementItem,
  CompanyBillingSettings,
  Lead,
  UserProfile
} from "../types";
import { StatGrid, PageHeader, Tabs } from "./layout";
import { EntityBadge } from "./tremor";
import { entityAccentStyle } from "../utils/entityAccent";
import { WarehouseAnalyticsTab } from "./warehouse/WarehouseAnalyticsTab";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { useListFilter } from "../hooks/useListFilter";
import { PRODUCT_NAME } from "../utils/brand";

import { ResizableTh } from "./ui/ResizableTh";
import { useQuickAddRequest } from "../utils/quickAdd";
import { useOutsideDismiss, backdropDismiss } from "../hooks/useOutsideDismiss";
import { foldSearch } from "../utils/searchText";
interface WarehouseViewProps {
  systemLanguage: Language;
  systemCurrency: string | null;
  currentUser: UserProfile;
  warehouses: Warehouse[];
  setWarehouses: (updater: Warehouse[] | ((prev: Warehouse[]) => Warehouse[])) => void;
  suppliers: Supplier[];
  setSuppliers: (updater: Supplier[] | ((prev: Supplier[]) => Supplier[])) => void;
  warehouseItems: WarehouseItem[];
  setWarehouseItems: (updater: WarehouseItem[] | ((prev: WarehouseItem[]) => WarehouseItem[])) => void;
  warehouseStock: WarehouseStock[];
  setWarehouseStock: (updater: WarehouseStock[] | ((prev: WarehouseStock[]) => WarehouseStock[])) => void;
  warehouseBatches: WarehouseBatch[];
  setWarehouseBatches: (updater: WarehouseBatch[] | ((prev: WarehouseBatch[]) => WarehouseBatch[])) => void;
  warehouseMovements: WarehouseMovement[];
  setWarehouseMovements: (updater: WarehouseMovement[] | ((prev: WarehouseMovement[]) => WarehouseMovement[])) => void;
  leads: Lead[];
  users?: UserProfile[];
  onAddTimelineEvent?: (leadId: string, event: any) => void;
  access?: ModuleAccess;
  /** The configured price levels (Settings → Invoicing): each product can carry a price per level. */
  priceLevels?: PriceLevel[];
  /** Where the VAT rates and the company default VAT come from. */
  companyBillingSettings?: CompanyBillingSettings | null;
}

export const WarehouseView: React.FC<WarehouseViewProps> = ({
  systemLanguage,
  systemCurrency,
  currentUser,
  warehouses,
  setWarehouses: setWarehousesRaw,
  suppliers,
  setSuppliers: setSuppliersRaw,
  warehouseItems,
  setWarehouseItems: setWarehouseItemsRaw,
  warehouseStock,
  setWarehouseStock: setWarehouseStockRaw,
  warehouseBatches,
  setWarehouseBatches: setWarehouseBatchesRaw,
  warehouseMovements,
  setWarehouseMovements: setWarehouseMovementsRaw,
  leads,
  users = [],
  priceLevels = [],
  companyBillingSettings,
  onAddTimelineEvent: onAddTimelineEventRaw,
  access = FULL_MODULE_ACCESS
}) => {
  const brand = PRODUCT_NAME;
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const canEdit = access.edit;
  const canDelete = access.delete;
  const setWarehouses: typeof setWarehousesRaw = (u) => { if (!canEdit) return; setWarehousesRaw(u); };
  const setSuppliers: typeof setSuppliersRaw = (u) => { if (!canEdit) return; setSuppliersRaw(u); };
  const setWarehouseItems: typeof setWarehouseItemsRaw = (u) => { if (!canEdit) return; setWarehouseItemsRaw(u); };
  const setWarehouseStock: typeof setWarehouseStockRaw = (u) => { if (!canEdit) return; setWarehouseStockRaw(u); };
  const setWarehouseBatches: typeof setWarehouseBatchesRaw = (u) => { if (!canEdit) return; setWarehouseBatchesRaw(u); };
  const setWarehouseMovements: typeof setWarehouseMovementsRaw = (u) => { if (!canEdit) return; setWarehouseMovementsRaw(u); };
  const onAddTimelineEvent = onAddTimelineEventRaw
    ? ((leadId: string, event: any) => { if (!canEdit) return; onAddTimelineEventRaw(leadId, event); })
    : undefined;

  // Active Tab
  type TabType = "items" | "movements" | "warehouses" | "suppliers" | "batches" | "analytics";
  const [activeSubTab, setActiveSubTab] = useState<TabType>("items");
  const [issueWrapRef, issueWrapEl] = useStickyTableHead();
  const [itemsWrapRef, itemsWrapEl] = useStickyTableHead();

  // Filters
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useListFilter<string>("warehouse.category", "all");
  const [stockStatusFilter, setStockStatusFilter] = useListFilter<"all" | "in_stock" | "low_stock" | "out_of_stock">("warehouse.stockStatus", "all");
  const [movementTypeFilter, setMovementTypeFilter] = useListFilter<string>("warehouse.movementType", "all");

  // Modals & Navigation state
  const [selectedProductDetailId, setSelectedProductDetailId] = useState<string | "new" | null>(null);
  const [editingItem, setEditingItem] = useState<WarehouseItem | null>(null);

  // Compact Sticky Header state
  const [isHeaderStuck, setIsHeaderStuck] = useState(false);
  const [isCopiedProductUrl, setIsCopiedProductUrl] = useState(false);

  // Sync hash navigation with product detail / goods issue selection
  useEffect(() => {
    const handleHash = () => {
      const rawHash = window.location.hash.replace(/^#/, "");
      if (rawHash === "warehouse/issue/new" || rawHash === "warehouse/issue" || rawHash === "warehouse/new-issue") {
        if (!canEdit) {
          setIsGoodsIssueOpen(false);
          setSelectedProductDetailId(null);
        } else {
          setIsGoodsIssueOpen(true);
          setSelectedProductDetailId(null);
          setActiveSubTab("movements");
        }
      } else if (rawHash.startsWith("warehouse/") || rawHash.startsWith("warehouse-")) {
        setIsGoodsIssueOpen(false);
        const sub = rawHash.replace(/^warehouse[\/-]/, "");
        if (sub === "new") {
          setSelectedProductDetailId(canEdit ? "new" : null);
          setActiveSubTab("items");
        } else if (sub.startsWith("item-item-")) {
          // Handle legacy redundant prefix
          const itemId = sub.replace("item-", "");
          setSelectedProductDetailId(itemId);
          setActiveSubTab("items");
        } else if (sub && sub !== "items" && sub !== "movements" && sub !== "warehouses" && sub !== "suppliers" && sub !== "batches" && sub !== "analytics") {
          setSelectedProductDetailId(sub);
          setActiveSubTab("items");
        } else {
          setSelectedProductDetailId(null);
          if (sub === "movements" || sub === "warehouses" || sub === "suppliers" || sub === "batches" || sub === "analytics") {
            setActiveSubTab(sub as TabType);
          }
        }
      } else if (rawHash === "warehouse") {
        setIsGoodsIssueOpen(false);
        setSelectedProductDetailId(null);
      }
    };
    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, [canEdit]);

  // When selectedProductDetailId changes from URL, auto-populate itemForm.
  // The effect also re-runs whenever the stored items change (a pull, another
  // user, a purchase recorded on this very card). Re-seeding the whole form
  // then wiped whatever was typed but not saved yet; for the same product only
  // the fields the user has not touched take the new stored value.
  const seededItemFormRef = useRef<{ id: string; form: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (!selectedProductDetailId || selectedProductDetailId === "new") {
      seededItemFormRef.current = null;
      return;
    }
    {
      const item = warehouseItems.find(i => i.id === selectedProductDetailId || i.sku === selectedProductDetailId);
      if (item) {
        setEditingItem(item);
        const itemCats = getItemCategories(item);
        const fresh = {
          name: item.name,
          sku: item.sku,
          barcode: item.barcode || "",
          categories: itemCats.length > 0 ? itemCats : ["Veľkoformátové dosky"],
          unit: item.unit,
          minStock: item.minStock,
          optimalStock: item.optimalStock,
          defaultLocation: item.defaultLocation || "",
          hasExpiration: item.hasExpiration,
          imageUrl: item.imageUrl || "",
          defaultSellPrice: item.defaultSellPrice,
          avgPurchasePrice: item.avgPurchasePrice,
          description: item.description || "",
          extras: extrasFormFromItem(item)
        };
        const seeded = seededItemFormRef.current;
        seededItemFormRef.current = { id: selectedProductDetailId, form: fresh };
        if (!seeded || seeded.id !== selectedProductDetailId) {
          setItemForm(fresh);
          return;
        }
        setItemForm(prev => {
          const next: Record<string, unknown> = { ...prev };
          for (const [key, value] of Object.entries(fresh)) {
            if (JSON.stringify((prev as Record<string, unknown>)[key]) === JSON.stringify(seeded.form[key])) next[key] = value;
          }
          return next as typeof prev;
        });
      }
    }
  }, [selectedProductDetailId, warehouseItems]);

  // Monitor scroll on <main> scroll container to compact the sticky header
  useEffect(() => {
    if (selectedProductDetailId === null) {
      setIsHeaderStuck(false);
      return;
    }

    const mainEl = document.querySelector("main");
    if (!mainEl) return;

    const handleScroll = () => {
      setIsHeaderStuck(mainEl.scrollTop > 15);
    };

    setIsHeaderStuck(mainEl.scrollTop > 15);
    mainEl.addEventListener("scroll", handleScroll, { passive: true });
    return () => mainEl.removeEventListener("scroll", handleScroll);
  }, [selectedProductDetailId]);

  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  // Header "Add new" → Goods receipt (new item and goods issue arrive by hash).
  useQuickAddRequest(["goods_receipt"], () => { if (canEdit) setIsReceiptModalOpen(true); });
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  
  const [isWarehouseModalOpen, setIsWarehouseModalOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [warehouseForm, setWarehouseForm] = useState<{
    name: string;
    code: string;
    address: string;
    managerUserId: string;
    isDefault: boolean;
  }>({
    name: "",
    code: "",
    address: "",
    managerUserId: "",
    isDefault: false
  });

  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  
  const [selectedMovementForPrint, setSelectedMovementForPrint] = useState<WarehouseMovement | null>(null);
  const [expandedMovementId, setExpandedMovementId] = useState<string | null>(null);

  // Category Searchable Combobox State
  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);
  useOutsideDismiss(isCategoryDropdownOpen, categoryDropdownRef, () => setIsCategoryDropdownOpen(false));
  const [categorySearchQuery, setCategorySearchQuery] = useState("");
  const [customCategories, setCustomCategories] = useState<string[]>([]);

  // Product Image Upload State
  const [isImageUploading, setIsImageUploading] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);

  // Card Lock State (Hold 1s to unlock fixed product data)
  const [isProductCardLocked, setIsProductCardLocked] = useState(true);
  const [lockHoldProgress, setLockHoldProgress] = useState(0);
  const [isHoldingLock, setIsHoldingLock] = useState(false);
  const holdTimerRef = useRef<any>(null);
  const holdIntervalRef = useRef<any>(null);

  // Product Detail Tab Selector
  const [productDetailTab, setProductDetailTab] = useState<"statistics" | "warehouse" | "movements">("statistics");

  // Product Specific Purchase Modal (Príjem tovaru / Nákup)
  const [isProductPurchaseModalOpen, setIsProductPurchaseModalOpen] = useState(false);
  const [productPurchasePartnerId, setProductPurchasePartnerId] = useState<string>("");
  const [productPurchasePartnerSearch, setProductPurchasePartnerSearch] = useState<string>("");
  const [isProductPurchasePartnerOpen, setIsProductPurchasePartnerOpen] = useState(false);
  const purchasePartnerRef = useRef<HTMLDivElement>(null);
  useOutsideDismiss(isProductPurchasePartnerOpen, purchasePartnerRef, () => setIsProductPurchasePartnerOpen(false));
  const [productPurchaseWarehouseId, setProductPurchaseWarehouseId] = useState<string>("");
  const [productPurchaseAmount, setProductPurchaseAmount] = useState<number>(1);
  const [productPurchasePrice, setProductPurchasePrice] = useState<number>(0);
  const [productPurchaseBatchNumber, setProductPurchaseBatchNumber] = useState<string>("");
  const [productPurchaseExpirationDate, setProductPurchaseExpirationDate] = useState<string>("");
  const [productPurchaseNote, setProductPurchaseNote] = useState<string>("");

  // Product Specific Sale Modal (Výdaj tovaru / Predaj)
  const [isProductSaleModalOpen, setIsProductSaleModalOpen] = useState(false);
  const [productSalePartnerId, setProductSalePartnerId] = useState<string>("");
  const [productSalePartnerSearch, setProductSalePartnerSearch] = useState<string>("");
  const [isProductSalePartnerOpen, setIsProductSalePartnerOpen] = useState(false);
  const salePartnerRef = useRef<HTMLDivElement>(null);
  useOutsideDismiss(isProductSalePartnerOpen, salePartnerRef, () => setIsProductSalePartnerOpen(false));
  const [productSaleWarehouseId, setProductSaleWarehouseId] = useState<string>("");
  const [productSaleAmount, setProductSaleAmount] = useState<number>(1);
  const [productSalePrice, setProductSalePrice] = useState<number>(0);
  const [productSaleBatchId, setProductSaleBatchId] = useState<string>("");
  const [productSaleExpirationSearch, setProductSaleExpirationSearch] = useState<string>("");
  const [isProductSaleExpirationOpen, setIsProductSaleExpirationOpen] = useState(false);
  const saleExpirationRef = useRef<HTMLDivElement>(null);
  useOutsideDismiss(isProductSaleExpirationOpen, saleExpirationRef, () => setIsProductSaleExpirationOpen(false));
  const [productSaleNote, setProductSaleNote] = useState<string>("");

  // Form states for Product Modal
  const [itemForm, setItemForm] = useState<{
    name: string;
    sku: string;
    barcode: string;
    categories: string[];
    unit: string;
    minStock: number;
    optimalStock: number;
    defaultLocation: string;
    hasExpiration: boolean;
    imageUrl: string;
    defaultSellPrice: number;
    avgPurchasePrice: number;
    description: string;
    /** VAT, price levels, package size, weight and alternative codes, as typed. */
    extras: ItemExtrasForm;
  }>({
    name: "",
    sku: "",
    barcode: "",
    categories: ["Veľkoformátové dosky"],
    unit: "m²",
    minStock: 10,
    optimalStock: 50,
    defaultLocation: "A-01-RACK",
    hasExpiration: false,
    imageUrl: "",
    defaultSellPrice: 0,
    avgPurchasePrice: 0,
    description: "",
    extras: emptyExtrasForm()
  });

  // VAT choices of the product form: the configured rates, and the default shown on the "company default" option.
  const vatRatesForForm = useMemo(() => getAvailableVatRates(companyBillingSettings), [companyBillingSettings]);
  const defaultVatForForm = useMemo(() => getDefaultVatRate(companyBillingSettings), [companyBillingSettings]);

  // Form states for Supplier Modal
  const [supplierForm, setSupplierForm] = useState<{
    name: string;
    companyId: string;
    taxId: string;
    vatId: string;
    street: string;
    city: string;
    postalCode: string;
    country: string;
    email: string;
    phone: string;
    website: string;
    iban: string;
    swift: string;
    paymentDueDays: number;
    notes: string;
    contacts: { name: string; position: string; phone: string; email: string }[];
  }>({
    name: "",
    companyId: "",
    taxId: "",
    vatId: "",
    street: "",
    city: "",
    postalCode: "",
    country: "Slovakia",
    email: "",
    phone: "",
    website: "",
    iban: "",
    swift: "",
    paymentDueDays: 14,
    notes: "",
    contacts: [{ name: "", position: "", phone: "", email: "" }]
  });

  const [isAresLoading, setIsAresLoading] = useState(false);

  // Form states for Movement Modals (Receipt / Issue / Transfer)
  const [receiptWarehouseId, setReceiptWarehouseId] = useState<string>(warehouses[0]?.id || "wh-1");
  const [receiptSupplierId, setReceiptSupplierId] = useState<string>(suppliers[0]?.id || "");
  const [receiptNote, setReceiptNote] = useState<string>("");
  const [receiptItems, setReceiptItems] = useState<{
    itemId: string;
    quantity: number;
    unitPurchasePrice: number;
    batchNumber: string;
    expirationDate: string;
    note: string;
  }[]>([
    { itemId: warehouseItems[0]?.id || "", quantity: 1, unitPurchasePrice: warehouseItems[0]?.avgPurchasePrice || 0, batchNumber: "", expirationDate: "", note: "" }
  ]);

  // Dedicated Goods Issue (Výdajka) state & line items
  const [isGoodsIssueOpen, setIsGoodsIssueOpen] = useState<boolean>(false);
  const [issueDocumentNumber, setIssueDocumentNumber] = useState<string>("");
  const [issueDate, setIssueDate] = useState<string>(todayLocal());
  const [issueWarehouseId, setIssueWarehouseId] = useState<string>(warehouses[0]?.id || "wh-1");
  const [issueLeadId, setIssueLeadId] = useState<string>("");
  const [issueNote, setIssueNote] = useState<string>("");
  const [issueLogTimeline, setIssueLogTimeline] = useState<boolean>(true);
  const [productSearchQuery, setProductSearchQuery] = useState<string>("");
  const [isProductSearchDropdownOpen, setIsProductSearchDropdownOpen] = useState<boolean>(false);
  const [issueItems, setIssueItems] = useState<{
    id: string;
    itemId: string;
    batchId: string;
    quantity: number | string;
    baseSellPrice: number | string;
    discountPct: number | string;
    unitSellPrice: number | string;
    note: string;
  }[]>([]);

  const [transferSourceWh, setTransferSourceWh] = useState<string>(warehouses[0]?.id || "");
  const [transferTargetWh, setTransferTargetWh] = useState<string>(warehouses[1]?.id || "");
  const [transferItems, setTransferItems] = useState<{ itemId: string; quantity: number; note: string }[]>([
    { itemId: warehouseItems[0]?.id || "", quantity: 1, note: "" }
  ]);
  const [transferNote, setTransferNote] = useState<string>("");

  // Helper to get category list for an item (supports both array and comma-separated string)
  const getItemCategories = (item: { category?: string | null; categories?: string[] } | null | undefined): string[] => {
    if (!item) return [];
    if (Array.isArray(item.categories) && item.categories.length > 0) {
      return item.categories.filter(c => Boolean(c && c.trim()));
    }
    if (item.category) {
      return item.category.split(",").map(c => c.trim()).filter(Boolean);
    }
    return [];
  };

  // Categories list derived from items + defaults + custom categories
  const allCategories = useMemo(() => {
    const set = new Set<string>([
      "Veľkoformátové dosky",
      "Prírodný kameň",
      "Technický kameň",
      "Keramika & Gres",
      "Stavebná chémia",
      "Lepidlá a tmely",
      "Ošetrenie a údržba",
      "Náradie a spotrebný materiál"
    ]);
    warehouseItems.forEach(item => {
      getItemCategories(item).forEach(c => set.add(c));
    });
    customCategories.forEach(c => {
      if (c && c.trim()) set.add(c.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [warehouseItems, customCategories]);

  // One lookup per item. Scanning every stock row for every product made a
  // filter of a few thousand items walk millions of pairs.
  const stockByItemId = useMemo(() => {
    const map = new Map<string, typeof warehouseStock>();
    for (const row of warehouseStock) {
      const list = map.get(row.itemId);
      if (list) list.push(row);
      else map.set(row.itemId, [row]);
    }
    return map;
  }, [warehouseStock]);

  const warehouseItemsById = useMemo(() => new Map(warehouseItems.map(i => [i.id, i])), [warehouseItems]);
  const warehousesById = useMemo(() => new Map(warehouses.map(w => [w.id, w])), [warehouses]);
  const suppliersById = useMemo(() => new Map(suppliers.map(s => [s.id, s])), [suppliers]);
  const leadsById = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  const warehouseItemOptions = useMemo(
    () => warehouseItems.map(it => ({ value: it.id, label: `${it.name} (${it.sku})` })),
    [warehouseItems],
  );
  const warehouseItemUnitOptions = useMemo(
    () => warehouseItems.map(it => ({ value: it.id, label: `${it.name} (${it.sku}) - ${it.unit}` })),
    [warehouseItems],
  );
  const batchesByItemWarehouse = useMemo(() => {
    const map = new Map<string, typeof warehouseBatches>();
    for (const b of warehouseBatches) {
      if (b.currentQuantity <= 0) continue;
      const key = `${b.itemId}:${b.warehouseId}`;
      const list = map.get(key);
      if (list) list.push(b);
      else map.set(key, [b]);
    }
    return map;
  }, [warehouseBatches]);

  // Aggregate quantities helper per item (optionally filtered by warehouse)
  const getStockInfoForItem = (itemId: string, warehouseId?: string) => {
    let onHand = 0;
    let reserved = 0;
    let locations: string[] = [];

    const rows = stockByItemId.get(itemId);
    if (rows) for (const s of rows) {
      if (!warehouseId || warehouseId === "all" || s.warehouseId === warehouseId) {
        onHand += s.quantity;
        reserved += s.reservedQuantity;
        if (s.location && !locations.includes(s.location)) {
          locations.push(s.location);
        }
      }
    }

    return {
      onHand,
      reserved,
      available: Math.max(0, onHand - reserved),
      locations: locations.join(", ")
    };
  };

  // Metrics Calculations
  const metrics = useMemo(() => {
    let totalValuation = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    warehouseItems.forEach(item => {
      const stock = getStockInfoForItem(item.id, selectedWarehouseId);
      totalValuation += stock.onHand * (item.avgPurchasePrice || 0);
      if (stock.onHand === 0) {
        outOfStockCount++;
      } else if (stock.onHand <= item.minStock) {
        lowStockCount++;
      }
    });

    let monthlyInward = 0;
    let monthlyOutward = 0;
    let monthlyProfit = 0;

    const thisMonth = todayLocal().slice(0, 7);
    warehouseMovements.forEach(m => {
      if (m.status === "confirmed" && String(m.issuedAt || "").slice(0, 7) === thisMonth) {
        if (m.type === "inward") {
          monthlyInward += m.totalCostValue || 0;
        } else if (m.type === "outward") {
          monthlyOutward += m.totalSellValue || 0;
          monthlyProfit += m.totalProfitValue || 0;
        }
      }
    });

    const averageMarginPercent = monthlyOutward > 0 ? (monthlyProfit / monthlyOutward) * 100 : 0;

    return {
      totalValuation,
      itemCount: warehouseItems.length,
      lowStockCount,
      outOfStockCount,
      monthlyInward,
      monthlyOutward,
      monthlyProfit,
      averageMarginPercent
    };
  }, [warehouseItems, warehouseStock, warehouseMovements, selectedWarehouseId]);

  // Filtered Warehouse Items
  const filteredItems = useMemo(() => {
    return warehouseItems.filter(item => {
      // Warehouse filter
      const stock = getStockInfoForItem(item.id, selectedWarehouseId);

      // Status filter
      if (stockStatusFilter === "in_stock" && stock.onHand <= item.minStock) return false;
      if (stockStatusFilter === "low_stock" && (stock.onHand > item.minStock || stock.onHand === 0)) return false;
      if (stockStatusFilter === "out_of_stock" && stock.onHand > 0) return false;

      // Category filter (supports multiple categories per item)
      if (selectedCategory !== "all") {
        const itemCats = getItemCategories(item);
        if (!itemCats.includes(selectedCategory)) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = foldSearch(searchQuery);
        // name, SKU, barcode, alternative codes and the external id (see matchesItemQuery)
        const matchItem = matchesItemQuery(item, q);
        const itemCats = getItemCategories(item);
        const matchCat = itemCats.some(c => foldSearch(c).includes(q)) || (foldSearch(item.category).includes(q));
        if (!matchItem && !matchCat) return false;
      }

      return true;
    });
  }, [warehouseItems, stockByItemId, selectedWarehouseId, stockStatusFilter, selectedCategory, searchQuery]);

  const itemsSlice = useProgressiveSlice(filteredItems, {
    initial: 80,
    step: 80,
    resetKey: `${searchQuery}|${selectedCategory}|${stockStatusFilter}|${selectedWarehouseId}`,
  });

  // Filtered Movements
  const filteredMovements = useMemo(() => {
    return warehouseMovements.filter(m => {
      if (selectedWarehouseId !== "all" && m.warehouseId !== selectedWarehouseId && m.targetWarehouseId !== selectedWarehouseId) {
        return false;
      }
      if (movementTypeFilter !== "all" && m.type !== movementTypeFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = foldSearch(searchQuery);
        const matchDoc = foldSearch(m.documentNumber).includes(q);
        const matchNote = foldSearch(m.note).includes(q);
        const matchCreated = foldSearch(m.createdBy).includes(q);
        if (!matchDoc && !matchNote && !matchCreated) return false;
      }
      return true;
    });
  }, [warehouseMovements, selectedWarehouseId, movementTypeFilter, searchQuery]);

  const movementsSlice = useProgressiveSlice(filteredMovements, {
    initial: 80,
    step: 80,
    resetKey: `${searchQuery}|${movementTypeFilter}|${selectedWarehouseId}`,
  });

  // Batches with calculated status
  const batchesWithStatus = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return warehouseBatches.map(batch => {
      const item = warehouseItemsById.get(batch.itemId);
      const wh = warehousesById.get(batch.warehouseId);
      const expDate = new Date(batch.expirationDate);
      const diffTime = expDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      let status: "expired" | "warning" | "ok" = "ok";
      if (diffDays <= 0) {
        status = "expired";
      } else if (diffDays <= 30) {
        status = "warning";
      }

      return {
        ...batch,
        itemName: item?.name || t("Unknown Product", "Neznámy tovar", "Ismeretlen termék"),
        itemSku: item?.sku || "",
        itemUnit: item?.unit || "ks",
        warehouseName: wh?.name || batch.warehouseId,
        diffDays,
        status
      };
    }).sort((a, b) => new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime());
  }, [warehouseBatches, warehouseItemsById, warehousesById]);

  const batchesSlice = useProgressiveSlice(batchesWithStatus, {
    initial: 80,
    step: 80,
    resetKey: `${selectedWarehouseId}`,
  });

  // ------------------------------------------------------- company registry
  // The supplier form searches the same registers as the client forms: type a
  // name, IČO, DIČ or IČ DPH and pick a row, or press Auto-Fill with an IČO
  // already in the field. Sole traders (zrsr.sk) resolve like companies do.
  const supplierLookup = useCompanyLookup<CompanyLookupField>({ country: supplierForm.country });

  const searchSupplierRegistry = (field: CompanyLookupField, value: string) => {
    supplierLookup.search(field, value, supplierForm.country);
  };

  const applyRegistryToSupplier = (details: CompanyDetails) => {
    setSupplierForm(prev => ({
      ...prev,
      name: details.name || prev.name,
      companyId: details.companyId || prev.companyId,
      taxId: details.taxId || prev.taxId,
      vatId: details.vatId || prev.vatId,
      street: details.street || prev.street,
      city: details.city || prev.city,
      postalCode: details.postalCode || prev.postalCode,
      country: details.country || prev.country
    }));

    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t("Supplier details loaded from the business register.", "Údaje dodávateľa boli načítané z registra.", "A beszállító adatai betöltve a cégjegyzékből."));
    }
  };

  const handleSelectSupplierSuggestion = async (item: CompanySuggestion) => {
    if (!canEdit) return;
    const details = await supplierLookup.select(item, supplierForm.country);

    if (details) {
      applyRegistryToSupplier(details);
      return;
    }

    // Detail lookup failed — keep what the picked row already carried.
    setSupplierForm(prev => ({
      ...prev,
      name: item.name || prev.name,
      companyId: item.companyId || prev.companyId,
      taxId: item.taxId || prev.taxId,
      vatId: item.taxId ? `${registryCountryOf(prev.country) === "CZ" ? "CZ" : "SK"}${item.taxId}` : prev.vatId
    }));
    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t("Error loading company details.", "Chyba pri načítaní údajov z registra.", "Hiba a cégadatok betöltésekor."), "error");
    }
  };

  /** The Auto-Fill button: one IČO, no suggestion picked. */
  const handleFetchRegistry = async (icoInput: string) => {
    if (!canEdit) return;
    const ico = icoInput.replace(/\D+/g, "");
    if (ico.length < 6) {
      alert(t("Please enter a valid 8-digit IČO number.", "Zadajte platné 8-miestne IČO.", "Kérjük, adjon meg érvényes 8 jegyű adószámot."));
      return;
    }

    setIsAresLoading(true);
    try {
      // Without a country the number is tried against both registers — an
      // 8-digit IČO looks the same on either side of the border.
      const details = await fetchCompanyDetailsByCompanyId(ico, registryCountryOf(supplierForm.country) ? supplierForm.country : null);
      if (details) {
        applyRegistryToSupplier(details);
        return;
      }
      alert(t("Company not found in the Slovak or Czech business register.", "Spoločnosť sa nenašla v obchodnom registri (SR ani ČR).", "A vállalat nem található a cégjegyzékben."));
    } catch (err) {
      console.warn("Register fetch failed", err);
      alert(t("Lookup failed. Please enter details manually.", "Vyhľadávanie v registri zlyhalo. Vyplňte údaje ručne.", "A lekérdezés sikertelen."));
    } finally {
      setIsAresLoading(false);
    }
  };

  const handleOpenCreateItem = () => {
    if (!canEdit) return;
    setEditingItem(null);
    setItemForm({
      name: "",
      sku: `SKU-${Date.now().toString().slice(-4)}`,
      barcode: "",
      categories: [allCategories[0] || "Veľkoformátové dosky"],
      unit: "ks",
      minStock: 10,
      optimalStock: 50,
      defaultLocation: "A-01-RACK",
      hasExpiration: false,
      imageUrl: "",
      defaultSellPrice: 0,
      avgPurchasePrice: 0,
      description: "",
      extras: emptyExtrasForm()
    });
    setIsProductCardLocked(false);
    setIsCategoryDropdownOpen(false);
    setCategorySearchQuery("");
    setSelectedProductDetailId("new");
    window.location.hash = "warehouse/new";
  };

  const handleOpenEditItem = (item: WarehouseItem) => {
    setEditingItem(item);
    const itemCats = getItemCategories(item);
    setItemForm({
      name: item.name,
      sku: item.sku,
      barcode: item.barcode || "",
      categories: itemCats.length > 0 ? itemCats : ["Veľkoformátové dosky"],
      unit: item.unit,
      minStock: item.minStock,
      optimalStock: item.optimalStock,
      defaultLocation: item.defaultLocation || "",
      hasExpiration: item.hasExpiration,
      imageUrl: item.imageUrl || "",
      defaultSellPrice: item.defaultSellPrice,
      avgPurchasePrice: item.avgPurchasePrice,
      description: item.description || "",
      extras: extrasFormFromItem(item)
    });
    setIsProductCardLocked(true);
    setIsCategoryDropdownOpen(false);
    setCategorySearchQuery("");
    setSelectedProductDetailId(item.id);
    window.location.hash = `warehouse/${item.id}`;
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canEdit) return;
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert(t("Please select an image file (PNG, JPG, WEBP, SVG).", "Vyberte obrázkový súbor (PNG, JPG, WEBP, SVG).", "Kérjük, válasszon képfájlt."));
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setItemForm(prev => ({ ...prev, imageUrl: previewUrl }));
    setIsImageUploading(true);
    setImageUploadError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("eventId", `wh_item_${Date.now()}`);

      const res = await fetch("/upload.php", {
        method: "POST",
        body: formData
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || t("Upload failed", "Nahrávanie zlyhalo", "Feltöltés sikertelen"));
      }

      const data = await res.json();
      if (data.success && (data.filePath || data.fileName)) {
        const finalPath = data.filePath || `/uploads/${data.fileName}`;
        setItemForm(prev => ({ ...prev, imageUrl: finalPath }));
      }
    } catch (err: any) {
      console.error("Product image upload failed:", err);
      setImageUploadError(err.message || "Upload failed");
    } finally {
      setIsImageUploading(false);
    }
  };

  const startHoldToUnlock = () => {
    if (!canEdit) return;
    if (!isProductCardLocked) return;
    setIsHoldingLock(true);
    setLockHoldProgress(0);

    const startTime = Date.now();
    const duration = 1000;

    if (holdIntervalRef.current) clearInterval(holdIntervalRef.current);
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);

    holdIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(100, (elapsed / duration) * 100);
      setLockHoldProgress(progress);
    }, 20);

    holdTimerRef.current = setTimeout(() => {
      setIsProductCardLocked(false);
      setIsHoldingLock(false);
      setLockHoldProgress(0);
      if (holdIntervalRef.current) clearInterval(holdIntervalRef.current);
      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(t("Product details unlocked for editing.", "Údaje tovaru boli odomknuté na úpravu.", "A termékadatok feloldva szerkesztésre."));
      }
    }, duration);
  };

  const cancelHoldToUnlock = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setIsHoldingLock(false);
    setLockHoldProgress(0);
  };

  // Joint Partners (Suppliers) & Clients (Leads) List
  const jointPartnersAndClients = useMemo(() => {
    const list: Array<{ id: string; name: string; type: "partner" | "client"; subtext: string }> = [];
    suppliers.forEach(s => {
      list.push({
        id: `sup_${s.id}`,
        name: s.name,
        type: "partner",
        subtext: s.companyId ? `IČO: ${s.companyId} · ${s.city || t("Supplier / Partner", "Dodávateľ / Partner", "Beszállító / Partner")}` : (s.city || t("Supplier / Partner", "Dodávateľ / Partner", "Beszállító / Partner"))
      });
    });
    leads.forEach(l => {
      list.push({
        id: `lead_${l.id}`,
        name: l.name,
        type: "client",
        subtext: l.clientType === "partner" ? t("B2B Partner", "B2B Partner", "Partner") : (l.city ? `${l.city} · ${t("Client / Customer", "Klient / Odberateľ", "Ügyfél")}` : t("Client / Customer", "Klient / Odberateľ", "Ügyfél"))
      });
    });
    return list;
  }, [suppliers, leads, t]);

  const handleOpenProductPurchaseModal = () => {
    if (!canEdit) return;
    const currentItem = warehouseItems.find(i => i.id === selectedProductDetailId);
    if (!currentItem) return;
    setProductPurchasePartnerId(suppliers[0] ? `sup_${suppliers[0].id}` : (leads[0] ? `lead_${leads[0].id}` : ""));
    setProductPurchasePartnerSearch("");
    setIsProductPurchasePartnerOpen(false);
    setProductPurchaseWarehouseId(warehouses[0]?.id || "");
    setProductPurchaseAmount(1);
    setProductPurchasePrice(currentItem.avgPurchasePrice || 0);
    setProductPurchaseBatchNumber(`BAT-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`);
    setProductPurchaseExpirationDate("");
    setProductPurchaseNote("");
    setIsProductPurchaseModalOpen(true);
  };

  const handleOpenProductSaleModal = () => {
    if (!canEdit) return;
    const currentItem = warehouseItems.find(i => i.id === selectedProductDetailId);
    if (!currentItem) return;
    setProductSalePartnerId(leads[0] ? `lead_${leads[0].id}` : (suppliers[0] ? `sup_${suppliers[0].id}` : ""));
    setProductSalePartnerSearch("");
    setIsProductSalePartnerOpen(false);
    setProductSaleWarehouseId(warehouses[0]?.id || "");
    setProductSaleAmount(1);
    setProductSalePrice(currentItem.defaultSellPrice || 0);
    setProductSaleBatchId("");
    setProductSaleExpirationSearch("");
    setIsProductSaleExpirationOpen(false);
    setProductSaleNote("");
    setIsProductSaleModalOpen(true);
  };

  const handleSaveProductPurchase = () => {
    if (!canEdit) return;
    const currentItem = warehouseItems.find(i => i.id === selectedProductDetailId);
    if (!currentItem) return;
    if (productPurchaseAmount <= 0) {
      alert(t("Please enter a valid quantity.", "Zadajte platné množstvo.", "Kérjük, adjon meg érvényes mennyiséget."));
      return;
    }

    let supplierId: string | null = null;
    let leadId: string | null = null;
    if (productPurchasePartnerId.startsWith("sup_")) {
      supplierId = productPurchasePartnerId.replace("sup_", "");
    } else if (productPurchasePartnerId.startsWith("lead_")) {
      leadId = productPurchasePartnerId.replace("lead_", "");
    }

    const docNum = nextDocumentNumber(warehouseMovements.filter(m => m.type === "inward").map(m => m.documentNumber), "PRI", new Date().getFullYear());
    const movId = `mov-${Date.now()}`;
    const totalCost = Number(productPurchaseAmount) * Number(productPurchasePrice);

    const movementItem: WarehouseMovementItem = {
      id: `mvi-${Date.now()}-0`,
      movementId: movId,
      itemId: currentItem.id,
      batchId: productPurchaseBatchNumber.trim() ? `bat-${Date.now()}` : null,
      quantity: Number(productPurchaseAmount),
      unitPurchasePrice: Number(productPurchasePrice),
      unitSellPrice: currentItem.defaultSellPrice || 0,
      totalPrice: totalCost,
      expirationDate: productPurchaseExpirationDate || null,
      note: productPurchaseNote || null
    };

    const newMovement: WarehouseMovement = {
      id: movId,
      documentNumber: docNum,
      type: "inward",
      status: "confirmed",
      warehouseId: productPurchaseWarehouseId,
      targetWarehouseId: null,
      supplierId: supplierId,
      leadId: leadId,
      totalCostValue: totalCost,
      totalSellValue: 0,
      totalProfitValue: 0,
      createdBy: currentUser.email,
      note: productPurchaseNote.trim() || null,
      fileName: null,
      filePath: null,
      issuedAt: nowLocalDateTime(),
      createdAt: nowLocalDateTime(),
      items: [movementItem]
    };

    setWarehouseMovements(prev => [newMovement, ...prev]);

    const totalOnHand = warehouseStock.filter(s => s.itemId === currentItem.id).reduce((sum, s) => sum + s.quantity, 0);
    const oldAvgPrice = currentItem.avgPurchasePrice || 0;
    const newWapPrice = nextWeightedAveragePrice(totalOnHand, oldAvgPrice, Number(productPurchaseAmount), Number(productPurchasePrice));

    setWarehouseItems(prev => prev.map(i => i.id === currentItem.id ? {
      ...i,
      avgPurchasePrice: newWapPrice,
      lastPurchasePrice: Number(productPurchasePrice)
    } : i));
    setItemForm(prev => ({ ...prev, avgPurchasePrice: newWapPrice }));

    setWarehouseStock(prev => {
      const exists = prev.some(s => s.warehouseId === productPurchaseWarehouseId && s.itemId === currentItem.id);
      if (exists) {
        return prev.map(s => s.warehouseId === productPurchaseWarehouseId && s.itemId === currentItem.id ? {
          ...s,
          quantity: s.quantity + Number(productPurchaseAmount)
        } : s);
      } else {
        return [...prev, {
          id: `stk-${Date.now()}`,
          warehouseId: productPurchaseWarehouseId,
          itemId: currentItem.id,
          quantity: Number(productPurchaseAmount),
          reservedQuantity: 0,
          location: currentItem.defaultLocation || "A-01-RACK"
        }];
      }
    });

    if (productPurchaseBatchNumber.trim() || productPurchaseExpirationDate) {
      const newBatch: WarehouseBatch = {
        id: movementItem.batchId || `bat-${Date.now()}`,
        itemId: currentItem.id,
        warehouseId: productPurchaseWarehouseId,
        batchNumber: productPurchaseBatchNumber.trim() || `BAT-${Date.now().toString().slice(-4)}`,
        expirationDate: productPurchaseExpirationDate || new Date(Date.now() + 365*24*60*60*1000).toISOString().slice(0, 10),
        initialQuantity: Number(productPurchaseAmount),
        currentQuantity: Number(productPurchaseAmount),
        purchasePrice: Number(productPurchasePrice),
        createdAt: new Date().toISOString().slice(0, 19).replace("T", " ")
      };
      setWarehouseBatches(prev => [newBatch, ...prev]);
    }

    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t(`Purchase receipt ${docNum} logged successfully.`, `Príjemka ${docNum} bola úspešne zaevidovaná.`, `A(z) ${docNum} bevételezés rögzítve.`));
    }

    setIsProductPurchaseModalOpen(false);
    setProductPurchaseNote("");
  };

  const handleSaveProductSale = () => {
    if (!canEdit) return;
    const currentItem = warehouseItems.find(i => i.id === selectedProductDetailId);
    if (!currentItem) return;
    if (productSaleAmount <= 0) {
      alert(t("Please enter a valid quantity.", "Zadajte platné množstvo.", "Kérjük, adjon meg érvényes mennyiséget."));
      return;
    }

    const stock = getStockInfoForItem(currentItem.id, productSaleWarehouseId);
    if (productSaleAmount > stock.available) {
      alert(t(
        `Insufficient stock for "${currentItem.name}". Available: ${stock.available} ${currentItem.unit}, Requested: ${productSaleAmount}`,
        `Nedostatočný stav zásob pre "${currentItem.name}". Dostupné: ${stock.available} ${currentItem.unit}, Požadované: ${productSaleAmount}`,
        `Nincs elegendő készlet a(z) "${currentItem.name}" termékből.`
      ));
      return;
    }

    let supplierId: string | null = null;
    let leadId: string | null = null;
    if (productSalePartnerId.startsWith("sup_")) {
      supplierId = productSalePartnerId.replace("sup_", "");
    } else if (productSalePartnerId.startsWith("lead_")) {
      leadId = productSalePartnerId.replace("lead_", "");
    }

    const docNum = nextDocumentNumber(warehouseMovements.filter(m => m.type === "outward").map(m => m.documentNumber), "VYD", new Date().getFullYear());
    const movId = `mov-${Date.now()}`;
    const unitCost = currentItem.avgPurchasePrice || 0;
    const totalCost = Number(productSaleAmount) * unitCost;
    const totalSell = Number(productSaleAmount) * Number(productSalePrice);

    const movementItem: WarehouseMovementItem = {
      id: `mvi-${Date.now()}-0`,
      movementId: movId,
      itemId: currentItem.id,
      batchId: productSaleBatchId || null,
      quantity: Number(productSaleAmount),
      unitPurchasePrice: unitCost,
      unitSellPrice: Number(productSalePrice),
      totalPrice: totalSell,
      expirationDate: null,
      note: productSaleNote || null
    };

    const newMovement: WarehouseMovement = {
      id: movId,
      documentNumber: docNum,
      type: "outward",
      status: "confirmed",
      warehouseId: productSaleWarehouseId,
      targetWarehouseId: null,
      supplierId: supplierId,
      leadId: leadId,
      totalCostValue: totalCost,
      totalSellValue: totalSell,
      totalProfitValue: totalSell - totalCost,
      createdBy: currentUser.email,
      note: productSaleNote.trim() || null,
      fileName: null,
      filePath: null,
      issuedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      createdAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      items: [movementItem]
    };

    setWarehouseMovements(prev => [newMovement, ...prev]);

    setWarehouseStock(prev => prev.map(s => s.warehouseId === productSaleWarehouseId && s.itemId === currentItem.id ? {
      ...s,
      quantity: Math.max(0, s.quantity - Number(productSaleAmount))
    } : s));

    if (productSaleBatchId) {
      setWarehouseBatches(prev => prev.map(b => b.id === productSaleBatchId ? {
        ...b,
        currentQuantity: Math.max(0, b.currentQuantity - Number(productSaleAmount))
      } : b));
    }

    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t(`Sale issue ${docNum} logged successfully.`, `Výdajka ${docNum} bola úspešne zaevidovaná.`, `A(z) ${docNum} kiadás rögzítve.`));
    }

    setIsProductSaleModalOpen(false);
    setProductSaleNote("");
    setProductSaleBatchId("");
  };

  const handleDeleteItem = (itemId: string) => {
    if (!canDelete) return;
    const item = warehouseItems.find(i => i.id === itemId);
    if (!item) return;
    // The product's stock rows go with it and cascade on the server too, so
    // both are held back together until the undo window closes.
    deleteRecordsWithUndo({
      collection: "warehouseItems",
      allRecords: warehouseItems,
      targets: [item],
      setRecords: setWarehouseItems,
      cascade: [{
        collection: "warehouseStock",
        all: warehouseStock,
        targets: warehouseStock.filter(s => s.itemId === itemId),
        set: setWarehouseStock,
      }],
      lang: systemLanguage,
      entity: "product",
      titleOf: i => i.name || itemId,
      applyExtra: () => {
        setSelectedProductDetailId(null);
        setEditingItem(null);
        window.location.hash = "warehouse";
      },
    });
  };

  // Save / Update Item handler
  const handleSaveItem = () => {
    if (!canEdit) return;
    if (!itemForm.name.trim() || !itemForm.sku.trim()) {
      alert(t("Please fill in Product Name and SKU.", "Vyplňte názov tovaru a SKU kód.", "Kérjük, töltse ki a termék nevét és a cikkszámot."));
      return;
    }

    if (editingItem) {
      // Update existing item
      const hasStockOnHand = getStockInfoForItem(editingItem.id).onHand > 0;
      const updated: WarehouseItem = {
        ...editingItem,
        name: itemForm.name.trim(),
        sku: itemForm.sku.trim(),
        barcode: itemForm.barcode.trim() || null,
        category: itemForm.categories.join(", ") || null,
        categories: itemForm.categories.length > 0 ? itemForm.categories : [t("Uncategorized", "Bez kategórie", "Kategória nélkül")],
        unit: itemForm.unit.trim() || "ks",
        minStock: Number(itemForm.minStock) || 0,
        optimalStock: Number(itemForm.optimalStock) || 0,
        defaultLocation: itemForm.defaultLocation.trim() || null,
        hasExpiration: itemForm.hasExpiration,
        imageUrl: itemForm.imageUrl.trim() || null,
        defaultSellPrice: Number(itemForm.defaultSellPrice) || 0,
        // A typed WAP would silently re-value every unit already on hand with
        // no date, no movement and no trace — once stock exists it can only
        // move through a dated purchase/receipt/revaluation.
        avgPurchasePrice: hasStockOnHand ? editingItem.avgPurchasePrice : (Number(itemForm.avgPurchasePrice) || 0),
        description: itemForm.description.trim() || null,
        ...extrasFromForm(itemForm.extras)
      };

      setWarehouseItems(prev => prev.map(it => it.id === editingItem.id ? updated : it));
      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(t("Product updated successfully.", "Tovar bol úspešne upravený.", "A termék sikeresen módosítva."));
      }
    } else {
      // Create new item
      const newItemId = `item-${Date.now()}`;
      const newItem: WarehouseItem = {
        id: newItemId,
        name: itemForm.name.trim(),
        sku: itemForm.sku.trim(),
        barcode: itemForm.barcode.trim() || null,
        category: itemForm.categories.join(", ") || null,
        categories: itemForm.categories.length > 0 ? itemForm.categories : [t("Uncategorized", "Bez kategórie", "Kategória nélkül")],
        unit: itemForm.unit.trim() || "ks",
        minStock: Number(itemForm.minStock) || 0,
        optimalStock: Number(itemForm.optimalStock) || 0,
        defaultLocation: itemForm.defaultLocation.trim() || null,
        hasExpiration: itemForm.hasExpiration,
        imageUrl: itemForm.imageUrl.trim() || null,
        defaultSellPrice: Number(itemForm.defaultSellPrice) || 0,
        avgPurchasePrice: Number(itemForm.avgPurchasePrice) || 0,
        lastPurchasePrice: Number(itemForm.avgPurchasePrice) || 0,
        description: itemForm.description.trim() || null,
        ...extrasFromForm(itemForm.extras),
        createdAt: new Date().toISOString().slice(0, 19).replace("T", " ")
      };

      setWarehouseItems(prev => [newItem, ...prev]);

      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(t("New product created successfully.", "Nový tovar bol úspešne pridaný.", "Új termék sikeresen hozzáadva."));
      }
    }

    setSelectedProductDetailId(null);
    setEditingItem(null);
    window.location.hash = "warehouse";
  };

  // Save / Update Supplier handler
  const handleSaveSupplier = () => {
    if (!canEdit) return;
    if (!supplierForm.name.trim()) {
      alert(t("Please enter supplier company name.", "Zadajte názov dodávateľa.", "Adja meg a szállító nevét."));
      return;
    }

    if (editingSupplier) {
      const updated: Supplier = {
        ...editingSupplier,
        name: supplierForm.name.trim(),
        companyId: supplierForm.companyId.trim() || null,
        taxId: supplierForm.taxId.trim() || null,
        vatId: supplierForm.vatId.trim() || null,
        street: supplierForm.street.trim() || null,
        city: supplierForm.city.trim() || null,
        postalCode: supplierForm.postalCode.trim() || null,
        country: supplierForm.country.trim() || "Slovakia",
        email: supplierForm.email.trim() || null,
        phone: supplierForm.phone.trim() || null,
        website: supplierForm.website.trim() || null,
        iban: supplierForm.iban.trim() || null,
        swift: supplierForm.swift.trim() || null,
        paymentDueDays: Number(supplierForm.paymentDueDays) || 14,
        notes: supplierForm.notes.trim() || null,
        contacts: supplierForm.contacts.filter(c => c.name.trim() !== "")
      };

      setSuppliers(prev => prev.map(s => s.id === editingSupplier.id ? updated : s));
    } else {
      const newSupId = `sup-${Date.now()}`;
      const newSup: Supplier = {
        id: newSupId,
        name: supplierForm.name.trim(),
        companyId: supplierForm.companyId.trim() || null,
        taxId: supplierForm.taxId.trim() || null,
        vatId: supplierForm.vatId.trim() || null,
        street: supplierForm.street.trim() || null,
        city: supplierForm.city.trim() || null,
        postalCode: supplierForm.postalCode.trim() || null,
        country: supplierForm.country.trim() || "Slovakia",
        email: supplierForm.email.trim() || null,
        phone: supplierForm.phone.trim() || null,
        website: supplierForm.website.trim() || null,
        iban: supplierForm.iban.trim() || null,
        swift: supplierForm.swift.trim() || null,
        paymentDueDays: Number(supplierForm.paymentDueDays) || 14,
        notes: supplierForm.notes.trim() || null,
        contacts: supplierForm.contacts.filter(c => c.name.trim() !== ""),
        createdAt: new Date().toISOString().slice(0, 19).replace("T", " ")
      };

      setSuppliers(prev => [newSup, ...prev]);
    }

    setIsSupplierModalOpen(false);
    setEditingSupplier(null);
  };

  // Delete Supplier handler
  const handleDeleteSupplier = (supplierId: string) => {
    if (!canDelete) return;
    const sup = suppliers.find(s => s.id === supplierId);
    if (!sup) return;
    deleteRecordsWithUndo({
      collection: "suppliers",
      allRecords: suppliers,
      targets: [sup],
      setRecords: setSuppliers,
      lang: systemLanguage,
      entity: "supplier",
      titleOf: s => s.name,
      applyExtra: () => {
        if (editingSupplier?.id === supplierId) {
          setIsSupplierModalOpen(false);
          setEditingSupplier(null);
        }
      },
    });
  };

  // Save / Update Warehouse handler
  const handleSaveWarehouse = () => {
    if (!canEdit) return;
    if (!warehouseForm.name.trim()) {
      alert(t("Please enter warehouse name.", "Zadajte názov skladu.", "Adja meg a raktár nevét."));
      return;
    }
    if (!warehouseForm.code.trim()) {
      alert(t("Please enter warehouse code.", "Zadajte kód skladu.", "Adja meg a raktár kódját."));
      return;
    }

    const sanitizedCode = warehouseForm.code.trim().toUpperCase();

    // Check code uniqueness
    const duplicate = warehouses.find(w => w.code.toUpperCase() === sanitizedCode && w.id !== editingWarehouse?.id);
    if (duplicate) {
      alert(t("A warehouse with this code already exists.", "Sklad s týmto kódom už existuje.", "Már létezik raktár ezzel a kóddal."));
      return;
    }

    if (editingWarehouse) {
      const updated: Warehouse = {
        ...editingWarehouse,
        name: warehouseForm.name.trim(),
        code: sanitizedCode,
        address: warehouseForm.address.trim() || null,
        managerUserId: warehouseForm.managerUserId.trim() || null,
        isDefault: warehouseForm.isDefault
      };

      setWarehouses(prev => prev.map(w => {
        if (w.id === editingWarehouse.id) return updated;
        if (warehouseForm.isDefault) return { ...w, isDefault: false };
        return w;
      }));
    } else {
      const newWhId = `wh-${Date.now()}`;
      const newWh: Warehouse = {
        id: newWhId,
        name: warehouseForm.name.trim(),
        code: sanitizedCode,
        address: warehouseForm.address.trim() || null,
        managerUserId: warehouseForm.managerUserId.trim() || null,
        isDefault: warehouses.length === 0 ? true : warehouseForm.isDefault,
        createdAt: new Date().toISOString().slice(0, 19).replace("T", " ")
      };

      setWarehouses(prev => {
        const next = newWh.isDefault ? prev.map(w => ({ ...w, isDefault: false })) : prev;
        return [...next, newWh];
      });
    }

    setIsWarehouseModalOpen(false);
    setEditingWarehouse(null);
  };

  // Delete Warehouse handler
  const handleDeleteWarehouse = (warehouseId: string) => {
    if (!canDelete) return;
    const wh = warehouses.find(w => w.id === warehouseId);
    if (!wh) return;

    if (warehouses.length <= 1) {
      alert(t("You must keep at least one warehouse in the system.", "V systéme musí zostať aspoň jeden sklad.", "Legalább egy raktárnak kell lennie a rendszerben."));
      return;
    }

    // Check if warehouse has active stock
    const activeStock = warehouseStock.filter(s => s.warehouseId === warehouseId && s.quantity > 0);
    if (activeStock.length > 0) {
      const totalQty = activeStock.reduce((sum, s) => sum + s.quantity, 0);
      alert(t(
        `Cannot delete warehouse "${wh.name}" because it contains ${totalQty} units of stock. Please transfer or issue the stock first.`,
        `Sklad "${wh.name}" nie je možné vymazať, pretože obsahuje ${totalQty} kusov tovaru. Najprv tovar presuňte alebo odpíšte.`,
        `A(z) "${wh.name}" raktár nem törölhető, mert ${totalQty} db terméket tartalmaz. Előbb helyezze át a készletet.`
      ));
      return;
    }

    const remainingWarehouses = warehouses.filter(w => w.id !== warehouseId);
    // The deleted warehouse may have been the default; the first one left takes over.
    const newDefaultId = wh.isDefault && remainingWarehouses.length > 0 ? remainingWarehouses[0].id : null;
    deleteRecordsWithUndo({
      collection: "warehouses",
      allRecords: warehouses,
      targets: [wh],
      setRecords: setWarehouses,
      cascade: [{
        collection: "warehouseStock",
        all: warehouseStock,
        targets: warehouseStock.filter(s => s.warehouseId === warehouseId),
        set: setWarehouseStock,
      }],
      lang: systemLanguage,
      entity: "warehouse",
      titleOf: w => w.name,
      applyExtra: () => {
        if (newDefaultId) {
          setWarehouses(prev => prev.map(w => (w.id === newDefaultId ? { ...w, isDefault: true } : w)));
        }
        if (selectedWarehouseId === warehouseId) setSelectedWarehouseId("all");
      },
      revertExtra: () => {
        if (newDefaultId) {
          setWarehouses(prev => prev.map(w => (w.id === newDefaultId ? { ...w, isDefault: false } : w)));
        }
      },
    });
  };

  // Set Default Warehouse
  const handleSetDefaultWarehouse = (warehouseId: string) => {
    if (!canEdit) return;
    setWarehouses(prev => prev.map(w => ({
      ...w,
      isDefault: w.id === warehouseId
    })));
  };

  // Submit New Receipt (Príjemka - PRI)
  const handleCreateReceipt = () => {
    if (!canEdit) return;
    const validItems = receiptItems.filter(it => it.itemId && it.quantity > 0);
    if (validItems.length === 0) {
      alert(t("Please add at least one item with valid quantity.", "Pridajte aspoň jednu položku s platným množstvom.", "Kérjük, adjon hozzá legalább egy érvényes tételt."));
      return;
    }

    const docNum = nextDocumentNumber(warehouseMovements.filter(m => m.type === "inward").map(m => m.documentNumber), "PRI", new Date().getFullYear());
    const movId = `mov-${Date.now()}`;

    let totalCost = 0;
    let totalSell = 0;

    const movementItems: WarehouseMovementItem[] = validItems.map((v, idx) => {
      const item = warehouseItems.find(i => i.id === v.itemId);
      const unitCost = Number(v.unitPurchasePrice) || 0;
      const unitSell = item?.defaultSellPrice || 0;
      const lineCost = v.quantity * unitCost;
      totalCost += lineCost;
      totalSell += v.quantity * unitSell;

      return {
        id: `mvi-${Date.now()}-${idx}`,
        movementId: movId,
        itemId: v.itemId,
        batchId: v.batchNumber ? `bat-${Date.now()}-${idx}` : null,
        quantity: Number(v.quantity),
        unitPurchasePrice: unitCost,
        unitSellPrice: unitSell,
        totalPrice: lineCost,
        expirationDate: v.expirationDate || null,
        note: v.note || null
      };
    });

    const newMovement: WarehouseMovement = {
      id: movId,
      documentNumber: docNum,
      type: "inward",
      status: "confirmed",
      warehouseId: receiptWarehouseId,
      targetWarehouseId: null,
      supplierId: receiptSupplierId || null,
      leadId: null,
      totalCostValue: totalCost,
      totalSellValue: totalSell,
      totalProfitValue: totalSell - totalCost,
      createdBy: currentUser.email,
      note: receiptNote.trim() || null,
      fileName: null,
      filePath: null,
      issuedAt: nowLocalDateTime(),
      createdAt: nowLocalDateTime(),
      items: movementItems
    };

    // Update Movements state
    setWarehouseMovements(prev => [newMovement, ...prev]);

    // Update physical Stock & Recalculate WAP (Weighted Average Purchase price)
    validItems.forEach(v => {
      const item = warehouseItems.find(i => i.id === v.itemId);
      if (!item) return;

      const totalOnHand = getStockInfoForItem(v.itemId).onHand;
      const oldAvg = item.avgPurchasePrice || 0;
      const newQty = Number(v.quantity);
      const newPrice = Number(v.unitPurchasePrice);

      const newWap = nextWeightedAveragePrice(totalOnHand, oldAvg, newQty, newPrice);

      setWarehouseItems(prev => prev.map(it => it.id === v.itemId ? {
        ...it,
        avgPurchasePrice: newWap,
        lastPurchasePrice: newPrice
      } : it));

      // Increase warehouse stock
      setWarehouseStock(prev => {
        const exists = prev.some(s => s.warehouseId === receiptWarehouseId && s.itemId === v.itemId);
        if (exists) {
          return prev.map(s => s.warehouseId === receiptWarehouseId && s.itemId === v.itemId ? {
            ...s,
            quantity: s.quantity + newQty
          } : s);
        } else {
          return [...prev, {
            warehouseId: receiptWarehouseId,
            itemId: v.itemId,
            quantity: newQty,
            reservedQuantity: 0,
            location: item.defaultLocation || null
          }];
        }
      });

      // If batch number / expiration supplied, register new batch
      if (v.batchNumber && v.expirationDate) {
        const newBatch: WarehouseBatch = {
          id: `bat-${Date.now()}-${v.itemId}`,
          itemId: v.itemId,
          warehouseId: receiptWarehouseId,
          batchNumber: v.batchNumber,
          expirationDate: v.expirationDate,
          initialQuantity: newQty,
          currentQuantity: newQty,
          purchasePrice: newPrice,
          createdAt: new Date().toISOString().slice(0, 19).replace("T", " ")
        };
        setWarehouseBatches(prev => [newBatch, ...prev]);
      }
    });

    setIsReceiptModalOpen(false);
    setReceiptItems([{ itemId: warehouseItems[0]?.id || "", quantity: 1, unitPurchasePrice: warehouseItems[0]?.avgPurchasePrice || 0, batchNumber: "", expirationDate: "", note: "" }]);
    setReceiptNote("");
  };

  // ---------------------------------------------------------------------------
  // DEDICATED GOODS ISSUE (VÝDAJKA) LOGIC & HELPERS
  // ---------------------------------------------------------------------------
  const handleOpenGoodsIssue = (prefillItemId?: string) => {
    if (!canEdit) return;
    setIsGoodsIssueOpen(true);
    setSelectedProductDetailId(null);
    
    if (prefillItemId) {
      const initialItem = warehouseItems.find(i => i.id === prefillItemId);
      if (initialItem) {
        setIssueItems([
          {
            id: `gi-row-${Date.now()}-1`,
            itemId: initialItem.id,
            batchId: "",
            quantity: 1,
            baseSellPrice: initialItem.defaultSellPrice || 0,
            discountPct: 0,
            unitSellPrice: initialItem.defaultSellPrice || 0,
            note: ""
          }
        ]);
      } else {
        setIssueItems([]);
      }
    } else {
      setIssueItems([]);
    }

    setIssueDocumentNumber(nextDocumentNumber(warehouseMovements.filter(m => m.type === "outward").map(m => m.documentNumber), "VYD", new Date().getFullYear()));
    setIssueDate(todayLocal());
    setIssueNote("");
    setProductSearchQuery("");
    setIsProductSearchDropdownOpen(false);
    window.location.hash = "warehouse/issue/new";
  };

  const handleCloseGoodsIssue = () => {
    setIsGoodsIssueOpen(false);
    window.location.hash = "warehouse/movements";
  };

  const handleUpdateIssueRow = (rowId: string, patch: Partial<{
    itemId: string;
    batchId: string;
    quantity: number | string;
    baseSellPrice: number | string;
    discountPct: number | string;
    unitSellPrice: number | string;
    note: string;
  }>) => {
    if (!canEdit) return;
    setIssueItems(prev => prev.map(row => {
      if (row.id !== rowId) return row;
      const updated = { ...row, ...patch };

      if ("itemId" in patch) {
        const it = warehouseItems.find(i => i.id === patch.itemId);
        if (it) {
          updated.baseSellPrice = it.defaultSellPrice || 0;
          updated.discountPct = 0;
          updated.unitSellPrice = it.defaultSellPrice || 0;
          updated.batchId = "";
        }
      } else if ("discountPct" in patch) {
        if (patch.discountPct === "" || patch.discountPct === undefined) {
          updated.discountPct = "";
          updated.unitSellPrice = updated.baseSellPrice;
        } else {
          const disc = Math.min(100, Math.max(0, Number(patch.discountPct) || 0));
          updated.discountPct = patch.discountPct;
          const base = Number(updated.baseSellPrice) || 0;
          updated.unitSellPrice = Number((base * (1 - disc / 100)).toFixed(2));
        }
      } else if ("unitSellPrice" in patch) {
        if (patch.unitSellPrice === "" || patch.unitSellPrice === undefined) {
          updated.unitSellPrice = "";
        } else {
          const price = Math.max(0, Number(patch.unitSellPrice) || 0);
          updated.unitSellPrice = patch.unitSellPrice;
          const base = Number(updated.baseSellPrice) || 0;
          updated.discountPct = base > 0 
            ? Number((((base - price) / base) * 100).toFixed(1))
            : 0;
        }
      } else if ("baseSellPrice" in patch) {
        if (patch.baseSellPrice === "" || patch.baseSellPrice === undefined) {
          updated.baseSellPrice = "";
        } else {
          const base = Math.max(0, Number(patch.baseSellPrice) || 0);
          updated.baseSellPrice = patch.baseSellPrice;
          const disc = Number(updated.discountPct) || 0;
          updated.unitSellPrice = Number((base * (1 - disc / 100)).toFixed(2));
        }
      }

      return updated;
    }));
  };

  const handleAddProductToIssue = (item: WarehouseItem) => {
    if (!canEdit) return;
    const existing = issueItems.find(r => r.itemId === item.id);
    if (existing) {
      handleUpdateIssueRow(existing.id, { quantity: Number((Number(existing.quantity) + 1).toFixed(2)) });
    } else {
      const newRow = {
        id: `gi-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: item.id,
        batchId: "",
        quantity: 1,
        baseSellPrice: item.defaultSellPrice || 0,
        discountPct: 0,
        unitSellPrice: item.defaultSellPrice || 0,
        note: ""
      };
      setIssueItems(prev => [...prev, newRow]);
    }
    setProductSearchQuery("");
    setIsProductSearchDropdownOpen(false);
  };

  const handleAddEmptyIssueRow = () => {
    if (!canEdit) return;
    const defaultItem = warehouseItems[0];
    const newRow = {
      id: `gi-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: defaultItem?.id || "",
      batchId: "",
      quantity: 1,
      baseSellPrice: defaultItem?.defaultSellPrice || 0,
      discountPct: 0,
      unitSellPrice: defaultItem?.defaultSellPrice || 0,
      note: ""
    };
    setIssueItems(prev => [...prev, newRow]);
  };

  const handleRemoveIssueRow = (rowId: string) => {
    if (!canDelete) return;
    setIssueItems(prev => prev.filter(r => r.id !== rowId));
  };

  // Submit New Issue (Výdajka - VYD)
  const handleCreateIssue = () => {
    if (!canEdit) return;
    const validItems = issueItems.filter(it => it.itemId && Number(it.quantity) > 0);
    if (validItems.length === 0) {
      alert(t("Please add at least one item with valid quantity.", "Pridajte aspoň jednu položku s platným množstvom.", "Kérjük, adjon hozzá legalább egy érvényes tételt."));
      return;
    }

    // Stock availability verification
    for (const v of validItems) {
      const stock = getStockInfoForItem(v.itemId, issueWarehouseId);
      if (Number(v.quantity) > stock.available) {
        const item = warehouseItems.find(i => i.id === v.itemId);
        const proceed = window.confirm(t(
          `Notice: Available stock for "${item?.name || v.itemId}" in source warehouse is ${stock.available} ${item?.unit || "ks"} (requested: ${v.quantity} ${item?.unit || "ks"}). Do you want to proceed with dispatch?`,
          `Upozornenie: Dostupné množstvo pre "${item?.name || v.itemId}" v zdrojovom sklade je iba ${stock.available} ${item?.unit || "ks"} (požadované: ${v.quantity} ${item?.unit || "ks"}). Chcete pokračovať vo výdaji?`,
          `Figyelem: A rendelkezésre álló készlet nem elegendő. Folytatja a kiadást?`
        ));
        if (!proceed) return;
      }
    }

    const docNum = issueDocumentNumber.trim() || nextDocumentNumber(warehouseMovements.filter(m => m.type === "outward").map(m => m.documentNumber), "VYD", new Date().getFullYear());
    const movId = `mov-${Date.now()}`;

    let totalCost = 0;
    let totalSell = 0;

    const movementItems: WarehouseMovementItem[] = validItems.map((v, idx) => {
      const item = warehouseItems.find(i => i.id === v.itemId);
      const unitCost = item?.avgPurchasePrice || 0;
      const unitSell = Number(v.unitSellPrice) || 0;
      const lineCost = Number(v.quantity) * unitCost;
      const lineSell = Number(v.quantity) * unitSell;
      totalCost += lineCost;
      totalSell += lineSell;

      return {
        id: `mvi-${Date.now()}-${idx}`,
        movementId: movId,
        itemId: v.itemId,
        batchId: v.batchId || null,
        quantity: Number(v.quantity),
        unitPurchasePrice: unitCost,
        unitSellPrice: unitSell,
        totalPrice: lineSell,
        expirationDate: null,
        note: v.note || null
      };
    });

    const newMovement: WarehouseMovement = {
      id: movId,
      documentNumber: docNum,
      type: "outward",
      status: "confirmed",
      warehouseId: issueWarehouseId,
      targetWarehouseId: null,
      supplierId: null,
      leadId: issueLeadId || null,
      totalCostValue: totalCost,
      totalSellValue: totalSell,
      totalProfitValue: totalSell - totalCost,
      createdBy: currentUser.name || currentUser.email,
      note: issueNote.trim() || null,
      fileName: null,
      filePath: null,
      issuedAt: issueDate ? `${issueDate} ${new Date().toTimeString().slice(0, 8)}` : new Date().toISOString().slice(0, 19).replace("T", " "),
      createdAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      items: movementItems
    };

    // Update movements state
    setWarehouseMovements(prev => [newMovement, ...prev]);

    // Decrease physical stock
    validItems.forEach(v => {
      setWarehouseStock(prev => prev.map(s => s.warehouseId === issueWarehouseId && s.itemId === v.itemId ? {
        ...s,
        quantity: Math.max(0, s.quantity - Number(v.quantity))
      } : s));

      // If batch specified, decrease batch quantity
      if (v.batchId) {
        setWarehouseBatches(prev => prev.map(b => b.id === v.batchId ? {
          ...b,
          currentQuantity: Math.max(0, b.currentQuantity - Number(v.quantity))
        } : b));
      }
    });

    // Attach movement as a Sale to the client in CRM Timeline
    if (issueLeadId && issueLogTimeline && onAddTimelineEvent) {
      const client = leads.find(l => l.id === issueLeadId);
      const itemsSummary = validItems.map(v => {
        const it = warehouseItems.find(i => i.id === v.itemId);
        const discountVal = Number(v.discountPct) || 0;
        const discountText = discountVal > 0 ? ` (zľava ${discountVal}%)` : "";
        const unitPrice = Number(v.unitSellPrice) || 0;
        const qty = Number(v.quantity) || 0;
        return `• ${qty} ${it?.unit || "ks"} × ${it?.name || v.itemId} @ ${formatCurrency(unitPrice, systemLanguage, systemCurrency)}${discountText} = ${formatCurrency(qty * unitPrice, systemLanguage, systemCurrency)}`;
      }).join("\n");

      const sourceWh = warehouses.find(w => w.id === issueWarehouseId);

      const timelineEvent = {
        id: `ev-${Date.now()}`,
        // "sale" is not a timeline event type: sync.php stores unknown types as
        // "note", so the card showed as a sale until the first reload and as a
        // note afterwards. Log it as the note it is stored as; the sale total
        // travels in `amount`, which the server now reads back for notes too.
        type: "note",
        timestamp: issueDate ? `${issueDate} ${new Date().toTimeString().slice(0, 5)}` : new Date().toISOString().slice(0, 16).replace("T", " "),
        title: `${t("Sale & Goods Issue", "Predaj a výdaj tovaru", "Értékesítés és kiadás")} (${docNum})`,
        content: `${t("Client", "Klient", "Ügyfél")}: ${client?.name || issueLeadId}\n${t("Issued from warehouse", "Vydané zo skladu", "Kiadva a raktárból")}: ${sourceWh?.name || issueWarehouseId}\n\n${itemsSummary}\n\n${t("Total Sale Amount", "Celková suma predaja", "Teljes összeg")}: ${formatCurrency(totalSell, systemLanguage, systemCurrency)}${issueNote ? `\n${t("Note", "Poznámka", "Megjegyzés")}: ${issueNote}` : ""}`,
        amount: totalSell,
        author: currentUser.name || currentUser.email
      };

      onAddTimelineEvent(issueLeadId, timelineEvent);
    }

    if (typeof (window as any).showToast === "function") {
      (window as any).showToast(t(`Goods Issue ${docNum} created and recorded as sale.`, `Výdajka ${docNum} bola úspešne vytvorená a zaevidovaná ako predaj.`, `A(z) ${docNum} kiadás sikeresen rögzítve.`));
    }

    handleCloseGoodsIssue();
  };

  // Submit New Transfer (Prevodka - PRE)
  const handleCreateTransfer = () => {
    if (!canEdit) return;
    if (transferSourceWh === transferTargetWh) {
      alert(t("Source and Destination warehouses cannot be the same.", "Zdrojový a cieľový sklad nemôžu byť zhodné.", "A forrás- és célraktár nem lehet azonos."));
      return;
    }

    const validItems = transferItems.filter(it => it.itemId && it.quantity > 0);
    if (validItems.length === 0) {
      alert(t("Please add at least one item.", "Pridajte aspoň jednu položku.", "Kérjük, adjon hozzá legalább egy tételt."));
      return;
    }

    // Availability check in source warehouse
    for (const v of validItems) {
      const stock = getStockInfoForItem(v.itemId, transferSourceWh);
      if (v.quantity > stock.available) {
        const item = warehouseItems.find(i => i.id === v.itemId);
        alert(t(
          `Insufficient stock for "${item?.name}" in source warehouse. Available: ${stock.available} ${item?.unit}`,
          `Nedostatočný stav zásob pre "${item?.name}" v zdrojovom sklade. Dostupné: ${stock.available} ${item?.unit}`,
          `Nincs elegendő készlet a forrásraktárban.`
        ));
        return;
      }
    }

    const docNum = nextDocumentNumber(warehouseMovements.filter(m => m.type === "transfer").map(m => m.documentNumber), "PRE", new Date().getFullYear());
    const movId = `mov-${Date.now()}`;

    let totalVal = 0;
    const movementItems: WarehouseMovementItem[] = validItems.map((v, idx) => {
      const item = warehouseItems.find(i => i.id === v.itemId);
      const unitCost = item?.avgPurchasePrice || 0;
      totalVal += v.quantity * unitCost;

      return {
        id: `mvi-${Date.now()}-${idx}`,
        movementId: movId,
        itemId: v.itemId,
        quantity: Number(v.quantity),
        unitPurchasePrice: unitCost,
        unitSellPrice: item?.defaultSellPrice || 0,
        totalPrice: v.quantity * unitCost,
        expirationDate: null,
        note: v.note || null
      };
    });

    const newMovement: WarehouseMovement = {
      id: movId,
      documentNumber: docNum,
      type: "transfer",
      status: "confirmed",
      warehouseId: transferSourceWh,
      targetWarehouseId: transferTargetWh,
      supplierId: null,
      leadId: null,
      totalCostValue: totalVal,
      totalSellValue: totalVal,
      totalProfitValue: 0,
      createdBy: currentUser.email,
      note: transferNote.trim() || null,
      fileName: null,
      filePath: null,
      issuedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      createdAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      items: movementItems
    };

    setWarehouseMovements(prev => [newMovement, ...prev]);

    // Move stock from source to target
    validItems.forEach(v => {
      // Deduct source
      setWarehouseStock(prev => prev.map(s => s.warehouseId === transferSourceWh && s.itemId === v.itemId ? {
        ...s,
        quantity: Math.max(0, s.quantity - Number(v.quantity))
      } : s));

      // Add target
      setWarehouseStock(prev => {
        const exists = prev.some(s => s.warehouseId === transferTargetWh && s.itemId === v.itemId);
        if (exists) {
          return prev.map(s => s.warehouseId === transferTargetWh && s.itemId === v.itemId ? {
            ...s,
            quantity: s.quantity + Number(v.quantity)
          } : s);
        } else {
          return [...prev, {
            warehouseId: transferTargetWh,
            itemId: v.itemId,
            quantity: Number(v.quantity),
            reservedQuantity: 0,
            location: null
          }];
        }
      });
    });

    setIsTransferModalOpen(false);
    setTransferItems([{ itemId: warehouseItems[0]?.id || "", quantity: 1, note: "" }]);
    setTransferNote("");
  };

  // ---------------------------------------------------------------------------
  // DEDICATED FULL VIEW: NEW GOODS ISSUE (VÝDAJKA TOVARU A PREDAJ ZÁKAZNÍKOVI)
  // ---------------------------------------------------------------------------
  if (isGoodsIssueOpen && canEdit) {
    const selectedClient = leads.find(l => l.id === issueLeadId);
    
    const filteredSearchProducts = productSearchQuery.trim() 
      ? warehouseItems.filter(i => 
          foldSearch(i.name).includes(foldSearch(productSearchQuery)) ||
          foldSearch(i.sku).includes(foldSearch(productSearchQuery)) ||
          matchesItemQuery(i, productSearchQuery) ||
          (i.barcode && i.barcode.includes(productSearchQuery)) ||
          (i.category && foldSearch(i.category).includes(foldSearch(productSearchQuery)))
        ).slice(0, 10)
      : [];

    const subtotalBase = issueItems.reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.baseSellPrice) || 0), 0);
    const totalSellPrice = issueItems.reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.unitSellPrice) || 0), 0);
    const totalDiscount = Math.max(0, subtotalBase - totalSellPrice);
    const totalDiscountPct = subtotalBase > 0 ? (totalDiscount / subtotalBase) * 100 : 0;
    const totalWapCost = issueItems.reduce((acc, it) => {
      const item = warehouseItems.find(i => i.id === it.itemId);
      return acc + (Number(it.quantity) || 0) * (item?.avgPurchasePrice || 0);
    }, 0);
    const totalEstimatedProfit = totalSellPrice - totalWapCost;
    const totalMarginPct = totalSellPrice > 0 ? (totalEstimatedProfit / totalSellPrice) * 100 : 0;
    const totalUnitsSum = issueItems.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);

    return (
      <div className="space-y-6 pb-16 animate-fadeIn">
        {/* STICKY TOP BAR */}
        <div className={`sticky -top-4 ws-md:-top-6 z-40 -mt-4 ws-md:-mt-6 -mx-4 ws-md:-mx-6 px-4 ws-md:px-6 bg-white/95  border-b transition-all duration-200 flex flex-col ws-md:flex-row ws-md:items-center justify-between gap-3 ${
          isHeaderStuck
            ? "py-2 ws-md:py-2.5 border-gray-200/90 shadow-md"
            : "py-3.5 ws-md:py-4 border-gray-200/80 shadow-sm"
        }`}>
          <div className="flex items-center gap-3 ws-md:gap-4 min-w-0">
            <button
              onClick={handleCloseGoodsIssue}
              className={`rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 transition-all flex items-center justify-center shrink-0 ${
                isHeaderStuck ? "p-1.5 ws-md:p-2" : "p-2.5 rounded-lg"
              }`}
              title={t("Back to Movements", "Späť na pohyby", "Vissza a mozgásokhoz")}
            >
              <ArrowLeft className={isHeaderStuck ? "w-4 h-4" : "w-5 h-5"} />
            </button>

            <div className="min-w-0">
              {!isHeaderStuck && (
                <div className="flex items-center gap-2 text-ui font-semibold text-gray-400 mb-1 transition-all">
                  <span>{t("Warehouse", "Sklad", "Raktár")}</span>
                  <span>/</span>
                  <span>{t("Movements & Issues", "Pohyby & Výdajky", "Kiadások")}</span>
                  <span>/</span>
                  <span className="text-entity-text font-bold">{t("New Issue", "Nová výdajka", "Új kiadás")}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 ws-md:gap-3">
                <div className="w-8 h-8 rounded-md bg-entity-solid text-white flex items-center justify-center shadow-md shadow-blue-700/20 shrink-0">
                  <ArrowUpRight className="w-4 h-4" />
                </div>
                <h1 className={`font-bold text-gray-900 tracking-tight transition-all truncate ${
                  isHeaderStuck ? "text-title-sm" : "text-title"
                }`}>
                  {t("New Goods Issue (Výdajka - VYD)", "Nová výdajka tovaru a predaj zákazníkovi", "Új árukiadás")}
                </h1>
                <span className="px-2.5 py-0.5 rounded-md text-ui font-bold bg-entity-subtle text-entity-text border border-entity-border">
                  {issueDocumentNumber || "VYD-NEW"}
                </span>
                <span className="px-2 py-0.5 rounded-md text-micro font-bold bg-amber-50 text-amber-700 border border-amber-200">
                  {t("Draft", "Rozpracované", "Piszkozat")}
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleCloseGoodsIssue}
              className={`rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold transition-all ${
                isHeaderStuck ? "px-3 py-1.5 text-ui" : "px-4 py-2.5 text-ui rounded-lg"
              }`}
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>

            {canEdit && (
            <button
              onClick={handleCreateIssue}
              className={`flex items-center gap-1.5 ws-md:gap-2 rounded-md bg-entity-solid hover:bg-entity-solid text-white font-bold shadow-lg shadow-xs transition-all ${
                isHeaderStuck ? "px-3.5 py-1.5 text-ui" : "px-5 py-2.5 text-ui rounded-lg"
              }`}
            >
              <CheckCircle2 className={isHeaderStuck ? "w-3.5 h-3.5 text-emerald-400" : "w-4 h-4 text-emerald-400"} />
              <span>{t("Confirm Issue & Deduct Stock", "Vytvoriť výdajku a odpísať zo skladu", "Kiadás megerősítése")}</span>
            </button>
            )}
          </div>
        </div>

        {/* TWO-COLUMN LAYOUT: LEFT SIDEBAR (CLIENT & PARAMS) + RIGHT MAIN (PRODUCTS & PRICING) */}
        <div className="grid grid-cols-1 ws-lg:grid-cols-12 gap-6 items-start">
          
          {/* ========================================================================= */}
          {/* LEFT NARROW SIDEBAR (4 of 12 cols on LG): CLIENT, WAREHOUSE & FINANCIALS */}
          {/* ========================================================================= */}
          <div className="ws-lg:col-span-4 ws-xl:col-span-4 space-y-4">
            
            {/* 1. CLIENT / LEAD SELECTION CARD */}
            <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4 relative">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-ui font-bold text-gray-500">
                  <UserCheck className="w-4 h-4 text-entity-text" />
                  <span>{t(`Client / Customer from ${PRODUCT_NAME}`, `Klient / Zákazník z ${PRODUCT_NAME}`, `Ügyfél a ${PRODUCT_NAME}-ből`)}</span>
                </div>
                {selectedClient && (
                  <button
                    onClick={() => setIssueLeadId("")}
                    className="text-caption font-bold text-gray-400 hover:text-rose-600 transition"
                  >
                    {t("Clear", "Zrušiť výber", "Törlés")}
                  </button>
                )}
              </div>

              {/* Client picker — the app-wide one, so this reads and behaves
                  exactly like every other lead/client dropdown. */}
              <ClientSelect
                leads={leads}
                value={issueLeadId}
                onChange={setIssueLeadId}
                noneLabel={t("Direct Sale / Unassigned Client", "Priamy predaj / Bez priradenia k zákazníkovi", "Közvetlen eladás")}
                placeholder={t("Search client by name, company, email...", "Hľadať klienta podľa mena, firmy, emailu...", "Keresés ügyfél neve szerint...")}
              />

              {/* Selected Client Card Details (scoped to clients foreign entity) */}
              {selectedClient ? (
                <div
                  style={entityAccentStyle("clients") as React.CSSProperties}
                  className="p-3.5 rounded-lg bg-entity-subtle border border-entity-border space-y-2"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-md bg-entity-solid text-white font-semibold flex items-center justify-center text-body shadow-2xs shrink-0">
                      {selectedClient.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="font-semibold text-gray-900 text-body truncate">{selectedClient.name}</h4>
                      <div className="flex items-center gap-2 text-caption text-gray-600">
                        <span>{selectedClient.city || t("City unassigned", "Mesto nezadané", "Város nincs")}</span>
                        <span>&bull;</span>
                        <span className="capitalize">{selectedClient.clientType}</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-entity-border grid grid-cols-1 gap-1 text-ui text-gray-700">
                    {selectedClient.phone && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <a href={`tel:${selectedClient.phone}`} className="hover:text-entity-text truncate">{selectedClient.phone}</a>
                      </div>
                    )}
                    {selectedClient.email && (
                      <div className="flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <a href={`mailto:${selectedClient.email}`} className="hover:text-entity-text truncate">{selectedClient.email}</a>
                      </div>
                    )}
                    {selectedClient.vatId && (
                      <div className="text-caption text-gray-500 font-mono">
                        IČ DPH: {selectedClient.vatId}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-gray-50 border border-dashed border-gray-200 text-center text-ui text-gray-500">
                  {t("No specific client selected (Direct Sale / Cash customer).", "Nevybraný konkrétny klient (Priamy pultový predaj).", "Nincs kiválasztott ügyfél (Közvetlen eladás).")}
                </div>
              )}

              {/* Checkbox: Attach to timeline */}
              {selectedClient && (
                <label className="flex items-start gap-2.5 cursor-pointer bg-entity-subtle p-3 rounded-lg border border-entity-border">
                  <input
                    type="checkbox"
                    checked={issueLogTimeline}
                    onChange={(e) => setIssueLogTimeline(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-[var(--entity-accent-solid)] text-entity-text focus:ring-entity-ring"
                  />
                  <div>
                    <span className="font-semibold text-ui text-entity-text">
                      {t("Attach to Client History as Sale", `Pripojiť ako predaj & dodací list do ${PRODUCT_NAME}`, "Csatolás az ügyfélelőzményekhez eladásként")}
                    </span>
                    <p className="text-caption text-gray-600 mt-0.5">
                      {t("Creates a detailed sale entry in client timeline with list of items and prices", "Vytvorí záznam o predaji v časovej osi klienta so súpisom položiek a celkovou sumou", `Részletes bejegyzést hoz létre a ${PRODUCT_NAME}-ben`)}
                    </p>
                  </div>
                </label>
              )}
            </div>

            {/* 2. DOCUMENT PARAMETERS CARD */}
            <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-3.5">
              <h3 className="text-ui font-bold text-gray-500 flex items-center gap-2">
                <FileText className="w-4 h-4 text-entity-text" />
                <span>{t("Document & Logistics", "Doklad a logistika", "Bizonylat és logisztika")}</span>
              </h3>

              <div className="space-y-3">
                {/* Source Warehouse */}
                <div>
                  <label className="block type-overline text-gray-700 mb-1">
                    {t("Source Warehouse", "Zdrojový sklad výdaja", "Kiadási raktár")} *
                  </label>
                  <CustomSelect
                    value={issueWarehouseId}
                    onChange={(val) => setIssueWarehouseId(val)}
                    options={warehouses.map(w => ({
                      value: w.id,
                      label: `${w.name} (${w.code})${w.isDefault ? " • Predvolený" : ""}`,
                    }))}
                    size="sm"
                    className="w-full text-ui font-bold rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {/* Document Number */}
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Document No.", "Číslo dokladu", "Bizonylatszám")} *
                    </label>
                    <input
                      type="text"
                      value={issueDocumentNumber}
                      onChange={(e) => setIssueDocumentNumber(e.target.value)}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-ui font-mono font-bold text-gray-900 focus:bg-white focus:ring-2 focus:ring-entity-ring focus:outline-none transition"
                    />
                  </div>

                  {/* Issue Date */}
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Issue Date", "Dátum výdaja", "Kiadás dátuma")}
                    </label>
                    <input
                      type="date"
                      value={issueDate}
                      onChange={(e) => setIssueDate(e.target.value)}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-ui font-bold text-gray-900 focus:bg-white focus:ring-2 focus:ring-entity-ring focus:outline-none transition"
                    />
                  </div>
                </div>

                {/* Delivery Purpose / Note */}
                <div>
                  <label className="block type-overline text-gray-700 mb-1">
                    {t("Purpose & Internal Note", "Účel výdaja & Poznámka k zákazke", "Kiadás célja és megjegyzés")}
                  </label>
                  <textarea
                    rows={2}
                    value={issueNote}
                    onChange={(e) => setIssueNote(e.target.value)}
                    placeholder="napr. Kuchynská pracovná doska a montážny materiál pre zákazku Dubnica"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-ui text-gray-900 placeholder:text-gray-400 focus:bg-white focus:ring-2 focus:ring-entity-ring focus:outline-none transition resize-none"
                  />
                </div>
              </div>
            </div>

            {/* 3. FINANCIAL SUMMARY & PROFITABILITY CARD (LIGHT DESIGN) */}
            <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-ui font-bold text-gray-500 flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-entity-text" />
                  <span>{t("Financial Summary", "Finančná rekapitulácia", "Pénzügyi összesítés")}</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-md text-micro font-bold bg-entity-subtle text-entity-text border border-entity-border">
                  {issueItems.length} {t("items", "položiek", "tétel")}
                </span>
              </div>

              <div className="space-y-2 text-ui">
                <div className="flex items-center justify-between text-gray-600">
                  <span>{t("Catalog Subtotal (Base)", "Cenníková suma (Základ)", "Katalógus ár")}</span>
                  <span className="font-mono font-semibold text-gray-800">{formatCurrency(subtotalBase, systemLanguage, systemCurrency)}</span>
                </div>

                {totalDiscount > 0 && (
                  <div className="flex items-center justify-between text-rose-600">
                    <span>{t("Total Discount", "Celková zľava", "Kedvezmény")} ({totalDiscountPct.toFixed(1)}%)</span>
                    <span className="font-mono font-bold">-{formatCurrency(totalDiscount, systemLanguage, systemCurrency)}</span>
                  </div>
                )}

                <div className="pt-3 border-t border-gray-100 flex items-baseline justify-between">
                  <span className="text-ui font-bold text-gray-700">
                    {t("Final Sale Total", "Konečná cena predaja", "Végösszeg")}
                  </span>
                  <span className="type-metric text-emerald-600 font-mono">
                    {formatCurrency(totalSellPrice, systemLanguage, systemCurrency)}
                  </span>
                </div>
              </div>

              {/* Cost & Estimated Margin preview */}
              <div className="pt-3 border-t border-gray-100 grid grid-cols-2 gap-2 text-caption">
                <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-200/80">
                  <span className="text-gray-400 block mb-0.5 type-overline">{t("WAP Cost", "Skladový náklad (WAP)", "Beszerzési költség")}</span>
                  <span className="font-bold text-gray-800 font-mono">{formatCurrency(totalWapCost, systemLanguage, systemCurrency)}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-200/80">
                  <span className="text-gray-400 block mb-0.5 type-overline">{t("Gross Margin", "Hrubá marža", "Árrés")}</span>
                  <span className={`font-bold font-mono ${totalEstimatedProfit >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {totalMarginPct.toFixed(1)}% (+{formatCurrency(totalEstimatedProfit, systemLanguage, systemCurrency)})
                  </span>
                </div>
              </div>
            </div>

            {/* DARK VERSION (Commented out for future use)
            <div className="bg-gradient-to-br from-gray-900 via-blue-950 to-gray-900 text-white p-5 rounded-lg border border-blue-900/50 shadow-xl shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-ui font-bold text-blue-300 flex items-center gap-1.5">
                  <Calculator className="w-4 h-4" />
                  <span>{t("Financial Summary", "Finančná rekapitulácia", "Pénzügyi összesítés")}</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-micro font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  {issueItems.length} {t("items", "položiek", "tétel")}
                </span>
              </div>

              <div className="space-y-2 text-ui">
                <div className="flex items-center justify-between text-gray-300">
                  <span>{t("Catalog Subtotal (Base)", "Cenníková suma (Základ)", "Katalógus ár")}</span>
                  <span className="font-mono font-semibold">{formatCurrency(subtotalBase, systemLanguage, systemCurrency)}</span>
                </div>

                {totalDiscount > 0 && (
                  <div className="flex items-center justify-between text-rose-300">
                    <span>{t("Total Discount", "Celková zľava", "Kedvezmény")} ({totalDiscountPct.toFixed(1)}%)</span>
                    <span className="font-mono font-bold">-{formatCurrency(totalDiscount, systemLanguage, systemCurrency)}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-gray-700/80 flex items-baseline justify-between">
                  <span className="text-body font-bold text-white">
                    {t("Final Sale Total", "Konečná cena predaja", "Végösszeg")}
                  </span>
                  <span className="type-metric text-emerald-400 font-mono">
                    {formatCurrency(totalSellPrice, systemLanguage, systemCurrency)}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-blue-900/60 grid grid-cols-2 gap-2 text-caption">
                <div className="p-2.5 rounded-md bg-white/5 border border-white/10">
                  <span className="text-gray-400 block mb-0.5">{t("WAP Cost", "Skladový náklad (WAP)", "Beszerzési költség")}</span>
                  <span className="font-bold text-gray-200 font-mono">{formatCurrency(totalWapCost, systemLanguage, systemCurrency)}</span>
                </div>
                <div className="p-2.5 rounded-md bg-white/5 border border-white/10">
                  <span className="text-gray-400 block mb-0.5">{t("Gross Margin", "Hrubá marža", "Árrés")}</span>
                  <span className={`font-bold font-mono ${totalEstimatedProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {totalMarginPct.toFixed(1)}% (+{formatCurrency(totalEstimatedProfit, systemLanguage, systemCurrency)})
                  </span>
                </div>
              </div>
            </div>
            */}

          </div>

          {/* ========================================================================= */}
          {/* RIGHT WIDE MAIN WORKSPACE (8 of 12 cols on LG): PRODUCT LINE ITEMS TABLE  */}
          {/* ========================================================================= */}
          <div className="ws-lg:col-span-8 ws-xl:col-span-8 space-y-4">
            
            {/* PRODUCT SEARCH & QUICK ADD BAR */}
            <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm flex flex-col ws-sm:flex-row items-center justify-between gap-3 relative">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productSearchQuery} {...NO_AUTOCORRECT}
                  onChange={(e) => {
                    setProductSearchQuery(e.target.value);
                    setIsProductSearchDropdownOpen(true);
                  }}
                  onFocus={() => setIsProductSearchDropdownOpen(true)}
                  placeholder={t("Quick search & add product by name, SKU or barcode...", "Rýchlo pridať tovar do výdajky (hľadajte podľa názvu, SKU, čiarového kódu)...", "Termék gyors hozzáadása...")}
                  className="w-full pl-10 pr-8 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-ui text-gray-900 placeholder:text-gray-400 focus:bg-white focus:ring-2 focus:ring-entity-ring focus:outline-none transition"
                />
                {productSearchQuery && (
                  <button
                    onClick={() => {
                      setProductSearchQuery("");
                      setIsProductSearchDropdownOpen(false);
                    }}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}

                {/* Product Search Autocomplete Dropdown */}
                {isProductSearchDropdownOpen && filteredSearchProducts.length > 0 && (
                  <>
                    <div 
                      className="fixed inset-0 z-20" 
                      onClick={() => setIsProductSearchDropdownOpen(false)} 
                    />
                    <div className="absolute left-0 right-0 top-full mt-2 z-30 bg-white rounded-lg border border-gray-200 shadow-2xl max-h-80 overflow-y-auto divide-y divide-gray-100 animate-fadeIn">
                      {filteredSearchProducts.map(prod => {
                        const stock = getStockInfoForItem(prod.id, issueWarehouseId);
                        const isAvailable = stock.available > 0;

                        return (
                          <div
                            key={prod.id}
                            onClick={() => handleAddProductToIssue(prod)}
                            className="p-3 hover:bg-entity-subtle transition cursor-pointer flex items-center justify-between gap-3 group"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {prod.imageUrl ? (
                                <img src={prod.imageUrl} alt={prod.name} className="w-10 h-10 rounded-md object-cover border border-gray-200 shrink-0" />
                              ) : (
                                <div className="w-10 h-10 rounded-md bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400 shrink-0">
                                  <Package className="w-5 h-5" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-gray-900 text-ui group-hover:text-entity-text transition truncate">{prod.name}</div>
                                <div className="flex items-center gap-2 mt-0.5 text-caption text-gray-400 font-mono">
                                  <span>{prod.sku}</span>
                                  {prod.hasExpiration && (
                                    <span className="px-1.5 py-0.2 rounded text-micro font-bold bg-amber-50 text-amber-700 border border-amber-200 font-sans">
                                      FEFO
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0 text-right">
                              <div>
                                <div className={`text-ui font-bold ${isAvailable ? "text-emerald-700" : "text-rose-600"}`}>
                                  {fmtQty(stock.available, systemLanguage)} {prod.unit}
                                </div>
                                <span className="text-micro text-gray-400">{t("available", "k dispozícii", "elérhető")}</span>
                              </div>
                              <div className="border-l border-gray-200 pl-3">
                                <div className="text-ui font-bold text-entity-text">
                                  {formatCurrency(prod.defaultSellPrice, systemLanguage, systemCurrency)}
                                </div>
                                <span className="text-micro text-gray-400">/{prod.unit}</span>
                              </div>
                              {canEdit && (
                              <button
                                type="button"
                                className="px-3 py-1.5 rounded-md bg-entity-solid group-hover:bg-entity-solid text-white text-ui font-bold transition flex items-center gap-1 shadow-sm"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>{t("Add", "Pridať", "Hozzáadás")}</span>
                              </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {canEdit && (
              <button
                type="button"
                onClick={handleAddEmptyIssueRow}
                className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-ui font-bold transition flex items-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{t("Add Empty Row", "Pridať prázdny riadok", "Üres sor hozzáadása")}</span>
              </button>
              )}
            </div>

            {/* LINE ITEMS DATA GRID */}
            <div className="bg-white rounded-lg border border-gray-200/80 shadow-sm overflow-clip">
              <div className="p-4 bg-gray-50/80 border-b border-gray-200/80 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-entity-text" />
                  <h3 className="font-bold text-gray-900 text-ui">
                    {t("Issued Products List", "Súpis tovaru a materiálu na výdaj", "Kiadandó tételek")}
                  </h3>
                </div>
                <span className="text-ui text-gray-500 font-semibold">
                  {issueItems.length} {t("items", "položiek", "tétel")} &bull; {totalUnitsSum.toFixed(2)} {t("total units", "spolu m.j.", "összesen")}
                </span>
              </div>

              <div ref={issueWrapRef} className="table-page-wrap">
                <table className="w-full text-left text-ui text-gray-600 min-w-210">
                  <thead className="table-page-sticky-head border-b border-gray-200/80 type-overline text-gray-500">
                    <tr>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-10 text-center">#</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 min-w-55">{t("Product & Stock", "Tovar a skladový stav", "Termék & Készlet")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-36 min-w-32.5">{t("Quantity", "Množstvo", "Mennyiség")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-32 text-right">{t("Base Price", "Cenníková cena", "Alapár")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-32 text-center">{t("Discount %", "Zľava %", "Kedvezmény %")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-32 text-right">{t("Sale Price", "Predajná cena", "Eladási ár")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 w-32 text-right">{t("Line Total", "Spolu s DPH", "Összesen")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-3 min-w-35">{t("Note", "Poznámka", "Megjegyzés")}</th>
                      <th className="sticky z-10 bg-gray-100 py-3 px-2 w-10 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {issueItems.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-14 px-4 text-center">
                          <div className="max-w-md mx-auto space-y-2.5">
                            <div className="w-12 h-12 rounded-lg bg-entity-subtle text-entity-text mx-auto flex items-center justify-center border border-entity-border shadow-sm">
                              <Search className="w-6 h-6" />
                            </div>
                            <h4 className="font-bold text-gray-800 text-body">
                              {t("Search & add products from the top search bar", "Vyhľadajte tovar vo vyhľadávacom paneli vyššie", "Keresse meg és adja hozzá a termékeket a fenti keresővel")}
                            </h4>
                            <p className="text-ui text-gray-500 leading-relaxed max-w-sm mx-auto">
                              {t("Type product name, SKU, or barcode in the search bar above to add items row by row to this issue.", "Zadajte názov produktu, SKU alebo čiarový kód do vyhľadávacieho panela vyššie a tovar sa automaticky pridá do zoznamu výdajky.", "Gépelje be a termék nevét vagy cikkszámát a fenti keresőmezőbe a hozzáadáshoz.")}
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      issueItems.map((row, idx) => {
                        const selItem = warehouseItemsById.get(row.itemId);
                        const stock = getStockInfoForItem(row.itemId, issueWarehouseId);
                        const isStockExceeded = (Number(row.quantity) || 0) > stock.available;
                        const itemBatches = batchesByItemWarehouse.get(`${row.itemId}:${issueWarehouseId}`) || [];
                        const lineTotal = (Number(row.quantity) || 0) * (Number(row.unitSellPrice) || 0);

                        return (
                          <tr key={row.id} className="hover:bg-gray-50/80 transition">
                            {/* 1. Index */}
                            <td className="py-3 px-3 text-center font-bold text-gray-400 text-caption">
                              {idx + 1}
                            </td>

                            {/* 2. Product Selector & Live Availability */}
                            <td className="py-3 px-3">
                              <div className="space-y-1.5">
                                <CustomSelect
                                  value={row.itemId}
                                  onChange={(val) => handleUpdateIssueRow(row.id, { itemId: val })}
                                  options={warehouseItemUnitOptions}
                                  size="sm"
                                  className="w-full text-ui font-bold"
                                />

                                {/* Availability Pill & Warnings */}
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`px-2 py-0.5 rounded-full text-micro font-bold ${
                                    isStockExceeded
                                      ? "bg-rose-50 text-rose-700 border border-rose-200"
                                      : stock.available > 0
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : "bg-amber-50 text-amber-700 border border-amber-200"
                                  }`}>
                                    {isStockExceeded && <AlertTriangle className="w-3 h-3 inline mr-1 -mt-0.5" />}
                                    {t("Available", "Dostupné", "Elérhető")}: {stock.available} {selItem?.unit || "ks"}
                                  </span>

                                  {selItem?.defaultLocation && (
                                    <span className="text-micro text-gray-400 flex items-center gap-1 font-mono">
                                      <MapPin className="w-3 h-3 text-gray-400" />
                                      {stock.locations || selItem.defaultLocation}
                                    </span>
                                  )}
                                </div>

                                {/* FEFO Batch lot picker if expiration tracking is on */}
                                {selItem?.hasExpiration && itemBatches.length > 0 && (
                                  <div className="pt-1 flex items-center gap-1.5">
                                    <span className="type-overline text-gray-400 shrink-0">
                                      {t("Batch (FEFO)", "Šarža", "Tétel")}:
                                    </span>
                                    <div className="w-full">
                                      <CustomSelect
                                        value={row.batchId || ""}
                                        onChange={(val) => handleUpdateIssueRow(row.id, { batchId: val })}
                                        options={[
                                          { value: "", label: t("Auto: Earliest Expiration (FEFO)", "Auto: Najskoršia exspirácia (FEFO)", "Legkorábbi lejárat") },
                                          ...itemBatches.map(b => ({
                                            value: b.id,
                                            label: `${b.batchNumber} (Exp: ${formatDateLocalized(b.expirationDate, systemLanguage)}, ${b.currentQuantity} ${selItem.unit})`,
                                          })),
                                        ]}
                                        size="sm"
                                        className="w-full bg-amber-50/50 border-amber-200 text-caption font-mono text-amber-900"
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* 3. Quantity (Wider input with unit badge, no incrementers) */}
                            <td className="py-3 px-3">
                              <div className="relative w-full">
                                <input
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  value={row.quantity}
                                  onChange={(e) => handleUpdateIssueRow(row.id, { quantity: e.target.value })}
                                  placeholder="0"
                                  className="w-full pl-3 pr-9 py-2 bg-white border border-gray-200 rounded-md text-ui font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none transition shadow-sm"
                                />
                                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-caption font-semibold text-gray-400 pointer-events-none">
                                  {selItem?.unit || "ks"}
                                </span>
                              </div>
                            </td>

                            {/* 4. Base Catalog Price */}
                            <td className="py-3 px-3 text-right">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.baseSellPrice}
                                onChange={(e) => handleUpdateIssueRow(row.id, { baseSellPrice: e.target.value })}
                                placeholder="0.00"
                                className="w-full px-2.5 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-700 text-right focus:ring-2 focus:ring-entity-ring focus:outline-none transition shadow-sm"
                              />
                              <span className="text-micro text-gray-400 mt-0.5 block">/{selItem?.unit || "ks"}</span>
                            </td>

                            {/* 5. Discount (%) */}
                            <td className="py-3 px-3">
                              <div className="space-y-1.5">
                                <div className="relative">
                                  <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    step="any"
                                    value={row.discountPct}
                                    onChange={(e) => handleUpdateIssueRow(row.id, { discountPct: e.target.value })}
                                    placeholder="0"
                                    className="w-full pl-2.5 pr-6 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-bold text-center text-rose-600 focus:ring-2 focus:ring-entity-ring focus:outline-none transition shadow-sm"
                                  />
                                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-caption font-bold text-gray-400">%</span>
                                </div>
                                {/* Quick presets */}
                                <div className="flex items-center justify-center gap-1">
                                  {[0, 5, 10, 15].map(pct => (
                                    <button
                                      key={pct}
                                      type="button"
                                      onClick={() => handleUpdateIssueRow(row.id, { discountPct: pct })}
                                      className={`px-1.5 py-0.5 rounded text-micro font-bold transition ${
                                        Number(row.discountPct) === pct && row.discountPct !== "" ? "bg-rose-100 text-rose-700" : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                                      }`}
                                    >
                                      {pct}%
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </td>

                            {/* 6. Sale Price after Discount */}
                            <td className="py-3 px-3 text-right">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.unitSellPrice}
                                onChange={(e) => handleUpdateIssueRow(row.id, { unitSellPrice: e.target.value })}
                                placeholder="0.00"
                                className="w-full px-2.5 py-2 bg-entity-subtle border border-entity-border rounded-md text-ui font-mono font-bold text-entity-text text-right focus:bg-white focus:ring-2 focus:ring-entity-ring focus:outline-none transition shadow-sm"
                              />
                              <span className="text-micro text-gray-400 mt-0.5 block">/{selItem?.unit || "ks"}</span>
                            </td>

                            {/* 7. Line Total */}
                            <td className="py-3 px-3 text-right">
                              <div className="font-mono font-bold text-body text-gray-900">
                                {formatCurrency(lineTotal, systemLanguage, systemCurrency)}
                              </div>
                              {Number(row.discountPct) > 0 && (
                                <span className="text-micro text-rose-600 font-semibold block">
                                  -{formatCurrency(((Number(row.quantity) || 0) * (Number(row.baseSellPrice) || 0)) - lineTotal, systemLanguage, systemCurrency)}
                                </span>
                              )}
                            </td>

                            {/* 8. Note */}
                            <td className="py-3 px-3">
                              <input
                                type="text"
                                value={row.note}
                                onChange={(e) => handleUpdateIssueRow(row.id, { note: e.target.value })}
                                placeholder={t("Line note...", "Poznámka...", "Megjegyzés...")}
                                className="w-full px-2.5 py-2 bg-white border border-gray-200 rounded-md text-ui text-gray-800 placeholder:text-gray-400 focus:ring-2 focus:ring-entity-ring focus:outline-none transition shadow-sm"
                              />
                            </td>

                            {/* 9. Actions */}
                            <td className="py-3 px-2 text-center">
                              {canDelete && (
                              <button
                                type="button"
                                onClick={() => { if (!canDelete) return; handleRemoveIssueRow(row.id); }}
                                className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition"
                                title={t("Remove Row", "Odstrániť riadok", "Sor törlése")}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <StickyHScrollbar target={issueWrapEl} />

              {/* TABLE FOOTER */}
              <div className="p-4 bg-gray-50 border-t border-gray-200/80 flex flex-col ws-sm:flex-row items-center justify-between gap-3">
                {canEdit && (
                <button
                  type="button"
                  onClick={handleAddEmptyIssueRow}
                  className="text-ui font-bold text-entity-text hover:text-entity-text flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t("Add another line item", "Pridať ďalšiu položku do zoznamu", "További tétel hozzáadása")}</span>
                </button>
                )}

                <div className="flex items-center gap-4 text-ui">
                  <span className="text-gray-500">
                    {t("Total items", "Spolu položiek", "Összesen")}: <strong className="text-gray-900">{issueItems.length}</strong>
                  </span>
                  <span className="text-gray-500">
                    {t("Total Amount", "Celková suma", "Végösszeg")}: <strong className="text-entity-text font-mono font-bold text-body">{formatCurrency(totalSellPrice, systemLanguage, systemCurrency)}</strong>
                  </span>
                </div>
              </div>
            </div>

          </div>

        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // DEDICATED FULL VIEW: PRODUCT CREATE / EDIT & 360° INVENTORY MANAGEMENT
  // ---------------------------------------------------------------------------
  if (selectedProductDetailId !== null && (canEdit || selectedProductDetailId !== "new")) {
    const isNew = selectedProductDetailId === "new";
    const currentItem = isNew ? null : warehouseItems.find(i => i.id === selectedProductDetailId);
    const overallStock = currentItem ? getStockInfoForItem(currentItem.id, "all") : { onHand: 0, reserved: 0, available: 0, locations: "" };
    const totalStock = overallStock.onHand;
    
    // Live Profit & Margin computations
    const sellPrice = Number(itemForm.defaultSellPrice) || 0;
    const buyPrice = Number(itemForm.avgPurchasePrice) || 0;
    const unitProfit = sellPrice - buyPrice;
    const marginPct = sellPrice > 0 ? (unitProfit / sellPrice) * 100 : 0;
    const markupPct = buyPrice > 0 ? (unitProfit / buyPrice) * 100 : 0;

    // Item-specific movements
    const itemMovements = currentItem ? warehouseMovements.filter(m => m.items?.some(it => it.itemId === currentItem.id)) : [];

    // Categories list: defaults + existing items + user-added custom categories
    const defaultCats = [
      "Veľkoformátové dosky",
      "Prírodný kameň",
      "Technický kameň",
      "Keramika & Gres",
      "Stavebná chémia",
      "Lepidlá a tmely",
      "Ošetrenie a údržba",
      "Náradie a spotrebný materiál"
    ];
    const itemCats = warehouseItems.flatMap(i => getItemCategories(i));
    const allAvailableCategories = Array.from(new Set([...defaultCats, ...itemCats, ...customCategories])).sort((a, b) => a.localeCompare(b));

    return (
      <div className="space-y-6 pb-12 animate-fadeIn">
        {/* TOP BAR / BREADCRUMB HEADER (STICKY FLUSH UNDER MAIN HEADER - DYNAMIC COMPACT ON SCROLL) */}
        <div className={`sticky -top-4 ws-md:-top-6 z-40 -mt-4 ws-md:-mt-6 -mx-4 ws-md:-mx-6 px-4 ws-md:px-6 bg-white/95  border-b transition-all duration-200 flex flex-col ws-md:flex-row ws-md:items-center justify-between gap-3 ${
          isHeaderStuck
            ? "py-2 ws-md:py-2.5 border-gray-200/90 shadow-md"
            : "py-3.5 ws-md:py-4 border-gray-200/80 shadow-sm"
        }`}>
          <div className="flex items-center gap-3 ws-md:gap-4 min-w-0">
            <button
              onClick={() => {
                setSelectedProductDetailId(null);
                setIsCategoryDropdownOpen(false);
                setCategorySearchQuery("");
                window.location.hash = "warehouse";
              }}
              className={`rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 transition-all flex items-center justify-center shrink-0 ${
                isHeaderStuck ? "p-1.5 ws-md:p-2" : "p-2.5 rounded-lg"
              }`}
              title={t("Back to Inventory", "Späť na skladové zásoby", "Vissza a készlethez")}
            >
              <ArrowLeft className={isHeaderStuck ? "w-4 h-4" : "w-5 h-5"} />
            </button>

            <div className="min-w-0">
              {!isHeaderStuck && (
                <div className="flex items-center gap-2 min-w-0 text-ui font-semibold leading-none text-gray-400 pt-1 mb-2 whitespace-nowrap transition-all">
                  <span className="shrink-0">{t("Warehouse", "Sklad", "Raktár")}</span>
                  <span className="shrink-0 text-gray-300" aria-hidden="true">/</span>
                  <span className="shrink-0">{t("Product Catalog", "Katalóg tovaru", "Termékkatalógus")}</span>
                  <span className="shrink-0 text-gray-300" aria-hidden="true">/</span>
                  <span className="min-w-0 flex-1 text-entity-text font-bold truncate">{isNew ? t("New Product", "Nový tovar", "Új termék") : currentItem?.name}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 ws-md:gap-x-3">
                <h1 className={`font-bold text-gray-900 tracking-tight transition-all truncate max-w-full ${
                  isHeaderStuck ? "text-title-sm" : "text-title"
                }`}>
                  {isNew ? t("New Product / Material", "Pridať nový tovar do katalógu", "Új termék felvitele") : itemForm.name || currentItem?.name}
                </h1>
                {!isNew && (
                  <>
                    <span className={`rounded-md font-mono font-bold whitespace-nowrap bg-gray-100 text-gray-700 border border-gray-200 transition-all ${
                      isHeaderStuck ? "px-2 py-0.5 text-micro" : "px-2.5 py-0.5 text-ui"
                    }`}>
                      {itemForm.sku}
                    </span>
                    {itemForm.categories.length === 0 ? (
                      <span className={`rounded-md font-bold bg-gray-100 text-gray-500 border border-gray-200 transition-all ${
                        isHeaderStuck ? "px-2 py-0.5 text-micro" : "px-2.5 py-0.5 text-ui"
                      }`}>
                        {t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
                      </span>
                    ) : (
                      itemForm.categories.slice(0, isHeaderStuck ? 2 : 10).map(cat => (
                        <span key={cat} className={`rounded-md font-bold bg-entity-subtle text-entity-text border border-entity-border transition-all ${
                          isHeaderStuck ? "px-2 py-0.5 text-micro" : "px-2.5 py-0.5 text-ui"
                        }`}>
                          {cat}
                        </span>
                      ))
                    )}
                    {isHeaderStuck && itemForm.categories.length > 2 && (
                      <span className="text-micro font-bold text-gray-400">
                        +{itemForm.categories.length - 2}
                      </span>
                    )}
                    <span className={`rounded-full font-bold whitespace-nowrap transition-all ${
                      isHeaderStuck ? "px-2 py-0.5 text-micro" : "px-2.5 py-0.5 text-ui"
                    } ${
                      overallStock.onHand === 0 
                        ? "bg-rose-50 text-rose-700 border border-rose-200" 
                        : overallStock.onHand <= itemForm.minStock 
                        ? "bg-amber-50 text-amber-700 border border-amber-200" 
                        : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    }`}>
                      {overallStock.onHand === 0
                        ? t("Out of stock", "Vypredané", "Kifogyott")
                        : overallStock.onHand <= itemForm.minStock
                        ? t("Low stock", "Nízka zásoba", "Alacsony készlet")
                        : t("In stock", "Na sklade", "Készleten")} ({fmtQty(overallStock.onHand, systemLanguage)} {itemForm.unit})
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 shrink-0">
            {!isNew && (
              <button
                type="button"
                onClick={() => {
                  const productId = currentItem?.id || selectedProductDetailId;
                  const url = `${window.location.origin}${window.location.pathname}#warehouse/${productId}`;
                  navigator.clipboard.writeText(url);
                  setIsCopiedProductUrl(true);
                  if (typeof (window as any).showToast === "function") {
                    (window as any).showToast(t("Product URL copied to clipboard.", "URL odkaz na tovar bol skopírovaný.", "A termék linkje a vágólapra másolva."));
                  }
                  setTimeout(() => setIsCopiedProductUrl(false), 2000);
                }}
                className={`rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold transition-all flex items-center gap-1.5 ${
                  isHeaderStuck ? "p-1.5 ws-md:px-2.5 ws-md:py-1.5 text-ui" : "p-2.5 px-3.5 text-ui rounded-lg"
                }`}
                title={t("Copy direct Product URL", "Kopírovať priamy URL odkaz na tovar", "Termék link másolása")}
              >
                {isCopiedProductUrl ? (
                  <>
                    <Check className={isHeaderStuck ? "w-3.5 h-3.5 text-emerald-600" : "w-4 h-4 text-emerald-600"} />
                    <span className="hidden ws-sm:inline text-emerald-700 font-bold">{t("Copied!", "Skopírované!", "Másolva!")}</span>
                  </>
                ) : (
                  <>
                    <Link2 className={isHeaderStuck ? "w-3.5 h-3.5" : "w-4 h-4"} />
                    <span className="hidden ws-sm:inline">{t("Copy URL", "Kopírovať URL", "Link")}</span>
                  </>
                )}
              </button>
            )}

            {!canEdit && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 type-overline">
                <Lock className="h-3.5 w-3.5" />
                {t("Read-only access", "Iba na čítanie", "Csak olvasható")}
              </span>
            )}

            <button
              onClick={() => {
                setSelectedProductDetailId(null);
                setIsCategoryDropdownOpen(false);
                setCategorySearchQuery("");
                window.location.hash = "warehouse";
              }}
              className={`rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold transition-all ${
                isHeaderStuck ? "px-3 py-1.5 text-ui" : "px-4 py-2.5 text-ui rounded-lg"
              }`}
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>

            {!isNew && canDelete && (
              <HoldToConfirmButton
                  tone="danger"
                  lang={systemLanguage}
                  what={currentItem?.name}
                  onConfirm={() => { if (!canDelete) return; currentItem && handleDeleteItem(currentItem.id); }}
                  className={`rounded-md bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold transition-all flex items-center gap-1.5 ${
                  isHeaderStuck ? "p-1.5 ws-md:px-2.5 ws-md:py-1.5 text-ui" : "p-2.5 text-ui rounded-lg"
                }`}
                  title={t("Delete Product", "Vymazať tovar", "Termék törlése")}
                  icon={<Trash2 className={isHeaderStuck ? "w-3.5 h-3.5" : "w-4 h-4"} />}
              ><span className="hidden ws-sm:inline">{t("Delete", "Vymazať", "Törlés")}</span>
              </HoldToConfirmButton>
            )}

            {canEdit && (() => {
              const isItemDirty = isNew
                ? Boolean(itemForm.name.trim() || itemForm.description.trim() || itemForm.barcode.trim())
                : Boolean(
                    seededItemFormRef.current &&
                      seededItemFormRef.current.id === selectedProductDetailId &&
                      JSON.stringify(itemForm) !== JSON.stringify(seededItemFormRef.current.form),
                  );
              return (
                <button
                  onClick={handleSaveItem}
                  data-dirty={isItemDirty ? "true" : "false"}
                  className={`flex items-center gap-1.5 ws-md:gap-2 rounded-md bg-entity-solid hover:bg-entity-solid text-white font-bold shadow-lg shadow-xs transition-all cursor-pointer ${
                    isHeaderStuck ? "px-3.5 py-1.5 text-ui" : "px-5 py-2.5 text-ui rounded-lg"
                  } ${isItemDirty ? "save-dirty-pulse" : ""}`}
                >
                  <Save className={isHeaderStuck ? "w-3.5 h-3.5" : "w-4 h-4"} />
                  <span>{isNew ? t("Create Product", "Vytvoriť tovar", "Termék létrehozása") : t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}</span>
                </button>
              );
            })()}
          </div>
        </div>

        {/* TOP WAREHOUSE TREND & INVENTORY FLOW STATS OVERVIEW */}
        <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
          {/* 4 SUMMARY STAT CARDS */}
          <div className="grid grid-cols-2 ws-sm:grid-cols-4 gap-3">
            {/* Stat 1: Total Stock */}
            <div className="p-3.5 rounded-lg bg-gray-50 border border-gray-200/70">
              <span className="type-overline text-gray-400 block mb-1">
                {t("Total Stock", "Celková zásoba", "Összkészlet")}
              </span>
              <div className="text-title font-bold text-gray-900 font-mono">
                {totalStock} <span className="text-ui font-normal text-gray-500">{itemForm.unit}</span>
              </div>
              <span className="text-micro text-gray-400 mt-0.5 block">
                {t("Across all warehouses", "Na všetkých skladoch", "Összes raktárban")}
              </span>
            </div>

            {/* Stat 2: Total Value at WAP */}
            <div className="p-3.5 rounded-lg bg-gray-50 border border-gray-200/70">
              <span className="type-overline text-gray-400 block mb-1">
                {t("Inventory Value", "Hodnota zásob (WAP)", "Készletérték")}
              </span>
              <div className="text-title font-bold text-emerald-700 font-mono">
                {formatCurrency(totalStock * itemForm.avgPurchasePrice, systemLanguage, systemCurrency)}
              </div>
              <span className="text-micro text-gray-400 mt-0.5 block">
                {t("At avg purchase cost", "Podľa nákupných cien", "Beszerzési áron")}
              </span>
            </div>

            {/* Stat 3: 30d Inflow */}
            <div className="p-3.5 rounded-lg bg-emerald-50/60 border border-emerald-100">
              <span className="type-overline text-emerald-700 block mb-1 flex items-center gap-1">
                <ArrowDownLeft className="w-3 h-3" />
                {t("Purchases (30d)", "Nákup (30 dní)", "Beszerzés (30n)")}
              </span>
              <div className="text-title font-bold text-emerald-900 font-mono">
                +{itemMovements
                  .filter(m => m.type === "inward" && new Date(m.issuedAt || m.createdAt || "").getTime() >= Date.now() - 30 * 86400000)
                  .reduce((sum, m) => sum + (m.items?.find(it => it.itemId === currentItem?.id)?.quantity || 0), 0)}{" "}
                <span className="text-ui font-normal text-emerald-700">{itemForm.unit}</span>
              </div>
              <span className="text-micro text-emerald-600 mt-0.5 block">
                {t("Inward receipts", "Príjemky na sklad", "Bevételezések")}
              </span>
            </div>

            {/* Stat 4: 30d Outflow */}
            <div className="p-3.5 rounded-lg bg-entity-subtle border border-entity-border">
              <span className="type-overline text-entity-text block mb-1 flex items-center gap-1">
                <ArrowUpRight className="w-3 h-3" />
                {t("Sales (30d)", "Predaj (30 dní)", "Értékesítés (30n)")}
              </span>
              <div className="text-title font-bold text-entity-text font-mono">
                -{itemMovements
                  .filter(m => m.type === "outward" && new Date(m.issuedAt || m.createdAt || "").getTime() >= Date.now() - 30 * 86400000)
                  .reduce((sum, m) => sum + (m.items?.find(it => it.itemId === currentItem?.id)?.quantity || 0), 0)}{" "}
                <span className="text-ui font-normal text-entity-text">{itemForm.unit}</span>
              </div>
              <span className="text-micro text-blue-600 mt-0.5 block">
                {t("Issued to clients", "Vydané zákazníkom", "Kiadások")}
              </span>
            </div>
          </div>

          {/* FLOW TRAJECTORY & HEALTH BAR */}
          <div className="p-3.5 rounded-lg bg-gray-50 border border-gray-200/80 flex flex-col ws-sm:flex-row ws-sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {(editingItem || (itemForm.minStock || 0) > 0) && <div className={`w-3 h-3 rounded-full ${totalStock > (itemForm.minStock || 0) ? "bg-emerald-500 animate-pulse" : "bg-amber-500 animate-bounce"}`} />}
              <div>
                {(editingItem || (itemForm.minStock || 0) > 0) && <span className="text-ui font-bold text-gray-800 block">
                  {totalStock > (itemForm.minStock || 0) 
                    ? t("Stock Status: Optimal & Healthy", "Stav zásob: Optimálny a v norme", "Készletállapot: Megfelelő")
                    : t("Stock Status: Low Inventory Alert!", "Stav zásob: Nízka zásoba — potrebné doobjednať!", "Készletállapot: Alacsony készlet!")}
                </span>}
                <span className="text-caption text-gray-400">
                  {t("Min Alert threshold", "Minimálny limit", "Minimális limit")}: {itemForm.minStock} {itemForm.unit} · {t("Target", "Cieľ", "Cél")}: {itemForm.optimalStock} {itemForm.unit}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-ui font-mono font-bold text-gray-700">
                {Math.min(100, Math.round((totalStock / (itemForm.optimalStock || 1)) * 100))}%
              </span>
              <div className="w-28 h-2.5 bg-gray-200 rounded-full overflow-hidden">
                <div 
                  className={`h-full rounded-full transition-all ${totalStock > (itemForm.minStock || 0) ? "bg-emerald-600" : "bg-amber-500"}`}
                  style={{ width: `${Math.min(100, (totalStock / (itemForm.optimalStock || 1)) * 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* 2-COLUMN WORKSPACE: LEFT NARROWER SIDEBAR (FIXED DATA) & RIGHT MAIN CONTENT */}
        <div className="grid grid-cols-1 ws-lg:grid-cols-3 gap-6 items-start">
          
          {/* LEFT NARROWER COLUMN (1/3 width): FIXED PRODUCT DATA (WEBSHOP STYLE) */}
          <div className="ws-lg:col-span-1 space-y-5">
            {/* CARD: FIXED PRODUCT SPECIFICATIONS */}
            <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
              
              {/* LOCK / UNLOCK BAR */}
              <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                <div className="flex items-center gap-1.5 text-ui font-bold text-gray-700">
                  <Package className="w-4 h-4 text-entity-text" />
                  <span>{t("Fixed Product Data", "Pevné údaje tovaru", "Fix termékadatok")}</span>
                </div>

                {canEdit && (isProductCardLocked ? (
                  <button
                    type="button"
                    onMouseDown={startHoldToUnlock}
                    onMouseUp={cancelHoldToUnlock}
                    onMouseLeave={cancelHoldToUnlock}
                    onTouchStart={startHoldToUnlock}
                    onTouchEnd={cancelHoldToUnlock}
                    className={`relative overflow-hidden px-3 py-1.5 rounded-md border text-ui font-bold transition select-none flex items-center gap-1.5 ${
                      isHoldingLock 
                        ? "bg-amber-100 border-amber-300 text-amber-900 scale-95 shadow-inner" 
                        : "bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-700 cursor-pointer"
                    }`}
                    title={t("Hold for 1 second to unlock fixed data", "Podržte 1 sekundu na odomknutie", "Tartsa nyomva 1 másodpercig a feloldáshoz")}
                  >
                    {isHoldingLock && (
                      <div 
                        className="absolute left-0 top-0 bottom-0 bg-amber-400/40 transition-all duration-75"
                        style={{ width: `${lockHoldProgress}%` }}
                      />
                    )}
                    <Lock className="w-3.5 h-3.5 text-amber-600 relative z-10" />
                    <span className="relative z-10 text-caption font-bold">
                      {isHoldingLock ? `${Math.round(lockHoldProgress)}%` : t("Locked (Hold 1s)", "Zamknuté (Držte 1s)", "Zárolva (Tartsa 1s)")}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsProductCardLocked(true)}
                    className="px-3 py-1.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-ui font-bold transition flex items-center gap-1.5 cursor-pointer"
                    title={t("Click to lock fixed data", "Kliknite pre zamknutie údajov", "Kattintson a zároláshoz")}
                  >
                    <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-caption font-bold">{t("Unlocked", "Odomknuté", "Feloldva")}</span>
                  </button>
                ))}
              </div>

              {/* TOP HEADER: SMALL IMAGE (WITH UPLOAD) ON LEFT, NAME ON RIGHT (WEBSHOP STYLE) */}
              <div className="flex items-start gap-3 pb-3 border-b border-gray-100">
                {/* Small thumbnail with upload trigger on the left */}
                <div className="relative group shrink-0">
                  <div 
                    onClick={() => !isProductCardLocked && document.getElementById("product-image-upload-input")?.click()}
                    className={`w-20 h-20 rounded-lg overflow-hidden bg-gray-100 border-2 border-dashed shadow-inner flex flex-col items-center justify-center relative transition ${
                      isProductCardLocked 
                        ? "border-gray-200 cursor-not-allowed opacity-90" 
                        : "border-gray-300 group-hover:border-blue-900 cursor-pointer"
                    }`}
                    title={isProductCardLocked ? t("Locked. Hold lock button for 1s to edit.", "Zamknuté. Podržte tlačidlo zámku 1s na úpravu.", "Zárolva.") : t("Click to upload product image", "Kliknite pre nahratie obrázka tovaru", "Kattintson a kép feltöltéséhez")}
                  >
                    {itemForm.imageUrl ? (
                      <>
                        <img
                          src={itemForm.imageUrl}
                          alt={itemForm.name || "Product"}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            const img = e.currentTarget;
                            img.onerror = null;
                            img.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200' viewBox='0 0 200 200'%3E%3Crect width='200' height='200' fill='%23f1f5f9'/%3E%3Cpath d='M60 130l28-32 22 24 18-20 12 28H60z' fill='%23cbd5e1'/%3E%3Ccircle cx='78' cy='76' r='12' fill='%23cbd5e1'/%3E%3C/svg%3E";
                          }}
                        />
                        {/* Hover Overlay only when unlocked */}
                        {!isProductCardLocked && (
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex flex-col items-center justify-center text-white">
                            <Camera className="w-5 h-5 mb-0.5" />
                            <span className="type-overline">{t("Change", "Zmeniť", "Csere")}</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center text-gray-400 p-1 text-center">
                        <Upload className={`w-5 h-5 mb-1 ${isProductCardLocked ? "text-gray-300" : "text-gray-400 group-hover:text-entity-text group-hover:scale-110"} transition`} />
                        <span className="type-overline text-gray-500 leading-none">{t("Upload", "Nahrať", "Feltöltés")}</span>
                      </div>
                    )}

                    {/* Uploading spinner overlay */}
                    {isImageUploading && (
                      <div className="absolute inset-0 bg-white/80  flex items-center justify-center">
                        <Loader2 className="w-5 h-5 text-entity-text animate-spin" />
                      </div>
                    )}
                  </div>

                  {/* Hidden File Input */}
                  <input
                    id="product-image-upload-input"
                    type="file"
                    disabled={isProductCardLocked}
                    accept="image/png,image/jpeg,image/jpg,image/webp,image/svg+xml"
                    onChange={handleProductImageUpload}
                    className="hidden"
                  />

                  {/* Quick Remove Image Button (when unlocked) */}
                  {itemForm.imageUrl && !isImageUploading && !isProductCardLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setItemForm(prev => ({ ...prev, imageUrl: "" }));
                      }}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-md bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-md transition cursor-pointer"
                      title={t("Remove image", "Odstrániť obrázok", "Kép törlése")}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Name on the right */}
                <div className="flex-1 min-w-0">
                  <label className="block type-overline text-gray-400 mb-1">
                    {t("Product Name", "Názov tovaru", "Terméknév")} *
                  </label>
                  <input
                    type="text"
                    disabled={isProductCardLocked}
                    value={itemForm.name}
                    onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                    placeholder="napr. Calacatta Gold 20mm"
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition leading-tight disabled:bg-gray-100/70 disabled:cursor-not-allowed disabled:text-gray-700"
                  />
                  {!isProductCardLocked && (
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => document.getElementById("product-image-upload-input")?.click()}
                        className="text-micro font-bold text-entity-text hover:text-entity-text flex items-center gap-1 transition"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{itemForm.imageUrl ? t("Change photo", "Zmeniť foto", "Fotó cseréje") : t("Upload photo", "Nahrať foto", "Fotó feltöltése")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {imageUploadError && (
                <div className="p-2 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-ui font-semibold">
                  {imageUploadError}
                </div>
              )}

              {/* 1. SUGGESTED SALE PRICE */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  {t("Suggested Sale Price (excl. VAT)", "Predajná cena bez DPH", "Ajánlott eladási ár")} *
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    disabled={isProductCardLocked}
                    value={itemForm.defaultSellPrice}
                    onChange={(e) => setItemForm({ ...itemForm, defaultSellPrice: Number(e.target.value) })}
                    className="w-full pl-3.5 pr-14 py-2 bg-gray-50 border border-gray-200 rounded-md text-body font-mono font-bold text-entity-text focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                    {systemCurrency || "EUR"} / {itemForm.unit}
                  </span>
                </div>
              </div>

              {/* 2. EAN / BARCODE */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  {t("Barcode / EAN", "Čiarový kód / EAN", "Vonalkód")}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isProductCardLocked}
                    value={itemForm.barcode}
                    onChange={(e) => setItemForm({ ...itemForm, barcode: e.target.value })}
                    placeholder="858800123401"
                    className="w-full pl-8 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                  />
                  <Barcode className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {/* 3. SKU CODE */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  SKU {t("Code", "Kód", "Kód")} *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isProductCardLocked}
                    value={itemForm.sku}
                    onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })}
                    placeholder="SKU-CQ-01"
                    className="w-full pl-8 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                  />
                  <Tag className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>


              {/* 3b. VAT, PRICE LEVELS, PACKAGING, WEIGHT, ALTERNATIVE CODES, EXTERNAL REFERENCE */}
              <div className="space-y-3 rounded-lg border border-gray-200/80 bg-gray-50/50 p-3" data-testid="item-extras">
                <div className="grid grid-cols-1 ws-md:grid-cols-2 gap-3">
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("VAT rate", "Sadzba DPH", "ÁFA-kulcs")}
                    </label>
                    <select
                      disabled={isProductCardLocked}
                      value={itemForm.extras.vatRate}
                      onChange={(e) => setItemForm(prev => ({ ...prev, extras: { ...prev.extras, vatRate: e.target.value } }))}
                      aria-label={t("VAT rate of this product", "Sadzba DPH tovaru", "A termék ÁFA-kulcsa")}
                      className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    >
                      <option value="">{t("Company default", "Predvolená firmy", "Cég alapértelmezése")} ({defaultVatForForm} %)</option>
                      {vatRatesForForm.map(r => (
                        <option key={r} value={String(r)}>{r} %</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Weight (kg)", "Hmotnosť (kg)", "Tömeg (kg)")}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={isProductCardLocked}
                      value={itemForm.extras.weightKg}
                      onChange={(e) => setItemForm(prev => ({ ...prev, extras: { ...prev.extras, weightKg: e.target.value } }))}
                      placeholder="0.000"
                      aria-label={t("Weight in kilograms", "Hmotnosť v kilogramoch", "Tömeg kilogrammban")}
                      className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Units per package", "Počet jednotiek v balení", "Egységek csomagonként")}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={isProductCardLocked}
                      value={itemForm.extras.packQuantity}
                      onChange={(e) => setItemForm(prev => ({ ...prev, extras: { ...prev.extras, packQuantity: e.target.value } }))}
                      placeholder={`1.44 ${itemForm.unit}`}
                      aria-label={t("Units per package", "Počet jednotiek v balení", "Egységek csomagonként")}
                      className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Package label", "Názov balenia", "Csomag megnevezése")}
                    </label>
                    <input
                      type="text"
                      disabled={isProductCardLocked}
                      value={itemForm.extras.packUnit}
                      onChange={(e) => setItemForm(prev => ({ ...prev, extras: { ...prev.extras, packUnit: e.target.value } }))}
                      placeholder={t("e.g. pack", "napr. bal", "pl. csomag")}
                      aria-label={t("Package label", "Názov balenia", "Csomag megnevezése")}
                      className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>

                <div>
                  <label className="block type-overline text-gray-700 mb-1">
                    {t("Alternative codes", "Alternatívne kódy", "Alternatív kódok")}
                  </label>
                  <input
                    type="text"
                    disabled={isProductCardLocked}
                    value={itemForm.extras.altCodes}
                    onChange={(e) => setItemForm(prev => ({ ...prev, extras: { ...prev.extras, altCodes: e.target.value } }))}
                    placeholder={t("supplier code, manufacturer code (comma separated)", "kód dodávateľa, kód výrobcu (oddelené čiarkou)", "beszállítói kód, gyártói kód (vesszővel elválasztva)")}
                    aria-label={t("Alternative codes", "Alternatívne kódy", "Alternatív kódok")}
                    className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                  />
                  <p className="text-micro text-gray-400 mt-1">
                    {t("Searchable everywhere products are searched.", "Dajú sa vyhľadať všade, kde sa hľadá tovar.", "Mindenhol kereshető, ahol termékeket keresnek.")}
                  </p>
                </div>

                {priceLevels.length > 0 && (
                  <div>
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("Prices by price level (excl. VAT)", "Ceny podľa cenovej hladiny (bez DPH)", "Árak árszintenként (ÁFA nélkül)")}
                    </label>
                    <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-2">
                      {priceLevels.map(level => (
                        <div key={level.id} className="flex items-center gap-2" data-testid={`item-level-price-${level.id}`}>
                          <span className="text-ui font-semibold text-gray-600 w-28 shrink-0 truncate" title={level.name}>{level.name}</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={isProductCardLocked}
                            value={itemForm.extras.priceLevels[level.id] ?? ""}
                            onChange={(e) => setItemForm(prev => ({
                              ...prev,
                              extras: { ...prev.extras, priceLevels: { ...prev.extras.priceLevels, [level.id]: e.target.value } }
                            }))}
                            placeholder={t("default price", "predvolená cena", "alapár")}
                            aria-label={`${t("Price on level", "Cena na hladine", "Ár a szinten")} ${level.name}`}
                            className="w-full px-3 py-2 bg-white border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                          />
                        </div>
                      ))}
                    </div>
                    <p className="text-micro text-gray-400 mt-1">
                      {t("A blank level uses the suggested sale price above.", "Prázdna hladina použije predajnú cenu vyššie.", "Az üres szint a fenti eladási árat használja.")}
                    </p>
                  </div>
                )}

                {editingItem?.externalId && (
                  <div data-testid="item-external-ref">
                    <label className="block type-overline text-gray-700 mb-1">
                      {t("External reference", "Externý odkaz", "Külső hivatkozás")}
                    </label>
                    <div className="px-3 py-2 bg-gray-100/70 border border-gray-200 rounded-md text-ui font-mono font-semibold text-gray-600">
                      {editingItem.externalSource || "—"} / {editingItem.externalId}
                    </div>
                    <p className="text-micro text-gray-400 mt-1">
                      {t("Read-only: what an ERP / MRP sync or an import matches this product by.", "Len na čítanie: podľa tohto sa tovar páruje pri synchronizácii s ERP / MRP alebo importe.", "Csak olvasható: ez alapján párosítja az ERP / MRP szinkron vagy az import a terméket.")}
                    </p>
                  </div>
                )}
              </div>

              {/* 4. CATEGORIES (MULTI-SELECT SEARCHABLE LIST WITH POSSIBILITY TO ADD OPTIONS) */}
              <div className="relative" ref={categoryDropdownRef}>
                <div className="flex items-center justify-between mb-1">
                  <label className="block type-overline text-gray-700">
                    {t("Categories", "Kategórie", "Kategóriák")}
                  </label>
                  {itemForm.categories.length > 0 && (
                    <span className="text-micro font-bold text-entity-text font-mono">
                      {itemForm.categories.length} {t("selected", "vybraté", "kiválasztva")}
                    </span>
                  )}
                </div>
                
                {/* Category Button & Trigger */}
                <div
                  onClick={() => {
                    if (isProductCardLocked) return;
                    setIsCategoryDropdownOpen(!isCategoryDropdownOpen);
                    setCategorySearchQuery("");
                  }}
                  className={`w-full p-2 border border-gray-200 rounded-md text-ui font-semibold flex items-center justify-between transition min-h-9.5 ${
                    isProductCardLocked 
                      ? "bg-gray-100/70 text-gray-700 cursor-not-allowed" 
                      : "bg-gray-50 text-gray-800 cursor-pointer hover:bg-gray-100/80"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-1.5 flex-1 pr-2">
                    {itemForm.categories.length === 0 ? (
                      <span className="text-gray-400 py-0.5 px-1">
                        {t("Select categories...", "Vyberte kategórie...", "Válasszon kategóriákat...")}
                      </span>
                    ) : (
                      itemForm.categories.map(cat => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-entity-subtle text-entity-text border border-entity-border text-caption font-bold"
                        >
                          <span>{cat}</span>
                          {!isProductCardLocked && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setItemForm(prev => ({
                                  ...prev,
                                  categories: prev.categories.filter(c => c !== cat)
                                }));
                              }}
                              className="hover:bg-blue-200/60 rounded p-0.5 text-entity-text transition"
                              title={t("Remove category", "Odstrániť kategóriu", "Kategória eltávolítása")}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition transform ${isCategoryDropdownOpen ? "rotate-180" : ""}`} />
                </div>

                {/* Dropdown Menu */}
                {isCategoryDropdownOpen && !isProductCardLocked && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-gray-200 rounded-lg shadow-xl z-30 p-2.5 space-y-2">
                    {/* Search inside categories */}
                    <div className="relative">
                      <input
                        type="text"
                        autoFocus
                        value={categorySearchQuery} {...NO_AUTOCORRECT}
                        onChange={(e) => setCategorySearchQuery(e.target.value)}
                        placeholder={t("Search or type new category...", "Hľadať alebo zadať novú...", "Keresés vagy új kategória...")}
                        className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-1 focus:ring-entity-ring"
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && categorySearchQuery.trim()) {
                            const newCat = categorySearchQuery.trim();
                            if (!itemForm.categories.includes(newCat)) {
                              setItemForm(prev => ({ ...prev, categories: [...prev.categories, newCat] }));
                            }
                            setCustomCategories(prev => prev.includes(newCat) ? prev : [...prev, newCat]);
                            setCategorySearchQuery("");
                          }
                        }}
                      />
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>

                    {/* Add new option button if query is entered and doesn't match */}
                    {categorySearchQuery.trim() && !allAvailableCategories.some(c => c.toLowerCase() === categorySearchQuery.trim().toLowerCase()) && canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          const newCat = categorySearchQuery.trim();
                          if (!itemForm.categories.includes(newCat)) {
                            setItemForm(prev => ({ ...prev, categories: [...prev.categories, newCat] }));
                          }
                          setCustomCategories(prev => prev.includes(newCat) ? prev : [...prev, newCat]);
                          setCategorySearchQuery("");
                        }}
                        className="w-full px-2.5 py-1.5 rounded-md bg-entity-subtle hover:bg-entity-subtle text-entity-text text-ui font-bold flex items-center gap-1.5 transition text-left cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t("Add & Select", "Pridať a vybrať", "Hozzáadás")}: <span className="font-extrabold text-entity-text">"{categorySearchQuery.trim()}"</span></span>
                      </button>
                    )}

                    {/* Filtered category options with checkboxes */}
                    <div className="max-h-48 overflow-y-auto space-y-1 pt-1">
                      {allAvailableCategories
                        .filter(c => foldSearch(c).includes(foldSearch(categorySearchQuery)))
                        .map(cat => {
                          const isSelected = itemForm.categories.includes(cat);
                          return (
                            <div
                              key={cat}
                              onClick={() => {
                                setItemForm(prev => ({
                                  ...prev,
                                  categories: isSelected 
                                    ? prev.categories.filter(c => c !== cat)
                                    : [...prev.categories, cat]
                                }));
                              }}
                              className={`px-2.5 py-1.5 rounded-md text-ui cursor-pointer flex items-center justify-between transition ${
                                isSelected 
                                  ? "bg-entity-solid text-white font-bold" 
                                  : "hover:bg-gray-100 text-gray-700 font-medium"
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <div className={`w-4 h-4 rounded-md border flex items-center justify-center transition ${
                                  isSelected ? "bg-white border-white text-entity-text" : "border-gray-300 bg-white"
                                }`}>
                                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                </div>
                                <span>{cat}</span>
                              </div>
                              {isSelected && (
                                <span className="type-overline text-blue-200">
                                  {t("Active", "Aktívna", "Aktív")}
                                </span>
                              )}
                            </div>
                          );
                        })}
                    </div>

                    {/* Bottom Done button */}
                    <div className="pt-2 border-t border-gray-100 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setItemForm(prev => ({ ...prev, categories: [] }))}
                        className="text-caption font-bold text-gray-400 hover:text-rose-600 transition"
                      >
                        {t("Clear all", "Zrušiť výber", "Összes törlése")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsCategoryDropdownOpen(false)}
                        className="px-3 py-1 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-ui font-bold transition cursor-pointer"
                      >
                        {t("Done", "Hotovo", "Kész")}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 5. UNIT OF MEASURE */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  {t("Unit of Measure", "Merná jednotka (MJ)", "Mértékegység")}
                </label>
                <CustomSelect
                  disabled={isProductCardLocked}
                  value={itemForm.unit}
                  onChange={(val) => setItemForm({ ...itemForm, unit: val })}
                  options={[
                    { value: "ks", label: "ks (Kusy)" },
                    { value: "m²", label: "m² (Štvorcové metre)" },
                    { value: "bm", label: "bm (Bežné metre)" },
                    { value: "m³", label: "m³ (Kubické metre)" },
                    { value: "kg", label: "kg (Kilogramy)" },
                    { value: "l", label: "l (Litre)" },
                    { value: "balenie", label: "balenie (Balenia)" },
                    { value: "paleta", label: "paleta (Palety)" },
                  ]}
                  size="sm"
                  className="w-full text-ui font-bold rounded-md"
                />
              </div>

              {/* 6. STORAGE LOCATION */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  {t("Storage Location / Bin", "Predvolená pozícia / Regál", "Raktári hely")}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isProductCardLocked}
                    value={itemForm.defaultLocation}
                    onChange={(e) => setItemForm({ ...itemForm, defaultLocation: e.target.value })}
                    placeholder="A-01-RACK"
                    className="w-full pl-8 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold text-gray-800 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                  />
                  <MapPin className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {/* 7. EXPIRATION TOGGLE */}
              <label className={`flex items-start gap-2.5 p-3 rounded-lg bg-gray-50 border border-gray-200/80 transition ${
                isProductCardLocked ? "cursor-not-allowed opacity-80" : "cursor-pointer hover:bg-gray-100/60"
              }`}>
                <input
                  type="checkbox"
                  disabled={isProductCardLocked}
                  checked={itemForm.hasExpiration}
                  onChange={(e) => setItemForm({ ...itemForm, hasExpiration: e.target.checked })}
                  className="w-4 h-4 rounded text-entity-text focus:ring-entity-ring mt-0.5 disabled:cursor-not-allowed"
                />
                <div>
                  <span className="font-bold text-ui text-gray-900 block">
                    {t("Track FEFO Expiration", "Sledovať šarže a exspirácie (FEFO)", "FEFO lejárati idő követése")}
                  </span>
                  <p className="text-micro text-gray-400 mt-0.5">
                    {t("Alerts for perishable chemicals & adhesives", "Upozornenia pre chémiu a lepidlá", "Figyelmeztetés a lejáró anyagokra")}
                  </p>
                </div>
              </label>

              {/* 8. DESCRIPTION */}
              <div>
                <label className="block type-overline text-gray-700 mb-1">
                  {t("Description", "Popis tovaru", "Leírás")}
                </label>
                <textarea
                  rows={2}
                  disabled={isProductCardLocked}
                  value={itemForm.description}
                  onChange={(e) => setItemForm({ ...itemForm, description: e.target.value })}
                  placeholder={t("Technical notes...", "Technické parametre a popis...", "Műszaki adatok...")}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-800 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition resize-y disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                />
              </div>

            </div>

            {/* CARD 2: STOCK THRESHOLDS & TARGETS */}
            <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-gray-100">
                <div className="w-6 h-6 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                  <Boxes className="w-3.5 h-3.5" />
                </div>
                <h3 className="font-bold text-gray-900 text-ui">
                  {t("Stock Thresholds & Targets", "Skladové limity a cieľové stavy", "Készletlimitek és célértékek")}
                </h3>
              </div>

              <div className="grid grid-cols-1 ws-sm:grid-cols-2 ws-lg:grid-cols-1 ws-xl:grid-cols-2 gap-3">
                <div>
                  <label className="block type-overline text-gray-700 mb-1">
                    {t("Minimum Stock Alert", "Minimálna zásoba (Alert)", "Minimális készlet")}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      disabled={isProductCardLocked}
                      value={itemForm.minStock}
                      onChange={(e) => setItemForm({ ...itemForm, minStock: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {itemForm.unit}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block type-overline text-gray-700 mb-1">
                    {t("Optimal Target Stock", "Optimálna cieľová zásoba", "Optimális készlet")}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      disabled={isProductCardLocked}
                      value={itemForm.optimalStock}
                      onChange={(e) => setItemForm({ ...itemForm, optimalStock: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition disabled:bg-gray-100/70 disabled:cursor-not-allowed"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {itemForm.unit}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* QUICK ACTIONS CARD (IF EDITING) */}
            {!isNew && currentItem && canEdit && (
              <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-3">
                <h3 className="font-bold text-gray-900 text-ui text-gray-400">
                  {t("Quick Operations", "Rýchle operácie s tovarom", "Gyors műveletek")}
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      setReceiptItems([{ itemId: currentItem.id, batchNumber: "", expirationDate: "", quantity: 1, unitPurchasePrice: currentItem.avgPurchasePrice || 0, note: "" }]);
                      setIsReceiptModalOpen(true);
                    }}
                    className="flex flex-col items-center justify-center p-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-ui font-bold transition text-center gap-1 cursor-pointer"
                  >
                    <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
                    <span>{t("Receipt (PRI)", "Príjemka (PRI)", "Bevételezés")}</span>
                  </button>

                  <button
                    onClick={() => handleOpenGoodsIssue(currentItem.id)}
                    className="flex flex-col items-center justify-center p-3 rounded-lg bg-entity-subtle hover:bg-entity-subtle text-entity-text border border-entity-border text-ui font-bold transition text-center gap-1 cursor-pointer"
                  >
                    <ArrowUpRight className="w-4 h-4 text-entity-text" />
                    <span>{t("Issue (VYD)", "Výdajka (VYD)", "Kiadás")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT WIDER COLUMN (2/3 width): TAB SELECTOR WORKSPACE */}
          <div className="ws-lg:col-span-2 space-y-6">
            
            {/* TAB SELECTOR BAR */}
            <Tabs
              value={productDetailTab}
              onChange={setProductDetailTab}
              items={[
                { key: "statistics", icon: <TrendingUp className="w-4 h-4" />, label: t("Profitability & Statistics", "Ziskovosť a štatistiky", "Jövedelmezőség és Statisztika") },
                { key: "warehouse", icon: <Building2 className="w-4 h-4" />, label: itemForm.hasExpiration ? t("Warehouses & FEFO Map", "Sklady a FEFO mapa", "Raktárak és FEFO térkép") : t("Warehouse Stock", "Stavy na skladoch", "Raktári készletek") },
                { key: "movements", icon: <ArrowLeftRight className="w-4 h-4" />, label: <><span>{t("Movements", "Pohyby tovaru", "Mozgások")}</span>
                {itemMovements.length > 0 && (
                  <span className={`px-2 py-0.5 rounded-full text-micro font-bold ${
                    productDetailTab === "movements" ? "bg-entity-solid text-blue-100" : "bg-gray-200 text-gray-700"
                  }`}>
                    {itemMovements.length}
                  </span>
                )}</> },
              ]}
            />

            {/* TAB 1: STATISTICS & PRICING */}
            {productDetailTab === "statistics" && (
              <div className="space-y-6">
                {/* CARD 1: DEDICATED PROFITABILITY CALCULATOR */}
                <div className="bg-white p-6 rounded-lg border border-gray-200/80 shadow-sm space-y-5">
                  <div className="flex flex-col ws-sm:flex-row ws-sm:items-center justify-between pb-3 border-b border-gray-100 gap-2">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
                        <TrendingUp className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-gray-900 text-title-sm">
                          {t("Profitability Calculator", "Kalkulátor ziskovosti a marže", "Jövedelmezőségi kalkulátor")}
                        </h3>
                        <p className="text-caption text-gray-400">
                          {t("Real-time margin, markup, and unit gross profit analysis", "Výpočet marže, cenovej prirážky a hrubého zisku na jednotku", "Árrés, árréskulcs és egységhaszon valós idejű számítása")}
                        </p>
                      </div>
                    </div>

                    <span className={`self-start ws-sm:self-center px-3 py-1 rounded-full text-ui font-bold ${
                      marginPct >= 40 
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200" 
                        : marginPct >= 20 
                        ? "bg-entity-subtle text-entity-text border border-entity-border" 
                        : "bg-amber-50 text-amber-700 border border-amber-200"
                    }`}>
                      {marginPct >= 40 ? t("High Profit", "Vysoká ziskovosť", "Magas árrés") : marginPct >= 20 ? t("Standard Margin", "Štandardná marža", "Normál árrés") : t("Low Margin", "Nízka marža", "Alacsony árrés")}
                    </span>
                  </div>

                  {/* 3 LIVE PROFITABILITY METRIC CARDS */}
                  <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
                    {/* Metric 1: Gross Profit */}
                    <div className="p-4 rounded-lg bg-emerald-50/70 border border-emerald-100">
                      <span className="type-overline text-emerald-800 block mb-1">
                        {t("Gross Profit per Unit", "Hrubý zisk na jednotku", "Haszon egységenként")}
                      </span>
                      <div className="text-title font-bold text-emerald-900 font-mono tracking-tight">
                        +{formatCurrency(unitProfit, systemLanguage, systemCurrency)}
                      </div>
                      <span className="text-micro text-emerald-700 mt-1 block">
                        / {itemForm.unit}
                      </span>
                    </div>

                    {/* Metric 2: Gross Margin */}
                    <div className="p-4 rounded-lg bg-gray-900 text-white">
                      <span className="type-overline text-blue-200 block mb-1">
                        {t("Gross Margin %", "Obchodná marža", "Kereskedelmi árrés")}
                      </span>
                      <div className="text-title font-bold text-white font-mono tracking-tight">
                        {marginPct.toFixed(1)}%
                      </div>
                      <span className="text-micro text-gray-300 mt-1 block">
                        {(marginPct / 100).toFixed(2)} coeff
                      </span>
                    </div>

                    {/* Metric 3: Markup */}
                    <div className="p-4 rounded-lg bg-entity-subtle border border-entity-border">
                      <span className="type-overline text-entity-text block mb-1">
                        {t("Markup over Cost", "Cenová prirážka (Markup)", "Árréskulcs")}
                      </span>
                      <div className="text-title font-bold text-entity-text font-mono tracking-tight">
                        +{markupPct.toFixed(1)}%
                      </div>
                      <span className="text-micro text-entity-text mt-1 block">
                        {t("above purchase price", "nad nákupnou cenou", "beszerzés felett")}
                      </span>
                    </div>
                  </div>

                  {/* PRICE COMPOSITION DISTRIBUTION BAR */}
                  <div className="p-4 rounded-lg bg-gray-50 border border-gray-200/80 space-y-2">
                    <div className="flex items-center justify-between text-ui font-bold text-gray-700">
                      <span>{t("Sale Price Composition", "Štruktúra predajnej ceny", "Eladási ár összetétele")}</span>
                      <span className="font-mono text-gray-900">{formatCurrency(itemForm.defaultSellPrice, systemLanguage, systemCurrency)}</span>
                    </div>

                    <div className="w-full h-3 rounded-md bg-gray-200 overflow-hidden flex">
                      <div
                        className="h-full bg-gray-500 transition-all"
                        style={{ width: `${itemForm.defaultSellPrice > 0 ? Math.min(100, Math.max(0, (itemForm.avgPurchasePrice / itemForm.defaultSellPrice) * 100)) : 0}%` }}
                        title={`${t("Purchase Cost (WAP)", "Nákupný náklad (WAP)", "Beszerzés")}: ${formatCurrency(itemForm.avgPurchasePrice, systemLanguage, systemCurrency)}`}
                      />
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${itemForm.defaultSellPrice > 0 ? Math.min(100, Math.max(0, (unitProfit / itemForm.defaultSellPrice) * 100)) : 0}%` }}
                        title={`${t("Gross Profit Margin", "Marža / Zisk", "Haszon")}: ${formatCurrency(unitProfit, systemLanguage, systemCurrency)}`}
                      />
                    </div>

                    <div className="flex items-center justify-between text-micro text-gray-500 font-semibold pt-0.5">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-md bg-gray-500" />
                        {t("WAP Purchase Cost", "Nákup (WAP)", "Beszerzési ár")}: <span className="font-bold text-gray-700">{formatCurrency(itemForm.avgPurchasePrice, systemLanguage, systemCurrency)}</span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-md bg-emerald-500" />
                        {t("Gross Profit", "Zisk", "Haszon")}: <span className="font-bold text-emerald-700">+{formatCurrency(unitProfit, systemLanguage, systemCurrency)}</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* CARD 2: REVENUE POTENTIAL & INVENTORY VALUE PROJECTION */}
                <div className="bg-white p-6 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center font-bold">
                        <BarChart3 className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-gray-900 text-title-sm">
                          {t("Inventory Revenue Potential", "Potenciál tržieb a výnosov zásoby", "Készletbevételi potenciál")}
                        </h3>
                        <p className="text-caption text-gray-400">
                          {t("Projected total revenue and gross profit if all current stock is sold at suggested price", "Predpokladané tržby a hrubý zisk pri úplnom odpredaji zásob za predajnú cenu", "Várható bevétel és haszon a teljes készlet eladásakor")}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                    <div className="p-4 rounded-lg bg-gray-50 border border-gray-200/70">
                      <span className="type-overline text-gray-400 block mb-1">
                        {t("Total Potential Revenue", "Celkové potenciálne tržby", "Összes várható bevétel")}
                      </span>
                      <div className="text-title font-bold text-gray-900 font-mono">
                        {formatCurrency(totalStock * itemForm.defaultSellPrice, systemLanguage, systemCurrency)}
                      </div>
                      <span className="text-micro text-gray-400 mt-1 block">
                        {totalStock} {itemForm.unit} × {formatCurrency(itemForm.defaultSellPrice, systemLanguage, systemCurrency)}
                      </span>
                    </div>

                    <div className="p-4 rounded-lg bg-emerald-50/60 border border-emerald-100">
                      <span className="type-overline text-emerald-800 block mb-1">
                        {t("Total Potential Gross Profit", "Celkový očakávaný zisk", "Várható bruttó haszon")}
                      </span>
                      <div className="text-title font-bold text-emerald-900 font-mono">
                        +{formatCurrency(totalStock * unitProfit, systemLanguage, systemCurrency)}
                      </div>
                      <span className="text-micro text-emerald-700 mt-1 block">
                        {t("Net of average purchase cost", "Po odpočítaní nákupných nákladov", "Beszerzés levonása után")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: WAREHOUSES & FEFO MAP */}
            {productDetailTab === "warehouse" && (
              <div className="space-y-5">
                
                {/* WAREHOUSE DISTRIBUTION: TABLE VIEW IF NOT FEFO, CARDS WITH FEFO MAP IF FEFO ACTIVE */}
                {!itemForm.hasExpiration ? (
                  /* CLEAN TABLE VIEW FOR STANDARD NON-EXPIRABLE PRODUCTS */
                  <div className="bg-white rounded-lg border border-gray-200/80 shadow-sm overflow-hidden">
                    <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center font-bold">
                          <Building2 className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="font-bold text-gray-900 text-title-sm">
                            {t("Warehouse Stock Balances", "Prehľad skladových zásob", "Raktári készletkimutatás")}
                          </h3>
                          <p className="text-caption text-gray-400">
                            {t("Physical inventory, reservations, and available stock per warehouse", "Fyzické stavy, rezervácie a disponibilné množstvo podľa jednotlivých skladov", "Fizikai, foglalt és szabad készlet raktáranként")}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-ui min-w-170">
                        <thead className="bg-gray-50 text-gray-500 type-overline border-b border-gray-100">
                          <tr>
                            <th className="py-3.5 px-5">{t("Warehouse", "Sklad", "Raktár")}</th>
                            <th className="py-3.5 px-4">{t("Location / Bin", "Pozícia / Regál", "Raktári hely")}</th>
                            <th className="py-3.5 px-4 text-right">{t("Physical Stock", "Fyzicky", "Fizikai készlet")}</th>
                            <th className="py-3.5 px-4 text-right">{t("Reserved", "Rezervované", "Foglalt")}</th>
                            <th className="py-3.5 px-4 text-right">{t("Available", "K dispozícii", "Szabad")}</th>
                            <th className="py-3.5 px-5 text-right">{t("Valuation (WAP)", "Hodnota zásob", "Készletérték")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 font-medium">
                          {warehouses.map(wh => {
                            const st = warehouseStock.find(s => s.warehouseId === wh.id && s.itemId === currentItem?.id);
                            const onHand = st?.quantity || 0;
                            const res = st?.reservedQuantity || 0;
                            const avail = Math.max(0, onHand - res);
                            const whVal = onHand * (itemForm.avgPurchasePrice || 0);

                            return (
                              <tr key={wh.id} className="hover:bg-gray-50/70 transition">
                                <td className="py-4 px-5">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center font-bold text-ui">
                                      <Building2 className="w-4 h-4" />
                                    </div>
                                    <div>
                                      <span className="font-bold text-gray-900 block">{wh.name}</span>
                                      <span className="font-mono text-micro font-bold text-gray-400">{wh.code}</span>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-4 px-4 text-gray-600">
                                  <div className="flex items-center gap-1.5 font-medium">
                                    <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                    <span>{st?.location || itemForm.defaultLocation || t("Main Floor", "Hlavná plocha", "Fő raktárhely")}</span>
                                  </div>
                                </td>
                                <td className="py-4 px-4 text-right font-mono font-bold text-gray-900 text-body">
                                  {fmtQty(onHand, systemLanguage)} <span className="text-ui font-normal text-gray-400">{itemForm.unit}</span>
                                </td>
                                <td className="py-4 px-4 text-right font-mono text-gray-500">
                                  {res} <span className="text-ui font-normal text-gray-400">{itemForm.unit}</span>
                                </td>
                                <td className="py-4 px-4 text-right font-mono font-bold text-body">
                                  <span className={avail > 0 ? "text-emerald-700" : "text-gray-400"}>
                                    {avail}
                                  </span>{" "}
                                  <span className="text-ui font-normal text-gray-400">{itemForm.unit}</span>
                                </td>
                                <td className="py-4 px-5 text-right font-mono font-bold text-gray-900">
                                  {formatCurrency(whVal, systemLanguage, systemCurrency)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-gray-50 font-bold border-t-2 border-gray-200/80">
                          <tr>
                            <td className="py-3.5 px-5 text-gray-800 text-ui" colSpan={2}>
                              {t("Total Across All Warehouses", "Spolu na všetkých skladoch", "Összesen")}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-gray-900 text-body">
                              {totalStock} <span className="text-ui font-normal text-gray-500">{itemForm.unit}</span>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-gray-500">
                              {warehouseStock.filter(s => s.itemId === currentItem?.id).reduce((sum, s) => sum + (s.reservedQuantity || 0), 0)}{" "}
                              <span className="text-ui font-normal text-gray-400">{itemForm.unit}</span>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-emerald-800 text-body">
                              {Math.max(0, totalStock - warehouseStock.filter(s => s.itemId === currentItem?.id).reduce((sum, s) => sum + (s.reservedQuantity || 0), 0))}{" "}
                              <span className="text-ui font-normal text-gray-400">{itemForm.unit}</span>
                            </td>
                            <td className="py-3.5 px-5 text-right font-mono text-emerald-700 text-body">
                              {formatCurrency(totalStock * itemForm.avgPurchasePrice, systemLanguage, systemCurrency)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                ) : (
                  /* PER-WAREHOUSE CARDS WITH DEDICATED FEFO MAPS (WHEN EXPIRATION IS TRACKED) */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-bold text-gray-900 text-title-sm">
                          {t("Warehouse Stock Balances & FEFO Map", "Stavy na skladoch a FEFO mapa šarží", "Raktári készletek és FEFO térkép")}
                        </h3>
                        <p className="text-caption text-gray-400">
                          {t("Detailed physical inventory & batch expiration tracking for each individual warehouse", "Podrobný prehľad zásob a exspirácií šarží pre každý sklad osobitne", "Részletes készlet- és lejáratiidő-nyilvántartás raktáranként")}
                        </p>
                      </div>
                    </div>

                    {/* CARDS FOR EACH WAREHOUSE WITH ITS OWN FEFO MAP */}
                    {warehouses.map(wh => {
                      const st = warehouseStock.find(s => s.warehouseId === wh.id && s.itemId === currentItem?.id);
                      const onHand = st?.quantity || 0;
                      const res = st?.reservedQuantity || 0;
                      const avail = Math.max(0, onHand - res);
                      const whBatches = warehouseBatches.filter(b => b.itemId === currentItem?.id && b.warehouseId === wh.id && b.currentQuantity > 0);

                      return (
                        <div key={wh.id} className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-4">
                          {/* WAREHOUSE HEADER */}
                          <div className="flex flex-col ws-sm:flex-row ws-sm:items-center justify-between pb-3 border-b border-gray-100 gap-2">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center font-bold">
                                <Building2 className="w-5 h-5 text-entity-text" />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h4 className="font-bold text-gray-900 text-body">{wh.name}</h4>
                                  <span className="px-2 py-0.5 rounded-lg bg-gray-100 text-gray-600 font-mono text-micro font-bold">
                                    {wh.code}
                                  </span>
                                </div>
                                <span className="text-caption text-gray-400 flex items-center gap-1 mt-0.5">
                                  <MapPin className="w-3 h-3 text-gray-400" />
                                  {st?.location || itemForm.defaultLocation || t("Main Floor", "Hlavná plocha", "Fő raktárhely")}
                                </span>
                              </div>
                            </div>

                            {/* BALANCES BADGES */}
                            <div className="flex items-center gap-3 self-end ws-sm:self-center">
                              <div className="text-right">
                                <span className="type-overline text-gray-400 block">{t("Physical", "Fyzicky", "Fizikai")}</span>
                                <span className="font-mono font-bold text-gray-900 text-ui">{fmtQty(onHand, systemLanguage)} {itemForm.unit}</span>
                              </div>
                              <div className="text-right">
                                <span className="type-overline text-gray-400 block">{t("Reserved", "Rezervované", "Foglalt")}</span>
                                <span className="font-mono font-bold text-gray-500 text-ui">{res} {itemForm.unit}</span>
                              </div>
                              <div className="text-right pl-2 border-l border-gray-100">
                                <span className="type-overline text-emerald-600 block">{t("Available", "K dispozícii", "Szabad")}</span>
                                <span className={`font-mono font-bold text-body ${avail > 0 ? "text-emerald-700" : "text-gray-400"}`}>
                                  {avail} {itemForm.unit}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* FEFO MAP SECTION FOR THIS WAREHOUSE */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-ui">
                              <span className="text-gray-700 flex items-center gap-1.5 type-overline">
                                <Layers className="w-3.5 h-3.5 text-amber-600" />
                                {t("FEFO Batch Map", "FEFO mapa šarží v tomto sklade", "FEFO tételtérkép ezen a raktáron")} ({whBatches.length})
                              </span>
                              {whBatches.length > 0 && (
                                <span className="text-micro font-semibold text-gray-400">
                                  {t("Sorted by earliest expiration first", "Zoradené od najstaršej exspirácie", "Lejárati sorrendben")}
                                </span>
                              )}
                            </div>

                            {whBatches.length === 0 ? (
                              <div className="p-3.5 rounded-lg bg-gray-50/70 border border-dashed border-gray-200 text-center text-ui text-gray-400">
                                {t("No active lots in this warehouse. Inventory tracked as unbatched bulk stock.", "V tomto sklade nie sú zaevidované žiadne konkrétne šarže. Tovar sa eviduje ako voľná zásoba.", "Ezen a raktáron nincsenek aktív tételek.")}
                              </div>
                            ) : (
                              <div className="overflow-x-auto rounded-lg border border-gray-100">
                                <table className="w-full text-left text-ui">
                                  <thead className="bg-gray-50 text-gray-400 type-overline">
                                    <tr>
                                      <th className="py-2 px-3">{t("Batch / Lot #", "Číslo šarže", "Tételszám")}</th>
                                      <th className="py-2 px-3">{t("Expiration Date", "Dátum exspirácie", "Lejárat")}</th>
                                      <th className="py-2 px-3">{t("FEFO Health", "FEFO stav", "Állapot")}</th>
                                      <th className="py-2 px-3 text-right">{t("Quantity Available", "Zostatok šarže", "Készlet")}</th>
                                      <th className="py-2 px-3 text-right">{t("Purchase Cost", "Nákupná cena", "Beszerzési ár")}</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-100 font-medium">
                                    {whBatches
                                      .sort((a, b) => {
                                        if (!a.expirationDate) return 1;
                                        if (!b.expirationDate) return -1;
                                        return new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime();
                                      })
                                      .map((batch, bIdx) => {
                                        const expStatus = getExpirationStatus(batch.expirationDate);
                                        return (
                                          <tr key={batch.id} className="hover:bg-gray-50/60 transition">
                                            <td className="py-2.5 px-3">
                                              <div className="flex items-center gap-1.5">
                                                <span className="font-mono font-bold text-gray-900">{batch.batchNumber}</span>
                                                {bIdx === 0 && (
                                                  <span className="px-1.5 py-0.2 rounded type-overline bg-entity-subtle text-entity-text border border-entity-border">
                                                    FEFO #1
                                                  </span>
                                                )}
                                              </div>
                                            </td>
                                            <td className="py-2.5 px-3 font-mono text-gray-700">
                                              {batch.expirationDate ? formatDateLocalized(batch.expirationDate, systemLanguage) : "-"}
                                            </td>
                                            <td className="py-2.5 px-3">
                                              <span className={`px-2 py-0.5 rounded-full text-micro font-bold inline-flex items-center gap-1 ${
                                                expStatus.status === "expired"
                                                  ? "bg-rose-100 text-rose-800"
                                                  : expStatus.status === "warning"
                                                  ? "bg-amber-100 text-amber-800"
                                                  : "bg-emerald-100 text-emerald-800"
                                              }`}>
                                                {expStatus.daysRemaining < 0 
                                                  ? t("Expired", "Exspirované", "Lejárt") 
                                                  : `${expStatus.daysRemaining} ${t("days remaining", "dní do exspirácie", "nap van hátra")}`}
                                              </span>
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-bold text-gray-900 font-mono">
                                              {batch.currentQuantity} <span className="text-micro font-normal text-gray-400">{itemForm.unit}</span>
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono text-gray-700">
                                              {formatCurrency(batch.purchasePrice, systemLanguage, systemCurrency)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                  </tbody>
                                </table>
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

            {/* TAB 3: MOVEMENTS */}
            {productDetailTab === "movements" && (
              <div className="space-y-4">
                
                {/* TOP HEADER WITH LOG PURCHASE & LOG SALE BUTTONS */}
                <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm flex flex-col ws-sm:flex-row ws-sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-gray-900 text-title-sm flex items-center gap-2">
                      <Clock className="w-4 h-4 text-entity-text" />
                      {t("Product Stock Movements", "Pohyby tovaru na sklade", "Termékmozgások")}
                    </h3>
                    <p className="text-caption text-gray-400">
                      {t("Complete chronological audit trail of receipts, issues and transfers for this product", "Chronologická evidencia príjemiek a výdajok pre tento tovar", "Teljes bevételezési és kiadási előzmény")}
                    </p>
                  </div>

                  {/* ACTION BUTTONS */}
                  {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleOpenProductPurchaseModal}
                      className="px-3.5 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-ui font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <ArrowDownLeft className="w-4 h-4" />
                      <span>{t("Log Purchase (PRI)", "Zaznamenať nákup (PRI)", "Bevételezés (PRI)")}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenProductSaleModal}
                      className="px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid text-white text-ui font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      <span>{t("Log Sale (VYD)", "- Zaznamenať predaj (VYD)", "- Kiadás (VYD)")}</span>
                    </button>
                  </div>
                  )}
                </div>

                {/* MOVEMENTS TABLE */}
                <div className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm space-y-3">
                  {itemMovements.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <div className="w-12 h-12 rounded-lg bg-gray-100 text-gray-400 flex items-center justify-center mx-auto">
                        <Clock className="w-6 h-6" />
                      </div>
                      <p className="text-body font-semibold text-gray-600">
                        {t("No stock movements recorded for this product yet.", "Pre tento tovar zatiaľ neboli zaevidované žiadne skladové pohyby.", "Még nincsenek rögzített mozgások.")}
                      </p>
                      {canEdit && (
                      <button
                        type="button"
                        onClick={handleOpenProductPurchaseModal}
                        className="px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-ui font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ArrowDownLeft className="w-4 h-4" />
                        <span>{t("Log First Purchase", "Zaznamenať prvý nákup", "Első bevételezés")}</span>
                      </button>
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-gray-100">
                      <table className="w-full text-left text-ui min-w-170">
                        <thead className="bg-gray-50 text-gray-400 type-overline">
                          <tr>
                            <th className="py-3 px-3.5">{t("Date & Time", "Dátum a čas", "Dátum")}</th>
                            <th className="py-3 px-3.5">{t("Type", "Typ", "Típus")}</th>
                            <th className="py-3 px-3.5">{t("Document #", "Číslo dokladu", "Bizonylatszám")}</th>
                            <th className="py-3 px-3.5">{t("Partner / Client", "Partner / Klient", "Partner / Ügyfél")}</th>
                            <th className="py-3 px-3.5">{t("Warehouse", "Sklad", "Raktár")}</th>
                            <th className="py-3 px-3.5 text-right">{t("Quantity", "Množstvo", "Mennyiség")}</th>
                            <th className="py-3 px-3.5 text-right">{t("Price / Unit", "Cena / MJ", "Egységár")}</th>
                            <th className="py-3 px-3.5 text-right">{t("Total Value", "Celková suma", "Összérték")}</th>
                            <th className="py-3 px-3.5 text-center">{t("Action", "Akcia", "Művelet")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 font-medium">
                          {itemMovements.map(mov => {
                            const mvItem = mov.items?.find(it => it.itemId === currentItem?.id);
                            const wh = warehousesById.get(mov.warehouseId);
                            const supplier = mov.supplierId ? suppliersById.get(mov.supplierId) : undefined;
                            const lead = mov.leadId ? leadsById.get(mov.leadId) : undefined;

                            return (
                              <tr key={mov.id} className="perf-cv-row hover:bg-gray-50/60 transition">
                                <td className="py-3 px-3.5 font-mono text-gray-500 text-caption">
                                  {formatTimestampLocalized(mov.issuedAt ? mov.issuedAt.slice(0, 16) : mov.createdAt?.slice(0, 16), systemLanguage)}
                                </td>
                                <td className="py-3 px-3.5">
                                  <span className={`px-2 py-0.5 rounded-full text-micro font-bold ${
                                    mov.type === "inward"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : mov.type === "outward"
                                      ? "bg-entity-subtle text-entity-text"
                                      : "bg-purple-100 text-purple-800"
                                  }`}>
                                    {mov.type === "inward" ? "PRI (Príjem)" : mov.type === "outward" ? "VYD (Výdaj)" : "PRE (Prevod)"}
                                  </span>
                                </td>
                                <td className="py-3 px-3.5 font-mono font-bold text-gray-900">
                                  {mov.documentNumber}
                                </td>
                                <td className="py-3 px-3.5">
                                  {supplier ? (
                                    <div className="flex items-center gap-1 text-gray-800">
                                      <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-micro font-bold">{t("Partner", "Partner", "Partner")}</span>
                                      <span className="font-semibold">{supplier.name}</span>
                                    </div>
                                  ) : lead ? (
                                    <div className="flex items-center gap-1 text-gray-800">
                                      <span className="px-1.5 py-0.2 rounded bg-entity-subtle text-entity-text text-micro font-bold">{t("Client", "Klient", "Ügyfél")}</span>
                                      <span className="font-semibold">{lead.name}</span>
                                    </div>
                                  ) : (
                                    <span className="text-gray-400">-</span>
                                  )}
                                </td>
                                <td className="py-3 px-3.5 text-gray-600">
                                  {wh?.name || "-"}
                                </td>
                                <td className="py-3 px-3.5 text-right font-mono font-bold">
                                  <span className={mov.type === "inward" ? "text-emerald-700" : "text-entity-text"}>
                                    {mov.type === "outward" ? "-" : "+"}{mvItem?.quantity || 0} {itemForm.unit}
                                  </span>
                                </td>
                                <td className="py-3 px-3.5 text-right font-mono text-gray-700">
                                  {formatCurrency(mov.type === "inward" ? (mvItem?.unitPurchasePrice || 0) : (mvItem?.unitSellPrice || 0), systemLanguage, systemCurrency)}
                                </td>
                                <td className="py-3 px-3.5 text-right font-mono font-bold text-gray-900">
                                  {formatCurrency((mvItem?.quantity || 0) * (mov.type === "inward" ? (mvItem?.unitPurchasePrice || 0) : (mvItem?.unitSellPrice || 0)), systemLanguage, systemCurrency)}
                                </td>
                                <td className="py-3 px-3.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedMovementForPrint(mov)}
                                    className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 transition"
                                    title={t("Print document", "Vytlačiť doklad", "Nyomtatás")}
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

              </div>
            )}

          </div>
        </div>

        {/* MODAL: LOG PURCHASE (PRI) FOR CURRENT PRODUCT */}
        {isProductPurchaseModalOpen && currentItem && canEdit && (
          <div className="fixed inset-0 bg-gray-900/50  flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
            <div className="bg-white rounded-lg shadow-2xl max-w-lg w-full p-6 space-y-4 border border-gray-100 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <ArrowDownLeft className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-gray-900 text-title-sm">{t("Log Purchase (Receipt PRI)", "Zaznamenať nákup (Príjemka PRI)", "Beszerzés rögzítése (PRI)")}</h3>
                    <p className="text-ui text-gray-400 font-medium">{currentItem.name} ({currentItem.sku})</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsProductPurchaseModalOpen(false)}
                  className="p-2 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* JOINT PARTNER & CLIENT SELECTOR */}
              <div className="relative" ref={purchasePartnerRef}>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Supplier / Partner / Client", "Dodávateľ / Partner / Klient", "Beszállító / Partner")} *
                </label>
                <div
                  onClick={() => {
                    setIsProductPurchasePartnerOpen(!isProductPurchasePartnerOpen);
                    setProductPurchasePartnerSearch("");
                  }}
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer hover:bg-gray-100/70 transition"
                >
                  {productPurchasePartnerId ? (
                    (() => {
                      const sel = jointPartnersAndClients.find(p => p.id === productPurchasePartnerId);
                      return sel ? (
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.2 rounded text-micro font-bold ${sel.type === "partner" ? "bg-amber-100 text-amber-800" : "bg-entity-subtle text-entity-text"}`}>
                            {sel.type === "partner" ? t("Partner", "Partner", "Partner") : t("Client", "Klient", "Ügyfél")}
                          </span>
                          <span className="font-bold text-gray-900">{sel.name}</span>
                        </div>
                      ) : <span className="text-gray-400">{t("Select partner...", "Vyberte partnera...", "Válasszon partner...")}</span>;
                    })()
                  ) : (
                    <span className="text-gray-400">{t("Select supplier or client...", "Vyberte dodávateľa alebo klienta...", "Válasszon partnert...")}</span>
                  )}
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </div>

                {isProductPurchasePartnerOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-30 p-2 space-y-1.5 max-h-56 overflow-y-auto">
                    <div className="relative">
                      <input
                        type="text"
                        autoFocus
                        value={productPurchasePartnerSearch} {...NO_AUTOCORRECT}
                        onChange={(e) => setProductPurchasePartnerSearch(e.target.value)}
                        placeholder={t("Search partner or client...", "Hľadať partnera alebo klienta...", "Keresés...")}
                        className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                      />
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>

                    <div className="space-y-1 pt-1">
                      {jointPartnersAndClients
                        .filter(p => foldSearch(p.name).includes(foldSearch(productPurchasePartnerSearch)) || foldSearch(p.subtext).includes(foldSearch(productPurchasePartnerSearch)))
                        .map(p => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setProductPurchasePartnerId(p.id);
                              setIsProductPurchasePartnerOpen(false);
                            }}
                            className={`p-2 rounded-md text-ui cursor-pointer flex items-center justify-between transition ${
                              productPurchasePartnerId === p.id ? "bg-emerald-600 text-white font-bold" : "hover:bg-gray-100 text-gray-800"
                            }`}
                          >
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className={`px-1.5 py-0.2 rounded text-micro font-bold ${
                                  productPurchasePartnerId === p.id ? "bg-white/20 text-white" : p.type === "partner" ? "bg-amber-100 text-amber-800" : "bg-entity-subtle text-entity-text"
                                }`}>
                                  {p.type === "partner" ? t("Partner", "Partner", "Partner") : t("Client", "Klient", "Ügyfél")}
                                </span>
                                <span>{p.name}</span>
                              </div>
                              <p className={`text-micro ${productPurchasePartnerId === p.id ? "text-emerald-100" : "text-gray-400"}`}>{p.subtext}</p>
                            </div>
                            {productPurchasePartnerId === p.id && <Check className="w-4 h-4 text-white" />}
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* DESTINATION WAREHOUSE */}
              <div>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Destination Warehouse", "Cieľový sklad", "Célraktár")} *
                </label>
                <CustomSelect
                  value={productPurchaseWarehouseId}
                  onChange={(val) => setProductPurchaseWarehouseId(val)}
                  options={warehouses.map(w => ({
                    value: w.id,
                    label: `${w.name} (${w.code})`,
                  }))}
                  size="sm"
                  className="w-full text-ui font-bold rounded-md"
                />
              </div>

              {/* QUANTITY & PURCHASE PRICE */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Quantity", "Množstvo", "Mennyiség")} *
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={productPurchaseAmount}
                      onChange={(e) => setProductPurchaseAmount(Number(e.target.value))}
                      className="w-full pl-3.5 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-body font-mono font-bold text-gray-900 focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none transition"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {currentItem.unit}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Unit Purchase Price", "Nákupná cena / MJ", "Beszerzési egységár")} *
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="0.01"
                      value={productPurchasePrice}
                      onChange={(e) => setProductPurchasePrice(Number(e.target.value))}
                      className="w-full pl-3.5 pr-14 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-body font-mono font-bold text-gray-900 focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none transition"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {systemCurrency || "EUR"}
                    </span>
                  </div>
                </div>
              </div>

              {/* FEFO: BATCH & EXPIRATION */}
              <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-amber-50/50 border border-amber-200/70">
                <div>
                  <label className="block type-overline text-amber-900 mb-1">
                    {t("Batch / Lot #", "Číslo šarže", "Tételszám")}
                  </label>
                  <input
                    type="text"
                    value={productPurchaseBatchNumber}
                    onChange={(e) => setProductPurchaseBatchNumber(e.target.value)}
                    placeholder="BAT-2026-01"
                    className="w-full px-3 py-2 bg-white border border-amber-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block type-overline text-amber-900 mb-1">
                    {t("Expiration Date", "Dátum exspirácie", "Lejárati dátum")}
                  </label>
                  <input
                    type="date"
                    value={productPurchaseExpirationDate}
                    onChange={(e) => setProductPurchaseExpirationDate(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-amber-200 rounded-md text-ui font-mono text-gray-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* NOTE */}
              <div>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Note / Invoice Reference", "Poznámka / Číslo faktúry dodávateľa", "Megjegyzés / Számlaszám")}
                </label>
                <input
                  type="text"
                  value={productPurchaseNote}
                  onChange={(e) => setProductPurchaseNote(e.target.value)}
                  placeholder="napr. Faktúra FP-2026-0412"
                  className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-800 focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none transition"
                />
              </div>

              {/* TOTAL PREVIEW & SUBMIT */}
              <div className="pt-3 border-t border-gray-100 flex items-center justify-between">
                <div>
                  <span className="type-overline text-gray-400 block">{t("Total Purchase Value", "Celková suma nákupu", "Összérték")}</span>
                  <span className="text-title-sm font-bold text-emerald-800 font-mono">
                    {formatCurrency(Number(productPurchaseAmount) * Number(productPurchasePrice), systemLanguage, systemCurrency)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProductPurchaseModalOpen(false)}
                    className="px-4 py-2.5 rounded-md border border-gray-200 text-gray-700 text-ui font-bold hover:bg-gray-100 transition cursor-pointer"
                  >
                    {t("Cancel", "Zrušiť", "Mégse")}
                  </button>
                  {canEdit && (
                  <button
                    type="button"
                    onClick={handleSaveProductPurchase}
                    className="px-5 py-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-ui font-bold transition flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{t("Confirm Receipt", "Potvrdiť príjemku", "Bevételezés rögzítése")}</span>
                  </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: LOG SALE (VYD) FOR CURRENT PRODUCT */}
        {isProductSaleModalOpen && currentItem && canEdit && (
          <div className="fixed inset-0 bg-gray-900/50  flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
            <div className="bg-white rounded-lg shadow-2xl max-w-lg w-full p-6 space-y-4 border border-gray-100 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center">
                    <ArrowUpRight className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-gray-900 text-title-sm">{t("Log Sale (Issue VYD)", "Zaznamenať predaj (Výdajka VYD)", "Értékesítés rögzítése (VYD)")}</h3>
                    <p className="text-ui text-gray-400 font-medium">{currentItem.name} ({currentItem.sku})</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsProductSaleModalOpen(false)}
                  className="p-2 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* JOINT PARTNER & CLIENT SELECTOR */}
              <div className="relative" ref={salePartnerRef}>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Client / Customer / Partner", "Klient / Odberateľ / Partner", "Ügyfél / Partner")} *
                </label>
                <div
                  onClick={() => {
                    setIsProductSalePartnerOpen(!isProductSalePartnerOpen);
                    setProductSalePartnerSearch("");
                  }}
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer hover:bg-gray-100/70 transition"
                >
                  {productSalePartnerId ? (
                    (() => {
                      const sel = jointPartnersAndClients.find(p => p.id === productSalePartnerId);
                      return sel ? (
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.2 rounded text-micro font-bold ${sel.type === "partner" ? "bg-amber-100 text-amber-800" : "bg-entity-subtle text-entity-text"}`}>
                            {sel.type === "partner" ? t("Partner", "Partner", "Partner") : t("Client", "Klient", "Ügyfél")}
                          </span>
                          <span className="font-bold text-gray-900">{sel.name}</span>
                        </div>
                      ) : <span className="text-gray-400">{t("Select partner...", "Vyberte partnera...", "Válasszon...")}</span>;
                    })()
                  ) : (
                    <span className="text-gray-400">{t("Select client or partner...", "Vyberte klienta alebo partnera...", "Válasszon ügyfelet...")}</span>
                  )}
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </div>

                {isProductSalePartnerOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-30 p-2 space-y-1.5 max-h-56 overflow-y-auto">
                    <div className="relative">
                      <input
                        type="text"
                        autoFocus
                        value={productSalePartnerSearch} {...NO_AUTOCORRECT}
                        onChange={(e) => setProductSalePartnerSearch(e.target.value)}
                        placeholder={t("Search client or partner...", "Hľadať klienta alebo partnera...", "Keresés...")}
                        className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-1 focus:ring-entity-ring"
                      />
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>

                    <div className="space-y-1 pt-1">
                      {jointPartnersAndClients
                        .filter(p => foldSearch(p.name).includes(foldSearch(productSalePartnerSearch)) || foldSearch(p.subtext).includes(foldSearch(productSalePartnerSearch)))
                        .map(p => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setProductSalePartnerId(p.id);
                              setIsProductSalePartnerOpen(false);
                            }}
                            className={`p-2 rounded-md text-ui cursor-pointer flex items-center justify-between transition ${
                              productSalePartnerId === p.id ? "bg-entity-solid text-white font-bold" : "hover:bg-gray-100 text-gray-800"
                            }`}
                          >
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className={`px-1.5 py-0.2 rounded text-micro font-bold ${
                                  productSalePartnerId === p.id ? "bg-white/20 text-white" : p.type === "partner" ? "bg-amber-100 text-amber-800" : "bg-entity-subtle text-entity-text"
                                }`}>
                                  {p.type === "partner" ? t("Partner", "Partner", "Partner") : t("Client", "Klient", "Ügyfél")}
                                </span>
                                <span>{p.name}</span>
                              </div>
                              <p className={`text-micro ${productSalePartnerId === p.id ? "text-blue-100" : "text-gray-400"}`}>{p.subtext}</p>
                            </div>
                            {productSalePartnerId === p.id && <Check className="w-4 h-4 text-white" />}
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* SOURCE WAREHOUSE */}
              <div>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Source Warehouse", "Zdrojový sklad", "Forrásraktár")} *
                </label>
                <CustomSelect
                  value={productSaleWarehouseId}
                  onChange={(val) => {
                    setProductSaleWarehouseId(val);
                    setProductSaleBatchId("");
                  }}
                  options={warehouses.map(w => {
                    const st = getStockInfoForItem(currentItem.id, w.id);
                    return {
                      value: w.id,
                      label: `${w.name} (${w.code}) — ${t("Available", "Dostupné", "Szabad")}: ${st.available} ${currentItem.unit}`,
                    };
                  })}
                  size="sm"
                  className="w-full text-ui font-bold rounded-md"
                />
              </div>

              {/* QUANTITY & SALE PRICE */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Quantity", "Množstvo", "Mennyiség")} *
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={productSaleAmount}
                      onChange={(e) => setProductSaleAmount(Number(e.target.value))}
                      className="w-full pl-3.5 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-body font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {currentItem.unit}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Unit Selling Price (excl. VAT)", "Predajná cena bez DPH / MJ", "Eladási egységár")} *
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="0.01"
                      value={productSalePrice}
                      onChange={(e) => setProductSalePrice(Number(e.target.value))}
                      className="w-full pl-3.5 pr-14 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-body font-mono font-bold text-entity-text focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ui font-bold text-gray-400">
                      {systemCurrency || "EUR"}
                    </span>
                  </div>
                </div>
              </div>

              {/* SEARCHABLE EXPIRATION DATE & BATCH SELECTOR (FEFO) */}
              <div className="relative" ref={saleExpirationRef}>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Select Expiration Date / Batch (FEFO)", "Dátum exspirácie / Šarža (FEFO výber)", "Lejárati dátum / Tétel kiválasztása (FEFO)")}
                </label>
                <div
                  onClick={() => {
                    setIsProductSaleExpirationOpen(!isProductSaleExpirationOpen);
                    setProductSaleExpirationSearch("");
                  }}
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer hover:bg-gray-100/70 transition"
                >
                  {productSaleBatchId ? (
                    (() => {
                      const selBatch = warehouseBatches.find(b => b.id === productSaleBatchId);
                      const expStatus = selBatch ? getExpirationStatus(selBatch.expirationDate) : null;
                      return selBatch ? (
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-gray-900">{selBatch.batchNumber}</span>
                          <span className="text-gray-500 font-mono">({formatDateLocalized(selBatch.expirationDate, systemLanguage)})</span>
                          {expStatus && (
                            <span className={`px-2 py-0.5 rounded-full text-micro font-bold ${
                              expStatus.status === "expired" ? "bg-rose-100 text-rose-800" : expStatus.status === "warning" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
                            }`}>
                              {expStatus.daysRemaining < 0 ? t("Expired", "Exspirované", "Lejárt") : `${expStatus.daysRemaining}d`}
                            </span>
                          )}
                        </div>
                      ) : <span className="text-gray-400">{t("Default / No batch", "Voľný výdaj bez šarže", "Nincs tétel")}</span>;
                    })()
                  ) : (
                    <span className="text-gray-400">{t("Select expiration date / lot (or leave free stock)...", "Vyberte dátum exspirácie / šaržu...", "Válasszon lejárati dátumot...")}</span>
                  )}
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </div>

                {isProductSaleExpirationOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-30 p-2 space-y-1.5 max-h-56 overflow-y-auto">
                    <div className="relative">
                      <input
                        type="text"
                        autoFocus
                        value={productSaleExpirationSearch} {...NO_AUTOCORRECT}
                        onChange={(e) => setProductSaleExpirationSearch(e.target.value)}
                        placeholder={t("Search by expiration date or lot number...", "Hľadať podľa dátumu exspirácie alebo šarže...", "Keresés dátum vagy szám szerint...")}
                        className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-1 focus:ring-entity-ring"
                      />
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>

                    <div className="space-y-1 pt-1">
                      {/* Option for free stock */}
                      <div
                        onClick={() => {
                          setProductSaleBatchId("");
                          setIsProductSaleExpirationOpen(false);
                        }}
                        className={`p-2 rounded-md text-ui cursor-pointer flex items-center justify-between transition ${
                          !productSaleBatchId ? "bg-gray-900 text-white font-bold" : "hover:bg-gray-100 text-gray-600"
                        }`}
                      >
                        <span>{t("Free bulk stock (No specific batch/expiration)", "Voľný skladový výdaj (bez viazanej šarže)", "Szabad készlet")}</span>
                        {!productSaleBatchId && <Check className="w-4 h-4 text-white" />}
                      </div>

                      {/* Batches sorted by FEFO */}
                      {warehouseBatches
                        .filter(b => b.itemId === currentItem.id && b.warehouseId === productSaleWarehouseId && b.currentQuantity > 0)
                        .filter(b => (b.expirationDate && b.expirationDate.includes(productSaleExpirationSearch)) || foldSearch(b.batchNumber).includes(foldSearch(productSaleExpirationSearch)))
                        .sort((a, b) => {
                          if (!a.expirationDate) return 1;
                          if (!b.expirationDate) return -1;
                          return new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime();
                        })
                        .map((b, bIdx) => {
                          const expStatus = getExpirationStatus(b.expirationDate);
                          return (
                            <div
                              key={b.id}
                              onClick={() => {
                                setProductSaleBatchId(b.id);
                                setIsProductSaleExpirationOpen(false);
                              }}
                              className={`p-2.5 rounded-md text-ui cursor-pointer flex items-center justify-between transition ${
                                productSaleBatchId === b.id ? "bg-entity-solid text-white font-bold" : "hover:bg-gray-100 text-gray-800"
                              }`}
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold">{b.batchNumber}</span>
                                  <span className="font-mono text-caption opacity-80">({formatDateLocalized(b.expirationDate, systemLanguage)})</span>
                                  {bIdx === 0 && (
                                    <span className="px-1.5 py-0.2 rounded bg-amber-200 text-amber-900 type-overline">
                                      FEFO
                                    </span>
                                  )}
                                </div>
                                <span className="text-micro opacity-70">
                                  {t("Available", "K dispozícii", "Szabad")}: {b.currentQuantity} {currentItem.unit}
                                </span>
                              </div>

                              <span className={`px-2 py-0.5 rounded-full text-micro font-bold ${
                                expStatus.status === "expired" ? "bg-rose-100 text-rose-800" : expStatus.status === "warning" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
                              }`}>
                                {expStatus.daysRemaining < 0 ? t("Expired", "Exspirované", "Lejárt") : `${expStatus.daysRemaining}d`}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>

              {/* NOTE */}
              <div>
                <label className="block text-ui font-bold text-gray-700 mb-1">
                  {t("Note / Order Reference", "Poznámka / Číslo objednávky", "Megjegyzés / Rendelésszám")}
                </label>
                <input
                  type="text"
                  value={productSaleNote}
                  onChange={(e) => setProductSaleNote(e.target.value)}
                  placeholder="napr. Zákazka OBJ-2026-081"
                  className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-800 focus:ring-2 focus:ring-entity-ring focus:bg-white focus:outline-none transition"
                />
              </div>

              {/* TOTAL PREVIEW & SUBMIT */}
              <div className="pt-3 border-t border-gray-100 flex items-center justify-between">
                <div>
                  <span className="type-overline text-gray-400 block">{t("Total Sale Price", "Celková predajná suma", "Összesen")}</span>
                  <span className="text-title-sm font-bold text-entity-text font-mono">
                    {formatCurrency(Number(productSaleAmount) * Number(productSalePrice), systemLanguage, systemCurrency)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProductSaleModalOpen(false)}
                    className="px-4 py-2.5 rounded-md border border-gray-200 text-gray-700 text-ui font-bold hover:bg-gray-100 transition cursor-pointer"
                  >
                    {t("Cancel", "Zrušiť", "Mégse")}
                  </button>
                  {canEdit && (
                  <button
                    type="button"
                    onClick={handleSaveProductSale}
                    className="px-5 py-2.5 rounded-md bg-entity-solid hover:bg-entity-solid text-white text-ui font-bold transition flex items-center gap-1.5 shadow-md shadow-xs cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{t("Confirm Issue", "Potvrdiť výdajku", "Kiadás megerősítése")}</span>
                  </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* 1. TOP HEADER & COMMAND BAR */}
      <PageHeader
        icon={<SectionIcon id="warehouse" />}
        title={t("Warehouse & Inventory Management", "Skladové hospodárstvo a zásoby", "Raktár és készletgazdálkodás")}
        subtitle={t("Catalog, Multi-Warehouse balances, WAP costing & FEFO lot tracking", "Katalóg tovaru, stavy skladov, vážené nákupné ceny a exspirácie", "Termékkatalóg, raktárkészletek, WAP önköltség és FEFO tételkövetés")}
        actions={<>
          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!canEdit && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 type-overline">
                <Lock className="h-3.5 w-3.5" />
                {t("Read-only access", "Iba na čítanie", "Csak olvasható")}
              </span>
            )}
            {/* Warehouse Selector */}
            <div className="flex items-center gap-1.5 min-w-52.5">
              <CustomSelect
                value={selectedWarehouseId}
                onChange={(val) => setSelectedWarehouseId(val)}
                options={[
                  { value: "all", label: t("All Warehouses", "Všetky sklady", "Minden raktár") },
                  ...warehouses.map((w) => ({
                    value: w.id,
                    label: `${w.name} (${w.code})`,
                  })),
                ]}
                size="sm"
                className="bg-white border-gray-200 text-ui font-semibold rounded-lg shadow-xs flex-1"
              />
              <button
                onClick={() => setActiveSubTab("warehouses")}
                title={t("Manage Warehouses", "Správa skladov", "Raktárak kezelése")}
                className="p-2 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg text-gray-500 hover:text-entity-text transition shadow-xs cursor-pointer"
              >
                <WarehouseIcon className="w-4 h-4" />
              </button>
            </div>

            {canEdit && (
            <button
              onClick={handleOpenCreateItem}
              className="flex items-center gap-2 px-4 py-2.5 whitespace-nowrap bg-gray-900 hover:bg-gray-800 text-white rounded-lg text-ui font-semibold shadow-md transition hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t("New Item", "Nový tovar", "Új termék")}</span>
            </button>
            )}

            {canEdit && (
              <WarehouseDocMenu
                t={t}
                onReceipt={() => setIsReceiptModalOpen(true)}
                onIssue={() => handleOpenGoodsIssue()}
                onTransfer={() => setIsTransferModalOpen(true)}
              />
            )}
          </div>
        </>}
      />

      {/* Metric Cards Banner */}
      <StatGrid count={4}>
        {/* Card 1: Total Inventory Valuation */}
        <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="type-overline text-gray-400">
                {t("Total Stock Value", "Hodnota zásob skladu (WAP)", "Készletérték")}
              </p>
              <h3 className="type-metric text-gray-900 mt-1">
                {formatCurrency(metrics.totalValuation, systemLanguage, systemCurrency)}
              </h3>
            </div>
            <div className="w-10 h-10 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center">
              <DollarSign className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-ui text-gray-500">
            <span className="font-semibold text-gray-700">{metrics.itemCount}</span> {t("products tracked", slPlural(metrics.itemCount, "sledovaná položka", "sledované položky", "sledovaných položiek"), "nyilvántartott tétel")}
          </div>
        </div>

        {/* Card 2: Low Stock Alerts */}
        <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="type-overline text-gray-400">
                {t("Stock Health Alerts", "Nízky stav & Vypredané", "Alacsony készlet")}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <h3 className="type-metric text-gray-900">
                  {metrics.lowStockCount + metrics.outOfStockCount}
                </h3>
                {metrics.lowStockCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md text-micro font-bold bg-amber-100 text-amber-800 animate-pulse">
                    {metrics.lowStockCount} {t("low", "nízke", "alacsony")}
                  </span>
                )}
              </div>
            </div>
            <div className="w-10 h-10 rounded-md bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-ui text-gray-500">
            <span>{metrics.outOfStockCount} {t(metrics.outOfStockCount === 1 ? "item is out of stock" : "items are out of stock", slPlural(metrics.outOfStockCount, "položka je kompletne vypredaná", "položky sú kompletne vypredané", "položiek je kompletne vypredaných"), "termék kifogyott")}</span>
          </div>
        </div>

        {/* Card 3: Monthly Movements Volume */}
        <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="type-overline text-gray-400">
                {t("Monthly Issues (Sales)", "Mesačný výdaj tovaru", "Havi kiadás")}
              </p>
              <h3 className="type-metric text-entity-text mt-1">
                {formatCurrency(metrics.monthlyOutward, systemLanguage, systemCurrency)}
              </h3>
            </div>
            <div className="w-10 h-10 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between text-ui text-gray-500">
            <span>{t("Inward", "Príjem", "Bevételezés")}: {formatCurrency(metrics.monthlyInward, systemLanguage, systemCurrency)}</span>
          </div>
        </div>

        {/* Card 4: Gross Margin & Profit */}
        <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="type-overline text-gray-400">
                {t("Realized Profit & Margin", "Hrubý zisk a marža", "Bruttó árrés")}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <h3 className="type-metric text-emerald-600">
                  +{formatCurrency(metrics.monthlyProfit, systemLanguage, systemCurrency)}
                </h3>
              </div>
            </div>
            <div className="w-10 h-10 rounded-md bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <BarChart3 className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-ui text-emerald-700 font-semibold">
            <span>{t("Avg. Margin", "Priem. marža", "Átlagos árrés")}: {fmtDec(metrics.averageMarginPercent, systemLanguage)}%</span>
          </div>
        </div>
      </StatGrid>

      {/* Sub-Tabs Bar */}
      <Tabs
        value={activeSubTab}
        onChange={setActiveSubTab}
        items={[
          { key: "items", icon: <Boxes className="w-4 h-4" />, label: t("Stock Catalog & Inventory", "Prehľad zásob a tovaru", "Készletnyilvántartás"), count: filteredItems.length },
          { key: "movements", icon: <ArrowUpDown className="w-4 h-4" />, label: t("Movements & Documents", "Pohyby a doklady", "Mozgások és bizonylatok"), count: warehouseMovements.length },
          { key: "warehouses", icon: <WarehouseIcon className="w-4 h-4" />, label: t("Warehouses & Locations", "Sklady a pobočky", "Raktárak és telephelyek"), count: warehouses.length },
          { key: "suppliers", icon: <Truck className="w-4 h-4" />, label: t("Suppliers Directory", "Dodávatelia", "Beszállítók"), count: suppliers.length },
          { key: "batches", icon: <Clock className="w-4 h-4" />, label: t("Expiry & Batches (FEFO)", "Exspirácie a šarže", "Lejáratok és tételek"), count: warehouseBatches.length },
          { key: "analytics", icon: <BarChart3 className="w-4 h-4" />, label: t("Inventory Analytics", "Skladová analytika", "Készletelemzés") },
        ]}
      />

      {/* TAB 1: STOCK CATALOG & INVENTORY */}
      {activeSubTab === "items" && (
        <div className="space-y-4">
          {/* Search & Filter bar */}
          <div className="flex flex-col ws-sm:flex-row gap-3 bg-white p-3.5 rounded-lg border border-gray-200/80 shadow-sm">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={t("Search by product name, SKU, barcode or any other code...", "Hľadať podľa názvu, SKU, čiarového kódu alebo iného kódu...", "Keresés név, cikkszám, vonalkód vagy más kód alapján...")}
                value={searchQuery} {...NO_AUTOCORRECT}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-entity-ring"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Category Filter */}
              <div className="min-w-42.5">
                <CustomSelect
                  value={selectedCategory}
                  onChange={(val) => setSelectedCategory(val)}
                  options={[
                    { value: "all", label: t("All Categories", "Všetky kategórie", "Minden kategória") },
                    ...allCategories.map((cat) => ({ value: cat, label: cat })),
                  ]}
                  size="sm"
                  className="bg-gray-50 border-gray-200 text-ui font-semibold rounded-md"
                />
              </div>

              {/* Stock Status Filter */}
              <div className="min-w-42.5">
                <CustomSelect
                  value={stockStatusFilter}
                  onChange={(val) => setStockStatusFilter(val as any)}
                  options={[
                    { value: "all", label: t("All Stock Statuses", "Všetky stavy zásob", "Minden állapot") },
                    { value: "in_stock", label: t("In Stock", "Na sklade", "Raktáron") },
                    { value: "low_stock", label: t("Low Stock Alert", "Nízky stav zásob", "Alacsony készlet") },
                    { value: "out_of_stock", label: t("Out of Stock", "Vypredané (0)", "Elfogyott") },
                  ]}
                  size="sm"
                  className="bg-gray-50 border-gray-200 text-ui font-semibold rounded-md"
                />
              </div>
            </div>
          </div>

          {/* Items Data Grid */}
          <div className="bg-white rounded-lg border border-gray-200/80 shadow-sm overflow-clip">
            <div ref={itemsWrapRef} className="table-page-wrap">
              <table className="w-full text-left text-ui text-gray-600 min-w-210">
                <thead className="table-page-sticky-head border-b border-gray-200/80 type-overline text-gray-500">
                  <tr>
                    <ResizableTh listKey="warehouse-items" colKey="product-sku" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap">{t("Product & SKU", "Tovar & SKU", "Termék & Cikkszám")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="category-location" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap">{t("Category & Location", "Kategória & Pozícia", "Kategória & Hely")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="physical-stock" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-right">{t("Physical Stock", "Fyzický stav", "Fizikai készlet")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="reserved" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-right">{t("Reserved", "Rezervované", "Foglalt")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="available" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-right">{t("Available", "K dispozícii", "Elérhető")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="wap-purchase" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-right">{t("WAP Purchase", "Nákup (WAP)", "Beszerzés (WAP)")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="default-sell" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-right">{t("Default Sell", "Predajná cena", "Eladási ár")}</ResizableTh>
                    <ResizableTh listKey="warehouse-items" colKey="margin" className="sticky z-10 bg-gray-50 py-3 px-4 whitespace-nowrap text-center">{t("Margin %", "Marža %", "Árrés %")}</ResizableTh>
                    <th className="sticky right-0 z-30 bg-gray-50 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.04)] py-3 px-4 text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-400">
                        <Package className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                        <p className="font-semibold">{t("No products match the selected criteria.", "Žiadny tovar nevyhovuje zadaným filtrom.", "Nincs a feltételeknek megfelelő termék.")}</p>
                      </td>
                    </tr>
                  ) : (
                    itemsSlice.visibleItems.map(item => {
                      const stock = getStockInfoForItem(item.id, selectedWarehouseId);
                      const isLow = stock.onHand > 0 && stock.onHand <= item.minStock;
                      const isOut = stock.onHand === 0;
                      const marginPct = item.defaultSellPrice > 0 
                        ? ((item.defaultSellPrice - item.avgPurchasePrice) / item.defaultSellPrice) * 100 
                        : 0;

                      return (
                        <tr 
                          key={item.id} 
                          onClick={() => handleOpenEditItem(item)}
                          className="perf-cv-row hover:bg-gray-50/80 transition group cursor-pointer"
                        >
                          {/* Product Info */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              {item.imageUrl ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  className="w-10 h-10 rounded-lg object-cover border border-gray-200"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400">
                                  <Package className="w-5 h-5" />
                                </div>
                              )}
                              <div>
                                <div className="flex items-center gap-2">
                                  <a
                                    href={`#warehouse/${item.id}`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      handleOpenEditItem(item);
                                    }}
                                    className="font-bold text-gray-900 group-hover:text-entity-text transition hover:underline line-clamp-2"
                                  >
                                    {item.name}
                                  </a>
                                  {item.hasExpiration && (
                                    <span className="px-1.5 py-0.5 rounded text-micro font-bold bg-amber-50 text-amber-700 border border-amber-200" title={t("Expiration tracked", "Sledovanie exspirácie", "Lejárat követve")}>
                                      FEFO
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 text-caption text-gray-400 font-mono whitespace-nowrap">
                                  <span>{item.sku}</span>
                                  {item.barcode && (
                                    <>
                                      <span>&bull;</span>
                                      <span className="flex items-center gap-1"><Barcode className="w-3 h-3" />{item.barcode}</span>
                                    </>
                                  )}
                                  {(item.altCodes ?? []).length > 0 && (
                                    <>
                                      <span>&bull;</span>
                                      <span title={t("Alternative codes", "Alternatívne kódy", "Alternatív kódok")}>{(item.altCodes ?? []).join(" · ")}</span>
                                    </>
                                  )}
                                  {packHint(item, t("pack", "bal", "csomag")) && (
                                    <>
                                      <span>&bull;</span>
                                      <span>{packHint(item, t("pack", "bal", "csomag"))}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Category & Location */}
                          <td className="py-3 px-4">
                            <div>
                              <div className="flex flex-wrap gap-1 max-w-50">
                                {getItemCategories(item).length === 0 ? (
                                  <span className="px-2 py-0.5 rounded-md text-micro font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                                    {t("General", "Všeobecné", "Általános")}
                                  </span>
                                ) : (
                                  getItemCategories(item).map(cat => (
                                    <span key={cat} className="px-2 py-0.5 rounded-md text-micro font-semibold bg-entity-subtle text-entity-text border border-entity-border">
                                      {cat}
                                    </span>
                                  ))
                                )}
                              </div>
                              <div className="flex items-center gap-1 text-caption text-gray-500 mt-1">
                                <MapPin className="w-3 h-3 text-gray-400" />
                                <span>{stock.locations || item.defaultLocation || t("Unassigned", "Nepriradené", "Nincs")}</span>
                              </div>
                            </div>
                          </td>

                          {/* Physical Stock */}
                          <td className="py-3 px-4 text-right">
                            <div className="font-bold text-gray-900 text-body whitespace-nowrap">
                              {fmtQty(stock.onHand, systemLanguage)} <span className="text-ui font-normal text-gray-500">{item.unit}</span>
                            </div>
                            {isOut ? (
                              <span className="type-overline text-rose-600">{t("Out of stock", "Vypredané", "Kifogyott")}</span>
                            ) : isLow ? (
                              <span className="text-micro font-bold text-amber-600 whitespace-nowrap">{t("Min", "Min", "Min")}: {fmtQty(item.minStock, systemLanguage)} {item.unit}</span>
                            ) : (
                              <span className="text-micro text-gray-400 whitespace-nowrap">{t("Optimal", "Optimum", "Optimális")}: {fmtQty(item.optimalStock, systemLanguage)} {item.unit}</span>
                            )}
                          </td>

                          {/* Reserved */}
                          <td className="py-3 px-4 text-right">
                            <span className="font-semibold text-gray-500 whitespace-nowrap">
                              {fmtQty(stock.reserved, systemLanguage)} <span className="text-caption font-normal">{item.unit}</span>
                            </span>
                          </td>

                          {/* Available */}
                          <td className="py-3 px-4 text-right">
                            <span className={`font-bold text-body whitespace-nowrap ${stock.available > 0 ? "text-emerald-700" : "text-rose-600"}`}>
                              {fmtQty(stock.available, systemLanguage)} <span className="text-ui font-normal">{item.unit}</span>
                            </span>
                          </td>

                          {/* WAP Purchase */}
                          <td className="py-3 px-4 text-right">
                            <div className="font-semibold text-gray-900 whitespace-nowrap">
                              {formatCurrency(item.avgPurchasePrice, systemLanguage, systemCurrency)}
                            </div>
                            <span className="text-micro text-gray-400 whitespace-nowrap">{t("per", "za", "/")} {item.unit}</span>
                          </td>

                          {/* Default Sell */}
                          <td className="py-3 px-4 text-right">
                            <div className="font-bold text-entity-text whitespace-nowrap">
                              {formatCurrency(item.defaultSellPrice, systemLanguage, systemCurrency)}
                            </div>
                            <span className="text-micro text-gray-400 whitespace-nowrap">{t("per", "za", "/")} {item.unit}</span>
                          </td>

                          {/* Margin % */}
                          <td className="py-3 px-4 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-micro font-bold whitespace-nowrap ${
                              marginPct >= 40
                                ? "bg-emerald-100 text-emerald-800"
                                : marginPct >= 20
                                ? "bg-entity-subtle text-entity-text"
                                : "bg-gray-100 text-gray-700"
                            }`}>
                              {fmtDec(marginPct, systemLanguage)}%
                            </span>
                          </td>

                          {/* Actions */}
                          <td className="sticky right-0 z-10 bg-white shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.04)] group-hover:bg-gray-50 py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const url = `${window.location.origin}${window.location.pathname}#warehouse/${item.id}`;
                                  navigator.clipboard.writeText(url);
                                  if (typeof (window as any).showToast === "function") {
                                    (window as any).showToast(t("Product URL copied to clipboard.", "URL odkaz na tovar bol skopírovaný.", "A termék linkje a vágólapra másolva."));
                                  }
                                }}
                                className="p-1.5 text-gray-400 hover:text-entity-text hover:bg-entity-subtle rounded-lg transition"
                                title={t("Copy Product URL Link", "Kopírovať odkaz na tovar", "Termék link másolása")}
                              >
                                <Link2 className="w-3.5 h-3.5" />
                              </button>
                              {canEdit && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenEditItem(item);
                                }}
                                className="p-1.5 text-gray-400 hover:text-entity-text hover:bg-entity-subtle rounded-lg transition"
                                title={t("Edit Product", "Upraviť tovar", "Termék szerkesztése")}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                  {itemsSlice.hasMore && (
                    <tr ref={itemsSlice.sentinelRef}>
                      <td colSpan={9} className="py-3 px-6 text-center">
                        <button
                          type="button"
                          onClick={itemsSlice.showMore}
                          className="px-4 py-1.5 rounded-md type-overline border border-gray-200 bg-gray-50 text-gray-600 transition-all hover:scale-[1.02] active:scale-[0.98]"
                        >
                          {t(
                            `Show more (${itemsSlice.visibleCount} of ${itemsSlice.totalCount})`,
                            `Zobraziť ďalšie (${itemsSlice.visibleCount} z ${itemsSlice.totalCount})`,
                            `Továbbiak (${itemsSlice.visibleCount} / ${itemsSlice.totalCount})`,
                          )}
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <StickyHScrollbar target={itemsWrapEl} />
          </div>
        </div>
      )}

      {/* TAB 2: MOVEMENTS & DOCUMENTS */}
      {activeSubTab === "movements" && (
        <div className="space-y-4">
          {/* Movement Type Filter & New Issue Action */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-gray-200/80 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setMovementTypeFilter("all")}
                className={`px-3 py-1.5 rounded-md text-ui font-semibold transition ${
                  movementTypeFilter === "all" ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                {t("All Documents", "Všetky doklady", "Minden bizonylat")}
              </button>
              <button
                onClick={() => setMovementTypeFilter("inward")}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-ui font-semibold transition ${
                  movementTypeFilter === "inward" ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                }`}
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>{t("Receipts (PRI)", "Príjemky (PRI)", "Bevételezések")}</span>
              </button>
              <button
                onClick={() => setMovementTypeFilter("outward")}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-ui font-semibold transition ${
                  movementTypeFilter === "outward" ? "bg-entity-solid text-white" : "bg-entity-subtle text-entity-text hover:bg-entity-subtle"
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>{t("Issues (VYD)", "Výdajky (VYD)", "Kiadások")}</span>
              </button>
              <button
                onClick={() => setMovementTypeFilter("transfer")}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-ui font-semibold transition ${
                  movementTypeFilter === "transfer" ? "bg-purple-700 text-white" : "bg-purple-50 text-purple-700 hover:bg-purple-100"
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>{t("Transfers (PRE)", "Prevodky (PRE)", "Átadás")}</span>
              </button>
            </div>

            {canEdit && (
            <button
              onClick={() => handleOpenGoodsIssue()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-bold transition shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("New Goods Issue (VYD)", "Nová výdajka (VYD)", "Új kiadás (VYD)")}</span>
            </button>
            )}
          </div>

          {/* Movements Document Journal */}
          <div className="bg-white rounded-lg border border-gray-200/80 shadow-sm overflow-hidden divide-y divide-gray-100">
            {filteredMovements.length === 0 ? (
              <div className="py-12 text-center text-gray-400">
                <FileText className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                <p className="font-semibold">{t("No movement documents found.", "Nenašli sa žiadne pohybové doklady.", "Nem találhatók bizonylatok.")}</p>
              </div>
            ) : (
              <>
              {movementsSlice.visibleItems.map(mov => {
                const isExpanded = expandedMovementId === mov.id;
                const supplier = mov.supplierId ? suppliersById.get(mov.supplierId) : undefined;
                const lead = mov.leadId ? leadsById.get(mov.leadId) : undefined;
                const wh = warehousesById.get(mov.warehouseId);
                const targetWh = mov.targetWarehouseId ? warehousesById.get(mov.targetWarehouseId) : undefined;

                return (
                  <div key={mov.id} className="perf-cv-row transition">
                    <div
                      onClick={() => setExpandedMovementId(isExpanded ? null : mov.id)}
                      className="p-4 flex flex-col ws-md:flex-row ws-md:items-center justify-between gap-4 cursor-pointer hover:bg-gray-50/70"
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${
                          mov.type === "inward"
                            ? "bg-emerald-100 text-emerald-700"
                            : mov.type === "outward"
                            ? "bg-entity-subtle text-entity-text"
                            : "bg-purple-100 text-purple-800"
                        }`}>
                          {mov.type === "inward" ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : mov.type === "outward" ? (
                            <ArrowUpRight className="w-4 h-4" />
                          ) : (
                            <ArrowLeftRight className="w-4 h-4" />
                          )}
                        </div>

                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-gray-900 font-mono text-body">{mov.documentNumber}</span>
                            <span className={`px-2 py-0.5 rounded-md type-overline ${
                              mov.type === "inward"
                                ? "bg-emerald-100 text-emerald-800"
                                : mov.type === "outward"
                                ? "bg-entity-subtle text-entity-text"
                                : "bg-purple-100 text-purple-800"
                            }`}>
                              {mov.type === "inward" ? t("Receipt", "Príjemka", "Bevétel") : mov.type === "outward" ? t("Issue", "Výdajka", "Kiadás") : t("Transfer", "Prevodka", "Átadás")}
                            </span>
                            <span className="text-ui text-gray-400">&bull;</span>
                            <span className="text-ui text-gray-500 font-mono">{formatTimestampLocalized(mov.issuedAt, systemLanguage)}</span>
                          </div>

                          <div className="text-ui text-gray-600 mt-1 flex flex-wrap items-center gap-2">
                            <span><strong>{t("Warehouse", "Sklad", "Raktár")}:</strong> {wh?.name || mov.warehouseId}</span>
                            {targetWh && <span>&rarr; {targetWh.name}</span>}
                            {supplier && (
                              <span>&bull; <strong>{t("Supplier", "Dodávateľ", "Szállító")}:</strong> {supplier.name}</span>
                            )}
                            {lead && (
                              <span className="inline-flex items-center gap-1.5">
                                <span>&bull;</span>
                                <EntityBadge entity="clients" label={lead.name} />
                              </span>
                            )}
                            {mov.note && <span className="text-gray-400 italic">"{mov.note}"</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 ml-12 ws-md:ml-0">
                        <div className="text-right">
                          <div className="font-bold text-gray-900 text-body">
                            {formatCurrency(mov.type === "inward" ? mov.totalCostValue : mov.totalSellValue, systemLanguage, systemCurrency)}
                          </div>
                          {mov.type === "outward" && (
                            <div className="text-micro text-emerald-600 font-semibold">
                              {t("Profit", "Zisk", "Haszon")}: +{formatCurrency(mov.totalProfitValue, systemLanguage, systemCurrency)}
                            </div>
                          )}
                        </div>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedMovementForPrint(mov);
                          }}
                          className="p-2 text-gray-400 hover:text-entity-text hover:bg-entity-subtle rounded-md transition"
                          title={t("Print Document / Delivery Note", "Tlačiť doklad / Dodací list", "Nyomtatás")}
                        >
                          <Printer className="w-4 h-4" />
                        </button>

                        <div className="text-gray-400">
                          {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </div>
                      </div>
                    </div>

                    {/* Expandable Line Items */}
                    {isExpanded && (
                      <div className="bg-gray-50/70 p-4 border-t border-gray-100">
                        <h4 className="type-overline text-gray-500 mb-2">
                          {t("Movement Line Items", "Položky dokladu", "Tételek")}
                        </h4>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-ui">
                            <thead>
                              <tr className="border-b border-gray-200 text-gray-400 type-overline">
                                <th className="py-2 px-2">{t("Item", "Tovar", "Termék")}</th>
                                <th className="py-2 px-2 text-right">{t("Quantity", "Množstvo", "Mennyiség")}</th>
                                <th className="py-2 px-2 text-right">{t("Unit Price", "Jedn. cena", "Egységár")}</th>
                                <th className="py-2 px-2 text-right">{t("Total Price", "Spolu cena", "Összérték")}</th>
                                <th className="py-2 px-2">{t("Batch / Note", "Šarža / Poznámka", "Tétel")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200/60">
                              {mov.items.map(it => {
                                const prod = warehouseItemsById.get(it.itemId);
                                return (
                                  <tr key={it.id}>
                                    <td className="py-2 px-2 font-semibold text-gray-800">
                                      {prod?.name || it.itemId} <span className="text-micro text-gray-400 font-mono">({prod?.sku})</span>
                                    </td>
                                    <td className="py-2 px-2 text-right font-bold text-gray-900">
                                      {it.quantity} {prod?.unit || "ks"}
                                    </td>
                                    <td className="py-2 px-2 text-right font-mono text-gray-600">
                                      {formatCurrency(mov.type === "inward" ? it.unitPurchasePrice : it.unitSellPrice, systemLanguage, systemCurrency)}
                                    </td>
                                    <td className="py-2 px-2 text-right font-mono font-bold text-gray-900">
                                      {formatCurrency(it.totalPrice, systemLanguage, systemCurrency)}
                                    </td>
                                    <td className="py-2 px-2 text-gray-500">
                                      {it.batchId && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-micro font-mono mr-2">{it.batchId}</span>}
                                      {it.note && <span className="italic">{it.note}</span>}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {movementsSlice.hasMore && (
                <div ref={movementsSlice.sentinelRef} className="py-3 text-center">
                  <button
                    type="button"
                    onClick={movementsSlice.showMore}
                    className="px-4 py-1.5 rounded-md type-overline border border-gray-200 bg-gray-50 text-gray-600 transition-all hover:scale-[1.02] active:scale-[0.98]"
                  >
                    {t(
                      `Show more (${movementsSlice.visibleCount} of ${movementsSlice.totalCount})`,
                      `Zobraziť ďalšie (${movementsSlice.visibleCount} z ${movementsSlice.totalCount})`,
                      `Továbbiak (${movementsSlice.visibleCount} / ${movementsSlice.totalCount})`,
                    )}
                  </button>
                </div>
              )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: WAREHOUSES & LOCATIONS */}
      {activeSubTab === "warehouses" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm">
            <div>
              <h3 className="font-bold text-gray-900 text-body flex items-center gap-2">
                <WarehouseIcon className="w-4 h-4 text-entity-text" />
                {t("Warehouses & Physical Locations", "Prehľad a správa skladov", "Raktárak és telephelyek")}
              </h3>
              <p className="text-ui text-gray-500">
                {t("Manage storage facilities, location addresses, assigned warehouse managers, and defaults", "Správa skladových priestorov, pobočiek, adries a zodpovedných vedúcich", "Raktárak, címek, felelős vezetők és alapértelmezések kezelése")}
              </p>
            </div>

            {canEdit && (
            <button
              onClick={() => {
                setEditingWarehouse(null);
                setWarehouseForm({
                  name: "",
                  code: "",
                  address: "",
                  managerUserId: "",
                  isDefault: warehouses.length === 0
                });
                setIsWarehouseModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-semibold transition shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t("New Warehouse", "Pridať sklad", "Új raktár")}</span>
            </button>
            )}
          </div>

          {/* Warehouses Grid */}
          <div className="grid grid-cols-1 ws-md:grid-cols-2 ws-lg:grid-cols-3 gap-4">
            {warehouses.map(wh => {
              const whStockItems = warehouseStock.filter(s => s.warehouseId === wh.id);
              const stockedSkuCount = whStockItems.filter(s => s.quantity > 0).length;
              const totalUnits = whStockItems.reduce((sum, s) => sum + s.quantity, 0);
              const totalValuation = whStockItems.reduce((sum, s) => {
                const item = warehouseItems.find(it => it.id === s.itemId);
                return sum + (s.quantity * (item?.avgPurchasePrice || 0));
              }, 0);

              const manager = users.find(u => u.name === wh.managerUserId || u.email === wh.managerUserId);

              return (
                <div key={wh.id} className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm hover:shadow-md transition flex flex-col justify-between">
                  <div>
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className={`w-10 h-10 rounded-md flex items-center justify-center font-bold text-body ${wh.isDefault ? "bg-amber-100 text-amber-900 border border-amber-200" : "bg-entity-subtle text-entity-text"}`}>
                          <WarehouseIcon className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-gray-900 text-body">{wh.name}</h4>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-caption font-mono font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-700">
                              {wh.code}
                            </span>
                            {wh.isDefault && (
                              <span className="inline-flex items-center gap-1 text-micro font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80">
                                <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                                {t("Default", "Predvolený", "Alapértelmezett")}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex items-center gap-1">
                        {canEdit && (
                        <button
                          onClick={() => {
                            setEditingWarehouse(wh);
                            setWarehouseForm({
                              name: wh.name,
                              code: wh.code,
                              address: wh.address || "",
                              managerUserId: wh.managerUserId || "",
                              isDefault: wh.isDefault
                            });
                            setIsWarehouseModalOpen(true);
                          }}
                          className="p-1.5 text-gray-400 hover:text-entity-text hover:bg-entity-subtle rounded-lg transition"
                          title={t("Edit Warehouse", "Upraviť sklad", "Raktár szerkesztése")}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        )}
                        {canDelete && (
                        <HoldToConfirmButton
                            tone="danger"
                            lang={systemLanguage}
                            what={wh.name}
                            onConfirm={() => { if (!canDelete) return; handleDeleteWarehouse(wh.id); }}
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                            title={t("Delete Warehouse", "Vymazať sklad", "Raktár törlése")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </HoldToConfirmButton>
                        )}
                      </div>
                    </div>

                    {/* Warehouse Details */}
                    <div className="mt-4 space-y-2 text-ui text-gray-600">
                      <div className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0 mt-0.5" />
                        <span className={wh.address ? "text-gray-700" : "text-gray-400 italic"}>
                          {wh.address || t("No address specified", "Bez zadanej adresy", "Nincs megadott cím")}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <UserCheck className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <span className={wh.managerUserId ? "text-gray-700 font-medium" : "text-gray-400 italic"}>
                          {manager?.name || wh.managerUserId || t("No manager assigned", "Bez prideleného vedúceho", "Nincs kijelölt vezető")}
                        </span>
                      </div>
                    </div>

                    {/* Stock Metrics Box */}
                    <div className="grid grid-cols-3 gap-2 mt-4 p-3 bg-gray-50 rounded-md border border-gray-100 text-center">
                      <div>
                        <div className="type-overline text-gray-400">{t("Active SKUs", "Aktívne položky", "Termékek")}</div>
                        <div className="text-body font-bold text-gray-800 font-mono mt-0.5">{stockedSkuCount}</div>
                      </div>
                      <div>
                        <div className="type-overline text-gray-400">{t("Total Qty", "Kusov na sklade", "Darabszám")}</div>
                        <div className="text-body font-bold text-entity-text font-mono mt-0.5">{totalUnits}</div>
                      </div>
                      <div>
                        <div className="type-overline text-gray-400">{t("Inventory Value", "Hodnota skladu", "Készletérték")}</div>
                        <div className="text-ui font-bold text-emerald-700 font-mono mt-1 truncate">
                          {formatCurrency(totalValuation, systemLanguage, systemCurrency)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2 text-ui">
                    {!wh.isDefault ? (
                      canEdit ? (
                      <button
                        onClick={() => handleSetDefaultWarehouse(wh.id)}
                        className="text-caption font-semibold text-gray-500 hover:text-amber-700 flex items-center gap-1 transition cursor-pointer"
                      >
                        <Star className="w-3 h-3" />
                        <span>{t("Set as default", "Nastaviť ako predvolený", "Legyen alapértelmezett")}</span>
                      </button>
                      ) : <span />
                    ) : (
                      <span className="text-caption font-semibold text-amber-700 flex items-center gap-1">
                        <Check className="w-3 h-3" />
                        <span>{t("Default warehouse", "Predvolený sklad", "Alapértelmezett raktár")}</span>
                      </span>
                    )}

                    <button
                      onClick={() => {
                        setSelectedWarehouseId(wh.id);
                        setActiveSubTab("items");
                      }}
                      className="text-caption font-bold text-entity-text hover:text-entity-text hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>{t("View stock", "Zobraziť zásoby", "Készlet megtekintése")}</span>
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: SUPPLIERS DIRECTORY */}
      {activeSubTab === "suppliers" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm">
            <div>
              <h3 className="font-bold text-gray-900 text-body">
                {t("B2B Suppliers Directory", "Adresár dodávateľov a partnerov", "Beszállítói címtár")}
              </h3>
              <p className="text-ui text-gray-500">
                {t("Manage supplier contacts, invoicing data, and payment conditions", "Správa kontaktných osôb, fakturačných údajov a splatností", "Szállítói adatok és fizetési feltételek")}
              </p>
            </div>

            {canEdit && (
            <button
              onClick={() => {
                setEditingSupplier(null);
                setSupplierForm({
                  name: "",
                  companyId: "",
                  taxId: "",
                  vatId: "",
                  street: "",
                  city: "",
                  postalCode: "",
                  country: "Slovakia",
                  email: "",
                  phone: "",
                  website: "",
                  iban: "",
                  swift: "",
                  paymentDueDays: 14,
                  notes: "",
                  contacts: [{ name: "", position: "", phone: "", email: "" }]
                });
                setIsSupplierModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-semibold transition"
            >
              <Plus className="w-4 h-4" />
              <span>{t("New Supplier", "Pridať dodávateľa", "Új beszállító")}</span>
            </button>
            )}
          </div>

          {/* Suppliers Cards Grid */}
          <div className="grid grid-cols-1 ws-md:grid-cols-2 ws-lg:grid-cols-3 gap-4">
            {suppliers.map(sup => (
              <div key={sup.id} className="bg-white p-5 rounded-lg border border-gray-200/80 shadow-sm hover:shadow-md transition flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center font-bold text-body">
                        <Building2 className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="font-bold text-gray-900 text-body">{sup.name}</h4>
                        <div className="text-caption text-gray-400 font-mono mt-0.5">
                          IČO: {sup.companyId || "—"} {sup.vatId ? `• ${sup.vatId}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {canEdit && (
                      <button
                        onClick={() => {
                          setEditingSupplier(sup);
                          setSupplierForm({
                            name: sup.name,
                            companyId: sup.companyId || "",
                            taxId: sup.taxId || "",
                            vatId: sup.vatId || "",
                            street: sup.street || "",
                            city: sup.city || "",
                            postalCode: sup.postalCode || "",
                            country: sup.country || "Slovakia",
                            email: sup.email || "",
                            phone: sup.phone || "",
                            website: sup.website || "",
                            iban: sup.iban || "",
                            swift: sup.swift || "",
                            paymentDueDays: sup.paymentDueDays || 14,
                            notes: sup.notes || "",
                            contacts: sup.contacts?.length
                              ? sup.contacts.map(c => ({ name: c.name, position: c.position || "", phone: c.phone || "", email: c.email || "" }))
                              : [{ name: "", position: "", phone: "", email: "" }]
                          });
                          setIsSupplierModalOpen(true);
                        }}
                        className="p-1.5 text-gray-400 hover:text-entity-text hover:bg-entity-subtle rounded-lg transition"
                        title={t("Edit Supplier", "Upraviť dodávateľa", "Beszállító szerkesztése")}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      )}

                      {canDelete && (
                      <HoldToConfirmButton
                          tone="danger"
                          lang={systemLanguage}
                          what={sup.name}
                          onConfirm={() => { if (!canDelete) return; handleDeleteSupplier(sup.id); }}
                          className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                          title={t("Delete Supplier", "Vymazať dodávateľa", "Beszállító törlése")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </HoldToConfirmButton>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-1.5 text-ui text-gray-600">
                    {sup.city && (
                      <div className="flex items-center gap-2">
                        <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <span>{sup.street}, {sup.postalCode} {sup.city}</span>
                      </div>
                    )}
                    {sup.email && (
                      <div className="flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <a href={`mailto:${sup.email}`} className="text-entity-text hover:underline">{sup.email}</a>
                      </div>
                    )}
                    {sup.phone && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <span>{sup.phone}</span>
                      </div>
                    )}
                  </div>

                  {/* Contacts List */}
                  {sup.contacts && sup.contacts.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-gray-100">
                      <p className="type-overline text-gray-400 mb-1.5">
                        {t("Contact Persons", "Kontaktné osoby", "Kapcsolattartók")}
                      </p>
                      <div className="space-y-1">
                        {sup.contacts.map((c, i) => (
                          <div key={i} className="text-ui flex items-center justify-between text-gray-700 bg-gray-50 p-1.5 rounded-lg">
                            <span className="font-semibold">{c.name} {c.position && <span className="font-normal text-gray-400">({c.position})</span>}</span>
                            <span className="text-caption text-gray-500 font-mono">{c.phone || c.email}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-ui text-gray-400">
                  <span>{t("Payment terms", "Splatnosť", "Fizetési határid")}: <strong>{sup.paymentDueDays} {t("days", "dní", "nap")}</strong></span>
                  <span className="text-caption font-mono">{sup.country}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: EXPIRY & BATCH TRACKER (FEFO) */}
      {activeSubTab === "batches" && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-lg border border-gray-200/80 shadow-sm flex items-center justify-between">
            <div>
              <h3 className="font-bold text-gray-900 text-body">
                {t("Lot & Expiration Tracking (FEFO)", "Sledovanie šarží a exspirácií (FEFO)", "Lejáratok és tételek")}
              </h3>
              <p className="text-ui text-gray-500">
                {t("First-Expired, First-Out matrix for chemical products, adhesives and sealants", "Metodika First-Expired, First-Out pre chémiu, lepidlá a tmelové hmoty", "FEFO nyilvántartás")}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-lg border border-gray-200/80 shadow-sm overflow-hidden">
            <table className="w-full text-left text-ui">
              <thead className="bg-gray-50 border-b border-gray-200 type-overline text-gray-500">
                <tr>
                  <th className="py-3 px-4">{t("Status", "Stav", "Állapot")}</th>
                  <th className="py-3 px-4">{t("Batch #", "Číslo šarže", "Tételszám")}</th>
                  <th className="py-3 px-4">{t("Product", "Tovar", "Termék")}</th>
                  <th className="py-3 px-4">{t("Warehouse", "Sklad", "Raktár")}</th>
                  <th className="py-3 px-4">{t("Expiration Date", "Dátum exspirácie", "Lejárati dátum")}</th>
                  <th className="py-3 px-4 text-right">{t("Remaining Quantity", "Zostatok na sklade", "Készlet")}</th>
                  <th className="py-3 px-4 text-right">{t("Purchase Cost", "Nákupná cena", "Beszerzési ár")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {batchesWithStatus.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-gray-400">
                      <Clock className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                      <p className="font-semibold">{t("No batch-tracked products registered.", "Žiadne šaržované produkty nie sú zaevidované.", "Nincsenek tételes termékek.")}</p>
                    </td>
                  </tr>
                ) : (
                  <>
                  {batchesSlice.visibleItems.map(batch => (
                    <tr key={batch.id} className="perf-cv-row hover:bg-gray-50/80 transition">
                      <td className="py-3 px-4">
                        {batch.status === "expired" ? (
                          <span className="px-2.5 py-0.5 rounded-md text-micro font-bold bg-rose-100 text-rose-800 border border-rose-200 flex items-center gap-1 w-fit">
                            <AlertCircle className="w-3 h-3" /> {t("EXPIRED", "EXSPIROVANÉ", "LEJÁRT")}
                          </span>
                        ) : batch.status === "warning" ? (
                          <span className="px-2.5 py-0.5 rounded-md text-micro font-bold bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1 w-fit">
                            <AlertTriangle className="w-3 h-3" /> {t("Expiring Soon", "Blíži sa exspirácia", "Hamarosan lejár")} ({batch.diffDays} {t("days", "dní", "nap")})
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-md text-micro font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1 w-fit">
                            <CheckCircle2 className="w-3 h-3" /> {t("OK", "V poriadku", "Rendben")}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 font-mono font-bold text-gray-900">
                        {batch.batchNumber}
                      </td>

                      <td className="py-3 px-4 font-semibold text-gray-800">
                        {batch.itemName} <span className="text-gray-400 font-mono text-micro">({batch.itemSku})</span>
                      </td>

                      <td className="py-3 px-4 text-gray-600">
                        {batch.warehouseName}
                      </td>

                      <td className="py-3 px-4 font-mono font-bold text-gray-900">
                        {formatDateLocalized(batch.expirationDate, systemLanguage)}
                      </td>

                      <td className="py-3 px-4 text-right font-bold text-gray-900 text-body">
                        {batch.currentQuantity} <span className="text-ui font-normal text-gray-500">{batch.itemUnit}</span>
                      </td>

                      <td className="py-3 px-4 text-right font-mono text-gray-700">
                        {formatCurrency(batch.purchasePrice, systemLanguage, systemCurrency)}
                      </td>
                    </tr>
                  ))}
                  {batchesSlice.hasMore && (
                    <tr ref={batchesSlice.sentinelRef}>
                      <td colSpan={7} className="py-3 text-center">
                        <button
                          type="button"
                          onClick={batchesSlice.showMore}
                          className="px-4 py-1.5 rounded-md type-overline border border-gray-200 bg-gray-50 text-gray-600 transition-all hover:scale-[1.02] active:scale-[0.98]"
                        >
                          {t(
                            `Show more (${batchesSlice.visibleCount} of ${batchesSlice.totalCount})`,
                            `Zobraziť ďalšie (${batchesSlice.visibleCount} z ${batchesSlice.totalCount})`,
                            `Továbbiak (${batchesSlice.visibleCount} / ${batchesSlice.totalCount})`,
                          )}
                        </button>
                      </td>
                    </tr>
                  )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: INVENTORY ANALYTICS */}
      {activeSubTab === "analytics" && (
        <WarehouseAnalyticsTab
          warehouseItems={warehouseItems}
          allCategories={allCategories}
          getItemCategories={getItemCategories}
          getStockInfoForItem={getStockInfoForItem}
          totalValuation={metrics.totalValuation}
          formatCurrency={formatCurrency}
          systemLanguage={systemLanguage}
          systemCurrency={systemCurrency}
          t={t}
        />
      )}



      {/* ========================================================================= */}
      {/* MODAL 2: NEW RECEIPT (PRÍJEMKA - PRI) */}
      {/* ========================================================================= */}
      {isReceiptModalOpen && canEdit && (
        <div className="fixed inset-0 bg-gray-900/50  z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-3xl w-full p-6 shadow-2xl border border-gray-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-emerald-600 text-white flex items-center justify-center">
                  <ArrowDownLeft className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-title-sm">
                    {t("New Goods Receipt (Príjemka - PRI)", "Príjem tovaru a materiálu (Príjemka)", "Új bevételezés (PRI)")}
                  </h3>
                  <p className="text-ui text-gray-500">
                    {t("Incoming shipment from supplier. Automatically recalculates WAP cost.", "Príjem od dodávateľa. Automaticky prepočítava vážený nákupný priemer (WAP).", "Beszállítói bevételezés.")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsReceiptModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Destination Warehouse", "Cieľový sklad príjmu", "Célraktár")} *
                  </label>
                  <CustomSelect
                    value={receiptWarehouseId}
                    onChange={(val) => setReceiptWarehouseId(val)}
                    options={warehouses.map(w => ({
                      value: w.id,
                      label: `${w.name} (${w.code})`,
                    }))}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Supplier", "Dodávateľ", "Beszállító")} *
                  </label>
                  <CustomSelect
                    value={receiptSupplierId}
                    onChange={(val) => setReceiptSupplierId(val)}
                    options={suppliers.map(s => ({
                      value: s.id,
                      label: `${s.name} (IČO: ${s.companyId || "—"})`,
                    }))}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>

                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Note / Supplier Invoice Number", "Poznámka / Číslo dodacieho listu či faktúry", "Megjegyzés / Számlaszám")}
                  </label>
                  <input
                    type="text"
                    value={receiptNote}
                    onChange={(e) => setReceiptNote(e.target.value)}
                    placeholder="napr. Dodávka podľa fa FA260012, vodič Martin"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Items Table */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-ui font-bold text-gray-700">
                    {t("Receipt Line Items", "Prijímané položky", "Tételek")}
                  </label>
                  {canEdit && (
                  <button
                    type="button"
                    onClick={() => setReceiptItems([...receiptItems, { itemId: warehouseItems[0]?.id || "", quantity: 1, unitPurchasePrice: warehouseItems[0]?.avgPurchasePrice || 0, batchNumber: "", expirationDate: "", note: "" }])}
                    className="text-ui font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("Add Row", "Pridať položku", "Sor hozzáadása")}</span>
                  </button>
                  )}
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {receiptItems.map((row, idx) => {
                    const selItem = warehouseItemsById.get(row.itemId);
                    return (
                      <div key={idx} className="p-3 bg-gray-50 rounded-md border border-gray-200 space-y-2">
                        <div className="grid grid-cols-1 ws-sm:grid-cols-4 gap-2">
                          <div className="ws-sm:col-span-2">
                            <CustomSelect
                              value={row.itemId}
                              onChange={(val) => {
                                const it = warehouseItemsById.get(val);
                                const updated = [...receiptItems];
                                updated[idx].itemId = val;
                                updated[idx].unitPurchasePrice = it?.avgPurchasePrice || 0;
                                setReceiptItems(updated);
                              }}
                              options={warehouseItemOptions}
                              size="sm"
                              className="w-full text-ui font-semibold rounded-lg"
                            />
                          </div>

                          <div>
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={row.quantity}
                                onChange={(e) => {
                                  const updated = [...receiptItems];
                                  updated[idx].quantity = Number(e.target.value);
                                  setReceiptItems(updated);
                                }}
                                placeholder="Množstvo"
                                className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-ui font-bold text-gray-900"
                              />
                              <span className="text-caption text-gray-400 font-semibold">{selItem?.unit || "ks"}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={row.unitPurchasePrice}
                              onChange={(e) => {
                                const updated = [...receiptItems];
                                updated[idx].unitPurchasePrice = Number(e.target.value);
                                setReceiptItems(updated);
                              }}
                              placeholder="Nákupná cena"
                              className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-ui font-mono font-bold text-emerald-800"
                            />
                            {canDelete && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!canDelete) return;
                                if (receiptItems.length > 1) {
                                  setReceiptItems(receiptItems.filter((_, i) => i !== idx));
                                }
                              }}
                              className="p-1.5 text-gray-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                            )}
                          </div>
                        </div>

                        {/* Batch row if expiration enabled */}
                        {selItem?.hasExpiration && (
                          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-gray-200/60">
                            <div>
                              <input
                                type="text"
                                value={row.batchNumber}
                                onChange={(e) => {
                                  const updated = [...receiptItems];
                                  updated[idx].batchNumber = e.target.value;
                                  setReceiptItems(updated);
                                }}
                                placeholder="Číslo šarže (napr. BAT-2026-001)"
                                className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-caption font-mono"
                              />
                            </div>
                            <div>
                              <input
                                type="date"
                                value={row.expirationDate}
                                onChange={(e) => {
                                  const updated = [...receiptItems];
                                  updated[idx].expirationDate = e.target.value;
                                  setReceiptItems(updated);
                                }}
                                className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-caption"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-end gap-2">
              <button
                onClick={() => setIsReceiptModalOpen(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-ui font-semibold transition"
              >
                {t("Cancel", "Zrušiť", "Mégse")}
              </button>
              {canEdit && (
              <button
                onClick={handleCreateReceipt}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-ui font-bold transition shadow-sm flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{t("Confirm Receipt & Update Stock", "Potvrdiť príjemku a naskladniť", "Bevételezés jóváhagyása")}</span>
              </button>
              )}
            </div>
          </div>
        </div>
      )}



      {/* ========================================================================= */}
      {/* MODAL 4: NEW TRANSFER (PREVODKA - PRE) */}
      {/* ========================================================================= */}
      {isTransferModalOpen && canEdit && (
        <div className="fixed inset-0 bg-gray-900/50  z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-2xl w-full p-6 shadow-2xl border border-gray-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-purple-700 text-white flex items-center justify-center">
                  <ArrowLeftRight className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-title-sm">
                    {t("Warehouse Transfer (Prevodka - PRE)", "Medziskladový presun (Prevodka)", "Raktárközi átadás")}
                  </h3>
                  <p className="text-ui text-gray-500">
                    {t("Relocate goods between your physical warehouses", "Presun tovaru a materiálu medzi pobočkami", "Átadás raktárak között")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsTransferModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Source Warehouse (From)", "Zdrojový sklad (Odkiaľ)", "Forrásraktár")} *
                  </label>
                  <CustomSelect
                    value={transferSourceWh}
                    onChange={(val) => setTransferSourceWh(val)}
                    options={warehouses.map(w => ({
                      value: w.id,
                      label: `${w.name} (${w.code})`,
                    }))}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Destination Warehouse (To)", "Cieľový sklad (Kam)", "Célraktár")} *
                  </label>
                  <CustomSelect
                    value={transferTargetWh}
                    onChange={(val) => setTransferTargetWh(val)}
                    options={warehouses.map(w => ({
                      value: w.id,
                      label: `${w.name} (${w.code})`,
                    }))}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>

                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Transfer Reason / Note", "Dôvod presunu / Poznámka", "Megjegyzés")}
                  </label>
                  <input
                    type="text"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder="napr. Závoz materiálu na výrobnú pobočku Trnava"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-purple-700 focus:outline-none"
                  />
                </div>
              </div>

              {/* Transfer items list */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-ui font-bold text-gray-700">
                    {t("Items to Relocate", "Presúvané položky", "Átadott tételek")}
                  </label>
                  {canEdit && (
                  <button
                    type="button"
                    onClick={() => setTransferItems([...transferItems, { itemId: warehouseItems[0]?.id || "", quantity: 1, note: "" }])}
                    className="text-ui font-bold text-purple-700 hover:text-purple-800 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("Add Row", "Pridať položku", "Sor hozzáadása")}</span>
                  </button>
                  )}
                </div>

                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {transferItems.map((row, idx) => {
                    const selItem = warehouseItemsById.get(row.itemId);
                    const stock = getStockInfoForItem(row.itemId, transferSourceWh);

                    return (
                      <div key={idx} className="p-3 bg-gray-50 rounded-md border border-gray-200 flex items-center gap-3">
                        <div className="flex-1">
                          <CustomSelect
                            value={row.itemId}
                            onChange={(val) => {
                              const updated = [...transferItems];
                              updated[idx].itemId = val;
                              setTransferItems(updated);
                            }}
                            options={warehouseItemOptions}
                            size="sm"
                            className="w-full text-ui font-semibold rounded-lg"
                          />
                        </div>

                        <div className="w-32 flex items-center gap-1">
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            max={stock.available}
                            value={row.quantity}
                            onChange={(e) => {
                              const updated = [...transferItems];
                              updated[idx].quantity = Number(e.target.value);
                              setTransferItems(updated);
                            }}
                            className="w-full px-2 py-1.5 bg-white border border-gray-200 rounded-lg text-ui font-bold text-gray-900"
                          />
                          <span className="text-caption text-gray-400 font-semibold">{selItem?.unit || "ks"}</span>
                        </div>

                        {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!canDelete) return;
                            if (transferItems.length > 1) {
                              setTransferItems(transferItems.filter((_, i) => i !== idx));
                            }
                          }}
                          className="p-1.5 text-gray-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-end gap-2">
              <button
                onClick={() => setIsTransferModalOpen(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-ui font-semibold transition"
              >
                {t("Cancel", "Zrušiť", "Mégse")}
              </button>
              {canEdit && (
              <button
                onClick={handleCreateTransfer}
                className="px-5 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-md text-ui font-bold transition shadow-sm flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{t("Confirm Transfer", "Potvrdiť prevodku", "Átadás jóváhagyása")}</span>
              </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: NEW / EDIT SUPPLIER */}
      {/* ========================================================================= */}
      {isSupplierModalOpen && canEdit && (
        <div className="fixed inset-0 bg-gray-900/50  z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-2xl w-full p-6 shadow-2xl border border-gray-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-entity-solid text-white flex items-center justify-center">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-title-sm">
                    {editingSupplier ? t("Edit Supplier", "Upraviť dodávateľa", "Beszállító szerkesztése") : t("New Supplier", "Nový dodávateľ", "Új beszállító")}
                  </h3>
                  <p className="text-ui text-gray-500">
                    {t("Type a name, IČO, DIČ or IČ DPH to auto-fill from the business register (SK/CZ)", "Začnite písať názov, IČO, DIČ alebo IČ DPH — údaje sa načítajú z registra (SR/ČR)", "Írjon nevet, adószámot vagy közösségi adószámot az automatikus kitöltéshez (SK/CZ)")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsSupplierModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    IČO {t("(Company Registration #)", "(Identifikačné číslo)", "(Cégjegyzékszám)")}
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={supplierForm.companyId}
                        onChange={(e) => {
                          setSupplierForm({ ...supplierForm, companyId: e.target.value });
                          searchSupplierRegistry("companyId", e.target.value);
                        }}
                        placeholder="napr. 48123456"
                        className="w-full px-3.5 py-2 pr-9 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                      />
                      <CompanyLookupSpinner visible={supplierLookup.isLoading && supplierLookup.activeField === "companyId"} />
                      <CompanySuggestions
                        suggestions={supplierLookup.suggestions}
                        visible={supplierLookup.activeField === "companyId"}
                        onSelect={handleSelectSupplierSuggestion}
                        onDismiss={supplierLookup.close}
                        systemLanguage={systemLanguage}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isAresLoading || supplierLookup.isResolving}
                      onClick={() => handleFetchRegistry(supplierForm.companyId)}
                      className="px-3.5 py-2 bg-entity-solid hover:bg-entity-solid disabled:opacity-50 text-white rounded-md text-ui font-bold flex items-center gap-1.5 shrink-0 transition"
                    >
                      {isAresLoading || supplierLookup.isResolving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>{t("Auto-Fill", "Načítať z registra", "Kitöltés")}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Payment Due Days", "Splatnosť faktúr", "Fizetési határid")}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      value={supplierForm.paymentDueDays}
                      onChange={(e) => setSupplierForm({ ...supplierForm, paymentDueDays: Number(e.target.value) })}
                      className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                    />
                    <span className="text-ui text-gray-400 font-semibold">{t("days", "dní", "nap")}</span>
                  </div>
                </div>

                <div className="ws-sm:col-span-3 relative">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Company Name", "Obchodné meno dodávateľa", "Cégnév")} *
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={supplierForm.name}
                      onChange={(e) => {
                        setSupplierForm({ ...supplierForm, name: e.target.value });
                        searchSupplierRegistry("name", e.target.value);
                      }}
                      placeholder={t("e.g. Supplier s.r.o.", "napr. Dodávateľ s.r.o.", "pl. Beszállító Kft.")}
                      className="w-full px-3.5 py-2 pr-9 bg-gray-50 border border-gray-200 rounded-md text-ui font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                    />
                    <CompanyLookupSpinner visible={supplierLookup.isLoading && supplierLookup.activeField === "name"} />
                  </div>
                  <CompanySuggestions
                    suggestions={supplierLookup.suggestions}
                    visible={supplierLookup.activeField === "name"}
                    onSelect={handleSelectSupplierSuggestion}
                    onDismiss={supplierLookup.close}
                    systemLanguage={systemLanguage}
                  />
                </div>

                <div className="relative">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    DIČ
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={supplierForm.taxId}
                      onChange={(e) => {
                        setSupplierForm({ ...supplierForm, taxId: e.target.value });
                        searchSupplierRegistry("taxId", e.target.value);
                      }}
                      className="w-full px-3.5 py-2 pr-9 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                    />
                    <CompanyLookupSpinner visible={supplierLookup.isLoading && supplierLookup.activeField === "taxId"} />
                  </div>
                  <CompanySuggestions
                    suggestions={supplierLookup.suggestions}
                    visible={supplierLookup.activeField === "taxId"}
                    onSelect={handleSelectSupplierSuggestion}
                    onDismiss={supplierLookup.close}
                    systemLanguage={systemLanguage}
                  />
                </div>

                <div className="relative">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    IČ DPH (VAT ID)
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={supplierForm.vatId}
                      onChange={(e) => {
                        setSupplierForm({ ...supplierForm, vatId: e.target.value });
                        searchSupplierRegistry("vatId", e.target.value);
                      }}
                      className="w-full px-3.5 py-2 pr-9 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                    />
                    <CompanyLookupSpinner visible={supplierLookup.isLoading && supplierLookup.activeField === "vatId"} />
                  </div>
                  <CompanySuggestions
                    suggestions={supplierLookup.suggestions}
                    visible={supplierLookup.activeField === "vatId"}
                    onSelect={handleSelectSupplierSuggestion}
                    onDismiss={supplierLookup.close}
                    systemLanguage={systemLanguage}
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Country", "Krajina", "Ország")}
                  </label>
                  <input
                    type="text"
                    value={supplierForm.country}
                    onChange={(e) => setSupplierForm({ ...supplierForm, country: e.target.value })}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Street & Number", "Ulica a číslo", "Utca, házszám")}
                  </label>
                  <input
                    type="text"
                    value={supplierForm.street}
                    onChange={(e) => setSupplierForm({ ...supplierForm, street: e.target.value })}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("City & Postal Code", "Mesto & PSČ", "Város")}
                  </label>
                  <input
                    type="text"
                    value={supplierForm.city}
                    onChange={(e) => setSupplierForm({ ...supplierForm, city: e.target.value })}
                    placeholder="Bratislava"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Email", "Email", "E-mail")}
                  </label>
                  <input
                    type="email"
                    value={supplierForm.email}
                    onChange={(e) => setSupplierForm({ ...supplierForm, email: e.target.value })}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Phone", "Telefón", "Telefonszám")}
                  </label>
                  <input
                    type="text"
                    value={supplierForm.phone}
                    onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    IBAN
                  </label>
                  <input
                    type="text"
                    value={supplierForm.iban}
                    onChange={(e) => setSupplierForm({ ...supplierForm, iban: e.target.value })}
                    placeholder="SK89 0200..."
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between gap-2">
              <div>
                {editingSupplier && canDelete && (
                  <HoldToConfirmButton
                      tone="danger"
                      lang={systemLanguage}
                      what={editingSupplier.name}
                      onConfirm={() => { if (!canDelete) return; handleDeleteSupplier(editingSupplier.id); }}
                      className="px-3.5 py-2 text-red-600 hover:bg-red-50 rounded-md text-ui font-semibold flex items-center gap-1.5 transition"
                      icon={<Trash2 className="w-4 h-4" />}
                  ><span>{t("Delete Supplier", "Vymazať dodávateľa", "Beszállító törlése")}</span>
                  </HoldToConfirmButton>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsSupplierModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-ui font-semibold transition cursor-pointer"
                >
                  {t("Cancel", "Zrušiť", "Mégse")}
                </button>
                {canEdit && (
                <button
                  onClick={handleSaveSupplier}
                  className="px-5 py-2 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-bold transition shadow-sm cursor-pointer"
                >
                  {editingSupplier ? t("Save Changes", "Uložiť zmeny", "Mentés") : t("Create Supplier", "Vytvoriť dodávateľa", "Létrehozás")}
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 6: NEW / EDIT WAREHOUSE */}
      {/* ========================================================================= */}
      {isWarehouseModalOpen && canEdit && (
        <div className="fixed inset-0 bg-gray-900/50  z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-lg w-full p-6 shadow-2xl border border-gray-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-entity-solid text-white flex items-center justify-center">
                  <WarehouseIcon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-title-sm">
                    {editingWarehouse ? t("Edit Warehouse", "Upraviť sklad", "Raktár szerkesztése") : t("New Warehouse", "Nový sklad", "Új raktár")}
                  </h3>
                  <p className="text-ui text-gray-500">
                    {t("Configure storage location, identifier, address and responsible manager", "Nastavte skladový priestor, kód, adresu a vedúceho skladu", "Raktár kódjának, címének és vezetőjének beállítása")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsWarehouseModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Warehouse Name", "Názov skladu", "Raktár neve")} *
                  </label>
                  <input
                    type="text"
                    value={warehouseForm.name}
                    onChange={(e) => setWarehouseForm({ ...warehouseForm, name: e.target.value })}
                    placeholder={t("e.g. Central Warehouse Bratislava", "napr. Centrálny sklad Bratislava", "pl. Központi raktár")}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Warehouse Code", "Kód skladu", "Raktárkód")} *
                  </label>
                  <input
                    type="text"
                    value={warehouseForm.code}
                    onChange={(e) => setWarehouseForm({ ...warehouseForm, code: e.target.value.toUpperCase() })}
                    placeholder="WH-BA-01"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-mono font-bold text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Warehouse Manager", "Vedúci skladu", "Raktárvezető")}
                  </label>
                  <select
                    value={warehouseForm.managerUserId}
                    onChange={(e) => setWarehouseForm({ ...warehouseForm, managerUserId: e.target.value })}
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui font-medium text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  >
                    <option value="">{t("— No manager assigned —", "— Bez prideleného vedúceho —", "— Nincs kijelölve —")}</option>
                    {users.map(u => (
                      <option key={u.email || u.name} value={u.name || u.email}>
                        {u.name} {u.role ? `(${u.role})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ws-sm:col-span-2">
                  <label className="block text-ui font-bold text-gray-700 mb-1">
                    {t("Physical Address / Location", "Adresa / Umiestnenie skladu", "Fizikai cím / Elhelyezkedés")}
                  </label>
                  <input
                    type="text"
                    value={warehouseForm.address}
                    onChange={(e) => setWarehouseForm({ ...warehouseForm, address: e.target.value })}
                    placeholder="Vajnorská 100, 831 04 Bratislava"
                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-md text-ui text-gray-900 focus:ring-2 focus:ring-entity-ring focus:outline-none"
                  />
                </div>

                <div className="ws-sm:col-span-2 pt-2">
                  <label className="flex items-center gap-2.5 p-3 rounded-md bg-gray-50 border border-gray-200/80 cursor-pointer hover:bg-gray-100 transition select-none">
                    <input
                      type="checkbox"
                      checked={warehouseForm.isDefault}
                      onChange={(e) => setWarehouseForm({ ...warehouseForm, isDefault: e.target.checked })}
                      className="w-4 h-4 rounded text-entity-text focus:ring-entity-ring"
                    />
                    <div>
                      <span className="text-ui font-bold text-gray-900">
                        {t("Set as default warehouse", "Nastaviť ako predvolený sklad", "Alapértelmezett raktárként beállítás")}
                      </span>
                      <p className="text-caption text-gray-500 mt-0.5">
                        {t("Automatically selected when creating new receipts, goods issues, and product inventory records", "Automaticky predvybraný pri nových príjemkách, výdajkách a stavoch", "Automatikusan kiválasztva az új bizonylatoknál")}
                      </p>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between gap-2">
              <div>
                {editingWarehouse && canDelete && (
                  <HoldToConfirmButton
                      tone="danger"
                      lang={systemLanguage}
                      what={editingWarehouse.name}
                      onConfirm={() => { if (!canDelete) return; handleDeleteWarehouse(editingWarehouse.id); }}
                      className="px-3 py-2 text-red-600 hover:bg-red-50 rounded-md text-ui font-semibold flex items-center gap-1.5 transition"
                      icon={<Trash2 className="w-4 h-4" />}
                  ><span>{t("Delete Warehouse", "Vymazať sklad", "Raktár törlése")}</span>
                  </HoldToConfirmButton>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsWarehouseModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-ui font-semibold transition cursor-pointer"
                >
                  {t("Cancel", "Zrušiť", "Mégse")}
                </button>
                {canEdit && (
                <button
                  onClick={handleSaveWarehouse}
                  className="px-5 py-2 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-bold transition shadow-sm cursor-pointer"
                >
                  {editingWarehouse ? t("Save Changes", "Uložiť zmeny", "Mentés") : t("Create Warehouse", "Vytvoriť sklad", "Létrehozás")}
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 7: PRINT / VIEW DOCUMENT PREVIEW */}
      {/* ========================================================================= */}
      {selectedMovementForPrint && (
        <div className="fixed inset-0 bg-gray-900/70  z-50 flex items-center justify-center p-4 overflow-y-auto" {...backdropDismiss(() => setSelectedMovementForPrint(null))}>
          <div className="bg-white rounded-lg max-w-2xl w-full p-8 shadow-2xl border border-gray-100 my-8 text-gray-800">
            {/* Document Header */}
            <div className="flex items-start justify-between pb-6 border-b border-gray-200">
              <div>
                <span className="type-overline text-gray-400 font-mono">
                  {brand.toUpperCase()} WAREHOUSE NODE
                </span>
                <h2 className="type-metric text-gray-900 mt-0.5">
                  {selectedMovementForPrint.type === "inward"
                    ? t("GOODS RECEIPT", "PRÍJEMKA TOVARU", "BEVÉTELEZÉSI BIZONYLAT")
                    : selectedMovementForPrint.type === "outward"
                    ? t("DELIVERY NOTE / ISSUE", "DODACÍ LIST / VÝDAJKA", "SZÁLLÍTÓLEVÉL / KIADÁS")
                    : t("TRANSFER NOTE", "PREVODKA", "ÁTADÁSI BIZONYLAT")}
                </h2>
                <div className="text-body font-mono font-bold text-entity-text mt-1">
                  {selectedMovementForPrint.documentNumber}
                </div>
              </div>

              <div className="text-right text-ui">
                <div className="font-bold text-gray-900">{t("Date", "Dátum", "Dátum")}: {formatTimestampLocalized(selectedMovementForPrint.issuedAt, systemLanguage)}</div>
                <div className="text-gray-400 mt-1">{t("Author", "Vystavil", "Kiállította")}: {selectedMovementForPrint.createdBy}</div>
              </div>
            </div>

            {/* Document Body Partner */}
            <div className="grid grid-cols-2 gap-6 my-6 text-ui">
              <div className="p-3 bg-gray-50 rounded-md border border-gray-100">
                <span className="type-overline text-gray-400">{t("Source / Warehouse", "Skladové pracovisko", "Raktár")}</span>
                <div className="font-bold text-gray-900 text-body mt-1">
                  {warehouses.find(w => w.id === selectedMovementForPrint.warehouseId)?.name || selectedMovementForPrint.warehouseId}
                </div>
                <div className="text-gray-500 mt-0.5">
                  {warehouses.find(w => w.id === selectedMovementForPrint.warehouseId)?.address || `${brand} Sklad`}
                </div>
              </div>

              <div className="p-3 bg-gray-50 rounded-md border border-gray-100">
                <span className="type-overline text-gray-400">
                  {selectedMovementForPrint.type === "inward" ? t("Supplier", "Dodávateľ", "Beszállító") : t("Customer / Recipient", "Odberateľ / Zákazník", "Ügyfél")}
                </span>
                <div className="font-bold text-gray-900 text-body mt-1">
                  {selectedMovementForPrint.supplierId
                    ? suppliers.find(s => s.id === selectedMovementForPrint.supplierId)?.name
                    : selectedMovementForPrint.leadId
                    ? leads.find(l => l.id === selectedMovementForPrint.leadId)?.name
                    : t("Internal Movement", "Interný prevod / Priamy výdaj", "Belső mozgatás")}
                </div>
                <div className="text-gray-500 mt-0.5">
                  {selectedMovementForPrint.note || t("Confirmed delivery note", "Potvrdený dodací doklad", "Szállítólevél")}
                </div>
              </div>
            </div>

            {/* Document Table */}
            <div className="border border-gray-200 rounded-md overflow-hidden mb-6">
              <table className="w-full text-left text-ui">
                <thead className="bg-gray-50 border-b border-gray-200 type-overline text-gray-500">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">{t("Product Item", "Názov položky tovaru", "Tétel")}</th>
                    <th className="py-2.5 px-3 text-right">{t("Quantity", "Množstvo", "Mennyiség")}</th>
                    <th className="py-2.5 px-3 text-right">{t("Unit Price", "Jedn. cena", "Egységár")}</th>
                    <th className="py-2.5 px-3 text-right">{t("Total", "Spolu", "Összesen")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectedMovementForPrint.items.map((it, idx) => {
                    const p = warehouseItems.find(item => item.id === it.itemId);
                    return (
                      <tr key={it.id}>
                        <td className="py-2.5 px-3 font-mono text-gray-400">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-semibold text-gray-900">
                          {p?.name || it.itemId} {p?.sku && <span className="text-gray-400 font-mono text-micro">({p.sku})</span>}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-gray-900">
                          {it.quantity} {p?.unit || "ks"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-gray-600">
                          {formatCurrency(selectedMovementForPrint.type === "inward" ? it.unitPurchasePrice : it.unitSellPrice, systemLanguage, systemCurrency)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-gray-900">
                          {formatCurrency(it.totalPrice, systemLanguage, systemCurrency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Total Value */}
            <div className="flex justify-end p-3 bg-gray-50 rounded-md border border-gray-200 mb-8">
              <div className="text-right">
                <span className="type-overline text-gray-500 mr-3">{t("Total Document Value", "Celková hodnota dokladu", "Összérték")}:</span>
                <span className="text-title font-bold text-entity-text font-mono">
                  {formatCurrency(selectedMovementForPrint.type === "inward" ? selectedMovementForPrint.totalCostValue : selectedMovementForPrint.totalSellValue, systemLanguage, systemCurrency)}
                </span>
              </div>
            </div>

            {/* Signature fields */}
            <div className="grid grid-cols-2 gap-12 pt-6 border-t border-gray-200 text-ui text-center text-gray-400">
              <div>
                <div className="border-b border-gray-300 pb-8 mb-1" />
                <span>{t("Issued by (Signature)", "Vyskladnil / Vystavil (Podpis)", "Kiállította")}</span>
              </div>
              <div>
                <div className="border-b border-gray-300 pb-8 mb-1" />
                <span>{t("Received by (Signature)", "Prevzal / Zákazník (Podpis)", "Átvette")}</span>
              </div>
            </div>

            {/* Actions */}
            <div className="mt-8 flex items-center justify-end gap-3 print:hidden">
              <button
                onClick={() => setSelectedMovementForPrint(null)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-ui font-semibold transition"
              >
                {t("Close", "Zavrieť", "Bezárás")}
              </button>
              <button
                onClick={() => window.print()}
                className="px-5 py-2 bg-entity-solid hover:bg-entity-solid text-white rounded-md text-ui font-bold transition shadow-sm flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>{t("Print Delivery Note", "Tlačiť dodací list", "Nyomtatás")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WarehouseView;
