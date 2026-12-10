import { BlockEditor } from "../../BlockEditor";
import { parseNotesToBlocks, serializeTaskDescription } from "../../../utils/blockNotes";
import type { Language } from "../../../utils/translations";
import { FieldLabel } from "./ComposerBits";
import type { Translate } from "./composerModel";

/** "Popis (voliteľné)": the block editor, boxed like the other fields. Hidden by the caller for several tasks. */
export function ComposerDescription({
  t,
  language,
  description,
  setDescription,
  dictated,
  resetKey,
  exportTitle,
  compact,
}: {
  t: Translate;
  language: Language;
  description: string;
  setDescription: (next: string) => void;
  dictated: boolean;
  /** Changes when a dictation or "create & next" replaces the text, so the editor re-reads it. */
  resetKey: string;
  exportTitle: string;
  compact: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel badge={dictated && t("From dictation", "Z diktátu", "Diktálásból")}>
        {t("Description", "Popis", "Leírás")} <span className="font-normal text-gray-500">({t("optional", "voliteľné", "opcionális")})</span>
      </FieldLabel>
      <div
        id="nt-desc"
        className={`box-border flex w-full cursor-text flex-col overflow-y-auto rounded-md px-3 py-1.5 text-ui text-gray-800 transition-colors duration-150 ${
          compact ? "max-h-56 min-h-20" : "max-h-72 min-h-16"
        } ${
          dictated
            ? "border border-blue-200 bg-blue-50/70 nt-fill focus-within:border-entity-solid"
            : "border border-gray-200 bg-white focus-within:border-entity-solid focus-within:ring-3 focus-within:ring-entity-ring"
        }`}
      >
        <BlockEditor
          key={resetKey}
          compact
          fillHeight
          initialBlocks={parseNotesToBlocks(description)}
          onChange={(blocks) => setDescription(serializeTaskDescription(blocks))}
          systemLanguage={language === "sk" || language === "hu" ? language : "en"}
          exportTitle={exportTitle}
          placeholder={t(
            "Details, links, checklists… (type '/' for blocks)",
            "Podrobnosti, odkazy, zoznamy… (napíšte '/' pre bloky)",
            "Részletek, linkek, teendők… ('/' a blokkokhoz)",
          )}
        />
      </div>
    </div>
  );
}
