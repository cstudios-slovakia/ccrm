import React from "react";
import { Mic } from "lucide-react";

/** Small pieces shared by the sections of the new task window. */

/** Field label of the detail page's cards. */
export const FIELD_LABEL = "type-label text-gray-600";

/** A dropdown trigger dressed like the detail page's `SELECT_TRIGGER`. */
export const SELECT_TRIGGER =
  "h-9 w-full justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 shadow-2xs hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

/** The outline a dictated control wears until the person edits it. */
export const DICTATED_RING = "rounded-md ring-2 ring-blue-200";

export const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="rounded-sm border border-gray-200 bg-gray-50 px-1.5 py-px font-[inherit] text-micro font-semibold text-gray-600">
    {children}
  </kbd>
);

/** The blue mic badge on a label whose field the dictation filled. */
export const DictatedBadge: React.FC<{ label: string }> = ({ label }) => (
  <span aria-label={label} title={label} className="inline-flex h-4.5 items-center rounded-full bg-blue-100 px-1.5 text-blue-700">
    <Mic aria-hidden="true" className="h-2.75 w-2.75" strokeWidth={2.5} />
  </span>
);

/** A label (optionally bound to a control) with the "from dictation" badge. */
export const FieldLabel: React.FC<{ children: React.ReactNode; htmlFor?: string; id?: string; badge?: string | false }> = ({
  children,
  htmlFor,
  id,
  badge,
}) => {
  const cls = `${FIELD_LABEL} flex items-center gap-1.5`;
  const content = (
    <>
      {children}
      {badge ? <DictatedBadge label={badge} /> : null}
    </>
  );
  return htmlFor ? (
    <label htmlFor={htmlFor} id={id} className={cls}>
      {content}
    </label>
  ) : (
    <span id={id} className={cls}>
      {content}
    </span>
  );
};
