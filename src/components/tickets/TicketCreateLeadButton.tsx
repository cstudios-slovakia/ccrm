import React from "react";
import { UserPlus } from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";

interface TicketCreateLeadButtonProps {
  language: Language;
  variant?: "header" | "card";
  onClick: () => void;
}

export const TicketCreateLeadButton: React.FC<TicketCreateLeadButtonProps> = ({
  language,
  variant = "header",
  onClick,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    language === "sk" ? sk : language === "hu" ? hu : en;

  const label = t("Create Lead", "Vytvoriť lead", "Lead létrehozása");

  if (variant === "card") {
    return (
      <button
        type="button"
        data-testid="ticket-card-create-lead-btn"
        style={entityAccentStyle("leads")}
        onClick={onClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-entity-border bg-entity-subtle text-entity-text hover:opacity-90 type-overline transition-all active:scale-95 cursor-pointer"
        title={label}
      >
        <UserPlus className="h-3.5 w-3.5 shrink-0" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="ticket-create-lead-btn"
      style={entityAccentStyle("leads")}
      onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-entity-border bg-entity-subtle text-entity-text font-heading font-semibold text-ui hover:opacity-90 transition-all active:scale-95 cursor-pointer"
      title={label}
    >
      <UserPlus className="h-4 w-4 shrink-0" />
      <span className="hidden ws-sm:inline">{label}</span>
    </button>
  );
};
