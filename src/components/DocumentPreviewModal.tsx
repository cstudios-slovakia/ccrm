import React from "react";
import { createPortal } from "react-dom";
import { ExternalLink, FileText, Printer, X } from "lucide-react";
import type { AiCustomTemplate, CompanyBillingSettings, InvoiceOffer } from "../types";
import type { Language } from "../utils/translations";
import { DefaultOfferTemplate } from "./pdf/DefaultOfferTemplate";
import { CustomAiOfferTemplate } from "./pdf/CustomAiOfferTemplate";
import { OfferBlockDocument } from "./pdf/OfferBlockDocument";
import { normalizeOfferDocument } from "../utils/offerDocument";
import { entityAccentStyle } from "../utils/entityAccent";
import { backdropDismiss } from "../hooks/useOutsideDismiss";

interface DocumentPreviewModalProps {
  document: InvoiceOffer;
  companySettings?: CompanyBillingSettings | null;
  aiCustomTemplates?: AiCustomTemplate[];
  currency: string;
  lang: Language;
  onClose: () => void;
  /** Extra controls rendered before the Print button (e.g. a status picker). */
  actions?: React.ReactNode;
}

/**
 * Read-only preview of an issued price offer, invoice or proforma, with print.
 * `window.print()` is enough: the `print-document` class inside the templates is
 * what the global @media print rules keep visible.
 */
export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  document: doc,
  companySettings,
  aiCustomTemplates = [],
  currency,
  lang,
  onClose,
  actions,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const template =
    doc.mode === "custom"
      ? aiCustomTemplates.find(tpl => tpl.id === doc.customTemplateId) || aiCustomTemplates[0] || null
      : null;
  const reconstructed = doc.mode === "custom" ? normalizeOfferDocument(template?.document) : null;

  // On <body> and above the sticky app header (z-50): inside the workspace the header cut the modal's top off.
  return createPortal(
    <div style={entityAccentStyle("invoices")} className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in" {...backdropDismiss(onClose)}>
      <div className="bg-white rounded-lg border border-gray-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex justify-between items-center gap-3 bg-gray-50">
          <div className="flex items-center gap-2 font-semibold text-body text-gray-900 min-w-0">
            <FileText className="h-4 w-4 text-entity-text shrink-0" />
            <span className="truncate">
              {doc.documentNumber} — {doc.title}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {doc.externalPdfUrl && (
              <a
                href={doc.externalPdfUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 px-3 py-1.5 bg-entity-subtle text-entity-text border border-entity-border rounded-md text-ui font-semibold hover:bg-entity-muted cursor-pointer transition-all"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {t("Official PDF", "Oficiálne PDF", "Hivatalos PDF")}
              </a>
            )}
            {actions}
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-1.5 bg-entity-solid hover:bg-entity-solid-hover rounded-md text-ui font-semibold text-white shadow-xs cursor-pointer transition-all"
            >
              <Printer className="h-3.5 w-3.5" />
              {t("Print / PDF", "Tlač / PDF", "Nyomtatás")}
            </button>
            <button
              onClick={onClose}
              title={t("Close", "Zavrieť", "Bezárás")}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md cursor-pointer transition-all"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto flex-1 bg-gray-100">
          {doc.mode === "custom" && reconstructed && template ? (
            <OfferBlockDocument
              offer={doc}
              companySettings={companySettings}
              template={template}
              document={reconstructed}
              systemCurrency={currency}
              language={lang}
            />
          ) : doc.mode === "custom" ? (
            <CustomAiOfferTemplate
              offer={doc}
              companySettings={companySettings}
              customTemplate={template}
              systemCurrency={currency}
              language={lang}
            />
          ) : (
            <DefaultOfferTemplate
              offer={doc}
              companySettings={companySettings}
              systemCurrency={currency}
              language={lang}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
