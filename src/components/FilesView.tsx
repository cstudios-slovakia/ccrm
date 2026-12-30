import React, { useState, useMemo } from "react";
import { SectionIcon } from "./icons/SectionIcon";
import { StickyHScrollbar } from "./ui/StickyHScrollbar";
import { useStickyTableHead } from "../hooks/useStickyTableHead";
import { useProgressiveSlice } from "../hooks/useProgressiveSlice";
import { 
  FolderOpen, FileText, Search, Clock, Euro, 
  ArrowRight, Download, Handshake, Receipt, Plus, X, UploadCloud, File, Trash, Loader2, Eye, Lock, Briefcase, Paperclip
} from "lucide-react";
import type { AiCustomTemplate, CompanyBillingSettings, InvoiceOffer, InvoiceOfferStatus, Lead, Project, ProjectType, TimelineEvent } from "../types";
import { CustomSelect } from "./ui/CustomSelect";
import { getTranslation } from "../utils/translations";
import type { Language } from "../utils/translations";
import type { ModuleAccess } from "../utils/permissions";
import { FULL_MODULE_ACCESS } from "../utils/permissions";
import { formatBytes } from "../utils/formatBytes";
import { formatMoney } from "../utils/currency";
import { DEFAULT_INVOICE_STATUS_DEFS, offerStatusOptions, type OfferStatusDef } from "../utils/offerStatuses";
import { nowLocalStamp, formatTimestampLocalized } from "../utils/localTime";
import {
  asUploadedFiles,
  collectProjectRegistryFiles,
  collectProjectTimelineFiles,
  removeProjectTimelineFile,
  removeProjectUploadedFile,
  restoreProjectTimelineEvent,
  restoreProjectUploadedFile,
  uploadDiskName,
  type RegistryFileType,
} from "../utils/projectDocuments";
import { attachmentTraceSuffix, buildAttachmentDeletedTrace, collectLeadOfferFiles, detachTimelineFileWithTrace } from "../utils/timelineFiles";
import { PageHeader } from "./layout";
import { EntityBadge } from "./tremor";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { DocumentPreviewModal } from "./DocumentPreviewModal";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { todayLocal } from "../utils/localTime";
import { runUndoable } from "../utils/undoable";
import { singleMessage, undoLabel } from "../utils/undoMessages";
import { useListFilter } from "../hooks/useListFilter";
import { PRODUCT_NAME } from "../utils/brand";

import { ResizableTh } from "./ui/ResizableTh";
import { useQuickAddRequest } from "../utils/quickAdd";
import { NO_AUTOCORRECT } from "../utils/noAutocorrect";
import { foldQuery, foldSearch } from "../utils/searchText";
import { DevSpecsView } from "./devSpecs/DevSpecsView";
interface QueuedFile {
  id: string;
  file: File;
  category: "offer" | "contract" | "invoice";
  clientId: string;
  description: string;
  amount: string;
}

interface FilesViewProps {
  leads: Lead[];
  setLeads: (updater: Lead[] | ((prev: Lead[]) => Lead[])) => void;
  projects?: Project[];
  setProjects?: (updater: Project[] | ((prev: Project[]) => Project[])) => void;
  projectTypes?: ProjectType[];
  systemLanguage: Language;
  currencyCode?: string | null;
  /** Role access for the files module. `edit: false` renders the cabinet read-only. */
  access?: ModuleAccess;
  /**
   * Issued invoices and proformas are listed here next to the uploaded files.
   * They are created from Orders and Clients; this view previews, prints,
   * re-statuses and deletes them. Price offers are not listed — they belong to
   * the Price Offers module.
   */
  invoicesOffers?: InvoiceOffer[];
  setInvoicesOffers?: React.Dispatch<React.SetStateAction<InvoiceOffer[]>>;
  /** The configurable statuses of proformas and invoices (Price offers → Settings → Invoice statuses). */
  invoiceStatuses?: OfferStatusDef[];
  companyBillingSettings?: CompanyBillingSettings | null;
  aiCustomTemplates?: AiCustomTemplate[];
  /** Access to the Developer Specifications sub-tab (hidden when view is false). */
  devSpecsAccess?: ModuleAccess;
  /** Optional active sub-tab path from route (#files/specs or #files/specs/:id). */
  initialSubRoute?: string;
}

type RegistryRow = {
  id: string;
  fileName: string;
  fileSize: string;
  fileType: RegistryFileType;
  filePath: string;
  clientName: string;
  projectId: string | null;
  projectName: string;
  uploadedAt: string;
  offerValue: number;
  summary: string;
  source: "lead" | "project" | "document";
  /** The timeline event a lead file belongs to. The row is one file, not the event. */
  eventId?: string;
  /** That event's own type ("attachment", "appointment", "order", ...), which names an attachment row. */
  eventType?: string;
  /** Set for `source: "document"` rows — the invoice or proforma itself. */
  document?: InvoiceOffer;
  slotId?: string;
  slotCustom?: boolean;
  /** A project timeline file: the entry it sits on (its `slotId` is the attribute id). */
  timelineEventId?: string;
};

export const FilesView: React.FC<FilesViewProps> = ({
  leads,
  setLeads,
  projects = [],
  setProjects,
  projectTypes = [],
  systemLanguage,
  currencyCode,
  access = FULL_MODULE_ACCESS,
  invoicesOffers = [],
  setInvoicesOffers,
  invoiceStatuses = DEFAULT_INVOICE_STATUS_DEFS as OfferStatusDef[],
  companyBillingSettings,
  aiCustomTemplates = [],
  devSpecsAccess,
  initialSubRoute = "",
}) => {
  const t = (en: string, sk: string, hu: string) => systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
  const canEdit = access.edit;
  const canDelete = access.delete;
  const canViewSpecs = Boolean(devSpecsAccess?.view);
  const subParts = initialSubRoute.split("/").filter(Boolean);
  const routeWantsSpecs = subParts[0] === "specs";
  const routeSpecId = routeWantsSpecs && subParts[1] ? subParts[1] : null;
  const [filesTab, setFilesTab] = useState<"files" | "specs">(() => (routeWantsSpecs && canViewSpecs ? "specs" : "files"));
  React.useEffect(() => {
    if (routeWantsSpecs && canViewSpecs) setFilesTab("specs");
    else if (!routeWantsSpecs) setFilesTab("files");
  }, [routeWantsSpecs, canViewSpecs]);
  const switchFilesTab = (next: "files" | "specs") => {
    setFilesTab(next);
    if (typeof window !== "undefined") {
      window.location.hash = next === "specs" ? "#files/specs" : "#files";
    }
  };
  const money = (value: number, opts?: Intl.NumberFormatOptions) => formatMoney(value, currencyCode, systemLanguage, opts);
  const [tableWrapRef, tableWrapEl] = useStickyTableHead();
  const [searchQuery, setSearchQuery] = useState("");
  const [previewDocumentId, setPreviewDocumentId] = useState<string | null>(null);

  // The view takes no user prop, but every document it files lands on a lead
  // timeline and has to name the person who uploaded it.
  const currentUser = useMemo(() => {
    try {
      const stored = sessionStorage.getItem("crm_current_user_rbac");
      return stored ? JSON.parse(stored) : null;
    } catch (e) {
      return null;
    }
  }, []);
  const [selectedTypeFilter, setSelectedTypeFilter] = useListFilter<"all" | RegistryFileType>("files.type", "all");
  const [selectedClientFilter, setSelectedClientFilter] = useListFilter("files.client", "all");

  const [isUploadDrawerOpen, setIsUploadDrawerOpen] = useState(false);
  // Header "Add new" → Document.
  useQuickAddRequest(["document"], () => { if (canEdit) setIsUploadDrawerOpen(true); });
  const [isClosingUpload, setIsClosingUpload] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<QueuedFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Suggestions search tag state
  const [searchInputs, setSearchInputs] = useState<Record<string, string>>({});
  const [focusedQueueInputId, setFocusedQueueInputId] = useState<string | null>(null);

  const handleSearchInputChange = (queueFileId: string, value: string) => {
    setSearchInputs(prev => ({ ...prev, [queueFileId]: value }));
  };

  const handleSearchInputFocus = (queueFileId: string) => {
    setFocusedQueueInputId(queueFileId);
  };

  const handleSearchInputBlur = () => {
    setTimeout(() => {
      setFocusedQueueInputId(null);
    }, 250);
  };

  const selectSuggestion = (queueFileId: string, lead: Lead) => {
    handleQueueChange(queueFileId, "clientId", lead.id);
    setSearchInputs(prev => ({ ...prev, [queueFileId]: "" }));
    setFocusedQueueInputId(null);
  };

  const getSuggestions = (queueFileId: string) => {
    const query = foldQuery(searchInputs[queueFileId]);
    const validLeads = leads.filter(l => l.id !== "unassigned-docs" && !l.archived);

    if (!query) {
      return [...validLeads]
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 5);
    }
    return [...validLeads]
      .filter(lead => foldSearch(lead.name).includes(query))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  const closeUploadDrawer = () => {
    setIsClosingUpload(true);
    setTimeout(() => {
      setIsUploadDrawerOpen(false);
      setIsClosingUpload(false);
      setUploadQueue([]);
      setSearchInputs({});
      setFocusedQueueInputId(null);
    }, 350);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToQueue(Array.from(e.dataTransfer.files));
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      addFilesToQueue(Array.from(e.target.files));
    }
  };

  const addFilesToQueue = (files: File[]) => {
    if (!canEdit) return;
    const newQueuedFiles: QueuedFile[] = files.map(file => {
      const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
      return {
        id: `q-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        file,
        category: "offer",
        clientId: "", // Default to empty (unattached)
        description: `Uploaded document: ${nameWithoutExt}`,
        amount: ""
      };
    });

    setUploadQueue(prev => [...prev, ...newQueuedFiles]);
  };

  const handleRemoveFromQueue = (id: string) => {
    setUploadQueue(prev => prev.filter(item => item.id !== id));
    setSearchInputs(prev => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  const handleQueueChange = (id: string, field: keyof QueuedFile, value: any) => {
    setUploadQueue(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  // formatBytes is imported from ../utils/formatBytes

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (uploadQueue.length === 0 || isUploading) return;

    setIsUploading(true);

    try {
      const uploadResults: Array<{
        queuedFile: QueuedFile;
        eventId: string;
        fileName: string;
        extractedText: string;
      }> = [];

      // A file that fails stops the batch, but the ones already on the server
      // are still recorded below. They used to be recorded only when every file
      // succeeded: a failure left them on disk with no timeline entry, and a
      // retry uploaded them a second time.
      let failure: Error | null = null;
      for (const item of uploadQueue) {
        try {
          const eventId = `ev-doc-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
          const formData = new FormData();
          formData.append("file", item.file);
          formData.append("eventId", eventId);

          const res = await fetch("/upload.php", {
            method: "POST",
            body: formData
          });

          if (!res.ok) {
            const errData = await res.json();
            throw new Error(errData.error || `Failed to upload: ${item.file.name}`);
          }

          const data = await res.json();
          if (data.success) {
            uploadResults.push({
              queuedFile: item,
              eventId,
              fileName: data.fileName || item.file.name,
              extractedText: data.extractedText || ""
            });
          } else {
            throw new Error(data.error || `Failed to save: ${item.file.name}`);
          }
        } catch (err: any) {
          failure = err instanceof Error ? err : new Error(String(err));
          break;
        }
      }

      if (uploadResults.length > 0) setLeads((prevLeads: Lead[]) => {
        const hasUnassigned = prevLeads.some(l => l.id === "unassigned-docs");
        let baseLeads = prevLeads;
        if (!hasUnassigned) {
          const unassignedName = systemLanguage === "sk" 
            ? "Nepriradené dokumenty" 
            : systemLanguage === "hu"
              ? "Nem társított dokumentumok"
              : "Unassigned Documents";
              
          baseLeads = [...prevLeads, {
            id: "unassigned-docs",
            name: unassignedName,
            city: "",
            clientType: "person",
            status: "unassigned-docs",
            source: "system",
            owner: "System",
            value: 0,
            createdAt: new Date().toISOString().split("T")[0],
            timeline: []
          }];
        }

        return baseLeads.map(lead => {
          const leadUploads = uploadResults.filter(r => {
            const targetId = r.queuedFile.clientId || "unassigned-docs";
            return targetId === lead.id;
          });
          
          if (leadUploads.length === 0) return lead;

          const newEvents = leadUploads.map(r => {
            const { queuedFile, eventId, fileName, extractedText } = r;
            const category = queuedFile.category;
            const valNum = parseFloat(queuedFile.amount);

            let eventTitle = "Official Price Offer Sent";
            if (category === "contract") eventTitle = "Contract Signed";
            if (category === "invoice") eventTitle = "Invoice Issued";

            if (systemLanguage === "sk") {
              if (category === "offer") eventTitle = "Odoslaná cenová ponuka";
              if (category === "contract") eventTitle = "Podpísaná zmluva";
              if (category === "invoice") eventTitle = "Vystavená faktúra";
            } else if (systemLanguage === "hu") {
              if (category === "offer") eventTitle = "Árajánlat elküldve";
              if (category === "contract") eventTitle = "Szerződés aláírva";
              if (category === "invoice") eventTitle = "Számla kiállítva";
            }

            // The server only returns readable extracted text (its quality filter
            // drops binary/metadata noise), so append whatever survives.
            const baseDescription = queuedFile.description || `Uploaded ${category} document.`;
            const finalContent = extractedText
              ? `${baseDescription}\n\n--- Document Content ---\n${extractedText}`
              : baseDescription;

            return {
              id: eventId,
              type: "offer" as const,
              timestamp: nowLocalStamp(),
              title: eventTitle,
              content: finalContent,
              amount: isNaN(valNum) ? undefined : valNum,
              fileName: fileName,
              fileSize: formatBytes(queuedFile.file.size),
              fileType: category,
              author: currentUser?.name || ""
            };
          });

          return {
            ...lead,
            timeline: [...newEvents, ...(lead.timeline || [])]
          };
        });
      });

      if (failure) {
        // Keep only what did not make it, so a retry sends just those.
        const done = new Set(uploadResults.map(r => r.queuedFile.id));
        setUploadQueue(prev => prev.filter(q => !done.has(q.id)));
        throw new Error(uploadResults.length > 0
          ? t(
              `${uploadResults.length} of ${uploadQueue.length} files were uploaded and saved. ${failure.message}`,
              `${uploadResults.length} z ${uploadQueue.length} súborov sa nahralo a uložilo. ${failure.message}`,
              `${uploadResults.length} / ${uploadQueue.length} fájl feltöltve és mentve. ${failure.message}`
            )
          : failure.message);
      }

      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(
          systemLanguage === "sk" 
            ? `Úspešne nahraných ${uploadQueue.length} dokumentov!` 
            : systemLanguage === "hu"
              ? `Sikeresen feltöltve ${uploadQueue.length} dokumentum!`
              : `Successfully uploaded ${uploadQueue.length} documents!`
        );
      }

      closeUploadDrawer();
    } catch (err: any) {
      console.error(err);
      if (typeof (window as any).showToast === "function") {
        (window as any).showToast(err.message || t("Failed to upload files.", "Nahranie súborov zlyhalo.", "A fájlok feltöltése sikertelen."));
      }
    } finally {
      setIsUploading(false);
    }
  };

  const registryHref = (file: RegistryRow) =>
    file.filePath || `/uploads/${file.id}_${file.fileName}`;

  const previewRegistryFile = (file: RegistryRow) => {
    if (file.source === "document" && file.document) {
      setPreviewDocumentId(file.document.id);
      return;
    }
    if ((window as any).previewFile) {
      (window as any).previewFile(registryHref(file), file.fileName);
    }
  };

  // Strategy C: the reference leaves the project / client at once, the file on the
  // server is deleted only when the undo window closes. If the server refuses,
  // the reference comes back with the server's message.
  const handleDeleteFile = (file: RegistryRow) => {
    if (!canDelete) return;
    if (file.source === "document" && file.document && setInvoicesOffers) {
      deleteRecordsWithUndo({
        collection: "invoicesOffers",
        allRecords: invoicesOffers,
        targets: [file.document],
        setRecords: setInvoicesOffers,
        lang: systemLanguage,
        entity: "invoice",
        titleOf: (o) => o.documentNumber || o.title,
      });
      return;
    }
    const isProjectTimelineFile = file.source === "project" && file.projectId && file.slotId && file.timelineEventId && setProjects;
    const isProjectFile = file.source === "project" && file.projectId && file.slotId && !file.timelineEventId && setProjects;
    const matches = (f: { path?: string; name?: string }) =>
      file.filePath ? String(f.path ?? "") === file.filePath : String(f.name ?? "") === file.fileName;

    let apply: () => void;
    let revert: () => void;
    if (isProjectTimelineFile) {
      const snapshot = projects.find(p => p.id === file.projectId)?.timeline?.find(ev => ev.id === file.timelineEventId);
      // The project timeline table has no author column, so the trace carries the file name only.
      const { author: _author, ...trace } = buildAttachmentDeletedTrace({
        fileName: file.fileName,
        language: systemLanguage,
        now: nowLocalStamp(),
        suffix: attachmentTraceSuffix(),
      });
      apply = () => setProjects!(prev => prev.map(p => {
        if (p.id !== file.projectId) return p;
        const removed = removeProjectTimelineFile(p, file.timelineEventId!, file.slotId!, file.filePath, file.fileName);
        return { ...removed, timeline: [trace, ...(removed.timeline || [])] };
      }));
      revert = () => {
        if (!snapshot) return;
        setProjects!(prev => prev.map(p => {
          if (p.id !== file.projectId) return p;
          const restored = restoreProjectTimelineEvent(p, snapshot);
          return { ...restored, timeline: (restored.timeline || []).filter(ev => ev.id !== trace.id) };
        }));
      };
    } else if (isProjectFile) {
      const project = projects.find(p => p.id === file.projectId);
      const slotFiles: any[] = file.slotCustom
        ? (project?.customFileFields || []).find(slot => slot.id === file.slotId)?.files || []
        : asUploadedFiles(project?.data?.[file.slotId!]);
      const index = slotFiles.findIndex(matches);
      const removedFile = slotFiles[index];
      apply = () => setProjects!(prev => prev.map(p => p.id !== file.projectId ? p
        : removeProjectUploadedFile(p, file.slotId!, Boolean(file.slotCustom), file.filePath, file.fileName)));
      revert = () => {
        if (!removedFile) return;
        setProjects!(prev => prev.map(p => p.id !== file.projectId ? p
          : restoreProjectUploadedFile(p, file.slotId!, Boolean(file.slotCustom), removedFile, index)));
      };
    } else if (file.eventId) {
      // One attachment. The price offer (or whichever event filed it) stays,
      // even when this was its last file — a file is not required for the event.
      const snapshots = new Map<string, TimelineEvent>();
      leads.forEach(lead => {
        const event = (lead.timeline || []).find(item => item.id === file.eventId);
        if (event) snapshots.set(lead.id, event);
      });
      const target = { path: file.filePath, name: file.fileName };
      // The timeline says the file was deleted, and when and by whom (an "Attachment added"
      // entry left with no file is drawn struck through). Undo takes the trace away again.
      const trace = buildAttachmentDeletedTrace({
        fileName: file.fileName,
        language: systemLanguage,
        now: nowLocalStamp(),
        suffix: attachmentTraceSuffix(),
        author: currentUser?.name || "",
      });
      apply = () => setLeads((prevLeads: Lead[]) => prevLeads.map(lead => {
        if (!snapshots.has(lead.id) || !lead.timeline) return lead;
        return {
          ...lead,
          timeline: detachTimelineFileWithTrace(lead.timeline, file.eventId!, target, trace),
        };
      }));
      revert = () => setLeads((prevLeads: Lead[]) => prevLeads.map(lead => {
        const snap = snapshots.get(lead.id);
        if (!snap || !lead.timeline) return lead;
        return {
          ...lead,
          timeline: lead.timeline
            .filter(event => event.id !== trace.id)
            .map(event => event.id === snap.id ? snap : event),
        };
      }));
    } else {
      return;
    }

    runUndoable({
      message: singleMessage(systemLanguage, "file", "delete", file.fileName),
      undoLabel: undoLabel(systemLanguage),
      apply,
      revert,
      failureMessage: t("Failed to delete file.", "Vymazanie súboru zlyhalo.", "A fájl törlése sikertelen."),
      onCommit: async () => {
        const diskName = uploadDiskName(file.filePath || `${file.id}_${file.fileName}`);
        const res = await fetch("/api/delete_file.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: diskName })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.message || "Failed to delete file from server");
        }
      },
    });
  };

  const previewDocument = useMemo(
    () => (previewDocumentId ? invoicesOffers.find(d => d.id === previewDocumentId) ?? null : null),
    [previewDocumentId, invoicesOffers]
  );

  const handleChangeDocumentStatus = (documentId: string, status: InvoiceOfferStatus) => {
    if (!canEdit || !setInvoicesOffers) return;
    setInvoicesOffers(prev =>
      prev.map(d => (d.id === documentId ? { ...d, status, statusChangedAt: todayLocal() } : d))
    );
  };

  // Dynamic files aggregator: every file on an offer event, then issued
  // invoices and every project file slot. An offer with several attachments
  // (a document and two images) is one event and several rows.
  const filesList = useMemo(() => {
    const unknownSize = t("Unknown size", "Neznáma veľkosť", "Ismeretlen méret");
    const files: RegistryRow[] = collectLeadOfferFiles(leads, unknownSize).map(row => ({
      ...row,
      projectId: null,
      projectName: "",
      source: "lead" as const,
    }));

    invoicesOffers.forEach(doc => {
      if (doc.type === "price_offer") return;
      files.push({
        id: `doc:${doc.id}`,
        fileName: doc.documentNumber,
        fileType: "invoice",
        fileSize: "—",
        filePath: "",
        clientName: doc.clientName || "",
        projectId: null,
        projectName: "",
        uploadedAt: doc.issuedAt || "",
        offerValue: Number(doc.totalPrice) || 0,
        summary: [doc.title, doc.subject].filter(Boolean).join(" — "),
        source: "document",
        document: doc,
      });
    });

    const projectOptions = {
      untitledProject: t("Untitled project", "Projekt bez názvu", "Névtelen projekt"),
      unknownSize: t("Unknown size", "Neznáma veľkosť", "Ismeretlen méret"),
    };
    files.push(...collectProjectRegistryFiles(projects, projectTypes, leads, projectOptions));
    // Files on project timeline entries ("Obhliadka" with photos) were never listed.
    files.push(...collectProjectTimelineFiles(projects, projectTypes, leads, projectOptions));

    // Sort files by upload date (Newest First)
    return files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }, [leads, projects, projectTypes, invoicesOffers, systemLanguage]);

  // Extract unique client names dynamically
  const clientNames = useMemo(() => {
    const names = new Set(filesList.map(f => f.clientName).filter(Boolean));
    return Array.from(names).sort();
  }, [filesList]);

  const leadsById = useMemo(() => {
    const map = new Map<string, Lead>();
    for (const l of leads) map.set(l.id, l);
    return map;
  }, [leads]);

  // Filtered files for the datagrid
  const filteredFiles = useMemo(() => {
    return filesList.filter(file => {
      const query = foldSearch(searchQuery);
      const matchesSearch = 
        foldSearch(file.fileName).includes(query) ||
        foldSearch(file.clientName).includes(query) ||
        foldSearch(file.projectName).includes(query) ||
        foldSearch(file.uploadedAt).includes(query);

      const matchesType = selectedTypeFilter === "all" || file.fileType === selectedTypeFilter;
      const matchesClient = selectedClientFilter === "all" || file.clientName === selectedClientFilter;

      return matchesSearch && matchesType && matchesClient;
    });
  }, [filesList, searchQuery, selectedTypeFilter, selectedClientFilter]);
  const filesSlice = useProgressiveSlice(filteredFiles, {
    initial: 80,
    step: 80,
    resetKey: `${searchQuery}|${selectedTypeFilter}|${selectedClientFilter}`,
  });

  // A file on a non-offer timeline entry is labelled by that entry, so the
  // registry tells a delivery note from a meeting handout.
  const timelineEntryLabel = (eventType?: string): string => {
    switch (eventType) {
      case "order": return t("Order", "Objednávka", "Megrendelés");
      case "advance_receipt": return t("Advance receipt", "Doklad o preddavku", "Előlegbizonylat");
      case "invoice": return t("Invoice", "Faktúra", "Számla");
      case "proforma_invoice": return t("Proforma", "Zálohová faktúra", "Előlegszámla");
      case "delivery_note": return t("Delivery note", "Dodací list", "Szállítólevél");
      case "appointment": return t("Meeting", "Stretnutie", "Megbeszélés");
      case "phone": return t("Call", "Hovor", "Hívás");
      case "email": return t("E-mail", "E-mail", "E-mail");
      case "whatsapp": return "WhatsApp";
      case "note": return t("Note", "Poznámka", "Jegyzet");
      default: return t("Attachment", "Príloha", "Melléklet");
    }
  };

  // Helper to color-code files based on type
  const getFileTypeProps = (type: RegistryFileType, document?: InvoiceOffer, eventType?: string) => {
    switch (type) {
      case "offer":
        return {
          icon: <Euro className="h-3.5 w-3.5" />,
          badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
          iconContainer: "bg-emerald-600 border-emerald-700",
          textLabel: t("Offer Sheet", "Cenová ponuka", "Árajánlat")
        };
      case "contract":
        return {
          icon: <Handshake className="h-3.5 w-3.5" />,
          badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
          iconContainer: "bg-blue-600 border-blue-700",
          textLabel: t("Contract", "Zmluva", "Szerződés")
        };
      case "invoice":
        return {
          icon: <Receipt className="h-3.5 w-3.5" />,
          badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
          iconContainer: "bg-rose-600 border-rose-700",
          textLabel: document?.type === "proforma"
            ? t("Proforma", "Zálohová faktúra", "Előlegszámla")
            : eventType && eventType !== "offer"
              ? timelineEntryLabel(eventType)
              : t("Invoice", "Faktúra", "Számla")
        };
      case "attachment":
        return {
          icon: <Paperclip className="h-3.5 w-3.5" />,
          badgeClass: "bg-gray-50 text-gray-700 border-gray-200",
          iconContainer: "bg-gray-600 border-gray-700",
          textLabel: timelineEntryLabel(eventType)
        };
      case "project":
        return {
          icon: <Briefcase className="h-3.5 w-3.5" />,
          badgeClass: "bg-purple-50 text-purple-800 border-purple-200",
          iconContainer: "bg-purple-700 border-purple-800",
          textLabel: getTranslation(systemLanguage, "files.type_project")
        };
    }
  };

  return (
    <div className="space-y-6 select-none animate-fade-in text-gray-900 pb-16 relative">
      
      {/* Title Header */}
      <PageHeader
        icon={<SectionIcon id="files" />}
        title={getTranslation(systemLanguage, "files.title")}
        subtitle={getTranslation(systemLanguage, "files.subtitle")}
        actions={<>
          {/* Upload Documents Trigger Button — a read-only role sees a notice instead */}
          {filesTab === "files" && (canEdit ? (
            <button
              type="button"
              onClick={() => setIsUploadDrawerOpen(true)}
              className="px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white transition-colors text-ui font-semibold flex items-center gap-2 shadow-xs cursor-pointer"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              <span>
                {systemLanguage === "sk"
                  ? "Nahrať dokumenty"
                  : systemLanguage === "hu"
                    ? "Dokumentumok feltöltése"
                    : "Upload Documents"}
              </span>
            </button>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 type-overline"
              title={t("Your role can browse and download documents but not change them.", "Vaša rola môže dokumenty prezerať a sťahovať, ale nie meniť.", "A szerepköre böngészheti és letöltheti a dokumentumokat, de nem módosíthatja őket.")}
            >
              <Lock className="h-3.5 w-3.5 stroke-[2.5]" />
              {t("Read-only access", "Iba na čítanie", "Csak olvasható")}
            </span>
          ))}
        </>}
      />

      {canViewSpecs && (
        <div className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-gray-100/80 p-1" data-testid="files-subtabs">
          <button
            type="button"
            onClick={() => switchFilesTab("files")}
            className={`rounded-lg px-3.5 py-1.5 text-ui font-semibold transition cursor-pointer ${
              filesTab === "files" ? "bg-white text-gray-900 shadow-xs" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {t("Files & Invoices", "Súbory a faktúry", "Fájlok és számlák")}
          </button>
          <button
            type="button"
            data-testid="files-specs-tab"
            onClick={() => switchFilesTab("specs")}
            className={`rounded-lg px-3.5 py-1.5 text-ui font-semibold transition cursor-pointer ${
              filesTab === "specs" ? "bg-white text-indigo-700 shadow-xs" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {t("Developer Specifications", "Vývojárske špecifikácie", "Fejlesztői specifikációk")}
          </button>
        </div>
      )}

      {canViewSpecs && filesTab === "specs" && devSpecsAccess ? (
        <DevSpecsView
          leads={leads}
          systemLanguage={systemLanguage}
          access={devSpecsAccess}
          initialSpecId={routeSpecId}
        />
      ) : (<>

      {/* 2. Control Filter Bar with Always-Visible File Type Switcher */}
      <div className="p-5 rounded-lg border border-gray-200 bg-white shadow-xs space-y-4">
        
        {/* Always-visible file type pill selector */}
        <div className="space-y-1.5">
          <label className="type-overline text-gray-500">{getTranslation(systemLanguage, "files.filter_label")}</label>
          <div className="flex flex-wrap gap-1.5 bg-gray-100 p-1 rounded-md border border-gray-200">
            {(["all", "offer", "contract", "invoice", "attachment", "project"] as const).map(type => (
              <button
                key={type}
                type="button"
                onClick={() => setSelectedTypeFilter(type)}
                className={`flex-1 min-w-[8.5rem] py-1.5 px-2.5 rounded-sm type-overline transition-colors text-center flex items-center justify-center gap-1.5 cursor-pointer ${
                  selectedTypeFilter === type 
                    ? "bg-entity-solid text-white shadow-2xs" 
                    : "text-gray-600 hover:text-gray-900 bg-transparent hover:bg-white/70"
                }`}
              >
                {type === "all" && (
                  <FolderOpen className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-gray-500"}`} />
                )}
                {type === "offer" && (
                  <Euro className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-emerald-600"}`} />
                )}
                {type === "contract" && (
                  <Handshake className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-blue-600"}`} />
                )}
                {type === "invoice" && (
                  <Receipt className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-rose-600"}`} />
                )}
                {type === "attachment" && (
                  <Paperclip className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-gray-500"}`} />
                )}
                {type === "project" && (
                  <Briefcase className={`h-3.5 w-3.5 ${selectedTypeFilter === type ? "text-white" : "text-purple-700"}`} />
                )}
                <span>
                  {type === "all" && getTranslation(systemLanguage, "files.all")}
                  {type === "offer" && getTranslation(systemLanguage, "files.offers")}
                  {type === "contract" && getTranslation(systemLanguage, "files.contracts")}
                  {type === "invoice" && getTranslation(systemLanguage, "files.invoices")}
                  {type === "attachment" && t("Attachments", "Prílohy", "Mellékletek")}
                  {type === "project" && getTranslation(systemLanguage, "files.project_docs")}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Live Search and Client Filter grid */}
        <div className="grid grid-cols-1 ws-md:grid-cols-2 gap-4 border-t border-gray-200 pt-4">
          <div className="relative w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={searchQuery} {...NO_AUTOCORRECT}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={getTranslation(systemLanguage, "files.search_placeholder")}
              className="w-full pl-10 pr-4 py-2 rounded-md bg-white border border-gray-200 text-ui text-gray-900 placeholder:text-gray-400 font-medium shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring"
            />
          </div>

          <div className="relative w-full">
            <CustomSelect
              searchable
              value={selectedClientFilter}
              onChange={(v) => setSelectedClientFilter(v)}
              options={[
                {
                  value: "all",
                  label: systemLanguage === "sk" ? "Všetci klienti" : systemLanguage === "hu" ? "Minden ügyfél" : "All Clients",
                },
                ...clientNames.map(name => ({ value: name, label: name })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* 3. Files Datagrid Table */}
      <div className="rounded-lg border border-gray-200 bg-white shadow-xs overflow-clip">
        <div ref={tableWrapRef} className="table-page-wrap scrollbar-thin">
          <table className="w-full border-collapse text-left min-w-195">
            <thead className="table-page-sticky-head">
              <tr className="bg-gray-50 text-gray-500 type-overline">
                <ResizableTh listKey="files" colKey="files.th-filename" className="sticky bg-gray-50 z-10 py-3.5 px-6 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_filename")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-type" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_type")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-client" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_client")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-project" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_project")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-date" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_date")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-size" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_size")}</ResizableTh>
                <ResizableTh listKey="files" colKey="files.th-value" className="sticky bg-gray-50 z-10 py-3.5 px-4 border-b border-gray-200">{getTranslation(systemLanguage, "files.th_value")}</ResizableTh>
                <th className="sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.04)] py-3.5 px-6 text-right border-b border-l border-gray-200">{getTranslation(systemLanguage, "files.th_actions")}</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-gray-200 text-ui">
              {filteredFiles.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-16 px-6 text-center text-gray-400">
                    <div className="text-heading mb-2">📁</div>
                    <div className="font-semibold text-gray-700 uppercase tracking-wider">{getTranslation(systemLanguage, "files.no_docs")}</div>
                    <div className="type-overline text-gray-400 mt-0.5">{getTranslation(systemLanguage, "files.no_docs_desc")}</div>
                  </td>
                </tr>
              ) : (
                <>
                {filesSlice.visibleItems.map((file) => {
                  const typeProps = getFileTypeProps(file.fileType, file.document, file.eventType);
                  return (
                    <tr 
                      key={file.id}
                      onClick={() => previewRegistryFile(file)}
                      className="perf-cv-row hover:bg-gray-50 transition-colors duration-150 group cursor-pointer"
                    >
                      
                      {/* File Name */}
                      <td className="py-3.5 px-6 font-semibold text-gray-900">
                        <div className="flex items-start gap-2.5">
                          <div className={`h-7 w-7 rounded-md text-white border font-heading font-semibold text-micro flex items-center justify-center shrink-0 shadow-2xs ${typeProps.iconContainer} mt-0.5`}>
                            <FileText className="h-4 w-4" />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="line-clamp-1 font-semibold text-gray-900 group-hover:text-entity-text transition-colors">{file.fileName}</span>
                            {file.summary && (
                              <span className="text-micro text-gray-500 font-medium truncate max-w-60 ws-xl:max-w-sm mt-0.5" title={file.summary}>
                                {file.summary}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* File Type Badge */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md type-overline border ${typeProps.badgeClass}`}>
                          {typeProps.icon}
                          <span>{typeProps.textLabel}</span>
                        </span>
                      </td>

                      {/* Associated Client */}
                      <td className="py-3.5 px-4 font-semibold text-gray-700 min-w-32">
                        {file.clientName ? (
                          <EntityBadge
                            entity="clients"
                            label={file.clientName}
                            href={`#client-${encodeURIComponent(file.clientName)}`}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : (
                          <span className="text-gray-400 italic font-medium">{t("None", "Žiadna", "Nincs")}</span>
                        )}
                      </td>

                      {/* Assigned project */}
                      <td className="py-3.5 px-4 font-semibold text-gray-700 min-w-32">
                        {file.projectId ? (
                          <EntityBadge
                            entity="projects"
                            label={<span className="line-clamp-1">{file.projectName}</span>}
                            href={`#projects/${encodeURIComponent(file.projectId)}`}
                            onClick={(e) => e.stopPropagation()}
                            title={t("Open assigned project", "Otvoriť priradený projekt", "Hozzárendelt projekt megnyitása")}
                          />
                        ) : (
                          <span className="text-gray-400 italic font-medium">{t("None", "Žiadna", "Nincs")}</span>
                        )}
                      </td>

                      {/* Uploaded date */}
                      <td className="py-3.5 px-4 text-gray-700 font-medium whitespace-nowrap">
                        {file.uploadedAt ? (
                          <div className="flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-gray-400" />
                            <span className="tabular-nums">{formatTimestampLocalized(file.uploadedAt, systemLanguage)}</span>
                          </div>
                        ) : (
                          <span className="text-gray-400 italic font-medium">{t("None", "Žiadna", "Nincs")}</span>
                        )}
                      </td>

                      {/* File size */}
                      <td className="py-3.5 px-4 font-semibold text-gray-500 tabular-nums whitespace-nowrap">
                        {file.fileSize}
                      </td>

                      {/* Offer Value */}
                      <td className="py-3.5 px-4 font-heading font-semibold text-entity-text text-ui tabular-nums whitespace-nowrap">
                        {file.offerValue > 0 ? (
                          <span>{money(file.offerValue)}</span>
                        ) : (
                          <span className="text-gray-400 italic font-normal">{t("None", "Žiadna", "Nincs")}</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 z-10 bg-white shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.04)] border-l border-gray-200 transition-colors group-hover:bg-gray-50">
                        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {!(
                            file.clientName === "Unassigned Documents" ||
                            file.clientName === "Nepriradené dokumenty" ||
                            file.clientName === "Nem társított dokumentumok" ||
                            !file.clientName
                          ) && (
                            <EntityBadge
                              entity="clients"
                              showIcon={false}
                              href={`#client-${encodeURIComponent(file.clientName)}`}
                              title={t("Open Client details sheet", "Otvoriť kartu klienta", "Ügyfél adatlap megnyitása")}
                              label={
                                <span className="inline-flex items-center gap-1">
                                  <span>{getTranslation(systemLanguage, "files.btn_client")}</span>
                                  <ArrowRight className="h-3 w-3 stroke-[2.25]" />
                                </span>
                              }
                            />
                          )}
                          {file.projectId && (
                            <EntityBadge
                              entity="projects"
                              showIcon={false}
                              href={`#projects/${encodeURIComponent(file.projectId)}`}
                              title={t("Open assigned project", "Otvoriť priradený projekt", "Hozzárendelt projekt megnyitása")}
                              label={
                                <span className="inline-flex items-center gap-1">
                                  <span>{getTranslation(systemLanguage, "files.btn_project")}</span>
                                  <ArrowRight className="h-3 w-3 stroke-[2.25]" />
                                </span>
                              }
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => previewRegistryFile(file)}
                            className="px-2.5 py-1 rounded-md bg-entity-subtle hover:bg-entity-muted border border-entity-border text-entity-text transition-colors type-overline inline-flex shrink-0 whitespace-nowrap items-center gap-1 cursor-pointer"
                            title={t("Preview file", "Náhľad súboru", "Fájl előnézete")}
                          >
                            <Eye className="h-3 w-3 stroke-[2.25]" />
                            <span>{getTranslation(systemLanguage, "files.btn_view")}</span>
                          </button>
                          {file.source !== "document" && (
                          <a 
                            href={registryHref(file)}
                            download={file.fileName}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white transition-colors type-overline inline-flex shrink-0 whitespace-nowrap items-center gap-1 shadow-2xs cursor-pointer"
                            title={t("Download offer document", "Stiahnuť dokument ponuky", "Ajánlati dokumentum letöltése")}
                          >
                            <Download className="h-3 w-3 stroke-[2.25]" />
                            <span>{systemLanguage === "sk" ? "Stiahnuť" : systemLanguage === "hu" ? "Letöltés" : "Download"}</span>
                          </a>
                          )}
                          {canDelete && (
                            <HoldToConfirmButton
                                tone="danger"
                                lang={systemLanguage}
                                what={file.fileName}
                                onConfirm={() => handleDeleteFile(file)}
                                className="p-1.5 rounded-md text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                title={file.source === "document"
                                  ? t("Delete document", "Odstrániť doklad", "Bizonylat törlése")
                                  : t("Delete file permanently", "Natrvalo vymazať súbor", "Fájl végleges törlése")}
                            >
                              <Trash className="h-4 w-4 stroke-[2]" />
                            </HoldToConfirmButton>
                          )}
                        </div>
                      </td>

                    </tr>
                  );
                })}
                {filesSlice.hasMore && (
                  <tr ref={filesSlice.sentinelRef}>
                    <td colSpan={8} className="py-3 text-center">
                      <button
                        type="button"
                        onClick={filesSlice.showMore}
                        className="px-3.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-semibold text-gray-700 cursor-pointer transition-colors"
                      >
                        {t(
                          `Show more (${filesSlice.totalCount - filesSlice.visibleCount})`,
                          `Zobraziť ďalšie (${filesSlice.totalCount - filesSlice.visibleCount})`,
                          `Több mutatása (${filesSlice.totalCount - filesSlice.visibleCount})`,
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
        <StickyHScrollbar target={tableWrapEl} />

        <div className="bg-gray-50 border-t border-gray-200 p-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 type-overline text-gray-500">
          <div className="flex min-w-0 items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-entity-text stroke-[2.25]" />
            <span>{getTranslation(systemLanguage, "files.footer_note")}</span>
          </div>
          <div>
            {getTranslation(systemLanguage, "files.showing")} <strong className="text-entity-text tabular-nums">{filteredFiles.length}</strong> {getTranslation(systemLanguage, "files.showing_docs")}
          </div>
        </div>
      </div>

      {/* DOCUMENT UPLOAD SLIDEOUT DRAWER (slides up from bottom) */}
      {canEdit && (isUploadDrawerOpen || isClosingUpload) && (
        <div className={`fixed inset-0 bg-gray-900/50 z-50 flex items-end justify-center ${isClosingUpload ? "animate-fade-out" : "animate-fade-in"}`}>
          {/* Backdrop click close */}
          <div className="fixed inset-0 -z-10" onClick={closeUploadDrawer} />
          
          <div className={`w-full max-w-5xl h-[80vh] bg-white rounded-t-lg border-t border-gray-200 shadow-xl p-6 ws-sm:p-8 flex flex-col justify-between text-left ${isClosingUpload ? "animate-slide-out-bottom" : "animate-slide-in-bottom"}`}>
            
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-200 pb-3 shrink-0">
              <div>
                <span className="type-overline text-entity-text">
                  {systemLanguage === "sk" ? "Systém správy dokumentov" : systemLanguage === "hu" ? "Dokumentumkezelő Rendszer" : `${PRODUCT_NAME} Document Management`}
                </span>
                <h3 className="text-body font-heading font-semibold text-gray-900">
                  {systemLanguage === "sk" ? "Nahrať nové dokumenty" : systemLanguage === "hu" ? "Új dokumentumok feltöltése" : "Upload New Documents"}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeUploadDrawer}
                className="text-gray-400 hover:text-gray-700 p-1.5 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body: Drag and Drop & Files Queue */}
            <div className="flex-1 flex flex-col ws-md:flex-row gap-6 mt-6 overflow-hidden min-h-0">
              {/* Drag & Drop Area */}
              <div className="w-full ws-md:w-2/5 flex flex-col">
                <div
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  className={`flex-1 border-2 border-dashed rounded-lg flex flex-col items-center justify-center p-6 text-center cursor-pointer transition-colors ${
                    isDragging 
                      ? "border-entity bg-entity-subtle" 
                      : "border-gray-300 hover:border-entity hover:bg-entity-subtle"
                  }`}
                  onClick={() => document.getElementById("file-upload-input")?.click()}
                >
                  <input
                    id="file-upload-input"
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleFileSelect}
                  />
                  <UploadCloud className={`h-12 w-12 text-entity-text mb-3 ${isDragging ? "animate-bounce" : ""}`} />
                  <p className="text-ui font-semibold text-gray-900">
                    {systemLanguage === "sk" ? "Presuňte súbory sem" : systemLanguage === "hu" ? "Húzza ide a fájlokat" : "Drag & Drop files here"}
                  </p>
                  <p className="type-overline text-gray-500 mt-1">
                    {systemLanguage === "sk" ? "alebo kliknite pre výber" : systemLanguage === "hu" ? "vagy kattintson a tallózáshoz" : "or click to browse"}
                  </p>
                  <p className="type-overline text-gray-400 mt-4 max-w-50">
                    {systemLanguage === "sk" ? "Podporuje PDF, DOC, faktúry a iné súbory" : systemLanguage === "hu" ? "Támogatja a PDF, DOC, számlákat és más fájlokat" : "Supports PDF, DOC, invoices & general files"}
                  </p>
                </div>
              </div>

              {/* Files Queue List */}
              <div className="w-full ws-md:w-3/5 flex flex-col border border-gray-200 rounded-lg overflow-hidden bg-gray-50">
                <div className="bg-gray-100 px-4 py-2.5 border-b border-gray-200 flex items-center justify-between shrink-0">
                  <span className="type-overline text-gray-600">
                    {systemLanguage === "sk" 
                      ? `Čakajúce súbory (${uploadQueue.length})` 
                      : systemLanguage === "hu" 
                        ? `Sorban álló fájlok (${uploadQueue.length})` 
                        : `Queued Files (${uploadQueue.length})`}
                  </span>
                  {uploadQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setUploadQueue([])}
                      className="type-overline text-rose-600 hover:text-rose-800 transition-colors cursor-pointer"
                    >
                      {systemLanguage === "sk" ? "Vyčistiť frontu" : systemLanguage === "hu" ? "Sor kiürítése" : "Clear queue"}
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin">
                  {uploadQueue.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-gray-400 py-12">
                      <File className="h-8 w-8 text-gray-300 mb-2 stroke-[1.5]" />
                      <span className="type-overline text-gray-500">
                        {systemLanguage === "sk" ? "Žiadne súbory vo fronte" : systemLanguage === "hu" ? "Nincsenek fájlok a sorban" : "No files queued yet"}
                      </span>
                    </div>
                  ) : (
                    uploadQueue.map((item) => {
                      return (
                        <div key={item.id} className="bg-white border border-gray-200 rounded-lg p-4 shadow-2xs relative group space-y-3">
                          {/* File info header */}
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="h-7 w-7 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center shrink-0 border border-entity-border">
                                <File className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-ui font-semibold text-gray-900 truncate" title={item.file.name}>{item.file.name}</p>
                                <p className="type-overline text-gray-500 mt-0.5">{formatBytes(item.file.size)}</p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveFromQueue(item.id)}
                              className="text-gray-400 hover:text-rose-600 p-1 hover:bg-rose-50 rounded-md transition-colors shrink-0 cursor-pointer"
                            >
                              <Trash size={14} />
                            </button>
                          </div>

                          {/* Options grid */}
                          <div className="grid grid-cols-2 gap-3 text-left">
                            {/* Client Dropdown with suggestions search and tags */}
                            <div className="space-y-1 relative">
                              <label className="type-overline text-gray-500">
                                {systemLanguage === "sk" ? "Klient / lead" : systemLanguage === "hu" ? "Ügyfél / lead" : "Client / Lead"}
                              </label>
                              {item.clientId ? (
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <EntityBadge
                                    entity="clients"
                                    label={leadsById.get(item.clientId)?.name || item.clientId}
                                    className="flex-1 min-w-0"
                                  />
                                  <button 
                                    type="button" 
                                    onClick={() => handleQueueChange(item.id, "clientId", "")}
                                    className="text-gray-400 hover:text-rose-600 p-1 hover:bg-gray-100 rounded-md cursor-pointer transition-colors shrink-0"
                                  >
                                    <X className="h-3.5 w-3.5 stroke-[2.25]" />
                                  </button>
                                </div>
                              ) : (
                                <div className="relative">
                                  <input
                                    type="text"
                                    placeholder={systemLanguage === "sk" ? "Vyhľadať klienta..." : systemLanguage === "hu" ? "Ügyfél keresése..." : "Search client / lead..."}
                                    value={searchInputs[item.id] || ""}
                                    onChange={(e) => handleSearchInputChange(item.id, e.target.value)}
                                    onFocus={() => handleSearchInputFocus(item.id)}
                                    onBlur={handleSearchInputBlur}
                                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-micro font-medium bg-white text-gray-900 shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring"
                                  />
                                  {/* Suggestions dropdown */}
                                  {focusedQueueInputId === item.id && (
                                    <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-white border border-gray-200 rounded-md shadow-lg z-50 divide-y divide-gray-200 text-micro">
                                      {getSuggestions(item.id).length === 0 ? (
                                        <div className="p-2.5 text-gray-400 italic">
                                          {systemLanguage === "sk" ? "Žiadne výsledky" : systemLanguage === "hu" ? "Nincs találat" : "No results found"}
                                        </div>
                                      ) : (
                                        getSuggestions(item.id).map(lead => (
                                          <button
                                            key={lead.id}
                                            type="button"
                                            onClick={() => selectSuggestion(item.id, lead)}
                                            className="w-full text-left px-3 py-2 hover:bg-entity-subtle font-semibold text-gray-800 block transition-colors cursor-pointer"
                                          >
                                            {lead.name}
                                          </button>
                                        ))
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Category Dropdown */}
                            <div className="space-y-1">
                              <label className="type-overline text-gray-500">
                                {systemLanguage === "sk" ? "Kategória *" : systemLanguage === "hu" ? "Kategória *" : "Category *"}
                              </label>
                              <CustomSelect
                                size="sm"
                                value={item.category}
                                onChange={(v) => handleQueueChange(item.id, "category", v)}
                                options={[
                                  {
                                    value: "offer",
                                    label: systemLanguage === "sk" ? "Cenová ponuka" : systemLanguage === "hu" ? "Árajánlat" : "Offer Sheet",
                                  },
                                  {
                                    value: "contract",
                                    label: systemLanguage === "sk" ? "Zmluva" : systemLanguage === "hu" ? "Szerződés" : "Contract",
                                  },
                                  {
                                    value: "invoice",
                                    label: systemLanguage === "sk" ? "Faktúra" : systemLanguage === "hu" ? "Számla" : "Invoice",
                                  },
                                ]}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-3 text-left">
                            {/* Description */}
                            <div className="col-span-2 space-y-1">
                              <label className="type-overline text-gray-500">
                                {systemLanguage === "sk" ? "Popis / Poznámka" : systemLanguage === "hu" ? "Leírás / Megjegyzés" : "Description / Note"}
                              </label>
                              <input
                                type="text"
                                value={item.description}
                                onChange={(e) => handleQueueChange(item.id, "description", e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-micro font-medium bg-white text-gray-900 shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring"
                                placeholder={systemLanguage === "sk" ? "Stručný popis súboru" : systemLanguage === "hu" ? "Rövid leírás a fájlról" : "Brief file description"}
                              />
                            </div>

                            {/* Amount (only makes sense if offer/invoice, but show it optional anyway) */}
                            <div className="space-y-1">
                              <label className="type-overline text-gray-500">
                                {systemLanguage === "sk" ? "Hodnota (€)" : systemLanguage === "hu" ? "Érték (€)" : "Value (€)"}
                              </label>
                              <input
                                type="number"
                                value={item.amount}
                                onChange={(e) => handleQueueChange(item.id, "amount", e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-micro font-medium bg-white text-gray-900 shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring"
                                placeholder={t("e.g. 5200", "napr. 5200", "pl. 5200")}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="border-t border-gray-200 pt-4 flex items-center justify-end gap-3 shrink-0 mt-6">
              <button
                type="button"
                onClick={closeUploadDrawer}
                disabled={isUploading}
                className="px-4 py-2 border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 rounded-md text-ui font-semibold transition-colors disabled:opacity-50 cursor-pointer shadow-2xs"
              >
                {systemLanguage === "sk" ? "Zrušiť" : systemLanguage === "hu" ? "Mégse" : "Cancel"}
              </button>
              
              <button
                type="button"
                onClick={handleUploadSubmit}
                disabled={uploadQueue.length === 0 || isUploading}
                className="px-5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white transition-colors text-ui font-semibold flex items-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      {systemLanguage === "sk" ? "Nahrávam..." : systemLanguage === "hu" ? "Feltöltés..." : "Uploading..."}
                    </span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4" />
                    <span>
                      {systemLanguage === "sk" 
                        ? `Nahrať dokumenty (${uploadQueue.length})` 
                        : systemLanguage === "hu"
                          ? `Feltöltés (${uploadQueue.length})`
                          : `Upload Documents (${uploadQueue.length})`}
                    </span>
                  </>
                )}
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Issued invoice / proforma preview. Looked up live so a status change shows at once. */}
      {previewDocument && (
        <DocumentPreviewModal
          document={previewDocument}
          companySettings={companyBillingSettings}
          aiCustomTemplates={aiCustomTemplates}
          currency={currencyCode || "EUR"}
          lang={systemLanguage}
          onClose={() => setPreviewDocumentId(null)}
          actions={canEdit && setInvoicesOffers ? (
            <CustomSelect
              size="sm"
              align="right"
              value={previewDocument.status}
              onChange={next => handleChangeDocumentStatus(previewDocument.id, next as InvoiceOfferStatus)}
              options={offerStatusOptions(t, invoiceStatuses, previewDocument.status)}
            />
          ) : undefined}
        />
      )}
      </>)}

    </div>
  );
};
