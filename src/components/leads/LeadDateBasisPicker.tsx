import React from "react";
import { LEAD_DATE_BASES, leadDateBasisLabel, type LeadDateBasis } from "./leadDateBasis";

type Translate = (en: string, sk: string, hu: string) => string;

/** "Filter by" list at the top of the leads date filter's dropdown: which date of a lead the range applies to. */
export const LeadDateBasisPicker: React.FC<{
  value: LeadDateBasis;
  onChange: (basis: LeadDateBasis) => void;
  t: Translate;
}> = ({ value, onChange, t }) => (
  <div className="flex flex-col space-y-1 mb-3" role="radiogroup" aria-label={t("Filter by date of", "Filtrovať podľa dátumu", "Szűrés dátum szerint")}>
    <span className="type-overline text-slate-400 mb-1 pl-1">{t("Filter by date of", "Filtrovať podľa dátumu", "Szűrés dátum szerint")}</span>
    {LEAD_DATE_BASES.map((basis) => {
      const selected = basis === value;
      return (
        <button
          key={basis}
          type="button"
          role="radio"
          aria-checked={selected}
          onClick={() => onChange(basis)}
          className={`text-left px-2 py-1 rounded-lg type-overline transition-all cursor-pointer border ${
            selected
              ? "bg-purple-50 text-purple-700 border-purple-200"
              : "text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-transparent"
          }`}
        >
          {leadDateBasisLabel(basis, t)}
        </button>
      );
    })}
  </div>
);
