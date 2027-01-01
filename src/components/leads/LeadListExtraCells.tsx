import React from "react";
import { Briefcase, Check, Edit3, ListPlus, PanelRightOpen, Trash2, X } from "lucide-react";
import type { Lead, Project } from "../../types";
import type { Language } from "../../utils/translations";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";
import { ListIcon } from "../ui/ListIcon";
import { leadHoverVars } from "../../utils/leadRowHover";
import { projectDisplayName, projectStatusDotStyle, type ProjectStatusDef } from "../../utils/projects";
import { entityAccentStyle } from "../../utils/entityAccent";

export const LeadDescriptionCell: React.FC<{ description?: string | null; cellPy: string }> = ({ description, cellPy }) => {
  const text = description?.trim() || "";
  return (
    <td key="description" data-testid="lead-description-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 max-w-65 align-middle ${cellPy}`}>
      {text ? (
        <div className="line-clamp-2 whitespace-pre-line break-words text-caption text-slate-600 leading-snug" title={text}>
          {text}
        </div>
      ) : (
        <span className="text-slate-300">—</span>
      )}
    </td>
  );
};

export const LeadInterestNoteCell: React.FC<{ interestNote?: string | null; cellPy: string }> = ({ interestNote, cellPy }) => {
  const text = interestNote?.trim() || "";
  return (
    <td key="interestNote" data-testid="lead-interest-note-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 max-w-65 align-middle ${cellPy}`}>
      {text ? (
        <div className="line-clamp-2 whitespace-pre-line break-words text-caption text-slate-600 leading-snug" title={text}>
          {text}
        </div>
      ) : (
        <span className="text-slate-300">—</span>
      )}
    </td>
  );
};

export const LeadCategoriesCell: React.FC<{
  categories?: string[];
  categoryColors: Record<string, string>;
  cellPy: string;
}> = ({ categories, categoryColors, cellPy }) => {
  const list = (categories ?? []).filter(Boolean);
  if (list.length === 0) {
    return (
      <td key="categories" data-testid="lead-categories-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 align-middle ${cellPy}`}>
        <span className="text-slate-300">—</span>
      </td>
    );
  }
  const shown = list.slice(0, 3);
  const extra = list.length - shown.length;
  return (
    <td key="categories" data-testid="lead-categories-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 max-w-60 align-middle ${cellPy}`}>
      <div className="flex flex-wrap gap-1" title={list.join(", ")}>
        {shown.map((cat) => {
          const col = categoryColors[cat] || "#6366f1";
          return (
            <span
              key={cat}
              className="inline-flex max-w-36 items-center truncate rounded-md border px-1.5 py-0.5 text-micro font-bold"
              style={{
                backgroundColor: `${col}14`,
                color: col,
                borderColor: `${col}35`,
              }}
            >
              <ListIcon kind="leadCategories" itemKey={cat} className="mr-1 shrink-0" />
              <span className="truncate">{cat}</span>
            </span>
          );
        })}
        {extra > 0 && (
          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-micro font-bold text-slate-600">
            +{extra}
          </span>
        )}
      </div>
    </td>
  );
};

export const LeadProjectsCell: React.FC<{
  projects: Project[];
  allLeads: Lead[];
  projectStatuses: readonly ProjectStatusDef[];
  cellPy: string;
  onOpenProject: (projectId: string) => void;
  t: (en: string, sk: string, hu: string) => string;
}> = ({ projects, allLeads, projectStatuses, cellPy, onOpenProject, t }) => {
  if (projects.length === 0) {
    return (
      <td key="projects" data-testid="lead-projects-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 align-middle ${cellPy}`}>
        <span className="text-slate-300">—</span>
      </td>
    );
  }
  return (
    <td key="projects" data-testid="lead-projects-cell" className={`hidden ws-lg:table-cell px-0 ws-lg:px-4 max-w-60 align-middle ${cellPy}`}>
      <div className="flex flex-wrap gap-1">
        {projects.map((p) => {
          const label = projectDisplayName(p, allLeads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt"));
          return (
            <button
              key={p.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject(p.id);
              }}
              title={label}
              className="inline-flex max-w-48 cursor-pointer items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-1.5 py-0.5 text-micro font-semibold text-blue-800 transition-colors hover:bg-blue-100"
            >
              <Briefcase className="h-3 w-3 shrink-0 text-blue-600" />
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={projectStatusDotStyle(p.status, projectStatuses)} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    </td>
  );
};

interface LeadRowActionsCellProps {
  lead: Lead;
  leadColor: string;
  isInlineEditing: boolean;
  cellPy: string;
  canCreateTask: boolean;
  canDelete: boolean;
  systemLanguage: Language;
  t: (en: string, sk: string, hu: string) => string;
  onSaveInline: (leadId: string) => void;
  onCancelInline: () => void;
  onQuickOpen: (lead: Lead) => void;
  onQuickAddTask: (lead: Lead) => void;
  onOpenFull: (leadId: string) => void;
  onDelete: (leadId: string, leadName: string) => void;
}

export const LeadRowActionsCell: React.FC<LeadRowActionsCellProps> = ({
  lead,
  leadColor,
  isInlineEditing,
  cellPy,
  canCreateTask,
  canDelete,
  systemLanguage,
  t,
  onSaveInline,
  onCancelInline,
  onQuickOpen,
  onQuickAddTask,
  onOpenFull,
  onDelete,
}) => (
  <td
    data-testid={`lead-actions-cell-${lead.id}`}
    className={`lead-hover-actions lead-sticky-actions-col z-20 whitespace-nowrap px-3 text-center pt-2.5 ws-lg:pt-3 ${cellPy}`}
    style={{
      backgroundColor: "rgb(var(--card))",
      ...leadHoverVars(
        isInlineEditing ? `${leadColor}15` : `${leadColor}06`,
        isInlineEditing ? `${leadColor}15` : `${leadColor}12`,
      ),
    }}
  >
    {isInlineEditing ? (
      <div className="flex items-center justify-center gap-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSaveInline(lead.id);
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-emerald-500 text-white shadow transition-colors hover:bg-emerald-600"
          title={t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCancelInline();
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-slate-200 text-slate-600 shadow transition-colors hover:bg-slate-300"
          title={t("Cancel Inline Edit", "Zrušiť priamu úpravu", "Soron belüli szerkesztés megszakítása")}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    ) : (
      <div className="flex items-center justify-center gap-1">
        <button
          type="button"
          data-testid={`lead-quick-open-btn-${lead.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onQuickOpen(lead);
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-transparent text-slate-500 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600"
          title={t("Quick open", "Rýchlo otvoriť", "Gyors megnyitás")}
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
        </button>
        {canCreateTask && (
          <button
            type="button"
            data-testid={`lead-quick-task-btn-${lead.id}`}
            style={entityAccentStyle("tasks")}
            onClick={(e) => {
              e.stopPropagation();
              onQuickAddTask(lead);
            }}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-transparent text-entity-text transition-colors hover:border-entity-border hover:bg-entity-subtle"
            title={t("Quick add task", "Rýchlo pridať úlohu", "Gyors feladat hozzáadása")}
          >
            <ListPlus className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenFull(lead.id);
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-transparent text-blue-500 transition-colors hover:border-blue-200 hover:bg-blue-50"
          title={t("Open full detail", "Otvoriť detail leadu", "Lead részleteinek megnyitása")}
        >
          <Edit3 className="h-3.5 w-3.5" />
        </button>
        {canDelete && (
          <HoldToConfirmButton
            tone="danger"
            lang={systemLanguage}
            what={lead.name}
            onConfirm={() => onDelete(lead.id, lead.name)}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-rose-500 transition-colors hover:border-rose-200 hover:bg-rose-50"
            title={t("Delete Lead", "Odstrániť lead", "Lead törlése")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </HoldToConfirmButton>
        )}
      </div>
    )}
  </td>
);
