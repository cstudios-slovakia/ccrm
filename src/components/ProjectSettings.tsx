import React, { useEffect, useState } from "react";
import { SectionCard } from "./settings/SectionCard";
import * as Icons from "lucide-react";
import { Plus, Trash2, ArrowUp, ArrowDown, Save, X, Check, LayoutGrid, Rows3, ListTree, CalendarClock, Paperclip, FileText, SlidersHorizontal, History, ListChecks, GripVertical, Pencil } from "lucide-react";
import { CustomSelect } from "./ui/CustomSelect";
import { cn } from "../utils/cn";
import { ColorPicker } from "./ui/ColorPicker";
import type { Project, ProjectAutoCreateSettings, ProjectType, ProjectAttribute, ProjectAttributeType, ProjectFileField, TimelineEventType } from "../types";
import { DEFAULT_PROJECT_AUTO_CREATE, isProjectAutoCreateActive } from "../utils/projectAutoCreate";
import { DEFAULT_DEADLINE_WARNING_DAYS, normalizeDeadlineWarningDays, projectCountByType, projectTypeHasInvoiceDate } from "../utils/projects";
import type { Language } from "../utils/translations";
import { useUserPref } from "../utils/userPrefs";
import { registerPendingSave } from "../utils/pendingSaves";
import { useDragReorder } from "../hooks/useDragReorder";
import { moveRelative } from "../utils/reorder";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { runUndoable } from "../utils/undoable";
import { singleMessage, undoLabel } from "../utils/undoMessages";
import { PROJECT_AUTO_CREATE_ENABLED } from "../utils/featureFlags";
import { backdropDismiss, useOutsideDismiss } from "../hooks/useOutsideDismiss";
import { foldSearch } from "../utils/searchText";

// PROJECT_AUTO_CREATE_ENABLED lives in utils/featureFlags.ts (Settings reads it too).

interface ProjectSettingsProps {
  projectTypes: ProjectType[];
  setProjectTypes: React.Dispatch<React.SetStateAction<ProjectType[]>>;
  userLanguage: Language;
  canEdit: boolean;
  /** Rules for turning every incoming lead into a project. */
  projectAutoCreate?: ProjectAutoCreateSettings;
  setProjectAutoCreate?: React.Dispatch<React.SetStateAction<ProjectAutoCreateSettings>>;
  /** The interest categories a lead can carry, so each can be given its own project type. */
  leadCategories?: string[];
  /**
   * Open straight into the "create project type" form. Set by the projects list
   * when someone picks "New project type" from the + New Project dropdown,
   * which used to dead-end at "No types configured" with nowhere to go.
   */
  autoStartCreate?: boolean;
  /** Called once the request above has been honoured, so it fires only once. */
  onAutoStartCreateHandled?: () => void;
  /**
   * Every project, archived ones included. A type that still has projects
   * cannot be deleted (the server refuses it too), so its delete button is
   * disabled and says why.
   */
  projects?: Project[];
}

const ALL_LUCIDE_ICONS = Object.keys(Icons).filter(key => {
  return /^[A-Z][a-zA-Z0-9]*$/.test(key) && 
         key !== 'createReactComponent' &&
         key !== 'Icon';
});

const ATTRIBUTE_TYPES: { id: ProjectAttributeType; label: [string, string, string] }[] = [
  { id: "textfield", label: ["Text Field", "Textové pole", "Szövegmező"] },
  { id: "textarea", label: ["Text Area", "Textová oblasť", "Szövegterület"] },
  { id: "select", label: ["Dropdown Select", "Rozbaľovací zoznam", "Legördülő lista"] },
  { id: "date", label: ["Date", "Dátum", "Dátum"] },
  { id: "time", label: ["Time", "Čas", "Idő"] },
  { id: "datetime", label: ["Date & Time", "Dátum a čas", "Dátum és idő"] },
  { id: "number", label: ["Number", "Číslo", "Szám"] },
  { id: "money", label: ["Money (amount + currency)", "Suma (Čiastka + mena)", "Összeg (összeg + pénznem)"] },
  { id: "checkbox", label: ["Checkbox", "Zaškrtávacie pole", "Jelölőnégyzet"] },
  { id: "radio", label: ["Radio Button", "Prepínač", "Választógomb"] },
  { id: "files", label: ["File Upload", "Nahranie súboru", "Fájlfeltöltés"] },
  { id: "contact", label: ["Contact Picker", "Výber kontaktu", "Kapcsolatválasztó"] }
];

const OPTION_ATTR_TYPES: ProjectAttributeType[] = ["select", "radio", "checkbox"];
const isOptionAttrType = (type: ProjectAttributeType) => OPTION_ATTR_TYPES.includes(type);

/** The sections the project type editor is split into. */
type EditSection = "general" | "timeline" | "attributes" | "files";

/** The light switch that turns a built-in attribute on or off. */
const Switch: React.FC<{ checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }> = ({
  checked,
  onChange,
  disabled,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-all duration-150 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-entity-solid/40 focus-visible:ring-offset-2 ${
      checked ? "bg-entity-solid" : "bg-gray-300"
    } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer hover:opacity-90"}`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
        checked ? "translate-x-4" : "translate-x-0.5"
      }`}
    />
  </button>
);

/** Trimmed, non-empty, unique — what an option attribute actually stores. */
const cleanAttrOptions = (type: ProjectAttributeType, options: string[], draft = "") =>
  isOptionAttrType(type)
    ? Array.from(new Set([...options, draft].map(o => o.trim()).filter(Boolean)))
    : undefined;

/**
 * The option list of a select / radio / checkbox attribute: one input per
 * option plus an "Add" row for the next one. The unsubmitted draft is owned by
 * the parent so saving the attribute keeps what was typed but not yet added.
 * With `requiredOptions`, each option also gets its own "required" toggle.
 */
const AttrOptionsEditor: React.FC<{
  options: string[];
  onChange: (next: string[]) => void;
  draft: string;
  onDraftChange: (next: string) => void;
  requiredOptions?: string[];
  onRequiredChange?: (next: string[]) => void;
  t: (en: string, sk: string, hu: string) => string;
}> = ({ options, onChange, draft, onDraftChange, requiredOptions, onRequiredChange, t }) => {
  const trimmedDraft = draft.trim();
  const isDuplicate = !!trimmedDraft && options.some(o => o.trim() === trimmedDraft);

  const add = () => {
    if (!trimmedDraft || isDuplicate) return;
    onChange([...options, trimmedDraft]);
    onDraftChange("");
  };

  const rename = (index: number, value: string) => {
    const old = options[index];
    onChange(options.map((o, i) => (i === index ? value : o)));
    // A required option stays required under its new name.
    if (requiredOptions?.includes(old)) onRequiredChange?.(requiredOptions.map(o => (o === old ? value : o)));
  };

  const remove = (index: number) => {
    const old = options[index];
    onChange(options.filter((_, i) => i !== index));
    if (requiredOptions?.includes(old)) onRequiredChange?.(requiredOptions.filter(o => o !== old));
  };

  const toggleRequired = (opt: string) => {
    if (!requiredOptions) return;
    onRequiredChange?.(requiredOptions.includes(opt) ? requiredOptions.filter(o => o !== opt) : [...requiredOptions, opt]);
  };

  return (
    <div>
      <label className="block type-overline text-gray-400 mb-1">
        {t("Options", "Možnosti", "Opciók")}
      </label>
      <div className="space-y-1.5">
        {options.map((opt, index) => {
          const required = !!requiredOptions?.includes(opt);
          return (
            <div key={index} className="flex items-center gap-1.5">
              <input
                value={opt}
                onChange={e => rename(index, e.target.value)}
                aria-label={t(`Option ${index + 1}`, `Možnosť ${index + 1}`, `${index + 1}. opció`)}
                className="flex-1 min-w-0 px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white"
              />
              {requiredOptions && (
                <button
                  type="button"
                  aria-pressed={required}
                  onClick={() => toggleRequired(opt)}
                  title={t("Every project has to tick this box", "Každý projekt musí toto políčko zaškrtnúť", "Minden projektnek be kell jelölnie")}
                  className={cn(
                    "shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-caption font-bold transition-all duration-150 active:scale-95 cursor-pointer",
                    required
                      ? "bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100"
                      : "bg-white border-gray-200 text-gray-500 hover:border-gray-300 hover:text-gray-700"
                  )}
                >
                  {required ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  {t("Required", "Povinné", "Kötelező")}
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(index)}
                aria-label={t("Remove option", "Odstrániť možnosť", "Opció törlése")}
                className="shrink-0 p-1.5 hover:bg-rose-50 rounded-lg text-rose-600 transition-colors duration-150 active:scale-95 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        })}
        <div className="flex items-center gap-1.5">
          <input
            value={draft}
            onChange={e => onDraftChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t("New option", "Nová možnosť", "Új opció")}
            className={cn(
              "flex-1 min-w-0 px-3 py-2 rounded-md border text-ui font-semibold bg-white",
              isDuplicate ? "border-rose-300" : "border-gray-200"
            )}
          />
          <button
            type="button"
            onClick={add}
            disabled={!trimmedDraft || isDuplicate}
            className="shrink-0 flex items-center gap-1 px-3 py-2 rounded-md bg-entity-solid text-white font-bold text-ui hover:bg-entity-solid disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-150 active:scale-95 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("Add", "Pridať", "Hozzáadás")}
          </button>
        </div>
      </div>
      {isDuplicate && (
        <p className="text-micro font-medium text-rose-600 mt-1">
          {t("This option already exists.", "Táto možnosť už existuje.", "Ez az opció már létezik.")}
        </p>
      )}
      {requiredOptions && options.length > 0 && (
        <p className="text-micro font-medium text-gray-400 mt-1">
          {t(
            "Mark the boxes every project has to tick. The project shows how many are still unchecked.",
            "Označte políčka, ktoré musí každý projekt zaškrtnúť. Projekt zobrazí, koľko ich ešte nie je zaškrtnutých.",
            "Jelölje meg, mely négyzeteket kell minden projektnek bejelölnie. A projekt mutatja, hány nincs még bejelölve."
          )}
        </p>
      )}
    </div>
  );
};

export const ProjectSettings: React.FC<ProjectSettingsProps> = ({
  projectTypes,
  setProjectTypes,
  userLanguage,
  canEdit,
  projectAutoCreate = DEFAULT_PROJECT_AUTO_CREATE,
  setProjectAutoCreate,
  leadCategories = [],
  autoStartCreate = false,
  onAutoStartCreateHandled,
  projects = []
}) => {
  /* The view the projects screen opens on. The same preference the toggle in
     the list writes, deliberately: a separate stored default would sooner or
     later disagree with the toggle, and nobody could tell which one won. */
  const [projectsViewMode, setProjectsViewMode] = useUserPref("projectsViewMode");

  const t = (en: string, sk: string, hu: string) => userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  const attributeTypeLabel = (id: ProjectAttributeType) => {
    const entry = ATTRIBUTE_TYPES.find((a) => a.id === id);
    return entry ? t(entry.label[0], entry.label[1], entry.label[2]) : id;
  };

  const [editingType, setEditingType] = useState<ProjectType | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [editSection, setEditSection] = useState<EditSection>("general");
  // Attributes and file fields of a saved type that were removed but can still be
  // undone. The removal is only *shown* until the undo window closes, and applied
  // (and autosaved) when it does. The server keeps the stored values of a removed
  // attribute (it never drops the column), so adding it back under the same id
  // would bring them back; the type just stops showing it.
  const [pendingRemovedIds, setPendingRemovedIds] = useState<ReadonlySet<string>>(new Set());
  const hideRemoved = (id: string) => setPendingRemovedIds(prev => new Set(prev).add(id));
  const unhideRemoved = (id: string) => setPendingRemovedIds(prev => {
    const next = new Set(prev);
    next.delete(id);
    return next;
  });

  // Form states
  const [typeName, setTypeName] = useState("");
  const [typeDesc, setTypeDesc] = useState("");
  const [typeIcon, setTypeIcon] = useState("Briefcase");
  const [typeColor, setTypeColor] = useState("#a855f7"); // Default lavender
  const [hasTimeline, setHasTimeline] = useState(false);
  const [hasGantt, setHasGantt] = useState(false);
  const [hasTickets, setHasTickets] = useState(false);
  const [hasDeadline, setHasDeadline] = useState(false);
  const [hasInvoiceDate, setHasInvoiceDate] = useState(false);
  const [deadlineWarningDays, setDeadlineWarningDays] = useState(DEFAULT_DEADLINE_WARNING_DAYS);
  const [deadlineRequired, setDeadlineRequired] = useState(false);
  const [fileFields, setFileFields] = useState<ProjectFileField[]>([]);
  const [newFileFieldName, setNewFileFieldName] = useState("");
  const [attributes, setAttributes] = useState<ProjectAttribute[]>([]);
  // Timeline Custom Events states
  const [timelineEventTypes, setTimelineEventTypes] = useState<TimelineEventType[]>([]);
  const [selectedTeTypeId, setSelectedTeTypeId] = useState<string | null>(null);

  // Timeline Event Types builder state
  const [newTeTypeName, setNewTeTypeName] = useState("");
  const [newTeTypeColor, setNewTeTypeColor] = useState("#a855f7");
  const [newTeTypeIcon, setNewTeTypeIcon] = useState("Activity");
  const [isTeIconPickerOpen, setIsTeIconPickerOpen] = useState(false);
  const teIconPickerRef = React.useRef<HTMLDivElement>(null);
  useOutsideDismiss(isTeIconPickerOpen, teIconPickerRef, () => setIsTeIconPickerOpen(false));
  const [teIconSearchQuery, setTeIconSearchQuery] = useState("");

  // Timeline Attribute builder states
  const [newTeAttrName, setNewTeAttrName] = useState("");
  const [newTeAttrType, setNewTeAttrType] = useState<ProjectAttributeType>("textfield");
  const [newTeAttrRequired, setNewTeAttrRequired] = useState(false);
  const [newTeAttrOptions, setNewTeAttrOptions] = useState<string[]>([]);
  const [newTeAttrOptionDraft, setNewTeAttrOptionDraft] = useState("");

  // Attribute builder states
  const [newAttrName, setNewAttrName] = useState("");
  const [newAttrType, setNewAttrType] = useState<ProjectAttributeType>("textfield");
  const [newAttrRequired, setNewAttrRequired] = useState(false);
  const [newAttrOptions, setNewAttrOptions] = useState<string[]>([]);
  const [newAttrOptionDraft, setNewAttrOptionDraft] = useState("");
  // A checkbox attribute's options every project has to tick.
  const [newAttrRequiredOptions, setNewAttrRequiredOptions] = useState<string[]>([]);
  const [editingAttrId, setEditingAttrId] = useState<string | null>(null);
  const [editingTeAttrId, setEditingTeAttrId] = useState<string | null>(null);

  const [iconSearchQuery, setIconSearchQuery] = useState("");
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);

  const colors = [
    "#a855f7", // Lavender
    "#3b82f6", // Blue
    "#10b981", // Emerald
    "#f59e0b", // Amber
    "#ef4444", // Red
    "#ec4899", // Pink
    "#06b6d4"  // Cyan
  ];

  const handleStartCreate = () => {
    setTypeName("");
    setTypeDesc("");
    setTypeIcon("Briefcase");
    setTypeColor("#a855f7");
    setHasTimeline(false);
    setHasGantt(false);
    setHasTickets(false);
    setHasDeadline(false);
    setHasInvoiceDate(false);
    setDeadlineWarningDays(DEFAULT_DEADLINE_WARNING_DAYS);
    setDeadlineRequired(false);
    setFileFields([]);
    setNewFileFieldName("");
    setNewTeTypeName("");
    setAttributes([]);
    setTimelineEventTypes([]);
    setSelectedTeTypeId(null);
    setEditSection("general");
    setIsCreating(true);
    setEditingType(null);
    resetAttrForm();
    resetTeAttrForm();
  };

  /* The projects list can ask for the create form directly — see autoStartCreate.
     The request is acknowledged straight away so it fires once and does not
     re-open the form every time this component re-renders. */
  useEffect(() => {
    if (!autoStartCreate || !canEdit) return;
    handleStartCreate();
    onAutoStartCreateHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartCreate, canEdit]);

  const handleStartEdit = (type: ProjectType) => {
    setEditingType(type);
    setTypeName(type.name);
    setTypeDesc(type.description);
    setTypeIcon(type.icon);
    setTypeColor(type.color);
    setHasTimeline(type.hasTimeline);
    setHasGantt(type.hasGantt);
    setHasTickets(!!type.hasTickets);
    setHasDeadline(!!type.hasDeadline);
    // A type saved before the switch was split off showed the date with its deadline.
    setHasInvoiceDate(projectTypeHasInvoiceDate(type));
    // A type saved before deadlines existed has no window of its own; offer the
    // default rather than 0, which would read as "never warn me early".
    setDeadlineWarningDays(
      type.hasDeadline ? normalizeDeadlineWarningDays(type.deadlineWarningDays) : DEFAULT_DEADLINE_WARNING_DAYS
    );
    setDeadlineRequired(!!type.deadlineRequired);
    setFileFields(type.fileFields || []);
    setNewFileFieldName("");
    setNewTeTypeName("");
    setEditSection("general");
    setAttributes(type.attributes || []);
    setTimelineEventTypes(type.timelineEventTypes || []);
    setSelectedTeTypeId(type.timelineEventTypes && type.timelineEventTypes.length > 0 ? type.timelineEventTypes[0].id : null);
    setIsCreating(false);
    resetAttrForm();
    resetTeAttrForm();
  };

  const resetAttrForm = () => {
    setNewAttrName("");
    setNewAttrType("textfield");
    setNewAttrRequired(false);
    setNewAttrOptions([]);
    setNewAttrOptionDraft("");
    setNewAttrRequiredOptions([]);
    setEditingAttrId(null);
  };

  const resetTeAttrForm = () => {
    setNewTeAttrName("");
    setNewTeAttrType("textfield");
    setNewTeAttrRequired(false);
    setNewTeAttrOptions([]);
    setNewTeAttrOptionDraft("");
    setEditingTeAttrId(null);
  };

  const warnAttrTypeChange = (from: ProjectAttributeType, to: ProjectAttributeType, persisted: boolean) => {
    if (from === to || !persisted) return true;
    return window.confirm(t(
      "WARNING: Changing this attribute's type can lead to data loss on existing projects. Do you want to proceed?",
      "VAROVANIE: Zmena typu tohto atribútu môže viesť k strate údajov v existujúcich projektoch. Chcete pokračovať?",
      "FIGYELMEZTETÉS: Az attribútum típusának megváltoztatása adatvesztéshez vezethet a meglévő projekteknél. Folytatja?"
    ));
  };

  const handleStartEditAttribute = (attr: ProjectAttribute) => {
    setEditingAttrId(attr.id);
    setNewAttrName(attr.name);
    setNewAttrType(attr.type);
    setNewAttrRequired(!!attr.required);
    setNewAttrOptions(attr.options || []);
    setNewAttrOptionDraft("");
    setNewAttrRequiredOptions(attr.requiredOptions || []);
  };

  const handleAttrFormTypeChange = (next: ProjectAttributeType) => {
    const persisted = !!editingAttrId && !!editingType?.attributes?.some(a => a.id === editingAttrId);
    if (!warnAttrTypeChange(newAttrType, next, persisted)) return;
    setNewAttrType(next);
  };

  /** The attribute list with the add/edit form applied — also used by Save Project
      Type, so an attribute filled in but never added is not silently dropped. */
  const applyAttrForm = (list: ProjectAttribute[]): ProjectAttribute[] => {
    const name = newAttrName.trim();
    if (!name) return list;
    const options = cleanAttrOptions(newAttrType, newAttrOptions, newAttrOptionDraft);
    // Only boxes that still exist: a renamed or deleted option drops out.
    const requiredOptions = newAttrType === "checkbox" && options
      ? Array.from(new Set(newAttrRequiredOptions.map(o => o.trim()))).filter(o => options.includes(o))
      : [];
    // Checkbox attributes are required per option only; drop any attribute-level flag.
    const required = newAttrType === "checkbox" ? false : newAttrRequired;
    if (editingAttrId) {
      return list.map(a => a.id === editingAttrId
        ? { ...a, name, type: newAttrType, required, options, requiredOptions }
        : a);
    }
    return [...list, {
      id: "attr_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
      name,
      type: newAttrType,
      required,
      options,
      requiredOptions
    }];
  };

  const handleSaveAttribute = () => {
    if (!newAttrName.trim()) return;
    setAttributes(applyAttrForm(attributes));
    resetAttrForm();
  };

  const handleRemoveAttribute = (attrId: string) => {
    if (!editingType) {
      // A type that has not been saved yet: a draft, nothing to lose.
      if (editingAttrId === attrId) resetAttrForm();
      setAttributes(prev => prev.filter(a => a.id !== attrId));
      return;
    }
    const attr = attributes.find(a => a.id === attrId);
    if (!attr) return;
    if (editingAttrId === attrId) resetAttrForm();
    const typeId = editingType.id;
    runUndoable({
      message: singleMessage(userLanguage, "attribute", "delete", attr.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => hideRemoved(attrId),
      revert: () => unhideRemoved(attrId),
      // Applied here, once Undo is no longer possible. The persisted type is
      // written directly: the editor may be gone by then.
      onCommit: () => {
        unhideRemoved(attrId);
        setAttributes(prev => prev.filter(a => a.id !== attrId));
        setProjectTypes(prev => prev.map(pt => pt.id === typeId
          ? { ...pt, attributes: (pt.attributes || []).filter(a => a.id !== attrId) }
          : pt));
      },
    });
  };

  const handleAddFileField = () => {
    const name = newFileFieldName.trim();
    if (!name) return;
    if (fileFields.some(f => f.name.toLowerCase() === name.toLowerCase())) return;
    // The prefix keeps a slot's data column from ever colliding with an attribute's.
    const id = "file_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    setFileFields(prev => [...prev, { id, name }]);
    setNewFileFieldName("");
  };

  const handleRemoveFileField = (fieldId: string) => {
    const field = fileFields.find(f => f.id === fieldId);
    if (!field) return;
    // A slot that was already saved has uploads behind it; one added in this
    // session has nothing to lose.
    if (!editingType?.fileFields?.some(f => f.id === fieldId)) {
      setFileFields(prev => prev.filter(f => f.id !== fieldId));
      return;
    }
    const typeId = editingType.id;
    runUndoable({
      message: singleMessage(userLanguage, "fileField", "delete", field.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => hideRemoved(fieldId),
      revert: () => unhideRemoved(fieldId),
      // Waits for the undo window to close, like handleRemoveAttribute. The
      // server keeps the slot's column, so its uploads stay stored.
      onCommit: () => {
        unhideRemoved(fieldId);
        setFileFields(prev => prev.filter(f => f.id !== fieldId));
        setProjectTypes(prev => prev.map(pt => pt.id === typeId
          ? { ...pt, fileFields: (pt.fileFields || []).filter(f => f.id !== fieldId) }
          : pt));
      },
    });
  };

  /* Drag-and-drop reordering of the custom attributes — see useDragReorder. */
  const attrDrag = useDragReorder({
    enabled: canEdit,
    onMove: (dragId, targetId, position) =>
      setAttributes(prev => moveRelative(prev, a => a.id, dragId, targetId, position)),
  });

  const handleMoveAttribute = (index: number, direction: "up" | "down") => {
    const nextIndex = direction === "up" ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= attributes.length) return;
    const nextAttrs = [...attributes];
    const temp = nextAttrs[index];
    nextAttrs[index] = nextAttrs[nextIndex];
    nextAttrs[nextIndex] = temp;
    setAttributes(nextAttrs);
  };

  const handleAddTeType = () => {
    if (!newTeTypeName.trim()) return;
    if (timelineEventTypes.some(t => t.name.toLowerCase() === newTeTypeName.trim().toLowerCase())) return;
    const newId = "tet_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const newTeType: TimelineEventType = {
      id: newId,
      name: newTeTypeName.trim(),
      color: newTeTypeColor,
      icon: newTeTypeIcon,
      attributes: []
    };
    setTimelineEventTypes(prev => [...prev, newTeType]);
    setSelectedTeTypeId(newId);
    setNewTeTypeName("");
    setNewTeTypeColor("#a855f7");
    setNewTeTypeIcon("Activity");
  };

  const handleStartEditTimelineAttribute = (attr: ProjectAttribute) => {
    setEditingTeAttrId(attr.id);
    setNewTeAttrName(attr.name);
    setNewTeAttrType(attr.type);
    setNewTeAttrRequired(!!attr.required);
    setNewTeAttrOptions(attr.options || []);
    setNewTeAttrOptionDraft("");
  };

  const handleTeAttrFormTypeChange = (next: ProjectAttributeType) => {
    const persisted = !!editingTeAttrId && !!editingType?.timelineEventTypes?.some(et =>
      et.attributes.some(a => a.id === editingTeAttrId)
    );
    if (!warnAttrTypeChange(newTeAttrType, next, persisted)) return;
    setNewTeAttrType(next);
  };

  /** The event types with the timeline-attribute form applied — like
      applyAttrForm, so Save and Close keep one filled in but never added. */
  const applyTeAttrForm = (list: TimelineEventType[]): TimelineEventType[] => {
    const name = newTeAttrName.trim();
    if (!selectedTeTypeId || !name) return list;
    const options = cleanAttrOptions(newTeAttrType, newTeAttrOptions, newTeAttrOptionDraft);
    if (editingTeAttrId) {
      return list.map(t => t.id !== selectedTeTypeId ? t : {
        ...t,
        attributes: t.attributes.map(a => a.id === editingTeAttrId
          ? { ...a, name, type: newTeAttrType, required: newTeAttrRequired, options }
          : a)
      });
    }
    const newAttr: ProjectAttribute = {
      id: "tattr_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
      name,
      type: newTeAttrType,
      required: newTeAttrRequired,
      options
    };
    return list.map(t => t.id === selectedTeTypeId ? { ...t, attributes: [...t.attributes, newAttr] } : t);
  };

  const handleSaveTimelineAttribute = () => {
    if (!selectedTeTypeId || !newTeAttrName.trim()) return;
    setTimelineEventTypes(applyTeAttrForm(timelineEventTypes));
    resetTeAttrForm();
  };

  const handleRemoveTimelineAttribute = (attrId: string) => {
    if (!selectedTeTypeId) return;
    const teTypeId = selectedTeTypeId;
    const dropFrom = (types: typeof timelineEventTypes) => types.map(t => t.id === teTypeId
      ? { ...t, attributes: t.attributes.filter((a: ProjectAttribute) => a.id !== attrId) }
      : t);
    if (editingTeAttrId === attrId) resetTeAttrForm();
    if (!editingType) {
      setTimelineEventTypes(prev => dropFrom(prev));
      return;
    }
    const attr = timelineEventTypes.find(t => t.id === teTypeId)?.attributes.find((a: ProjectAttribute) => a.id === attrId);
    if (!attr) return;
    const typeId = editingType.id;
    runUndoable({
      message: singleMessage(userLanguage, "attribute", "delete", attr.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => hideRemoved(attrId),
      revert: () => unhideRemoved(attrId),
      // Wipes the stored values — applied only once Undo is no longer possible.
      onCommit: () => {
        unhideRemoved(attrId);
        setTimelineEventTypes(prev => dropFrom(prev));
        setProjectTypes(prev => prev.map(pt => pt.id === typeId
          ? { ...pt, timelineEventTypes: dropFrom((pt.timelineEventTypes || []) as typeof timelineEventTypes) as any }
          : pt));
      },
    });
  };

  // A timeline event type of a saved project type: removing it drops the values
  // stored under its attributes, so — like attributes — it is only hidden until
  // the undo window closes.
  const handleRemoveTimelineEventType = (etId: string) => {
    const et = timelineEventTypes.find(x => x.id === etId);
    if (!et) return;
    const wasSelected = selectedTeTypeId === etId;
    const fallbackId = timelineEventTypes.find(x => x.id !== etId)?.id || null;
    const dropFrom = <T extends { id: string }>(list: T[]) => list.filter(x => x.id !== etId);
    if (!editingType) {
      if (wasSelected) setSelectedTeTypeId(fallbackId);
      setTimelineEventTypes(prev => dropFrom(prev));
      return;
    }
    const typeId = editingType.id;
    runUndoable({
      message: singleMessage(userLanguage, "eventType", "delete", et.name),
      undoLabel: undoLabel(userLanguage),
      apply: () => {
        hideRemoved(etId);
        if (wasSelected) setSelectedTeTypeId(fallbackId);
      },
      revert: () => {
        unhideRemoved(etId);
        if (wasSelected) setSelectedTeTypeId(etId);
      },
      onCommit: () => {
        unhideRemoved(etId);
        setTimelineEventTypes(prev => dropFrom(prev));
        setProjectTypes(prev => prev.map(pt => pt.id === typeId
          ? { ...pt, timelineEventTypes: dropFrom(pt.timelineEventTypes || []) }
          : pt));
      },
    });
  };

  const handleMoveTimelineAttribute = (index: number, direction: "up" | "down") => {
    if (!selectedTeTypeId) return;
    setTimelineEventTypes(prev => prev.map(t => {
      if (t.id === selectedTeTypeId) {
        const nextList = [...t.attributes];
        const targetIndex = direction === "up" ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= nextList.length) return t;
        const temp = nextList[index];
        nextList[index] = nextList[targetIndex];
        nextList[targetIndex] = temp;
        return { ...t, attributes: nextList };
      }
      return t;
    }));
  };

  /** The type as the editor currently holds it. */
  const buildType = (id: string, attrs: ProjectAttribute[] = attributes): ProjectType => ({
      id,
      name: typeName.trim(),
      description: typeDesc.trim(),
      icon: typeIcon,
      color: typeColor,
      hasTimeline,
      hasGantt,
      hasTickets,
      hasDeadline,
      hasInvoiceDate,
      // Only meaningful while deadlines are on. Storing 0 for a type with them
      // off keeps the saved shape identical whichever way the switch was flipped.
      deadlineWarningDays: hasDeadline ? normalizeDeadlineWarningDays(deadlineWarningDays) : 0,
      deadlineRequired: hasDeadline && deadlineRequired,
      // Default files have no on/off switch any more, and none is required.
      // hasFiles stays true so the server keeps treating the slots as live.
      hasFiles: true,
      fileFields: fileFields.map(({ id, name }) => ({ id, name })),
      attributes: attrs,
      timelineEventTypes
  });

  /** Something typed into one of the editor's own add forms but not added. */
  const hasPendingSubForm = () =>
    !!newAttrName.trim() || !!newTeTypeName.trim() || !!newTeAttrName.trim() || !!newFileFieldName.trim();

  /** The type with every add form applied: a custom attribute, a timeline event
      type, a timeline attribute or a file slot filled in but not added yet.
      Save, Close and leaving the screen keep them instead of dropping them. */
  const buildTypeWithForms = (id: string): ProjectType => {
    let eventTypes = applyTeAttrForm(timelineEventTypes);
    const teName = newTeTypeName.trim();
    if (teName && !eventTypes.some(et => et.name.toLowerCase() === teName.toLowerCase())) {
      eventTypes = [...eventTypes, {
        id: "tet_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
        name: teName,
        color: newTeTypeColor,
        icon: newTeTypeIcon,
        attributes: []
      }];
    }
    const fileName = newFileFieldName.trim();
    const files = fileName && !fileFields.some(f => f.name.toLowerCase() === fileName.toLowerCase())
      ? [...fileFields, { id: "file_" + Date.now() + "_" + Math.floor(Math.random() * 1000), name: fileName }]
      : fileFields;
    return {
      ...buildType(id, applyAttrForm(attributes)),
      fileFields: files.map(({ id: fid, name }) => ({ id: fid, name })),
      timelineEventTypes: eventTypes
    };
  };

  /** Writes a type into the list: replaces the stored one, or appends a new one.
      Only a create appends — an autosave or close flush for a type deleted in
      the meantime (another device) must not bring it back. */
  const writeType = (next: ProjectType, create = false) => {
    setProjectTypes(prev => {
      const exists = prev.some(t => t.id === next.id);
      if (!exists && !create) return prev;
      if (exists) {
        // The list's column layout is edited from the projects table's View
        // menu, not here — carry whatever it holds now through the save.
        return prev.map(t => t.id === next.id ? { ...next, listColumns: t.listColumns } : t);
      } else {
        return [...prev, next];
      }
    });
  };

  /* ── Autosave (existing types) ─────────────────────────────────────────────
     An attribute's own "Add" / "Save changes" button used to change only this
     editor's draft; the type was written by "Save Project Type" alone, and
     closing the editor or going back threw the draft away without a word — so
     an attribute that looked saved was gone after a reload. An existing type
     now saves itself like the project view does: every change is written after
     a short pause, and one still waiting when the editor closes goes out on the
     way. A type being created has no record yet and keeps its Save button. */
  const autosaveBaselineRef = React.useRef<string | null>(null);
  const pendingTypeRef = React.useRef<ProjectType | null>(null);
  const writeTypeRef = React.useRef(writeType);
  writeTypeRef.current = writeType;

  const flushPendingType = React.useCallback(() => {
    const pending = pendingTypeRef.current;
    if (!pending) return;
    pendingTypeRef.current = null;
    writeTypeRef.current(pending);
  }, []);

  // Leaving the settings screen altogether (another settings tab, another
  // module, browser back) must not drop the last change — nor an add form
  // filled in but not added, which Close keeps too.
  const leaveEditorRef = React.useRef<() => void>(() => {});
  leaveEditorRef.current = () => {
    if (editingType && !isCreating && hasPendingSubForm()) {
      pendingTypeRef.current = null;
      writeType(buildTypeWithForms(editingType.id));
    } else {
      flushPendingType();
    }
  };
  useEffect(() => () => leaveEditorRef.current(), []);
  // A reload or a closed tab inside the pause writes it too.
  useEffect(() => registerPendingSave({
    isPending: () => pendingTypeRef.current !== null,
    flush: flushPendingType,
  }), [flushPendingType]);

  const editingTypeId = editingType?.id ?? null;
  useEffect(() => {
    autosaveBaselineRef.current = null;
    pendingTypeRef.current = null;
  }, [editingTypeId]);

  useEffect(() => {
    if (!editingTypeId || !typeName.trim()) return;
    const next = buildType(editingTypeId);
    const sig = JSON.stringify(next);
    // The first render after opening is the stored type itself, not an edit.
    if (autosaveBaselineRef.current === null) {
      autosaveBaselineRef.current = sig;
      return;
    }
    if (sig === autosaveBaselineRef.current) {
      pendingTypeRef.current = null;
      return;
    }
    pendingTypeRef.current = next;
    const timer = window.setTimeout(() => {
      autosaveBaselineRef.current = sig;
      flushPendingType();
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingTypeId, typeName, typeDesc, typeIcon, typeColor, hasTimeline, hasGantt, hasTickets, hasDeadline, hasInvoiceDate,
      deadlineWarningDays, deadlineRequired, fileFields, attributes, timelineEventTypes]);

  /** Something typed into the create form that Save would keep. */
  const hasUnsavedNewType = () => isCreating && (
    !!typeName.trim() || !!typeDesc.trim() || attributes.length > 0 || hasPendingSubForm()
    || timelineEventTypes.length > 0 || fileFields.length > 0
  );

  /** Close the editor. An existing type's last change is written first; a new
      type that was never saved is only thrown away after asking. */
  const handleCloseEditor = () => {
    if (hasUnsavedNewType() && !window.confirm(t(
      "This project type has not been saved yet. Discard it?",
      "Tento typ projektu ešte nie je uložený. Zahodiť ho?",
      "Ez a projekt típus még nincs mentve. Elveti?"
    ))) return;
    if (!isCreating) leaveEditorRef.current();
    setIsCreating(false);
    setEditingType(null);
  };

  const handleSaveType = () => {
    if (!typeName.trim()) {
      setEditSection("general");
      alert(t("Name is required", "Názov je povinný", "Név megadása kötelező"));
      return;
    }

    pendingTypeRef.current = null;
    writeType(buildTypeWithForms(editingType?.id || "pt_" + Date.now()), isCreating);

    setIsCreating(false);
    setEditingType(null);

    (window as any).showToast(
      t("Project type saved successfully!", "Projektový typ bol úspešne uložený!", "Projekt típus sikeresen mentve!")
    );
  };

  // A type is a template: its projects must outlive it. A type still used by any
  // project (archived ones included) cannot be deleted — the server refuses it as
  // well — so its projects have to be moved to another type or deleted first.
  const projectsByType = React.useMemo(() => projectCountByType(projects), [projects]);
  const typeDeleteBlockedReason = (typeId: string): string | undefined => {
    const n = projectsByType.get(typeId) ?? 0;
    if (n === 0) return undefined;
    return t(
      `${n} ${n === 1 ? "project uses" : "projects use"} this type. Move them to another type or delete them first.`,
      `Tento typ používa ${n} ${n === 1 ? "projekt" : n < 5 ? "projekty" : "projektov"}. Najprv ich presuňte na iný typ alebo vymažte.`,
      `${n} projekt használja ezt a típust. Előbb helyezze át őket egy másik típusba, vagy törölje őket.`
    );
  };

  // Deleting an unused type also drops its (empty) data tables on the server, so
  // the delete is held back until the undo window closes.
  const deleteTypeWithUndo = (typeId: string, extra?: { apply: () => void }) => {
    const target = projectTypes.find(pt => pt.id === typeId);
    if (!target) return;
    const blocked = typeDeleteBlockedReason(typeId);
    if (blocked) {
      (window as any).showToast?.(blocked, "warning");
      return;
    }
    deleteRecordsWithUndo({
      collection: "projectTypes",
      allRecords: projectTypes,
      targets: [target],
      setRecords: setProjectTypes,
      lang: userLanguage,
      entity: "projectType",
      titleOf: pt => pt.name,
      applyExtra: extra?.apply,
    });
  };

  const handleDeleteType = (typeId: string) => {
    deleteTypeWithUndo(typeId);
  };

  /** Delete straight from the editor, so removing a type doesn't need a trip
      back to the list. Only offered while editing an existing type — one
      being created has nothing saved yet to delete. */
  const handleDeleteEditingType = () => {
    if (!editingType) return;
    deleteTypeWithUndo(editingType.id, {
      apply: () => {
        pendingTypeRef.current = null;
        setIsCreating(false);
        setEditingType(null);
      },
    });
  };

  const renderIcon = (iconName: string, className?: string) => {
    const IconComponent = (Icons as any)[iconName];
    if (IconComponent) return <IconComponent className={className} />;
    return <Icons.Briefcase className={className} />;
  };

  const filteredIcons = ALL_LUCIDE_ICONS.filter(icon => 
    foldSearch(icon).includes(foldSearch(iconSearchQuery))
  ).slice(0, 48);

  if (isCreating || editingType) {
    return (
      <SectionCard
        title={isCreating ? t("Create Project Type", "Vytvoriť typ projektu", "Projekt típus létrehozása") : t("Edit Project Type", "Upraviť typ projektu", "Projekt típus szerkesztése")}
        action={
<button
            onClick={handleCloseEditor}
            className="p-2 rounded-md hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
}
      >
        {/* Section tabs */}
        <div role="tablist" className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-gray-100 border border-gray-200 select-none w-fit max-w-full">
          {([
            { id: "general", Icon: SlidersHorizontal, label: t("General", "Všeobecné", "Általános"), count: null },
            { id: "timeline", Icon: History, label: t("Timeline", "Časová os", "Idővonal"), count: hasTimeline ? timelineEventTypes.length : null },
            { id: "attributes", Icon: ListChecks, label: t("Attributes", "Atribúty", "Attribútumok"), count: attributes.length + (hasDeadline ? 1 : 0) + (hasInvoiceDate ? 1 : 0) },
            { id: "files", Icon: Paperclip, label: t("Files", "Súbory", "Fájlok"), count: fileFields.length },
          ] as { id: EditSection; Icon: React.ComponentType<{ className?: string }>; label: string; count: number | null }[]).map(({ id, Icon, label, count }) => {
            const active = editSection === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setEditSection(id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md type-overline transition-all duration-150 active:scale-95 cursor-pointer ${
                  active ? "bg-white text-entity-text shadow-xs" : "text-gray-500 hover:text-gray-700 hover:bg-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
                {count !== null && count > 0 && (
                  <span className={`min-w-[1.25rem] px-1.5 py-0.5 rounded-full text-micro leading-none text-center transition-colors duration-150 ${
                    active ? "bg-entity-soft text-entity-text" : "bg-gray-200 text-gray-500"
                  }`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {editSection === "general" && (
          <div className="space-y-4 max-w-2xl animate-fade-in">
            <div>
              <label className="block text-ui font-heading font-bold text-gray-400 mb-1.5">
                {t("Type Name", "Názov typu", "Típus neve")}
              </label>
              <input
                disabled={!canEdit}
                value={typeName}
                onChange={e => setTypeName(e.target.value)}
                placeholder={t("e.g. Construction Project", "napr. Stavebný projekt", "pl. Építési projekt")}
                className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-entity-solid/25 focus:border-entity-border text-body font-semibold text-gray-800 bg-white"
              />
            </div>

            <div>
              <label className="block text-ui font-heading font-bold text-gray-400 mb-1.5">
                {t("Description", "Popis", "Leírás")}
              </label>
              <textarea
                disabled={!canEdit}
                value={typeDesc}
                onChange={e => setTypeDesc(e.target.value)}
                placeholder={t("Describe the purpose of this project type...", "Popíšte účel tohto typu projektu...", "Írja le a projekt típus célját...")}
                rows={3}
                className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-entity-solid/25 focus:border-entity-border text-body font-semibold text-gray-800 bg-white resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              {/* Icon Picker Toggle */}
              <div>
                <label className="block text-ui font-heading font-bold text-gray-400 mb-1.5">
                  {t("Icon", "Ikona", "Ikon")}
                </label>
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setIsIconPickerOpen(true)}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-lg border border-gray-200 text-body font-semibold text-gray-700 bg-white hover:bg-gray-50 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {renderIcon(typeIcon, "h-5 w-5 text-entity-text")}
                    {typeIcon}
                  </span>
                  <Icons.ChevronDown className="h-4 w-4 text-gray-400" />
                </button>
              </div>

              {/* Color Picker */}
              <div>
                <label className="block text-ui font-heading font-bold text-gray-400 mb-1.5">
                  {t("Theme Color", "Farba témy", "Téma színe")}
                </label>
                <div className="flex items-center gap-2 py-1">
                  {colors.map(c => (
                    <button
                      key={c}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setTypeColor(c)}
                      className="h-8 w-8 rounded-full border-2 transition-all relative"
                      style={{
                        backgroundColor: c,
                        borderColor: typeColor === c ? "#000" : "transparent"
                      }}
                    >
                      {typeColor === c && (
                        <Icons.Check className="h-4 w-4 text-white absolute inset-0 m-auto" />
                      )}
                    </button>
                  ))}
                  <ColorPicker variant="palette" value={typeColor} onChange={setTypeColor} disabled={!canEdit} className="h-8 w-8 p-1" />
                </div>
              </div>
            </div>

            {/* Optional Modules */}
            <div className="space-y-3 pt-2">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={hasGantt}
                  onChange={e => setHasGantt(e.target.checked)}
                  className="h-4.5 w-4.5 rounded border-gray-300 text-entity-text focus:ring-entity-solid/25"
                />
                <span className="text-body font-semibold text-gray-700">
                  {t("Enable Gantt Chart (project roadmap)", "Povoliť Ganttov diagram", "Gantt diagram engedélyezése")}
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={hasTickets}
                  onChange={e => setHasTickets(e.target.checked)}
                  className="h-4.5 w-4.5 mt-0.5 rounded border-gray-300 text-entity-text focus:ring-entity-solid/25"
                />
                <span className="flex flex-col">
                  <span className="text-body font-semibold text-gray-700">
                    {t(
                      "Enable Support Tickets & Floating HTML Widget",
                      "Povoliť support tikety a plávajúci HTML widget",
                      "Támogatási jegyek és lebegő HTML widget engedélyezése"
                    )}
                  </span>
                  <span className="text-caption font-medium text-gray-400">
                    {t(
                      "Projects of this type get a Tickets & Widget tab with an embeddable issue reporter, domain/email whitelists, and a public status URL.",
                      "Projekty tohto typu dostanú kartu Tikety & Widget s HTML kódom na vloženie, whitelistom domén/e-mailov a verejnou status URL.",
                      "Az ilyen típusú projektek Jegyek & Widget fület kapnak beágyazható HTML kóddal, domain/e-mail whitelisttel és nyilvános státusz URL-lel."
                    )}
                  </span>
                </span>
              </label>
            </div>
          </div>
        )}

        {editSection === "timeline" && (
          <div className="space-y-4 max-w-3xl animate-fade-in">
            <label className="flex items-start gap-3 cursor-pointer w-fit">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={hasTimeline}
                onChange={e => setHasTimeline(e.target.checked)}
                className="h-4.5 w-4.5 mt-0.5 rounded border-gray-300 text-entity-text focus:ring-entity-solid/25"
              />
              <span className="flex flex-col">
                <span className="text-body font-semibold text-gray-700">
                  {t("Allow timeline", "Povoliť časovú os", "Idővonal engedélyezése")}
                </span>
                <span className="text-caption font-medium text-gray-400">
                  {t(
                    "Projects of this type get a Timeline tab for logging events.",
                    "Projekty tohto typu dostanú kartu Časová os na zaznamenávanie udalostí.",
                    "Az ilyen típusú projektek Idővonal fület kapnak az események rögzítéséhez.",
                  )}
                </span>
              </span>
            </label>

            {/* The rest of the timeline settings stay in view while it is off —
                inactive, so what switching it on brings is never hidden. */}
            <fieldset
              disabled={!hasTimeline}
              aria-disabled={!hasTimeline}
              className={`min-w-0 transition-opacity duration-150 ${hasTimeline ? "" : "opacity-50 pointer-events-none select-none"}`}
            >
              <div className="space-y-3 pt-4 border-t border-gray-200">
                <label className="block text-ui font-heading font-bold text-gray-400">
                  {t("Timeline Event Types", "Typy udalostí časovej osi", "Idővonal eseménytípusok")}
                </label>

                {/* Input for Name, Color, and Icon picker */}
                <div className="space-y-3 bg-gray-50 p-3.5 rounded-lg border border-gray-200 text-left">
                  <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block type-overline text-gray-400 mb-1">
                        {t("Event Type Name", "Názov typu udalosti", "Eseménytípus neve")}
                      </label>
                      <input
                        value={newTeTypeName}
                        onChange={e => setNewTeTypeName(e.target.value)}
                        placeholder={t("e.g. Measurement, Site Survey, Offer", "napr. Zameranie, Obhliadka, Ponuka", "pl. Felmérés, Helyszíni szemle, Ajánlat")}
                        className="w-full px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white"
                      />
                    </div>

                    <div>
                      <label className="block type-overline text-gray-400 mb-1">
                        {t("Icon", "Ikona", "Ikon")}
                      </label>
                      <div className="relative" ref={teIconPickerRef}>
                        <button
                          type="button"
                          onClick={() => setIsTeIconPickerOpen(!isTeIconPickerOpen)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            {renderIcon(newTeTypeIcon, "h-4 w-4 text-purple-600")}
                            <span>{newTeTypeIcon}</span>
                          </div>
                          <span className="text-gray-400">▼</span>
                        </button>

                        {isTeIconPickerOpen && (
                          <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-xs p-3 space-y-3 max-h-60 overflow-y-auto">
                            <input
                              type="text"
                              value={teIconSearchQuery}
                              onChange={e => setTeIconSearchQuery(e.target.value)}
                              placeholder={t("Search icons...", "Hľadať ikonu...", "Ikon keresése...")}
                              className="w-full px-2.5 py-1.5 rounded-md border border-gray-200 text-ui font-semibold bg-gray-50"
                            />
                            <div className="grid grid-cols-6 gap-2">
                              {ALL_LUCIDE_ICONS.filter(icon =>
                                foldSearch(icon).includes(foldSearch(teIconSearchQuery))
                              ).slice(0, 36).map(iconName => {
                                const IconComp = (Icons as any)[iconName];
                                if (!IconComp) return null;
                                return (
                                  <button
                                    key={iconName}
                                    type="button"
                                    onClick={() => {
                                      setNewTeTypeIcon(iconName);
                                      setIsTeIconPickerOpen(false);
                                    }}
                                    className={`p-2 rounded-lg hover:bg-gray-100 flex items-center justify-center cursor-pointer ${
                                      newTeTypeIcon === iconName ? "bg-purple-50 border border-purple-200 text-purple-600" : "text-gray-500"
                                    }`}
                                    title={iconName}
                                  >
                                    <IconComp className="h-4 w-4" />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block type-overline text-gray-400 mb-1">
                      {t("Theme Color", "Farba témy", "Téma színe")}
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {colors.map(c => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setNewTeTypeColor(c)}
                            className="h-6 w-6 rounded-full border border-gray-200 flex items-center justify-center cursor-pointer"
                            style={{ backgroundColor: c }}
                          >
                            {newTeTypeColor === c && (
                              <Icons.Check className="h-3 w-3 text-white stroke-[3px]" />
                            )}
                          </button>
                        ))}
                        <ColorPicker variant="palette" value={newTeTypeColor} onChange={setNewTeTypeColor} />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddTeType}
                        className="ml-auto px-4 py-2 rounded-md bg-purple-600 text-white font-bold text-ui hover:bg-purple-700 transition-all cursor-pointer shadow-xs"
                      >
                        {t("Add Event Type", "Pridať typ", "Hozzáadás")}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Display Event Types as Tags */}
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1 scrollbar-thin mt-2">
                  {timelineEventTypes.length === 0 ? (
                    <span className="text-micro text-gray-400 font-semibold">{t("No custom event types configured yet.", "Žiadne vlastné typy.", "Nincsenek egyedi eseménytípusok.")}</span>
                  ) : (
                    timelineEventTypes.filter(x => !pendingRemovedIds.has(x.id)).map((et) => {
                      const isSelected = selectedTeTypeId === et.id;
                      return (
                        <div
                          key={et.id}
                          onClick={() => {
                            if (et.id !== selectedTeTypeId) resetTeAttrForm();
                            setSelectedTeTypeId(et.id);
                          }}
                          className={`flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-ui font-bold transition-all cursor-pointer select-none ${
                            isSelected
                              ? "border-purple-600 bg-purple-50 text-purple-700"
                              : "bg-gray-100 border-gray-200 text-gray-700 hover:border-gray-300"
                          }`}
                        >
                          {renderIcon(et.icon, "h-3.5 w-3.5")}
                          <span style={{ color: et.color }}>●</span>
                          <span>{et.name}</span>
                          <HoldToConfirmButton
                              tone="danger"
                              lang={userLanguage}
                              what={et.name}
                              onConfirm={() => handleRemoveTimelineEventType(et.id)}
                              className="text-gray-400 hover:text-rose-600 font-bold ml-1"
                              instant={!editingType}
                          >
                            &times;
                          </HoldToConfirmButton>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Attributes Schema Builder for the selected event type */}
                {timelineEventTypes.length > 0 && (
                  <div className="space-y-4 border-t border-gray-200 pt-4 mt-4 bg-white p-4 rounded-lg border border-gray-100 shadow-xs text-left">
                    {(() => {
                      const selectedTeType = timelineEventTypes.find(t => t.id === selectedTeTypeId);
                      if (!selectedTeType) return null;

                      return (
                        <div className="space-y-4 animate-fade-in text-left">
                          <div className="flex items-center justify-between gap-3 pb-3 border-b border-gray-200">
                            <div className="min-w-0">
                              <div className="font-heading type-overline text-gray-400">
                                {t("Attributes for event type", "Atribúty typu udalosti", "Eseménytípus attribútumai")}
                              </div>
                              <div className="flex items-center gap-1.5 mt-1 min-w-0">
                                <span
                                  className="flex items-center justify-center h-6 w-6 rounded-lg shrink-0"
                                  style={{ backgroundColor: `${selectedTeType.color}1a`, color: selectedTeType.color }}
                                >
                                  {renderIcon(selectedTeType.icon, "h-3.5 w-3.5")}
                                </span>
                                <span className="font-heading font-bold text-body text-gray-800 truncate">
                                  {selectedTeType.name}
                                </span>
                              </div>
                            </div>
                            <span className="shrink-0 px-2.5 py-1 rounded-lg bg-gray-100 text-gray-600 type-overline">
                              {selectedTeType.attributes.length} {t("attributes", "atribútov", "attribútum")}
                            </span>
                          </div>
                          {/* Existing timeline attributes list */}
                          <div className="space-y-2 max-h-60 overflow-y-auto pr-2 scrollbar-thin">
                            {selectedTeType.attributes.length === 0 ? (
                              <div className="p-4 border-2 border-dashed border-gray-200 rounded-lg text-center text-gray-400 text-ui">
                                {t("No custom attributes defined for this event type.", "Pre tento typ udalosti nie sú definované žiadne vlastné atribúty.", "Nincsenek egyedi attribútumok definiálva ehhez az eseménytípushoz.")}
                              </div>
                            ) : (
                              selectedTeType.attributes.filter((a: ProjectAttribute) => !pendingRemovedIds.has(a.id)).map((attr: ProjectAttribute, idx: number) => (
                                <div
                                  key={attr.id}
                                  data-attr-row=""
                                  className={cn(
                                    "flex items-center justify-between p-3 bg-white border rounded-lg shadow-xs text-ui font-semibold transition-colors duration-150",
                                    editingTeAttrId === attr.id ? "border-entity-border ring-2 ring-entity-solid/25" : "border-gray-200"
                                  )}
                                >
                                  <div className="flex flex-col">
                                    <span className="text-gray-800 text-ui">{attr.name}</span>
                                    <span className="text-gray-400 font-medium">
                                      {attributeTypeLabel(attr.type)} 
                                      {attr.required && t(" • Required", " • Povinné", " • Kötelező")}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={!canEdit || idx === 0}
                                      onClick={() => handleMoveTimelineAttribute(idx, "up")}
                                      className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-30 transition-colors duration-150 active:scale-95"
                                    >
                                      <ArrowUp className="h-4.5 w-4.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!canEdit || idx === selectedTeType.attributes.length - 1}
                                      onClick={() => handleMoveTimelineAttribute(idx, "down")}
                                      className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-30 transition-colors duration-150 active:scale-95"
                                    >
                                      <ArrowDown className="h-4.5 w-4.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!canEdit}
                                      aria-label={t("Edit attribute", "Upraviť atribút", "Attribútum szerkesztése")}
                                      onClick={() => handleStartEditTimelineAttribute(attr)}
                                      className="p-1 hover:bg-entity-soft rounded text-entity-text disabled:opacity-30 transition-colors duration-150 active:scale-95"
                                    >
                                      <Pencil className="h-4.5 w-4.5" />
                                    </button>
                                    <HoldToConfirmButton
                                        tone="danger"
                                        lang={userLanguage}
                                        what={attr.name}
                                        onConfirm={() => handleRemoveTimelineAttribute(attr.id)}
                                        disabled={!canEdit}
                                        className="p-1 hover:bg-rose-50 rounded text-rose-600 transition-colors duration-150 active:scale-95"
                                        instant={!editingType}
                                    >
                                      <Trash2 className="h-4.5 w-4.5" />
                                    </HoldToConfirmButton>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>

                          {/* Add new timeline attribute form */}
                          {canEdit && (
                            <div data-attr-form="" className={cn(
                              "p-4 rounded-lg space-y-3 border transition-colors duration-150",
                              editingTeAttrId ? "bg-entity-soft border-entity-border" : "bg-gray-50 border-gray-200"
                            )}>
                              {editingTeAttrId && (
                                <div className="type-overline font-heading text-entity-text">
                                  {t("Edit attribute", "Upraviť atribút", "Attribútum szerkesztése")}
                                </div>
                              )}
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="block type-overline text-gray-400 mb-1">
                                    {t("Attribute Label", "Názov atribútu", "Attribútum neve")}
                                  </label>
                                  <input
                                    value={newTeAttrName}
                                    onChange={e => setNewTeAttrName(e.target.value)}
                                    placeholder={t("e.g. Photograph, Site Report", "napr. Fotografia, Správa z obhliadky", "pl. Fénykép, Helyszíni jelentés")}
                                    className="w-full px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block type-overline text-gray-400 mb-1">
                                    {t("Type", "Typ", "Típus")}
                                  </label>
                                  <CustomSelect
                                    value={newTeAttrType}
                                    onChange={(v) => handleTeAttrFormTypeChange(v as ProjectAttributeType)}
                                    options={ATTRIBUTE_TYPES.map(at => ({ value: at.id, label: attributeTypeLabel(at.id) }))}
                                  />
                                </div>
                              </div>

                              {isOptionAttrType(newTeAttrType) && (
                                <AttrOptionsEditor
                                  options={newTeAttrOptions}
                                  onChange={setNewTeAttrOptions}
                                  draft={newTeAttrOptionDraft}
                                  onDraftChange={setNewTeAttrOptionDraft}
                                  t={t}
                                />
                              )}

                              <div className="flex items-center justify-between pt-1">
                                <label className="flex items-center gap-2 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={newTeAttrRequired}
                                    onChange={e => setNewTeAttrRequired(e.target.checked)}
                                    className="h-4 w-4 rounded border-gray-300 text-entity-text"
                                  />
                                  <span className="text-ui font-semibold text-gray-600">{t("Required field", "Povinné pole", "Kötelező mező")}</span>
                                </label>

                                <div className="flex items-center gap-1.5">
                                  {editingTeAttrId && (
                                    <button
                                      type="button"
                                      onClick={resetTeAttrForm}
                                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-gray-200 bg-white text-gray-600 font-bold text-ui hover:bg-gray-50 transition-all duration-150 active:scale-95 cursor-pointer"
                                    >
                                      <X className="h-4 w-4" />
                                      <span>{t("Cancel", "Zrušiť", "Mégse")}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={handleSaveTimelineAttribute}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-entity-solid text-white font-bold text-ui hover:bg-entity-solid transition-all duration-150 active:scale-95 cursor-pointer"
                                  >
                                    {editingTeAttrId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                                    <span>
                                      {editingTeAttrId
                                        ? t("Save changes", "Uložiť zmeny", "Változtatások mentése")
                                        : t("Add Attribute", "Pridať atribút", "Attribútum hozzáadása")}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </fieldset>
          </div>
        )}

        {/* Attributes Schema Builder */}
        {editSection === "attributes" && (
          <div className="space-y-4 max-w-3xl animate-fade-in">

            {/* Built-in attributes. Every type has them; each is switched on or
                off rather than added, and brings its own settings when on. */}
            <div className="space-y-2">
              {/* Invoice date: a plain date, no countdown */}
              <div className={`bg-white border rounded-lg shadow-xs transition-colors duration-150 ${hasInvoiceDate ? "border-entity-border" : "border-gray-200"}`}>
                <div className="flex items-center justify-between gap-3 p-3 text-ui font-semibold">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`flex items-center justify-center h-8 w-8 rounded-md shrink-0 transition-colors duration-150 ${hasInvoiceDate ? "bg-entity-soft text-entity-text" : "bg-gray-100 text-gray-400"}`}>
                      <CalendarClock className="h-4 w-4" />
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-gray-800 text-ui">{t("Invoice date", "Termín fakturácie", "Számlázási határidő")}</span>
                      <span className="text-gray-400 font-medium truncate">
                        {t("The date the project is invoiced", "Dátum fakturácie projektu", "A projekt számlázásának dátuma")}
                      </span>
                    </div>
                  </div>
                  <Switch
                    checked={hasInvoiceDate}
                    onChange={setHasInvoiceDate}
                    disabled={!canEdit}
                    label={t("Invoice date", "Termín fakturácie", "Számlázási határidő")}
                  />
                </div>
              </div>

              {/* Deadline */}
              <div className={`bg-white border rounded-lg shadow-xs transition-colors duration-150 ${hasDeadline ? "border-entity-border" : "border-gray-200"}`}>
                <div className="flex items-center justify-between gap-3 p-3 text-ui font-semibold">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`flex items-center justify-center h-8 w-8 rounded-md shrink-0 transition-colors duration-150 ${hasDeadline ? "bg-entity-soft text-entity-text" : "bg-gray-100 text-gray-400"}`}>
                      <CalendarClock className="h-4 w-4" />
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-gray-800 text-ui">{t("Deadline", "Termín dokončenia", "Határidő")}</span>
                      <span className="text-gray-400 font-medium truncate">
                        {t("Deadline and countdown", "Termín dokončenia a odpočet", "Határidő és visszaszámlálás")}
                        {hasDeadline && deadlineRequired && t(" • Required", " • Povinné", " • Kötelező")}
                      </span>
                    </div>
                  </div>
                  <Switch
                    checked={hasDeadline}
                    onChange={setHasDeadline}
                    disabled={!canEdit}
                    label={t("Deadline", "Termín dokončenia", "Határidő")}
                  />
                </div>

                {hasDeadline && (
                  <div className="border-t border-gray-100 p-3 space-y-3 animate-fade-in">
                    <label className="flex items-center gap-2 cursor-pointer select-none w-fit">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={deadlineRequired}
                        onChange={e => setDeadlineRequired(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-entity-text"
                      />
                      <span className="text-ui font-semibold text-gray-600">{t("Required field", "Povinné pole", "Kötelező mező")}</span>
                    </label>

                    {/* How early the countdown starts warning. Off by default is not an
                        option here — a deadline nobody is reminded of is just a date. */}
                    <div>
                      <label className="block type-overline text-gray-400 mb-1">
                        {t("Warn this many days ahead", "Upozorniť toľkoto dní vopred", "Ennyi nappal előbb figyelmeztessen")}
                      </label>
                      <div className="flex items-center gap-2.5">
                        <input
                          type="number"
                          min={0}
                          max={365}
                          disabled={!canEdit}
                          value={deadlineWarningDays}
                          onChange={e => setDeadlineWarningDays(normalizeDeadlineWarningDays(e.target.value))}
                          className="w-20 shrink-0 px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold text-gray-800 bg-white transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-entity-solid/25 focus:border-entity-border"
                        />
                        <span className="text-caption font-medium text-gray-400 leading-snug">
                          {deadlineWarningDays > 0
                            ? t(
                                `Projects turn amber ${deadlineWarningDays} days before they are due, and red once late.`,
                                `Projekty zožltnú ${deadlineWarningDays} dní pred termínom a sčervenajú po ňom.`,
                                `A projektek ${deadlineWarningDays} nappal a határidő előtt sárgák, utána pirosak lesznek.`,
                              )
                            : t(
                                "No early warning — projects are only flagged once they are late.",
                                "Bez včasného upozornenia — projekty sa označia až po termíne.",
                                "Nincs korai figyelmeztetés — a projektek csak lejárat után lesznek megjelölve.",
                              )}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

            </div>

            <div className="flex items-center gap-3 pt-2">
              <span className="type-overline font-heading text-gray-400 shrink-0">
                {t("Custom attributes", "Vlastné atribúty", "Egyedi attribútumok")}
              </span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>

            {/* Existing attributes list */}
            <div className="space-y-2">
              {attributes.length === 0 ? (
                <div className="p-4 border-2 border-dashed border-gray-200 rounded-lg text-center text-gray-400 text-ui">
                  {t("No attributes added yet. Use the form below to add attributes.", "Zatiaľ neboli pridané žiadne atribúty.", "Még nincsenek attribútumok hozzáadva.")}
                </div>
              ) : (
                attributes.filter(a => !pendingRemovedIds.has(a.id)).map((attr, idx) => {
                  const drop = attrDrag.dropAt(attr.id);
                  const isEditing = editingAttrId === attr.id;
                  return (
                  <div
                    key={attr.id}
                    data-attr-row=""
                    {...attrDrag.rowProps(attr.id, !isEditing)}
                    title={canEdit && !isEditing ? t("Drag to reorder", "Potiahnutím zmeníte poradie", "Húzza az átrendezéshez") : undefined}
                    className={cn(
                      "group relative flex items-center justify-between p-3 bg-white border rounded-lg shadow-xs text-ui font-semibold transition-[opacity,box-shadow,border-color] duration-150",
                      isEditing ? "border-entity-border ring-2 ring-entity-solid/25" : "border-gray-200",
                      canEdit && !isEditing && "cursor-grab active:cursor-grabbing",
                      attrDrag.draggedId === attr.id && "opacity-40"
                    )}
                  >
                    {drop === "before" && (
                      <span className="pointer-events-none absolute inset-x-2 -top-1 h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
                    )}
                    {drop === "after" && (
                      <span className="pointer-events-none absolute inset-x-2 -bottom-1 h-0.5 rounded-full bg-entity-solid animate-in fade-in duration-150" />
                    )}
                    <div className="flex items-center gap-2 min-w-0">
                      {canEdit && (
                        <GripVertical className="h-4 w-4 shrink-0 text-gray-300 group-hover:text-entity-text transition-colors duration-150" />
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="text-gray-800 text-ui">{attr.name}</span>
                        <span className="text-gray-400 font-medium">
                          {attributeTypeLabel(attr.type)}
                          {attr.required && t(" • Required", " • Povinné", " • Kötelező")}
                          {attr.type === "checkbox" && (attr.requiredOptions || []).length > 0 &&
                            ` • ${(attr.requiredOptions || []).length} ${t("required boxes", "povinných políčok", "kötelező négyzet")}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!canEdit || idx === 0}
                        onClick={() => handleMoveAttribute(idx, "up")}
                        className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-30 transition-colors duration-150 active:scale-95"
                      >
                        <ArrowUp className="h-4.5 w-4.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit || idx === attributes.length - 1}
                        onClick={() => handleMoveAttribute(idx, "down")}
                        className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-30 transition-colors duration-150 active:scale-95"
                      >
                        <ArrowDown className="h-4.5 w-4.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        aria-label={t("Edit attribute", "Upraviť atribút", "Attribútum szerkesztése")}
                        onClick={() => handleStartEditAttribute(attr)}
                        className="p-1 hover:bg-entity-soft rounded text-entity-text disabled:opacity-30 transition-colors duration-150 active:scale-95"
                      >
                        <Pencil className="h-4.5 w-4.5" />
                      </button>
                      <HoldToConfirmButton
                          tone="danger"
                          lang={userLanguage}
                          what={attr.name}
                          onConfirm={() => handleRemoveAttribute(attr.id)}
                          disabled={!canEdit}
                          className="p-1 hover:bg-rose-50 rounded text-rose-600 transition-colors duration-150 active:scale-95"
                          instant={!editingType}
                      >
                        <Trash2 className="h-4.5 w-4.5" />
                      </HoldToConfirmButton>
                    </div>
                  </div>
                  );
                })
              )}
            </div>

            {/* Add new attribute form */}
            {canEdit && (
              <div data-attr-form="" className={cn(
                "p-4 rounded-lg space-y-3 border transition-colors duration-150",
                editingAttrId ? "bg-entity-soft border-entity-border" : "bg-gray-50 border-gray-200"
              )}>
                {editingAttrId && (
                  <div className="type-overline font-heading text-entity-text">
                    {t("Edit attribute", "Upraviť atribút", "Attribútum szerkesztése")}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block type-overline text-gray-400 mb-1">
                      {t("Attribute Label", "Názov atribútu", "Attribútum neve")}
                    </label>
                    <input
                      value={newAttrName}
                      onChange={e => setNewAttrName(e.target.value)}
                      placeholder={t("e.g. Dimensions", "napr. Rozmery", "pl. Méretek")}
                      className="w-full px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block type-overline text-gray-400 mb-1">
                      {t("Type", "Typ", "Típus")}
                    </label>
                    <CustomSelect
                      value={newAttrType}
                      onChange={(v) => handleAttrFormTypeChange(v as ProjectAttributeType)}
                      options={ATTRIBUTE_TYPES.map(at => ({ value: at.id, label: attributeTypeLabel(at.id) }))}
                    />
                  </div>
                </div>

                {/* Checkbox options carry their own "required" toggle — counted as missing on the project card */}
                {isOptionAttrType(newAttrType) && (
                  <AttrOptionsEditor
                    options={newAttrOptions}
                    onChange={setNewAttrOptions}
                    draft={newAttrOptionDraft}
                    onDraftChange={setNewAttrOptionDraft}
                    requiredOptions={newAttrType === "checkbox" ? newAttrRequiredOptions : undefined}
                    onRequiredChange={setNewAttrRequiredOptions}
                    t={t}
                  />
                )}

                <div className="flex items-center justify-between pt-1">
                  {/* A checkbox attribute is required per option, so it has no toggle of its own */}
                  {newAttrType === "checkbox" ? <span /> : (
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newAttrRequired}
                        onChange={e => setNewAttrRequired(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-entity-text"
                      />
                      <span className="text-ui font-semibold text-gray-600">{t("Required field", "Povinné pole", "Kötelező mező")}</span>
                    </label>
                  )}

                  <div className="flex items-center gap-1.5">
                    {editingAttrId && (
                      <button
                        type="button"
                        onClick={resetAttrForm}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-gray-200 bg-white text-gray-600 font-bold text-ui hover:bg-gray-50 transition-all duration-150 active:scale-95 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                        <span>{t("Cancel", "Zrušiť", "Mégse")}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveAttribute}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-entity-solid text-white font-bold text-ui hover:bg-entity-solid transition-all duration-150 active:scale-95 cursor-pointer"
                    >
                      {editingAttrId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                      <span>
                        {editingAttrId
                          ? t("Save changes", "Uložiť zmeny", "Változtatások mentése")
                          : t("Add Attribute", "Pridať atribút", "Attribútum hozzáadása")}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Default files — the slots every project of this type starts with */}
        {editSection === "files" && (
          <div className="space-y-4 max-w-3xl animate-fade-in">
            <div className="flex flex-col">
              <h4 className="font-heading font-bold text-body text-gray-700">
                {t("Default files", "Predvolené súbory", "Alapértelmezett fájlok")}
              </h4>
              <p className="text-caption font-medium text-gray-400 mt-0.5">
                {t(
                  "Every project of this type starts with these file slots, all optional. A project can add its own on its Files tab.",
                  "Každý projekt tohto typu začína s týmito súbormi, všetky sú nepovinné. Projekt si môže pridať vlastné na karte Súbory.",
                  "Minden ilyen típusú projekt ezekkel a fájlhelyekkel indul, mind opcionális. Egy projekt a Fájlok fülön sajátokat is hozzáadhat.",
                )}
              </p>
            </div>

            <div className="space-y-2">
              {fileFields.length === 0 ? (
                <div className="p-4 border-2 border-dashed border-gray-200 rounded-lg text-center text-gray-400 text-ui">
                  {t("No default files yet — add one below.", "Zatiaľ žiadne predvolené súbory — pridajte ich nižšie.", "Még nincsenek alapértelmezett fájlok — adjon hozzá lent.")}
                </div>
              ) : (
                fileFields.filter(f => !pendingRemovedIds.has(f.id)).map(field => (
                  <div key={field.id} className="flex items-center gap-2 px-3 py-2.5 bg-white border border-gray-200 rounded-lg shadow-xs text-ui font-semibold animate-fade-in">
                    <FileText className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="flex-1 min-w-0 truncate text-gray-800 text-ui">{field.name}</span>
                    <HoldToConfirmButton
                        tone="danger"
                        lang={userLanguage}
                        what={field.name}
                        onConfirm={() => handleRemoveFileField(field.id)}
                        disabled={!canEdit}
                        className="p-1 hover:bg-rose-50 rounded text-rose-600 shrink-0 transition-colors duration-150 active:scale-95 disabled:opacity-30"
                        title={t("Remove", "Odobrať", "Eltávolítás")}
                        instant={!editingType?.fileFields?.some(f => f.id === field.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </HoldToConfirmButton>
                  </div>
                ))
              )}
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 bg-gray-50 p-3 rounded-lg border border-gray-200">
                <input
                  value={newFileFieldName}
                  onChange={e => setNewFileFieldName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddFileField();
                    }
                  }}
                  placeholder={t("e.g. Contract, GDPR consent", "napr. Zmluva, Súhlas GDPR", "pl. Szerződés, GDPR hozzájárulás")}
                  className="flex-1 min-w-[8rem] px-3 py-2 rounded-md border border-gray-200 text-ui font-semibold bg-white transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-entity-solid/25 focus:border-entity-border"
                />
                <button
                  type="button"
                  onClick={handleAddFileField}
                  disabled={!newFileFieldName.trim()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-entity-solid text-white font-bold text-ui hover:bg-entity-solid transition-all duration-150 active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t("Add file", "Pridať súbor", "Fájl hozzáadása")}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Footer Actions */}
        {canEdit && (
          <div className="flex items-center justify-between gap-3 border-t border-gray-200 pt-4">
            {editingType ? (
              <HoldToConfirmButton
                  tone="danger"
                  lang={userLanguage}
                  what={editingType?.name}
                  onConfirm={handleDeleteEditingType}
                  disabled={!!typeDeleteBlockedReason(editingType.id)}
                  title={typeDeleteBlockedReason(editingType.id)}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-rose-200 text-ui font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  icon={<Trash2 className="h-4 w-4" />}
              ><span>{t("Delete Project Type", "Vymazať typ projektu", "Projekt típus törlése")}</span>
              </HoldToConfirmButton>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-3">
              <button
                onClick={handleCloseEditor}
                className="px-4 py-2.5 rounded-lg border border-gray-200 text-ui font-bold text-gray-500 hover:bg-gray-50 cursor-pointer"
              >
                {/* An existing type saves itself, so there is nothing to cancel. */}
                {isCreating ? t("Cancel", "Zrušiť", "Mégse") : t("Close", "Zavrieť", "Bezárás")}
              </button>
              {isCreating && (
                <button
                  onClick={handleSaveType}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-entity-solid text-white font-bold text-ui hover:bg-entity-solid-hover shadow-xs cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t("Create Project Type", "Vytvoriť typ projektu", "Projekt típus létrehozása")}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Icon Picker Modal */}
        {isIconPickerOpen && (
          <div className="fixed inset-0 bg-gray-900/40 z-[2000] flex items-center justify-center p-4" {...backdropDismiss(() => setIsIconPickerOpen(false))}>
            <div className="bg-white rounded-lg max-w-md w-full p-6 shadow-xs animate-in scale-in duration-200">
              <div className="flex items-center justify-between border-b border-gray-200 pb-3 mb-4">
                <span className="font-heading font-bold text-body text-gray-800">
                  {t("Select Icon", "Vybrať ikonu", "Ikon kiválasztása")}
                </span>
                <button
                  type="button"
                  onClick={() => setIsIconPickerOpen(false)}
                  className="p-1 hover:bg-gray-100 rounded text-gray-400"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <input
                value={iconSearchQuery}
                onChange={e => setIconSearchQuery(e.target.value)}
                placeholder={t("Search icons...", "Hľadať ikony...", "Ikon keresése...")}
                className="w-full px-3 py-2.5 rounded-md border border-gray-200 text-ui font-semibold mb-4 bg-gray-50"
              />

              <div className="grid grid-cols-6 gap-2 max-h-60 overflow-y-auto pr-1 scrollbar-thin">
                {filteredIcons.map(icon => (
                  <button
                    key={icon}
                    type="button"
                    onClick={() => {
                      setTypeIcon(icon);
                      setIsIconPickerOpen(false);
                    }}
                    className={`p-2.5 rounded-md flex flex-col items-center gap-1 border transition-all cursor-pointer ${
                      typeIcon === icon 
                        ? "border-entity-border bg-entity-soft text-entity-text" 
                        : "border-gray-100 hover:border-gray-300 hover:bg-gray-50 text-gray-600"
                    }`}
                    title={icon}
                  >
                    {renderIcon(icon, "h-5 w-5")}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </SectionCard>
    );
  }

  return (
    <div className="space-y-6">
      <SectionCard
        testId="settings-project-types"
        title={t("Project Types", "Typy projektov", "Projekt típusok")}
        description={t("Configure dynamic templates and attributes schemas", "Konfigurácia šablón a atribútov pre projekty", "Sablonok és attribútum sémák beállítása")}
        action={canEdit ? (
          <button
            type="button"
            onClick={handleStartCreate}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-entity-solid px-5 text-ui font-bold text-white shadow-xs transition-colors hover:bg-entity-solid-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t("New Project Type", "Nový typ", "Új typ")}</span>
          </button>
        ) : undefined}
      >
        {/* ── DISPLAY ─────────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/60 p-4 text-left">
          <div className="flex flex-col">
            <span className="text-body font-bold text-gray-800">
              {t("Default project view", "Predvolené zobrazenie projektov", "Alapértelmezett projekt nézet")}
            </span>
            <span className="text-ui text-gray-500">
              {t(
                "Which view the projects screen opens on. The switcher in the list changes it too.",
                "Zobrazenie, ktorým sa otvorí zoznam projektov. Prepínač v zozname ho tiež mení.",
                "Melyik nézettel nyílik meg a projektek képernyő. A listában lévő kapcsoló is módosítja.",
              )}
            </span>
          </div>

          <div className="flex shrink-0 select-none items-center gap-1 rounded-md border border-gray-200 bg-gray-100 p-1">
            {([
              { mode: "structure" as const, Icon: ListTree, label: t("Structure", "Štruktúra", "Struktúra") },
              { mode: "list" as const, Icon: Rows3, label: t("List", "Zoznam", "Lista") },
              { mode: "grid" as const, Icon: LayoutGrid, label: t("Cards", "Karty", "Kártyák") },
            ]).map(({ mode, Icon, label }) => (
              <button
                key={mode}
                type="button"
                onClick={() => setProjectsViewMode(mode)}
                aria-pressed={projectsViewMode === mode}
                className={`flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 type-overline transition-all ${
                  projectsViewMode === mode ? "bg-white text-entity-text shadow-xs" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {projectTypes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 p-8 text-center text-gray-400">
            <p className="text-body font-semibold">{t("No project types configured.", "Nie sú nakonfigurované žiadne typy projektov.", "Nincsenek projekt típusok beállítva.")}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 text-left ws-md:grid-cols-2">
            {projectTypes.map(type => (
              <div
                key={type.id}
                onClick={() => handleStartEdit(type)}
                className="group flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-xs transition-all hover:border-entity-border hover:shadow-xs"
              >
                <div className="flex min-w-0 items-start gap-4">
                  <div
                    className="shrink-0 rounded-lg p-3 text-white shadow-xs"
                    style={{ backgroundColor: type.color }}
                  >
                    {renderIcon(type.icon, "h-6 w-6")}
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-heading font-bold text-gray-800 transition-colors group-hover:text-entity-text">
                      {type.name}
                    </h4>
                    <p className="mt-1 line-clamp-2 text-ui text-gray-500">
                      {type.description || t("No description.", "Bez popisu.", "Nincs leírás.")}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-gray-200 bg-gray-100 px-2 py-0.5 text-micro font-bold text-gray-500">
                        {type.attributes?.length || 0} {t("attributes", "atribútov", "attribútum")}
                      </span>
                      {type.hasTimeline && (
                        <span className="rounded-full border border-purple-100 bg-purple-50 px-2 py-0.5 text-micro font-bold text-purple-600">
                          {t("Timeline", "Časová os", "Idővonal")}
                        </span>
                      )}
                      {type.hasGantt && (
                        <span className="rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-micro font-bold text-blue-600">
                          {t("Gantt", "Gantt", "Gantt")}
                        </span>
                      )}
                      {projectTypeHasInvoiceDate(type) && (
                        <span className="rounded-full border border-sky-100 bg-sky-50 px-2 py-0.5 text-micro font-bold text-sky-600">
                          {t("Invoice date", "Termín fakturácie", "Számlázási határidő")}
                        </span>
                      )}
                      {type.hasDeadline && (
                        <span className="rounded-full border border-amber-100 bg-amber-50 px-2 py-0.5 text-micro font-bold text-amber-600">
                          {t("Deadline", "Termín", "Határidő")}
                        </span>
                      )}
                      {(type.fileFields?.length || 0) > 0 && (
                        <span className="rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-micro font-bold text-emerald-600">
                          {t("Files", "Súbory", "Fájlok")}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {canEdit && (
                  <HoldToConfirmButton
                    tone="danger"
                    lang={userLanguage}
                    what={type.name}
                    onConfirm={() => handleDeleteType(type.id)}
                    disabled={!!typeDeleteBlockedReason(type.id)}
                    className="shrink-0 rounded-md p-2 text-gray-400 transition-all hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-400"
                    title={typeDeleteBlockedReason(type.id) ?? t("Delete Project Type", "Vymazať typ projektu", "Projekt típus törlése")}
                  >
                    <Trash2 className="h-4.5 w-4.5" />
                  </HoldToConfirmButton>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* ── AUTOMATIC CREATION FROM LEADS ──────────────────────────────────
          Every lead that arrives gets a project already paired with it — one
          per interest category that names a type, or a single project of the
          fallback type. The creation happens server-side, so it covers leads
          that never pass through this app — the public web-form webhook and
          workflow actions — and two devices syncing the same new lead cannot
          each produce their own project for it.

          PROJECT-AUTO-CREATE-DISABLED (v1.9.29): hidden, because the server no
          longer creates projects from leads. Flip the flag in utils/featureFlags.ts
          (and restore the server calls) to bring it back. */}
      {PROJECT_AUTO_CREATE_ENABLED && setProjectAutoCreate && (() => {
        const active = isProjectAutoCreateActive(projectAutoCreate, projectTypes);
        const chosenType = projectTypes.find(pt => pt.id === projectAutoCreate.projectTypeId);
        const canToggle = canEdit && projectTypes.length > 0;
        const update = (patch: Partial<ProjectAutoCreateSettings>) =>
          setProjectAutoCreate(prev => ({ ...prev, ...patch }));
        const NO_TYPE_LABEL = t("No project", "Žiadny projekt", "Nincs projekt");

        /** The map with one category pointed at a type, or cleared of it. */
        const setCategoryType = (map: Record<string, string>, category: string, typeId: string) => {
          const next = { ...map };
          if (typeId) next[category] = typeId;
          else delete next[category];
          return next;
        };

        // Only the rules that will actually fire: a type deleted after it was
        // chosen must not be read out as if it still creates something.
        const mappedRules = leadCategories
          .map((category) => ({
            category,
            type: projectTypes.find(pt => pt.id === projectAutoCreate.categoryTypes[category])?.name,
          }))
          .filter((r): r is { category: string; type: string } => !!r.type);

        return (
          <SectionCard
            title={t("Automatic project creation", "Automatické vytváranie projektov", "Automatikus projektlétrehozás")}
            description={t(
                  "Every new lead is paired with a project — leads from the web form, from automations, from imports, and leads added by hand. Each interest category can name its own project type, so a lead ticking two of them gets one project of each. A lead whose interests match no rule falls back to the type below.",
                  "Každý nový lead sa spáruje s projektom — leady z webového formulára, z automatizácií, z importov aj leady pridané ručne. Každá kategória záujmu môže mať vlastný typ projektu, takže lead s dvoma kategóriami dostane projekt z každej. Lead, ktorého záujmy nezodpovedajú žiadnemu pravidlu, dostane záložný typ nižšie.",
                  "Minden új lead projekttel lesz párosítva — a webűrlapról, automatizációkból és importokból érkező, valamint a kézzel hozzáadott leadek. Minden érdeklődési kategóriának saját projekt típusa lehet, így a két kategóriát megjelölő lead mindegyikből kap egyet. Az egyik szabályra sem illeszkedő lead az alábbi tartalék típust kapja.",
                )}
          >
            {projectTypes.length === 0 ? (
              <p className="text-caption font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                {t(
                  "Create a project type first — there is nothing to create projects from yet.",
                  "Najprv vytvorte typ projektu — zatiaľ nie je z čoho projekty vytvárať.",
                  "Előbb hozzon létre egy projekt típust — jelenleg nincs miből projektet létrehozni.",
                )}
              </p>
            ) : (
              <>
                {/* On/off */}
                <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-gray-50/60 px-4 py-3.5">
                  <button
                    type="button"
                    disabled={!canToggle}
                    onClick={() => update({ enabled: !projectAutoCreate.enabled })}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mt-0.5 ${
                      projectAutoCreate.enabled ? "bg-entity-solid" : "bg-gray-300"
                    } ${canToggle ? "cursor-pointer hover:opacity-90" : "opacity-50 cursor-not-allowed"}`}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      projectAutoCreate.enabled ? "translate-x-4" : "translate-x-0.5"
                    }`} />
                  </button>
                  <div className="min-w-0">
                    <span className="block type-overline text-gray-700">
                      {t("Create a project for every new lead", "Vytvoriť projekt pre každý nový lead", "Projekt létrehozása minden új leadhez")}
                    </span>
                    <span className="block text-micro font-semibold text-gray-400 mt-0.5 leading-snug">
                      {t(
                        "Off by default. Existing leads are left alone — this only applies to leads that arrive from now on.",
                        "Predvolene vypnuté. Existujúcich leadov sa to netýka — platí len pre leady, ktoré prídu odteraz.",
                        "Alapértelmezés szerint kikapcsolva. A meglévő leadeket nem érinti — csak a mostantól érkező leadekre vonatkozik.",
                      )}
                    </span>
                  </div>
                </div>

                {projectAutoCreate.enabled && (
                  <>
                    {/* One rule per interest category. The map is keyed by the
                        category name, which is what a lead stores; SettingsView
                        carries the entry across a rename and drops it on a
                        delete, exactly as it does for the colour map. */}
                    <div>
                      <label className="block type-overline text-gray-400 mb-1.5">
                        {t("Project type per interest category", "Typ projektu podľa kategórie záujmu", "Projekt típus érdeklődési kategóriánként")}
                      </label>
                      {leadCategories.length === 0 ? (
                        <p className="text-caption font-bold text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-4 py-3">
                          {t(
                            "No interest categories are configured — add them in Settings to give each its own project type.",
                            "Nie sú nastavené žiadne kategórie záujmu — pridajte ich v Nastaveniach, aby mohla každá dostať vlastný typ projektu.",
                            "Nincsenek beállított érdeklődési kategóriák — adja hozzá őket a Beállításokban, hogy mindegyik saját projekt típust kaphasson.",
                          )}
                        </p>
                      ) : (
                        <div className="rounded-lg border border-gray-200 bg-white divide-y divide-gray-100">
                          {leadCategories.map((cat) => (
                            <div key={cat} className="flex items-center gap-3 px-4 py-2.5">
                              <span className="text-caption font-bold text-gray-700 truncate flex-1 min-w-0" title={cat}>
                                {cat}
                              </span>
                              <div className="w-full max-w-[16rem] shrink-0">
                                <CustomSelect
                                  size="sm"
                                  disabled={!canEdit}
                                  value={projectAutoCreate.categoryTypes[cat] || ""}
                                  onChange={(v) => update({ categoryTypes: setCategoryType(projectAutoCreate.categoryTypes, cat, v) })}
                                  placeholder={NO_TYPE_LABEL}
                                  options={[
                                    { value: "", label: NO_TYPE_LABEL },
                                    ...projectTypes.map(pt => ({ value: pt.id, label: pt.name })),
                                  ]}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Everything the rules above did not catch */}
                    <div>
                      <label className="block type-overline text-gray-400 mb-1.5">
                        {t("Type for leads no rule matched", "Typ pre leady bez zhody", "Típus a szabályt nem találó leadekhez")}
                      </label>
                      <CustomSelect
                        disabled={!canEdit}
                        value={projectAutoCreate.projectTypeId}
                        onChange={(v) => update({ projectTypeId: v })}
                        placeholder={NO_TYPE_LABEL}
                        options={[
                          { value: "", label: NO_TYPE_LABEL },
                          ...projectTypes.map(pt => ({ value: pt.id, label: pt.name })),
                        ]}
                      />
                      <p className="text-micro font-semibold text-gray-400 mt-1.5 leading-snug">
                        {t(
                          "Used for a lead that carries no interest category, or none that names a type above.",
                          "Použije sa pre lead bez kategórie záujmu, alebo keď žiadna z jeho kategórií nemá vyššie určený typ.",
                          "Az érdeklődési kategória nélküli leadhez használja, vagy ha egyik kategóriája sem nevez meg fenti típust.",
                        )}
                      </p>
                    </div>

                    {/* Manager */}
                    <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3.5">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => update({ assignOwner: !projectAutoCreate.assignOwner })}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mt-0.5 ${
                          projectAutoCreate.assignOwner ? "bg-entity-solid" : "bg-gray-300"
                        } ${canEdit ? "cursor-pointer hover:opacity-90" : "opacity-50 cursor-not-allowed"}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          projectAutoCreate.assignOwner ? "translate-x-4" : "translate-x-0.5"
                        }`} />
                      </button>
                      <div className="min-w-0">
                        <span className="block type-overline text-gray-700">
                          {t("Hand the project to the lead's manager", "Prideliť projekt manažérovi leadu", "A projekt a lead menedzseréhez kerül")}
                        </span>
                        <span className="block text-micro font-semibold text-gray-400 mt-0.5 leading-snug">
                          {t(
                            "The lead's project manager becomes the project's manager too. Leave it off to create projects nobody is on yet.",
                            "Projektový manažér leadu sa stane aj manažérom projektu. Vypnite, ak majú projekty vznikať bez priradenej osoby.",
                            "A lead projektmenedzsere a projekt menedzsere is lesz. Kapcsolja ki, ha a projektek felelős nélkül jöjjenek létre.",
                          )}
                        </span>
                      </div>
                    </div>

                    {/* What the rules actually add up to. A type deleted after it
                        was chosen leaves this looking configured while the server
                        creates nothing. */}
                    {active ? (
                      <div className="text-caption font-bold text-gray-500 bg-white border border-gray-200 rounded-lg px-4 py-3 space-y-1">
                        <span className="block text-gray-400 uppercase tracking-wider font-bold">
                          {t("Result", "Výsledok", "Eredmény")}:
                        </span>
                        {mappedRules.map(({ category, type }) => (
                          <span key={category} className="block">
                            {t(
                              `A lead interested in "${category}" gets a "${type}" project.`,
                              `Lead so záujmom „${category}“ dostane projekt typu „${type}“.`,
                              `A „${category}” iránt érdeklődő lead „${type}” projektet kap.`,
                            )}
                          </span>
                        ))}
                        {mappedRules.length > 0 && (
                          <span className="block text-gray-400">
                            {t(
                              "A lead in several of them gets one project of each.",
                              "Lead s viacerými z nich dostane projekt z každej.",
                              "A több ilyen kategóriával rendelkező lead mindegyikből kap egyet.",
                            )}
                          </span>
                        )}
                        <span className="block">
                          {chosenType
                            ? t(
                                `Every other lead gets a "${chosenType.name}" project.`,
                                `Každý ostatný lead dostane projekt typu „${chosenType.name}“.`,
                                `Minden más lead „${chosenType.name}” projektet kap.`,
                              )
                            : t(
                                "A lead matching none of these rules gets no project.",
                                "Lead, ktorý nezodpovedá žiadnemu pravidlu, projekt nedostane.",
                                "Az egyik szabályra sem illeszkedő lead nem kap projektet.",
                              )}
                        </span>
                      </div>
                    ) : (
                      <p className="text-caption font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                        {projectAutoCreate.projectTypeId || Object.keys(projectAutoCreate.categoryTypes).length > 0
                          ? t(
                              "The chosen project types no longer exist — pick others, or no projects will be created.",
                              "Zvolené typy projektov už neexistujú — vyberte iné, inak sa žiadne projekty nevytvoria.",
                              "A kiválasztott projekt típusok már nem léteznek — válasszon másikat, különben nem jön létre projekt.",
                            )
                          : t(
                              "No project type chosen yet — no projects will be created.",
                              "Zatiaľ nie je vybraný typ projektu — žiadne projekty sa nevytvoria.",
                              "Még nincs kiválasztva projekt típus — nem jön létre projekt.",
                            )}
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </SectionCard>
        );
      })()}
    </div>
  );
};
