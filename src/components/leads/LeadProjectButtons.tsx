import React from "react";
import { ArrowRight, Briefcase } from "lucide-react";
import type { Lead, Project } from "../../types";
import { entityAccentStyle } from "../../utils/entityAccent";
import { projectsForLead } from "../../utils/projectAutoCreate";
import {
  projectDisplayName,
  projectStatusDotStyle,
  projectStatusLabel,
  type ProjectStatusDef,
} from "../../utils/projects";

/** The big "Open project" buttons above the lead's timeline, one per paired project; nothing when there is none. */
export const LeadProjectButtons: React.FC<{
  lead: Lead;
  projects: Project[];
  projectStatuses: readonly ProjectStatusDef[];
  onOpen: (projectId: string) => void;
  t: (en: string, sk: string, hu: string) => string;
}> = ({ lead, projects, projectStatuses, onOpen, t }) => {
  const linked = projectsForLead(projects, lead.id);
  if (linked.length === 0) return null;
  return (
    <div className="space-y-2 mb-4" style={entityAccentStyle("projects")} data-lead-project-buttons>
      {linked.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onOpen(p.id)}
          className="w-full flex items-center gap-3 px-4 py-3 rounded-lg bg-entity-solid hover:bg-entity-solid-hover text-white text-left shadow-xs transition-colors cursor-pointer"
        >
          <Briefcase className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-body font-semibold">{t("Open project", "Otvoriť projekt", "Projekt megnyitása")}</span>
            <span className="block text-caption truncate">
              {projectDisplayName(p, [lead], t("Untitled project", "Projekt bez názvu", "Névtelen projekt"))}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white text-slate-700 text-micro font-semibold shrink-0">
            <span className="h-2 w-2 rounded-full" style={projectStatusDotStyle(p.status, projectStatuses)} />
            {projectStatusLabel(p.status, t, projectStatuses)}
          </span>
          <ArrowRight className="h-5 w-5 shrink-0" />
        </button>
      ))}
    </div>
  );
};
