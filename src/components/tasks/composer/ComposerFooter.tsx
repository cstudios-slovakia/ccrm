import { Check } from "lucide-react";
import { Kbd } from "./ComposerBits";
import type { Translate } from "./composerModel";

// The recipe of `TaskPanelFooter`'s buttons (it only has room for one secondary and one primary action).
const BUTTON_BASE =
  "nt-press inline-flex items-center justify-center gap-2 rounded-md px-3.5 text-ui font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

/**
 * "Ctrl + Enter vytvorí" · Zrušiť · Vytvoriť a ďalšia · Vytvoriť úlohu. The submit button is the form's
 * only `type="submit"`; "Create & next" appears for a single, non-repeating task only.
 */
export function ComposerFooter({
  t,
  compact,
  ctrlKeys,
  manyTasks,
  repeat,
  createLabel,
  onCancel,
  onCreateNext,
}: {
  t: Translate;
  compact: boolean;
  /** The modifier chord, "Ctrl" or "⌘". */
  ctrlKeys: string;
  manyTasks: boolean;
  repeat: boolean;
  createLabel: string;
  onCancel: () => void;
  onCreateNext: () => void;
}) {
  const height = compact ? "h-8" : "h-9";
  return (
    <footer className={`flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 ${compact ? "px-4 py-2.5" : "px-5 py-3"}`}>
      <span className="hidden min-w-0 grow items-center gap-1 text-caption text-gray-500 @md:flex">
        <Kbd>{ctrlKeys}</Kbd>+<Kbd>Enter</Kbd>
        <span className="ml-0.5">{manyTasks ? t("creates all", "vytvorí všetky", "mindet létrehozza") : t("creates", "vytvorí", "létrehozza")}</span>
      </span>
      <button type="button" onClick={onCancel} className={`${BUTTON_BASE} ${height} text-gray-600 hover:bg-gray-100 hover:text-gray-900`}>
        {t("Cancel", "Zrušiť", "Mégse")}
      </button>
      {!manyTasks && !repeat && (
        <button
          type="button"
          onClick={onCreateNext}
          className={`${BUTTON_BASE} ${height} border border-gray-200 bg-white text-gray-700 shadow-2xs hover:bg-gray-50 hover:text-gray-900`}
        >
          {t("Create & next", "Vytvoriť a ďalšia", "Létrehozás és következő")}
        </button>
      )}
      <button type="submit" className={`${BUTTON_BASE} ${height} bg-entity-solid text-white shadow-2xs hover:opacity-90`}>
        <Check aria-hidden="true" className="size-4" strokeWidth={2.5} />
        {createLabel}
      </button>
    </footer>
  );
}
