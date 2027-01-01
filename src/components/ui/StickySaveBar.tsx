import React from "react";
import { Check, Loader2, Save } from "lucide-react";

export interface StickySaveBarProps {
  dirty: boolean;
  label: React.ReactNode;
  onSave?: () => void;
  type?: "submit" | "button";
  formId?: string;
  disabled?: boolean;
  saving?: boolean;
  secondary?: React.ReactNode;
  icon?: "check" | "save";
  variant?: "card" | "card-compact" | "floating";
  fullWidthButton?: boolean;
  style?: React.CSSProperties;
  className?: string;
  testId?: string;
  barTestId?: string;
  t: (en: string, sk: string, hu: string) => string;
}

const VARIANT_CLASSES: Record<NonNullable<StickySaveBarProps["variant"]>, string> = {
  card: "-mx-6 -mb-6 mt-4 rounded-b-lg border-t px-6 py-3.5",
  "card-compact": "-mx-5 -mb-5 mt-4 rounded-b-lg border-t px-5 py-3",
  floating: "rounded-lg border px-4 py-3",
};

/**
 * Sticky bottom save bar shared by explicit-save entity cards and detail views.
 * Stays pinned above the scroll edge (and above the floating mobile bar on phones),
 * shows an "Unsaved changes" indicator when dirty, and pulses the primary Save button
 * using the active entity accent (`--entity-accent-solid`).
 */
export const StickySaveBar: React.FC<StickySaveBarProps> = ({
  dirty,
  label,
  onSave,
  type = "submit",
  formId,
  disabled = false,
  saving = false,
  secondary,
  icon = "save",
  variant = "card",
  fullWidthButton = false,
  style,
  className = "",
  testId,
  barTestId,
  t,
}) => {
  const shouldPulse = dirty && !disabled && !saving;

  return (
    <div
      style={style}
      data-testid={barTestId}
      data-dirty={dirty ? "true" : "false"}
      className={`sticky-save-bar flex flex-wrap items-center justify-between gap-3 bg-white/95 backdrop-blur-xs transition-colors ${
        VARIANT_CLASSES[variant]
      } ${dirty ? "border-entity-border" : "border-gray-200"} ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {secondary}
        {dirty && (
          <span
            data-testid="unsaved-changes-indicator"
            className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text"
          >
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-entity-solid" aria-hidden="true" />
            <span>{t("Unsaved changes", "Neuložené zmeny", "Nem mentett változtatások")}</span>
          </span>
        )}
      </div>

      <button
        type={type}
        form={formId}
        onClick={onSave}
        disabled={disabled || saving}
        data-testid={testId}
        data-dirty={dirty ? "true" : "false"}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md bg-entity-solid px-4 py-2 text-ui font-semibold text-white shadow-xs transition-all hover:bg-entity-solid-hover active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-2 ${
          fullWidthButton ? "w-full ws-sm:w-auto" : "w-fit"
        } ${shouldPulse ? "save-dirty-pulse" : ""}`}
      >
        {saving ? (
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
        ) : icon === "check" ? (
          <Check className="h-4 w-4 shrink-0" />
        ) : (
          <Save className="h-4 w-4 shrink-0" />
        )}
        <span>{label}</span>
      </button>
    </div>
  );
};
