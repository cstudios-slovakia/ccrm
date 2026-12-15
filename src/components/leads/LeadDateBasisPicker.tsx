import React from "react";
import { CustomSelect } from "../ui/CustomSelect";
import { LEAD_DATE_BASES, leadDateBasisLabel, isLeadDateBasis, type LeadDateBasis } from "./leadDateBasis";

type Translate = (en: string, sk: string, hu: string) => string;

/** "Filter by" dropdown at the top of the leads date filter's calendar popup: which date of a lead the range applies to. */
export const LeadDateBasisPicker: React.FC<{
  value: LeadDateBasis;
  onChange: (basis: LeadDateBasis) => void;
  t: Translate;
}> = ({ value, onChange, t }) => (
  <div className="flex flex-col gap-1 mb-3">
    <span className="type-overline text-slate-400 pl-1">{t("Filter by date of", "Filtrovať podľa dátumu", "Szűrés dátum szerint")}</span>
    <CustomSelect
      size="sm"
      fitLabel
      searchable={false}
      value={value}
      onChange={(v) => isLeadDateBasis(v) && onChange(v)}
      options={LEAD_DATE_BASES.map((basis) => ({ value: basis, label: leadDateBasisLabel(basis, t) }))}
    />
  </div>
);
