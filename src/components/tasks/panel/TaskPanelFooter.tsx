import React from "react";
import { CheckCircle2, Save } from "lucide-react";
import type { Translate } from "../../../utils/taskLabels";

export interface TaskPanelFooterProps {
  /** Primary action, "Uložiť zmeny" by default. Saves explicitly (B1.4); the caller owns the draft. */
  onSave?: () => void;
  saveLabel?: React.ReactNode;
  saveDisabled?: boolean;
  /** `button` (default) or `submit`, for a caller that keeps a `<form>` around the edit pane. */
  saveType?: "button" | "submit";
  /** Pairs a `submit` save button with a form that is not its ancestor. */
  saveFormId?: string;
  /** Keeps the id of the control this replaces, e.g. `task-detail-save-btn`. */
  saveTestId?: string;
  /** True once the draft differs from the stored task: the save button gets full strength. */
  dirty?: boolean;
  /** Optional secondary action on the left, "Dokončiť" by default (the caller runs the conclusion prompt). */
  onSecondary?: () => void;
  secondaryLabel?: React.ReactNode;
  secondaryIcon?: React.ReactNode;
  secondaryDisabled?: boolean;
  secondaryTestId?: string;
  /** Shown between the two actions, for a short hint or status. */
  children?: React.ReactNode;
  t: Translate;
}

const BUTTON_BASE =
  "inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-ui font-semibold shadow-2xs transition-all active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

/**
 * The footer of a task side panel: an optional secondary action on the left ("Dokončiť") and the
 * primary "Uložiť zmeny" on the right. Both look and behave like the buttons of the detail page header.
 * With neither `onSave` nor `onSecondary` it renders nothing, so a read-only panel has no footer.
 */
export function TaskPanelFooter({
  onSave,
  saveLabel,
  saveDisabled = false,
  saveType = "button",
  saveFormId,
  saveTestId = "task-panel-save-btn",
  dirty = false,
  onSecondary,
  secondaryLabel,
  secondaryIcon,
  secondaryDisabled = false,
  secondaryTestId = "task-panel-secondary-btn",
  children,
  t,
}: TaskPanelFooterProps) {
  if (!onSave && !onSecondary && saveType !== "submit") return null;
  const shouldPulse = dirty && !saveDisabled;
  return (
    <footer
      className={`flex flex-wrap items-center gap-2 border-t bg-gray-50 px-5 py-3 transition-colors ${
        dirty ? "border-entity-border" : "border-gray-200"
      }`}
      data-testid="task-panel-footer"
      data-dirty={dirty ? "true" : "false"}
    >
      {onSecondary && (
        <button
          type="button"
          data-testid={secondaryTestId}
          disabled={secondaryDisabled}
          onClick={onSecondary}
          className={`${BUTTON_BASE} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 hover:text-gray-900 px-3`}
        >
          {secondaryIcon ?? <CheckCircle2 className="size-4" />}
          {secondaryLabel ?? t("Complete", "Dokončiť", "Befejezés")}
        </button>
      )}
      <span className="min-w-0 flex-1 type-meta text-gray-500">
        {children ??
          (dirty ? (
            <span
              data-testid="unsaved-changes-indicator"
              className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text"
            >
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-entity-solid" aria-hidden="true" />
              <span>{t("Unsaved changes", "Neuložené zmeny", "Nem mentett változtatások")}</span>
            </span>
          ) : null)}
      </span>
      {(onSave || saveType === "submit") && (
        <button
          type={saveType}
          form={saveFormId}
          data-testid={saveTestId}
          data-dirty={dirty ? "true" : "false"}
          disabled={saveDisabled}
          onClick={onSave}
          className={`${BUTTON_BASE} bg-entity-solid text-white focus-visible:ring-offset-2 ${
            shouldPulse ? "save-dirty-pulse hover:opacity-95" : "opacity-90 hover:opacity-100"
          }`}
        >
          <Save className="size-4" />
          {saveLabel ?? t("Save changes", "Uložiť zmeny", "Módosítások mentése")}
        </button>
      )}
    </footer>
  );
}
