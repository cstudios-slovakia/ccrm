import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useStickyBackAnchor } from "../shell/StickyBackContext";

/**
 * Page header — title + subtitle left, actions right (docs/VIEW-SIZE.md §6.2).
 * Below `ws-md` the actions wrap under the title.
 */
export interface PageHeaderProps {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Status pill under the subtitle, e.g. the read-only notice. */
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export const PageHeader = ({ icon, title, subtitle, badge, actions, className = "" }: PageHeaderProps) => (
  <div
    className={`flex flex-col ws-md:flex-row ws-md:flex-wrap ws-md:items-center gap-x-6 gap-y-3 border-b border-gray-200 pb-4 select-none ${className}`}
  >
    {/* The title keeps at least 20rem. Actions that do not fit beside it move to their own row
        as one group, instead of breaking into a ragged column next to a squeezed title. */}
    <div className="min-w-0 flex flex-1 ws-md:basis-80 items-center gap-3">
      {icon && (
        <div className="size-10 shrink-0 rounded-lg border border-entity-border bg-entity-subtle text-entity-text flex items-center justify-center [&>svg]:size-5 shadow-2xs">
          {icon}
        </div>
      )}
      <div className="min-w-0 flex flex-col">
        <h2 className="type-page-title text-gray-900 flex items-center gap-2">
          <span className="min-w-0">{title}</span>
        </h2>
        {subtitle && <p className="type-body text-gray-500 mt-0.5">{subtitle}</p>}
        {badge}
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full ws-md:ml-auto ws-md:justify-end ws-md:shrink-0">{actions}</div>}
  </div>
);

/**
 * Entity variant for detail views: back button → avatar/icon → title, badges and
 * meta under the title, actions on the right. One row, never a button row above
 * the title.
 */
export interface EntityHeaderProps {
  onBack?: () => void;
  backLabel?: string;
  /** Shown beside the arrow when "back" leads to another record rather than the list
   *  ("Back to lead"); without it the button stays icon-only. */
  backText?: string;
  avatar?: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
  primaryAction?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export const EntityHeader = ({
  onBack,
  backLabel = "Back",
  backText,
  avatar,
  title,
  badges,
  meta,
  primaryAction,
  actions,
  className = "",
}: EntityHeaderProps) => {
  const { ref: backRef, isStuck } = useStickyBackAnchor({
    onBack,
    label: backLabel,
    text: backText,
  });

  return (
    <div className={`flex flex-col ws-md:flex-row ws-md:flex-wrap ws-md:items-center gap-4 border-b border-gray-200 pb-4 ${className}`}>
      {/* The title keeps at least 20rem; when the actions do not fit beside it they wrap to their own row. */}
      <div className="flex min-w-0 flex-1 ws-md:basis-80 items-center gap-3">
        {onBack && (
          <button
            ref={backRef}
            type="button"
            onClick={onBack}
            title={backLabel}
            aria-label={backText ? undefined : backLabel}
            aria-hidden={isStuck || undefined}
            tabIndex={isStuck ? -1 : undefined}
            className={`${backText ? "h-9 max-w-48 gap-1.5 px-2.5 text-ui font-medium" : "size-9"} ${isStuck ? "opacity-0 pointer-events-none" : ""} shrink-0 inline-flex items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs hover:text-gray-900 hover:bg-gray-50 hover:border-gray-300 transition-[opacity,transform,background-color,border-color,color] duration-150 active:scale-95 cursor-pointer`}
          >
            <ArrowLeft className="size-4 shrink-0" />
            {backText && <span className="truncate">{backText}</span>}
          </button>
        )}
        {avatar && <div className="shrink-0">{avatar}</div>}
        <div className="min-w-0 flex-1">
          <h2 className="type-entity-title text-gray-900 truncate">{title}</h2>
          {(badges || meta) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {badges}
              {meta && <span className="type-meta text-gray-500">{meta}</span>}
            </div>
          )}
        </div>
      </div>
      {(primaryAction || actions) && (
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full ws-md:ml-auto ws-md:justify-end">
          {actions}
          {primaryAction}
        </div>
      )}
    </div>
  );
};
