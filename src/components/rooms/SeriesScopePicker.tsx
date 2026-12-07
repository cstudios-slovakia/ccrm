// "Ktoré rezervácie chcete zmeniť?" — which part of a recurring series an edit or cancel
// touches (canvas ModalStates: series scope dialog).
import React from "react";
import type { SeriesScope } from "../../utils/roomBooking";
import type { RoomsT } from "./roomVisuals";

export const RadioRow: React.FC<{ on: boolean; onClick: () => void; title: string; hint?: string; disabled?: boolean }> = ({
  on,
  onClick,
  title,
  hint,
  disabled,
}) => (
  <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick} className="flex gap-2.5 text-left disabled:opacity-45">
    <span className={`mt-0.5 size-4 shrink-0 rounded-full border bg-white ${on ? "border-[5px] border-entity-solid" : "border-gray-300"}`} />
    <span>
      <b className="text-ui text-gray-900">{title}</b>
      {hint && (
        <>
          <br />
          <span className="type-meta font-normal text-gray-500">{hint}</span>
        </>
      )}
    </span>
  </button>
);

export const SeriesScopePicker: React.FC<{
  t: RoomsT;
  value: SeriesScope;
  /** The date of the occurrence that was opened, already formatted. */
  date: string;
  question: string;
  onChange: (scope: SeriesScope) => void;
}> = ({ t, value, date, question, onChange }) => (
  <div className="flex flex-col gap-3.5">
    <p className="type-card-title text-gray-900">{question}</p>
    <div className="flex flex-col gap-3" role="radiogroup" aria-label={question}>
      <RadioRow on={value === "one"} onClick={() => onChange("one")} title={t(`Only this one (${date})`, `Len túto (${date})`, `Csak ezt (${date})`)} />
      <RadioRow on={value === "following"} onClick={() => onChange("following")} title={t("This and all following", "Túto a všetky nasledujúce", "Ezt és az összes következőt")} />
      <RadioRow on={value === "all"} onClick={() => onChange("all")} title={t("The whole series", "Celú sériu", "A teljes sorozatot")} />
    </div>
  </div>
);
