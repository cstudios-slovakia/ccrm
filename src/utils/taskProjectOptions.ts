import type { Lead, Project } from "../types";
import type { DropdownOption } from "../components/ui/CustomSelect";
import { projectDisplayName } from "./projects";
import type { Translate } from "./taskLabels";

/** The options of a task's "Project" picker: none, then every project by its display name. */
export const taskProjectOptions = (
  projects: Project[],
  leads: Lead[],
  t: Translate,
): DropdownOption[] => [
  { value: "", label: t("-- None --", "-- Žiadny --", "-- Nincs --") },
  ...projects.map((p) => ({
    value: p.id,
    label: projectDisplayName(p, leads, t("Untitled project", "Projekt bez názvu", "Névtelen projekt")),
  })),
];
