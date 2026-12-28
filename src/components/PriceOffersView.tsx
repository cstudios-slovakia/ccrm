import React, { useState, useMemo, useEffect, useRef } from "react";
import { SectionIcon } from "./icons/SectionIcon";
import { ListIcon } from "./ui/ListIcon";
import { StickyHScrollbar } from "./ui/StickyHScrollbar";
import { useStickyTableHead } from "../hooks/useStickyTableHead";
import { useProgressiveSlice } from "../hooks/useProgressiveSlice";
import {
  Search, Eye, Trash2, Pencil, Copy,
  AlertCircle, Layers, TrendingUp, Award, Lock, Settings
} from "lucide-react";
import type {
  InvoiceOffer, InvoiceOfferMode, ExternalInvoiceProvider,
  Lead, WarehouseItem, CompanyBillingSettings,
  AiCustomTemplate, ExternalInvoicingConfig, TimelineEvent, UserProfile, OfferCategory
} from "../types";
import type { Language } from "../utils/translations";
import { DocumentPreviewModal } from "./DocumentPreviewModal";
import { OfferSettings } from "./OfferSettings";
import { CustomSelect } from "./ui/CustomSelect";
import { useConfirmDialog } from "./ui/ConfirmDialog";
import { NewOfferMenu } from "./priceOffers/NewOfferMenu";
import type { NewOfferChoice } from "./priceOffers/NewOfferMenu";
import { OfferEditor } from "./priceOffers/OfferEditor";
import { TemplateReview } from "./priceOffers/TemplateReview";
import { fetchWithTimeout } from "../utils/fetchWithTimeout";
import { formatMoney } from "../utils/currency";
import { todayLocal, nowLocalStamp, formatDateLocalized } from "../utils/localTime";
import { nextDocumentNumber as nextDocumentNumberShared } from "../utils/documentNumbering";
import { cn } from "../utils/cn";
import { FULL_MODULE_ACCESS } from "../utils/permissions";
import type { ModuleAccess } from "../utils/permissions";
import { EntityBadge } from "./tremor/EntityBadge";
import { isClientRecord } from "../utils/clientRecord";
import { PageHeader, StatGrid, StatTile } from "./layout";
import { getAvailableVatRates } from "../utils/vat";
import { effectiveDocumentAmount } from "../utils/invoiceFinanceBridge";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { duplicateOffer, num } from "../utils/offerDraft";
import type { PriceLevel } from "../utils/priceLevels";
import {
  DEFAULT_INVOICE_STATUS_DEFS,
  DEFAULT_OFFER_STATUS_DEFS,
  defaultOfferStatus,
  firstOfferStatusOf,
  isWonOfferStatus,
  offerStatusBadgeStyle,
  offerStatusLabel,
  offerStatusOptions,
  offerWinStats,
  type OfferStatusDef,
} from "../utils/offerStatuses";
import { useListFilter } from "../hooks/useListFilter";
import { useOfferFacets } from "./priceOffers/useOfferFacets";
import { FacetedMultiSelect } from "./ui/FacetedMultiSelect";
import { PinnedFilterChips } from "./ui/PinnedFilterChips";
import { PRODUCT_NAME, getSystemTitle } from "../utils/brand";
import { ListViewMenu } from "./common/ListViewMenu";
import { offerCategoryColor, offerCategoryPath } from "../utils/offerCategories";
import {
  offerCategoryPathLabel,
} from "../utils/offerCategoryFilter";
import {
  LOCKED_OFFER_COLUMN, OFFER_COLUMN_LABELS, moveOfferColumn, resolveOfferColumns, toStoredOfferColumns,
  type OfferColumnKey, type ResolvedOfferColumn, type StoredOfferColumn,
} from "../utils/offerColumns";
import { DEFAULT_OFFER_SORT, normalizeOfferSort, sortOffers, type OfferSort, type OfferSortKey } from "../utils/offerSort";

import { ResizableTh } from "./ui/ResizableTh";
import { useQuickAddRequest } from "../utils/quickAdd";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";
interface PriceOffersViewProps {
  /**
   * The whole shared document list. Invoices and proformas live in the same
   * collection (orders and clients issue them), so this view filters down to
   * price offers for display and leaves every other row untouched on save.
   */
  invoicesOffers: InvoiceOffer[];
  setInvoicesOffers: React.Dispatch<React.SetStateAction<InvoiceOffer[]>>;
  /** The price-offer category tree (Settings → Offers & invoicing → Offer categories). */
  offerCategories?: OfferCategory[];
  /** The configurable price-offer statuses (Settings → Offer statuses). Defaults to the six built-ins. */
  offerStatuses?: OfferStatusDef[];
  /** The configured price levels, so a product is priced on the customer's level. */
  priceLevels?: PriceLevel[];
  setOfferStatuses?: React.Dispatch<React.SetStateAction<OfferStatusDef[]>>;
  /** The configurable statuses of proformas and invoices (edited here, used in Files and Orders). Defaults to the six built-ins. */
  invoiceStatuses?: OfferStatusDef[];
  setInvoiceStatuses?: React.Dispatch<React.SetStateAction<OfferStatusDef[]>>;
  leads: Lead[];
  setLeads: React.Dispatch<React.SetStateAction<Lead[]>>;
  warehouseItems: WarehouseItem[];
  companyBillingSettings?: CompanyBillingSettings | null;
  setCompanyBillingSettings?: (updater: (prev: CompanyBillingSettings | null) => CompanyBillingSettings | null) => void;
  aiCustomTemplates?: AiCustomTemplate[];
  setAiCustomTemplates?: React.Dispatch<React.SetStateAction<AiCustomTemplate[]>>;
  invoicingIntegrations?: ExternalInvoicingConfig | null;
  setInvoicingIntegrations?: (next: ExternalInvoicingConfig | null) => void;
  /** Integrations config, only to tell whether the OpenAI key behind the AI template generator is set. */
  integrationsConfig?: unknown;
  currentUser: UserProfile | null;
  systemLanguage?: string | null;
  systemCurrency?: string | null;
  /** Opens Settings → Invoicing, where the company identity lives. */
  onOpenSettings?: () => void;
  onAddTimelineEvent?: (leadId: string, event: TimelineEvent) => void;
  /** Role access for the price offers module. `edit: false` renders the view read-only. */
  access?: ModuleAccess;
  /** Whether the user may change the offer settings (connectors hold API keys). */
  canConfigure?: boolean;
  /**
   * Open on the offer settings screen (templates, connectors, statuses). Set by the
   * `#invoices/settings` link that Settings › Offers & invoicing offers.
   */
  openOnSettings?: boolean;
}

/** Offers always carry the CP series; invoices and proformas are issued elsewhere. */
const OFFER_PREFIX = "CP";

/**
 * Which editor is open, if any. While it is open the list is not rendered —
 * the editor is its own view. Opening another one replaces it, after asking
 * when the open one has unsaved changes. `key` remounts the editor so it
 * re-seeds even when the same entry is chosen twice.
 */
interface EditorSession {
  key: number;
  mode: InvoiceOfferMode;
  /** AI template the editor starts on, for the "custom" mode. */
  templateId?: string;
  /** The saved offer being edited; null for a new one. */
  offerId: string | null;
  /** A new offer pre-filled from this unsaved copy (Duplicate). */
  copyOf?: InvoiceOffer;
}

export const PriceOffersView: React.FC<PriceOffersViewProps> = ({
  invoicesOffers: allDocuments = [],
  setInvoicesOffers,
  offerStatuses = DEFAULT_OFFER_STATUS_DEFS as OfferStatusDef[],
  priceLevels = [],
  offerCategories = [],
  setOfferStatuses,
  invoiceStatuses = DEFAULT_INVOICE_STATUS_DEFS as OfferStatusDef[],
  setInvoiceStatuses,
  leads = [],
  setLeads,
  warehouseItems = [],
  companyBillingSettings,
  setCompanyBillingSettings,
  aiCustomTemplates = [],
  setAiCustomTemplates,
  invoicingIntegrations,
  setInvoicingIntegrations,
  integrationsConfig,
  currentUser,
  systemLanguage = "sk",
  systemCurrency = "EUR",
  onOpenSettings,
  onAddTimelineEvent,
  access = FULL_MODULE_ACCESS,
  canConfigure = false,
  openOnSettings = false
}) => {
  // Only price offers are listed, counted and numbered here.
  const invoicesOffers = useMemo(() => allDocuments.filter(d => d.type === "price_offer"), [allDocuments]);
  const lang = (systemLanguage === "sk" || systemLanguage === "hu" ? systemLanguage : "en") as Language;
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const availableVatRates = useMemo(
    () => getAvailableVatRates(companyBillingSettings),
    [companyBillingSettings]
  );
  // Role gates: a viewer can browse, filter and print, but never issue, change
  // or delete a document. Every mutating handler bails out on these as well,
  // so a hidden control cannot be resurrected through a stale reference.
  const canEdit = access.edit;
  const canDelete = access.delete;
  const [tableWrapRef, tableWrapEl] = useStickyTableHead();
  const [showSettings, setShowSettings] = useState(openOnSettings);
  const [reviewDraft, setReviewDraft] = useState<AiCustomTemplate | null>(null);
  const [resumeAiTab, setResumeAiTab] = useState(false);
  const currency = systemCurrency || "EUR";
  const money = (value: unknown, decimals = 2) =>
    formatMoney(num(value), currency, lang, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  const toast = (message: string, variant?: "error" | "warning") => {
    const fn = (window as any).showToast;
    if (typeof fn === "function") fn(message, variant);
  };

  // ---------------------------------------------------------------- list state
  const [searchQuery, setSearchQuery] = useState("");
  // The View menu: sort and column layout, kept per user in their preferences (like the filters).
  const [storedSort, setStoredSort] = useListFilter<OfferSort>("priceOffers.sort", DEFAULT_OFFER_SORT);
  const [storedColumns, setStoredColumns] = useListFilter<StoredOfferColumn[] | null>("priceOffers.columns", null);
  const sort = useMemo(() => normalizeOfferSort(storedSort), [storedSort]);
  const allColumns = useMemo(() => resolveOfferColumns(storedColumns), [storedColumns]);
  const columns = useMemo(() => allColumns.filter(c => c.visible), [allColumns]);
  const leadsById = useMemo(() => {
    const map = new Map<string, Lead>();
    for (const l of leads) map.set(l.id, l);
    return map;
  }, [leads]);

  // -------------------------------------------------------------- editor state
  const [editorSession, setEditorSession] = useState<EditorSession | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const sessionCounter = useRef(0);
  const [previewOffer, setPreviewOffer] = useState<InvoiceOffer | null>(null);
  const [isExternalLoading, setIsExternalLoading] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirmDialog();

  // ------------------------------------------------------------------- helpers
  const enabledProviders = useMemo(() => {
    const list: ExternalInvoiceProvider[] = [];
    if (invoicingIntegrations?.superfaktura?.enabled) list.push("superfaktura");
    if (invoicingIntegrations?.idoklad?.enabled) list.push("idoklad");
    return list;
  }, [invoicingIntegrations]);

  /**
   * Next free offer number for the year. Derived from the highest number
   * already issued rather than from the list length, which handed out
   * duplicates the moment a document was deleted.
   */
  const nextDocumentNumber = () =>
    nextDocumentNumberShared(invoicesOffers.map(io => io.documentNumber), OFFER_PREFIX, new Date().getFullYear(), 3);

  const editingOffer = useMemo(
    () => (editorSession?.offerId ? invoicesOffers.find(o => o.id === editorSession.offerId) ?? null : null),
    [editorSession, invoicesOffers]
  );

  // An offer deleted while it is open for editing takes its editor with it.
  useEffect(() => {
    if (editorSession?.offerId && !editingOffer) {
      setEditorSession(null);
      setEditorDirty(false);
    }
  }, [editorSession, editingOffer]);

  // The list and the editor are different views of the same scroll container.
  // Opening either one starts it at the top, so a row clicked far down the
  // table does not land the document mid-page.
  const editorKey = editorSession?.key ?? 0;
  useEffect(() => {
    document.querySelector("main.workspace")?.scrollTo(0, 0);
  }, [editorKey, showSettings]);

  // ------------------------------------------------------------ list selectors
  const facets = useOfferFacets({ offers: invoicesOffers, offerStatuses, offerCategories, searchQuery, t });
  const filteredOffers = facets.filteredOffers;

  const statusRank = useMemo(() => new Map(offerStatuses.map((s, i) => [s.key, i])), [offerStatuses]);
  const sortedOffers = useMemo(
    () =>
      sortOffers(filteredOffers, sort, o => ({
        number: o.documentNumber || "",
        client: o.clientName || "",
        amount: Number.isFinite(num(o.totalPrice)) && o.totalPrice != null ? num(o.totalPrice) : null,
        statusRank: statusRank.get(o.status) ?? offerStatuses.length,
        category: offerCategoryPathLabel(offerCategories, o.categoryId),
        validUntil: o.validUntil || null,
      })),
    [filteredOffers, sort, statusRank, offerStatuses.length, offerCategories]
  );
  const offersSlice = useProgressiveSlice(sortedOffers, {
    initial: 80,
    step: 80,
    resetKey: `${searchQuery}|${sort.key}|${sort.direction}|${facets.selection.mode.join(",")}|${facets.selection.status.join(",")}|${facets.selection.category.join(",")}`,
  });

  const metrics = useMemo(() => {
    const offers = invoicesOffers;
    const totalOffersVal = offers.reduce((sum, o) => sum + num(o.totalPrice), 0);
    // Won and lost are the status's group, not its key: the statuses are
    // configurable, and a legacy "invoiced" offer was won too.
    const approvedVal = offers.filter(o => isWonOfferStatus(o.status, offerStatuses)).reduce((sum, o) => sum + num(o.totalPrice), 0);
    // Win rate is only meaningful over offers that reached a verdict — counting
    // drafts as losses pinned it near zero however well the business was doing.
    const { decided, winRate } = offerWinStats(offers, offerStatuses);
    return {
      totalOffersVal,
      approvedVal,
      winRate,
      decidedCount: decided,
      totalCount: offers.length
    };
  }, [invoicesOffers, offerStatuses]);

  // ------------------------------------------------------------ labels & badges
  const statusLabel = (status: string) => offerStatusLabel(status, t, offerStatuses);
  // A key the list does not know (deleted elsewhere, imported) is shown raw in a neutral badge.
  const statusBadgeStyle = (status: string) => offerStatusBadgeStyle(status, offerStatuses);

  const modeLabel = (offer: InvoiceOffer) =>
    offer.mode === "default"
      ? t("Standard", "Štandard", "Alap")
      : offer.mode === "custom"
        ? t("AI template", "AI šablóna", "AI sablon")
        : offer.externalProvider === "idoklad"
          ? "iDoklad"
          : offer.externalProvider === "superfaktura"
            ? "SuperFaktúra"
            : t("External", "Externé", "Külső");


  /** The picker's options, plus this very offer's own status when it is legacy or no longer in the list. */
  const statusOptionsFor = (status: string) => offerStatusOptions(t, offerStatuses, status);

  // ------------------------------------------------------------ table cells
  const renderCell = (offer: InvoiceOffer, key: OfferColumnKey): React.ReactNode => {
    switch (key) {
      case "number":
        return (
          <td key={key} className="p-4 align-top font-mono font-bold text-slate-900 whitespace-nowrap">
            {offer.documentNumber}
            {offer.externalId && (
              <span className="block text-micro text-slate-400 font-sans font-medium">
                {offer.externalProvider === "idoklad" ? "iDoklad" : "SuperFaktúra"} #{offer.externalId}
              </span>
            )}
          </td>
        );
      case "title":
        return (
          <td key={key} className="p-4 align-top">
            <div className="font-bold text-slate-800">{offer.title}</div>
            <div className="flex items-center gap-1.5 mt-1">
              <span
                className={cn(
                  "px-2 py-0.5 rounded-full type-overline border",
                  offer.mode === "custom"
                    ? "bg-purple-50 text-purple-700 border-purple-200"
                    : offer.mode === "external"
                      ? "bg-blue-50 text-blue-700 border-blue-200"
                      : "bg-slate-50 text-slate-500 border-slate-200"
                )}
              >
                {modeLabel(offer)}
              </span>
            </div>
          </td>
        );
      case "client": {
        const matchedLead = offer.leadId ? leadsById.get(offer.leadId) : undefined;
        const isClient = matchedLead ? isClientRecord(matchedLead) : true;
        return (
          <td key={key} className="p-4 align-top">
            {offer.clientName ? (
              <EntityBadge
                entity={isClient ? "clients" : "leads"}
                label={offer.clientName}
                showIcon
                onClick={
                  matchedLead
                    ? () => {
                        window.location.hash = isClient
                          ? `client-${encodeURIComponent(matchedLead.name || offer.clientName)}`
                          : `lead-${matchedLead.id}`;
                      }
                    : undefined
                }
              />
            ) : (
              <span className="text-gray-400">—</span>
            )}
            {offer.location && <div className="text-caption text-gray-500 mt-1">{offer.location}</div>}
          </td>
        );
      }
      case "category": {
        const path = offerCategoryPath(offerCategories, offer.categoryId);
        const leaf = path[path.length - 1];
        const color = leaf ? offerCategoryColor(offerCategories, leaf.id) : null;
        return (
          <td key={key} className="p-4 align-top">
            {leaf ? (
              <span
                className="inline-flex items-center gap-1.5 max-w-full text-ui font-medium text-slate-700"
                title={path.length > 1 ? path.map(c => c.name).join(" / ") : undefined}
              >
                <ListIcon kind="offerCategories" itemKey={leaf.id} fallback={<span className="h-2 w-2 rounded-full shrink-0 bg-slate-300" style={color ? { backgroundColor: color } : undefined} />} />
                <span className="truncate">{leaf.name}</span>
              </span>
            ) : (
              <span className="text-slate-300">—</span>
            )}
          </td>
        );
      }
      case "issued":
        return <td key={key} className="p-4 align-top text-slate-600 whitespace-nowrap">{formatDateLocalized(offer.issuedAt, lang)}</td>;
      case "validUntil":
        return (
          <td key={key} className="p-4 align-top text-slate-600 whitespace-nowrap">
            {offer.validUntil ? formatDateLocalized(offer.validUntil, lang) : <span className="text-slate-300">—</span>}
          </td>
        );
      case "amount":
        return (
          <td key={key} className="p-4 align-top text-right font-bold text-slate-900 whitespace-nowrap">
            {money(offer.totalPrice)}
          </td>
        );
      case "status":
        return (
          <td key={key} className="p-4 align-top text-center">
            {canEdit ? (
              <CustomSelect
                size="sm"
                align="right"
                value={offer.status}
                onChange={next => handleChangeStatus(offer.id, next)}
                options={statusOptionsFor(offer.status)}
                unstyled
                optionTypeClass="type-overline"
                className="gap-1.5 px-2.5 py-1 rounded-full type-overline border cursor-pointer transition-all hover:brightness-95"
                style={statusBadgeStyle(offer.status)}
              />
            ) : (
              <span
                className="inline-flex items-center px-2.5 py-1 rounded-full type-overline border"
                style={statusBadgeStyle(offer.status)}
              >
                {statusLabel(offer.status)}
              </span>
            )}
          </td>
        );
    }
  };

  const sortOptions: { value: OfferSortKey; label: string }[] = [
    { value: "default", label: t("Newest first", "Najnovšie ako prvé", "Legújabb elöl") },
    { value: "number", label: t("Offer no.", "Číslo ponuky", "Ajánlatszám") },
    { value: "client", label: t("Client", "Klient", "Ügyfél") },
    { value: "amount", label: t("Amount", "Suma", "Összeg") },
    { value: "status", label: t("Status", "Stav", "Állapot") },
    { value: "category", label: t("Category", "Kategória", "Kategória") },
    { value: "validUntil", label: t("Valid until", "Platné do", "Érvényes eddig") },
  ];

  // ------------------------------------------------------------ editor opening
  /** A pristine editor goes away silently; one with changes asks first. */
  const confirmDiscard = async (): Promise<boolean> => {
    if (!editorSession || !editorDirty) return true;
    return confirm({
      title: t("Discard unsaved changes?", "Zahodiť neuložené zmeny?", "Elveti a nem mentett módosításokat?"),
      message: t(
        "This price offer has changes that were not saved.",
        "Táto cenová ponuka má neuložené zmeny.",
        "Ennek az árajánlatnak vannak nem mentett módosításai."
      ),
      confirmLabel: t("Discard", "Zahodiť", "Elvetés"),
      cancelLabel: t("Keep editing", "Pokračovať v úprave", "Szerkesztés folytatása"),
      danger: true
    });
  };

  const openEditor = async (next: Omit<EditorSession, "key">) => {
    if (!canEdit) return;
    if (!(await confirmDiscard())) return;
    setExternalError(null);
    setEditorDirty(false);
    setEditorSession({ ...next, key: ++sessionCounter.current });
  };

  const closeEditor = async () => {
    if (!(await confirmDiscard())) return;
    setEditorSession(null);
    setEditorDirty(false);
    setExternalError(null);
  };

  const openOfferSettings = async () => {
    if (!(await confirmDiscard())) return;
    setEditorSession(null);
    setEditorDirty(false);
    setExternalError(null);
    setShowSettings(true);
  };

  // Header "Add new" → Price offer. The template is the first choice, so it opens the
  // "New price offer" menu, leaving the editor or settings first (asking about unsaved work).
  const [newOfferMenuRequested, setNewOfferMenuRequested] = useState(false);
  useQuickAddRequest(["price_offer"], async () => {
    if (!canEdit || !(await confirmDiscard())) return;
    setEditorSession(null);
    setEditorDirty(false);
    setExternalError(null);
    setShowSettings(false);
    setNewOfferMenuRequested(true);
  });

  const handleChooseTemplate = (choice: NewOfferChoice) =>
    openEditor({ mode: choice.mode, templateId: choice.templateId, offerId: null });

  const handleEditOffer = (offer: InvoiceOffer) =>
    openEditor({ mode: offer.mode, templateId: offer.customTemplateId || undefined, offerId: offer.id });

  // ------------------------------------------------------------------- actions
  /**
   * Opens a copy of the offer in the editor as a new, unsaved offer. Nothing is
   * saved or sent to SuperFaktúra/iDoklad until the user issues it there, the
   * same as a brand-new offer.
   */
  const handleDuplicateOffer = (offer: InvoiceOffer) => {
    const copy = duplicateOffer(offer, {
      id: "io-" + Math.random().toString(36).slice(2, 11),
      documentNumber: nextDocumentNumber(),
      todayIso: todayLocal(),
      status: defaultOfferStatus(offerStatuses),
      createdBy: currentUser?.name
    });
    return openEditor({ mode: offer.mode, templateId: offer.customTemplateId || undefined, offerId: null, copyOf: copy });
  };

  /** Saves the document the editor built; for the accounting-service mode it is issued upstream first. */
  /** Returns the saved document, or null when nothing was saved. */
  const handleSaveOffer = async (doc: InvoiceOffer, externalProvider: ExternalInvoiceProvider): Promise<InvoiceOffer | null> => {
    if (!canEdit) return null;

    // Only issue upstream once. Re-saving an edit of an already-issued
    // document must not create a second copy in the accounting service.
    const alreadyIssuedExternally = Boolean(doc.externalId);
    if (doc.mode === "external" && !alreadyIssuedExternally) {
      if (!enabledProviders.length) {
        setExternalError(
          t(
            "No external accounting service is enabled. Configure SuperFaktúra or iDoklad in the offer settings.",
            "Nie je zapnutá žiadna externá účtovná služba. Nastavte SuperFaktúru alebo iDoklad v nastaveniach cenových ponúk.",
            "Nincs engedélyezve külső számlázó. Állítsa be a SuperFaktúrát vagy az iDokladot az árajánlat-beállításokban."
          )
        );
        return null;
      }
      const provider = enabledProviders.includes(externalProvider) ? externalProvider : enabledProviders[0];
      setIsExternalLoading(true);
      setExternalError(null);
      try {
        const endpoint = provider === "superfaktura" ? "/api/superfaktura.php" : "/api/idoklad.php";
        const res = await fetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "create_estimate",
              doc
            })
          },
          60000
        );
        const raw = await res.text();
        let data: { success?: boolean; message?: string; externalId?: string; documentNumber?: string; externalPdfUrl?: string } | null = null;
        try {
          data = JSON.parse(raw);
        } catch {
          throw new Error(
            t("The service returned an unreadable response.", "Služba vrátila nečitateľnú odpoveď.", "A szolgáltatás olvashatatlan választ adott.") +
              ` (HTTP ${res.status})`
          );
        }
        if (!res.ok || !data?.success) {
          setExternalError(data?.message || `HTTP ${res.status}`);
          setIsExternalLoading(false);
          return null;
        }
        doc.externalProvider = provider;
        doc.externalId = data.externalId ?? null;
        doc.externalPdfUrl = data.externalPdfUrl ?? null;
        if (data.documentNumber) doc.documentNumber = String(data.documentNumber);
        // Sent to the client: the first status of the open group, whatever it is called here.
        doc.status = firstOfferStatusOf("open", offerStatuses) ?? doc.status;
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        setExternalError(
          isAbort
            ? t("The external service did not respond in time.", "Externá služba neodpovedala včas.", "A külső szolgáltatás nem válaszolt időben.")
            : t("External API call failed: ", "Volanie externého API zlyhalo: ", "A külső API hívása sikertelen: ") + (err instanceof Error ? err.message : String(err))
        );
        setIsExternalLoading(false);
        return null;
      }
      setIsExternalLoading(false);
    }

    const isEdit = Boolean(editorSession?.offerId);
    setInvoicesOffers(prev =>
      isEdit ? prev.map(o => (o.id === doc.id ? doc : o)) : [doc, ...prev]
    );

    // A brand-new document is announced on the lead's timeline. Edits are not —
    // re-saving a draft should not spam the timeline with duplicates.
    if (!isEdit) {
      const offerAmount = effectiveDocumentAmount(doc, Boolean(companyBillingSettings?.financeNetMode));
      const timelineEvent: TimelineEvent = {
        id: "ev-" + Math.random().toString(36).slice(2, 11),
        type: "offer",
        timestamp: nowLocalStamp(),
        title: `${doc.title} (${doc.documentNumber})`,
        content: t(
          `Price offer issued for ${money(offerAmount)}. Subject: ${doc.subject || "—"}`,
          `Vystavená cenová ponuka v hodnote ${money(offerAmount)}. Predmet: ${doc.subject || "—"}`,
          `Kiállított árajánlat ${money(offerAmount)} értékben. Tárgy: ${doc.subject || "—"}`
        ),
        amount: offerAmount,
        author: currentUser?.name || getSystemTitle()
      };

      if (onAddTimelineEvent) {
        onAddTimelineEvent(doc.leadId, timelineEvent);
      } else {
        setLeads(prev =>
          prev.map(l =>
            l.id === doc.leadId ? { ...l, timeline: [timelineEvent, ...(l.timeline || [])] } : l
          )
        );
      }
    }

    toast(
      isEdit
        ? t("Price offer updated.", "Cenová ponuka bola aktualizovaná.", "Az árajánlat frissítve.")
        : t(`Price offer issued and logged in ${PRODUCT_NAME}.`, `Cenová ponuka bola vystavená a zaevidovaná v ${PRODUCT_NAME}.`, "Az árajánlat kiállítva és rögzítve.")
    );
    setEditorSession(null);
    setEditorDirty(false);
    return doc;
  };

  const handleChangeStatus = (offerId: string, status: string) => {
    if (!canEdit) return;
    setInvoicesOffers(prev =>
      prev.map(o => (o.id === offerId ? { ...o, status, statusChangedAt: todayLocal() } : o))
    );
  };

  // The hold on the button is the confirmation. Undo restores the offer at its
  // place in the full shared list, so the list passed in is the unfiltered one.
  const handleDelete = (offer: InvoiceOffer) => {
    if (!canDelete) return;
    deleteRecordsWithUndo({
      collection: "invoicesOffers",
      allRecords: allDocuments,
      targets: [offer],
      setRecords: setInvoicesOffers,
      lang,
      entity: "invoice",
      titleOf: (o) => o.documentNumber || o.title,
    });
  };

  const billingConfigured = Boolean(companyBillingSettings?.companyName);

  const saveReview = (tpl: AiCustomTemplate) => {
    if (!setAiCustomTemplates) return;
    const name = tpl.name.trim();
    if (!name) return;
    const clash = aiCustomTemplates.some(item => item.id !== tpl.id && item.name.trim().toLowerCase() === name.toLowerCase());
    setAiCustomTemplates(prev => (prev.some(item => item.id === tpl.id) ? prev.map(item => (item.id === tpl.id ? tpl : item)) : [tpl, ...prev]));
    if (clash) {
      toast(
        t(
          "Another template already has this name — they will be hard to tell apart.",
          "Iná šablóna už má tento názov — budú sa ťažko rozlišovať.",
          "Egy másik sablon már ezt a nevet viseli — nehéz lesz megkülönböztetni őket."
        ),
        "warning"
      );
    }
    setReviewDraft(null);
  };

  if (reviewDraft) {
    return (
      <div className="space-y-6 pb-16 font-sans animate-fade-in">
        <TemplateReview
          template={reviewDraft}
          otherNames={aiCustomTemplates.filter(item => item.id !== reviewDraft.id).map(item => item.name)}
          lang={lang}
          onSave={saveReview}
          onCancel={() => setReviewDraft(null)}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  if (showSettings) {
    return (
      <div className="space-y-6 pb-16 font-sans animate-fade-in">
        <PageHeader
          icon={<SectionIcon id="invoices" />}
          title={t("Price Offers", "Cenové ponuky", "Árajánlatok")}
          subtitle={t(
            "Defaults, connectors and templates for your price offers.",
            "Predvolené hodnoty, prepojenia a šablóny pre vaše cenové ponuky.",
            "Az árajánlatok alapértékei, kapcsolatai és sablonjai."
          )}
        />
        <OfferSettings
          companyBillingSettings={companyBillingSettings}
          setCompanyBillingSettings={setCompanyBillingSettings}
          invoicingIntegrations={invoicingIntegrations}
          setInvoicingIntegrations={setInvoicingIntegrations}
          aiCustomTemplates={aiCustomTemplates}
          setAiCustomTemplates={setAiCustomTemplates}
          offerStatuses={offerStatuses}
          setOfferStatuses={canConfigure ? setOfferStatuses : undefined}
          invoiceStatuses={invoiceStatuses}
          setInvoiceStatuses={canConfigure ? setInvoiceStatuses : undefined}
          documents={allDocuments}
          setDocuments={setInvoicesOffers}
          lang={lang}
          canEdit={canConfigure}
          onBack={() => { setResumeAiTab(false); setShowSettings(false); }}
          onReview={template => { setResumeAiTab(true); setReviewDraft(template); }}
          initialTab={resumeAiTab ? "ai" : "defaults"}
          onOpenCompanySettings={onOpenSettings}
          integrationsConfig={integrationsConfig}
        />
      </div>
    );
  }

  // The editor replaces the list. Same treatment as offer settings: a view of
  // its own, never a block sitting above the table.
  if (canEdit && editorSession && (!editorSession.offerId || editingOffer)) {
    return (
      <div className="space-y-6 pb-16 font-sans animate-fade-in">
        {confirmDialog}
        <OfferEditor
          key={editorSession.key}
          lang={lang}
          systemLanguage={systemLanguage}
          mode={editorSession.mode}
          initialTemplateId={editorSession.templateId}
          existing={editingOffer}
          copyOf={editorSession.copyOf ?? null}
          leads={leads}
          setLeads={setLeads}
          warehouseItems={warehouseItems}
          companyBillingSettings={companyBillingSettings}
          aiCustomTemplates={aiCustomTemplates}
          enabledProviders={enabledProviders}
          invoicingIntegrations={invoicingIntegrations}
          availableVatRates={availableVatRates}
          priceLevels={priceLevels}
          offerCategories={offerCategories}
          currency={currency}
          currentUser={currentUser}
          canEdit={canEdit}
          canConfigure={canConfigure}
          defaultStatus={defaultOfferStatus(offerStatuses)}
          onOpenOfferSettings={openOfferSettings}
          nextDocumentNumber={nextDocumentNumber}
          saving={isExternalLoading}
          saveError={externalError}
          onIssue={async (doc, provider) => { await handleSaveOffer(doc, provider); }}
          onCancel={closeEditor}
          onDirtyChange={setEditorDirty}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  return (
    <div className="space-y-6 pb-16 font-sans animate-fade-in">
      {confirmDialog}

      {/* 1. SECTION HEADER & COMMAND BAR */}
      <PageHeader
        icon={<SectionIcon id="invoices" />}
        title={t("Price Offers", "Cenové ponuky", "Árajánlatok")}
        subtitle={t(
              "Issue price offers linked to leads and warehouse stock. Invoices live in the Documents registry.",
              "Vystavujte cenové ponuky prepojené s leadmi a skladom. Faktúry nájdete v Registri dokumentov.",
              "Állítson ki árajánlatokat az ügyfelekhez és a raktárhoz kapcsolva. A számlák a Dokumentumtárban találhatók."
            )}
        actions={<>
          <div className="flex flex-row flex-wrap items-center gap-2">
            <button
              onClick={() => setShowSettings(true)}
              className="flex shrink-0 whitespace-nowrap items-center gap-2 px-3.5 py-2 bg-white border border-gray-200 hover:border-entity-border text-gray-700 text-ui font-semibold rounded-md shadow-2xs transition-all cursor-pointer"
            >
              <Settings className="h-4 w-4 text-entity-text" />
              <span>{t("Offer settings", "Nastavenia ponúk", "Ajánlat-beállítások")}</span>
            </button>
            {canEdit && (
              <NewOfferMenu
                lang={lang}
                aiTemplates={aiCustomTemplates}
                hasExternalProvider={enabledProviders.length > 0}
                canConfigure={canConfigure}
                onOpenSettings={openOfferSettings}
                onChoose={handleChooseTemplate}
                openRequested={newOfferMenuRequested}
                onOpenRequestHandled={() => setNewOfferMenuRequested(false)}
              />
            )}
          </div>
        </>}
      />

      {/* READ-ONLY NOTICE — the role can browse and print, but not issue or change offers */}
      {!canEdit && (
        <div className="flex items-center gap-2.5 p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-ui text-amber-900">
          <Lock className="h-4 w-4 shrink-0 text-amber-600" />
          <span className="font-semibold">{t("Read-only access", "Iba na čítanie", "Csak olvasható")}</span>
          <span className="text-amber-800/80">
            {t(
              "Your role can view and print price offers, but not create or change them.",
              "Vaša rola môže cenové ponuky prezerať a tlačiť, ale nie vytvárať ani meniť.",
              "Az Ön szerepköre megtekintheti és kinyomtathatja az árajánlatokat, de nem hozhat létre és nem módosíthat."
            )}
          </span>
        </div>
      )}

      {/* 2. SETUP NOTICE — an offer issued before Settings are filled in carries no company identity */}
      {!billingConfigured && (
        <div className="flex flex-col ws-sm:flex-row ws-sm:items-center justify-between gap-3 p-4 bg-amber-50 border border-amber-200 rounded-lg">
          <div className="flex items-start gap-2.5 text-ui text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
            <span className="font-semibold">
              {t(
                "Your company identity is not configured yet — offers will be issued without company details, IČO/DIČ and bank account.",
                "Firemné údaje zatiaľ nie sú nastavené — ponuky sa vystavia bez firemných údajov, IČO/DIČ a bankového spojenia.",
                "A cég adatai még nincsenek beállítva — az árajánlatok cégadatok nélkül készülnek."
              )}
            </span>
          </div>
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="shrink-0 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-ui font-semibold shadow-xs transition-all cursor-pointer"
            >
              {t("Open settings", "Otvoriť nastavenia", "Beállítások megnyitása")}
            </button>
          )}
        </div>
      )}

      {/* 3. KPI OVERVIEW */}
      <StatGrid count={4}>
        {[
          {
            icon: <Layers className="h-6 w-6" />,
            tone: "bg-blue-50 text-blue-600",
            label: t("Offered volume", "Objem ponúk", "Ajánlatok összege"),
            value: money(metrics.totalOffersVal, 0)
          },
          {
            icon: <TrendingUp className="h-6 w-6" />,
            tone: "bg-emerald-50 text-emerald-600",
            label: t("Approved volume", "Objem schválených ponúk", "Jóváhagyott ajánlatok összege"),
            value: money(metrics.approvedVal, 0)
          },
          {
            icon: <Award className="h-6 w-6" />,
            tone: "bg-amber-50 text-amber-600",
            label: t("Win rate", "Úspešnosť ponúk", "Nyerési arány"),
            value: metrics.decidedCount > 0 ? `${metrics.winRate} %` : "—",
            hint:
              metrics.decidedCount > 0
                ? t(`of ${metrics.decidedCount} decided offers`, `z ${metrics.decidedCount} uzavretých ponúk`, `${metrics.decidedCount} lezárt ajánlatból`)
                : t("no decided offers yet", "zatiaľ žiadne uzavreté ponuky", "még nincs lezárt ajánlat")
          },
          {
            icon: <SectionIcon id="invoices" className="h-6 w-6" />,
            tone: "bg-entity-subtle text-entity-text",
            label: t("Offers total", "Celkom ponúk", "Összes árajánlat"),
            value: String(metrics.totalCount)
          }
        ].map(card => (
          <StatTile key={card.label} icon={card.icon} tone={card.tone} label={card.label} value={card.value} delta={card.hint} />
        ))}
      </StatGrid>

      {/* 4. SEARCH & FILTERS */}
      <div className="bg-white p-3 ws-sm:p-4 rounded-lg border border-gray-200 shadow-xs flex flex-col ws-xl:flex-row gap-2.5 ws-sm:gap-3 ws-xl:items-center ws-xl:justify-between">
        <div className="relative w-full ws-xl:w-80">
          <Search className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            type="text"
            placeholder={t("Search offer, client or number…", "Hľadať ponuku, klienta alebo číslo…", "Ajánlat, ügyfél vagy szám keresése…")}
            value={searchQuery} {...NO_AUTOCORRECT}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-white border border-gray-300 rounded-md text-ui text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity-solid transition-all"
          />
        </div>

        <div className="flex flex-col ws-sm:flex-row ws-sm:items-center gap-2 w-full ws-xl:w-auto">
         <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-2 flex-1 ws-xl:flex-none">
          {(["mode", "status", "category"] as const).map(id => (
            <FacetedMultiSelect
              key={id}
              className="h-10 w-full"
              options={facets.options[id]}
              selected={facets.selection[id]}
              onChange={next => facets.setSelection(id, next)}
              allLabel={facets.allLabels[id]}
              pinned={id === "status" ? facets.pinnedStatuses : undefined}
              onTogglePin={id === "status" ? facets.togglePinnedStatus : undefined}
            />
          ))}
         </div>
          <ListViewMenu<OfferSortKey, ResolvedOfferColumn>
            t={t}
            sort={sort}
            sortOptions={sortOptions}
            onSortChange={setStoredSort}
            directionlessKeys={["default"]}
            widthsListKey="offers"
            columns={allColumns}
            onColumnsChange={next => setStoredColumns(toStoredOfferColumns(next))}
            columnLabel={col => t(...OFFER_COLUMN_LABELS[col.key])}
            lockedColumnKey={LOCKED_OFFER_COLUMN}
            lockedTitle={t("The offer number always leads the row.", "Číslo ponuky je vždy prvé v riadku.", "Az ajánlatszám mindig a sor élén áll.")}
            moveColumn={moveOfferColumn}
            canEditColumns
            columnsScope={t("Your personal layout. It does not change the table for anyone else.", "Vaše osobné rozloženie. Ostatným sa tabuľka nezmení.", "Az Ön személyes elrendezése. Másoknak nem változik a táblázat.")}
            onReset={() => {
              setStoredSort(DEFAULT_OFFER_SORT);
              setStoredColumns(null);
            }}
          />
        </div>
      </div>

      {/* Pinned statuses (star in the status dropdown) as one-click chips. */}
      <PinnedFilterChips
        options={facets.options.status}
        pinned={facets.pinnedStatuses}
        selected={facets.selection.status}
        onChange={next => facets.setSelection("status", next)}
      />

      {/* 5. DOCUMENTS TABLE */}
      <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-clip">
        <div ref={tableWrapRef} className="table-page-wrap">
          <table className="w-full text-left text-ui border-collapse min-w-195">
            <thead className="table-page-sticky-head">
              <tr className="bg-gray-50 text-gray-500 type-overline border-b border-gray-200">
                {columns.map(col => (
                  <ResizableTh key={col.key} listKey="offers"
                    colKey={col.key}
                    className={cn(
                      "sticky z-10 bg-gray-50 p-4",
                      col.key === "amount" && "text-right",
                      col.key === "status" && "text-center"
                    )}
                  >
                    {t(...OFFER_COLUMN_LABELS[col.key])}
                  </ResizableTh>
                ))}
                <th className="sticky right-0 z-30 bg-gray-50 p-4 text-right border-l border-gray-200">{t("Actions", "Akcie", "Műveletek")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {sortedOffers.length > 0 ? (
                <>
                {offersSlice.visibleItems.map(offer => (
                  <tr
                    key={offer.id}
                    onClick={e => {
                      // Controls inside the row (status picker, action buttons) keep their own behaviour.
                      if ((e.target as HTMLElement).closest("button, a, input, select, [role=listbox], [role=option]")) return;
                      if (canEdit) handleEditOffer(offer);
                      else setPreviewOffer(offer);
                    }}
                    className="perf-cv-row group hover:bg-entity-subtle/40 transition-colors cursor-pointer"
                  >
                    {columns.map(col => renderCell(offer, col.key))}
                    <td className="p-4 align-top text-right sticky right-0 z-10 bg-white shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.04)] border-l border-gray-200 transition-colors group-hover:bg-[linear-gradient(color-mix(in_oklab,var(--color-entity-subtle)_40%,transparent),color-mix(in_oklab,var(--color-entity-subtle)_40%,transparent))]">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setPreviewOffer(offer)}
                          title={t("Preview & print", "Náhľad a tlač", "Előnézet és nyomtatás")}
                          className="p-2 text-gray-500 hover:text-entity-text hover:bg-entity-subtle rounded-md transition-all cursor-pointer"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canEdit && (
                          <button
                            onClick={() => handleDuplicateOffer(offer)}
                            title={t("Duplicate", "Duplikovať", "Másolás")}
                            className="p-2 text-gray-500 hover:text-entity-text hover:bg-entity-subtle rounded-md transition-all cursor-pointer"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            onClick={() => handleEditOffer(offer)}
                            title={t("Edit", "Upraviť", "Szerkesztés")}
                            className="p-2 text-gray-500 hover:text-entity-text hover:bg-entity-subtle rounded-md transition-all cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {canDelete && (
                          <HoldToConfirmButton
                              tone="danger"
                              lang={lang}
                              what={offer.documentNumber}
                              onConfirm={() => handleDelete(offer)}
                              title={t("Delete", "Odstrániť", "Törlés")}
                              className="p-2 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-all"
                          >
                            <Trash2 className="h-4 w-4" />
                          </HoldToConfirmButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {offersSlice.hasMore && (
                  <tr ref={offersSlice.sentinelRef}>
                    <td colSpan={columns.length + 1} className="py-3 text-center">
                      <button
                        type="button"
                        onClick={offersSlice.showMore}
                        className="px-3.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-semibold text-gray-700 cursor-pointer transition-colors"
                      >
                        {t(
                          `Show more (${offersSlice.totalCount - offersSlice.visibleCount})`,
                          `Zobraziť ďalšie (${offersSlice.totalCount - offersSlice.visibleCount})`,
                          `Több mutatása (${offersSlice.totalCount - offersSlice.visibleCount})`,
                        )}
                      </button>
                    </td>
                  </tr>
                )}
                </>
              ) : (
                <tr>
                  <td colSpan={columns.length + 1} className="p-12 text-center">
                    <div className="max-w-sm mx-auto space-y-2.5">
                      <div className="h-12 w-12 mx-auto rounded-lg bg-entity-subtle text-entity-text border border-entity-border flex items-center justify-center">
                        <SectionIcon id="invoices" className="h-6 w-6" />
                      </div>
                      <div className="font-bold text-slate-700 text-body">
                        {invoicesOffers.length === 0
                          ? t("No price offers yet", "Zatiaľ žiadne cenové ponuky", "Még nincs árajánlat")
                          : t("Nothing matches these filters", "Filtrom nezodpovedá žiadna ponuka", "Nincs találat a szűrőkre")}
                      </div>
                      <p className="text-ui text-slate-500 leading-relaxed">
                        {invoicesOffers.length === 0
                          ? canEdit
                            ? t(
                                'Create your first price offer with "New price offer".',
                                'Vytvorte prvú cenovú ponuku tlačidlom „Nová cenová ponuka“.',
                                'Hozza létre az első árajánlatot az „Új árajánlat” gombbal.'
                              )
                            : t(
                                "Price offers issued by your team will show up here.",
                                "Cenové ponuky vystavené vaším tímom sa zobrazia tu.",
                                "A csapata által kiállított árajánlatok itt jelennek meg."
                              )
                          : t("Try clearing the search or filters.", "Skúste zrušiť vyhľadávanie alebo filtre.", "Törölje a keresést vagy a szűrőket.")}
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <StickyHScrollbar target={tableWrapEl} />
      </div>


      {/* ===================== PREVIEW MODAL ===================== */}
      {previewOffer && (
        <DocumentPreviewModal
          document={previewOffer}
          companySettings={companyBillingSettings}
          aiCustomTemplates={aiCustomTemplates}
          currency={currency}
          lang={lang}
          onClose={() => setPreviewOffer(null)}
        />
      )}
    </div>
  );
};
