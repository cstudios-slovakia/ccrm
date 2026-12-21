/**
 * "Add widget": the ready-made library on one tab, a one-shot AI prompt on the
 * other. Both append to the working layout, so nothing is stored until Save.
 *
 * The library is grouped by app section rather than by widget type, because
 * that is how someone looks for one: you want something about the pipeline, or
 * about the team's tasks — not "a chart". What kind of card it is rides along
 * as a quiet label next to the name.
 */

import React, { useMemo, useState } from "react";
import { AlertCircle, Check, Info, LayoutGrid, Plus, RefreshCw, Search, Sparkles, Wand2, X } from "lucide-react";
import { cn } from "../../utils/cn";
import {
  WIDGET_PRESETS,
  WIDGET_SECTIONS,
  WIDGET_SECTION_ORDER,
  type WidgetKind,
  type WidgetPreset
} from "../../utils/dashboardWidgets";
import type { Translate } from "./widgetKit";
import { foldQuery, foldSearch } from "../../utils/searchText";

const kindLabel = (kind: WidgetKind, t: Translate): string => {
  switch (kind) {
    case "metric":
      return t("Metric", "Metrika", "Mérőszám");
    case "chart":
      return t("Chart", "Graf", "Diagram");
    case "table":
      return t("Table", "Tabuľka", "Táblázat");
    case "timeline":
      return t("Timeline", "Časová os", "Idővonal");
    case "summary":
      return t("Summary", "Prehľad", "Összesítő");
    default:
      return kind;
  }
};

export const AddWidgetDrawer: React.FC<{
  t: Translate;
  localize: (value: any) => string;
  /** Preset ids already on the board — those rows read "Added" instead. */
  presentPresetIds: string[];
  onAdd: (preset: WidgetPreset) => void;
  onClose: () => void;
  /* The AI tab. */
  prompt: string;
  onPrompt: (value: string) => void;
  onGenerate: () => void;
  isGenerating: boolean;
  error: string | null;
  modelLabel: string;
  modelIndex: number;
  onModelIndex: (index: number) => void;
}> = ({
  t,
  localize,
  presentPresetIds,
  onAdd,
  onClose,
  prompt,
  onPrompt,
  onGenerate,
  isGenerating,
  error,
  modelLabel,
  modelIndex,
  onModelIndex
}) => {
  const [tab, setTab] = useState<"library" | "ai">("library");
  const [search, setSearch] = useState("");

  const matches = useMemo(() => {
    const needle = foldQuery(search);
    if (!needle) return WIDGET_PRESETS;
    return WIDGET_PRESETS.filter((preset) =>
      foldSearch(`${localize(preset.title)} ${localize(preset.description)}`).includes(needle)
    );
  }, [search, localize]);

  return (
    <>
      <div
        className="fixed inset-0 bg-gray-900/30 -[1px] z-[9998] animate-in fade-in duration-200"
        onClick={onClose}
      />
      <aside className="fixed right-0 top-0 h-screen w-full max-w-115 bg-white border-l border-gray-200 shadow-xl z-[9999] flex flex-col animate-in slide-in-from-right duration-300">
        <div className="flex items-center gap-3.5 px-6 py-5.5 border-b border-gray-100 shrink-0">
          <span className="w-10 h-10 rounded-md bg-indigo-50 flex items-center justify-center shrink-0">
            <Plus className="h-5 w-5 text-entity-text" strokeWidth={2.25} />
          </span>
          <div className="flex flex-col gap-0.75 flex-1 min-w-0">
            <span className="text-title font-bold text-gray-900">
              {t("Add widget", "Pridať modul", "Modul hozzáadása")}
            </span>
            <span className="type-overline text-gray-500">
              {t("Library or AI", "Knižnica alebo AI", "Könyvtár vagy AI")}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 pt-4.5 flex flex-col gap-3 shrink-0">
          <div role="tablist" className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-gray-100">
            {(
              [
                { id: "library" as const, label: t("Library", "Knižnica", "Könyvtár"), icon: LayoutGrid },
                { id: "ai" as const, label: t("Generate with AI", "Vytvoriť s AI", "Létrehozás AI-val"), icon: Wand2 }
              ]
            ).map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                onClick={() => setTab(entry.id)}
                className={cn(
                  "flex items-center justify-center gap-2 h-9 rounded-md type-overline transition-all cursor-pointer",
                  tab === entry.id ? "bg-white text-entity-text shadow-sm" : "text-gray-500 hover:text-gray-700"
                )}
              >
                <entry.icon className="h-3.5 w-3.5" strokeWidth={2.25} />
                {entry.label}
              </button>
            ))}
          </div>

          {tab === "library" && (
            <label className="flex items-center gap-2.5 h-10 px-3.5 rounded-md border border-gray-200 bg-white">
              <Search className="h-4 w-4 text-gray-400 shrink-0" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Search widgets…", "Hľadať modul…", "Modul keresése…")}
                aria-label={t("Search widgets", "Hľadať modul", "Modul keresése")}
                className="w-full border-0 outline-none bg-transparent text-ui text-gray-700"
              />
            </label>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-3.5">
          {tab === "library" ? (
            WIDGET_SECTION_ORDER.map((sectionId) => {
              const section = WIDGET_SECTIONS[sectionId];
              const presets = matches.filter((preset) => preset.section === sectionId);
              if (presets.length === 0) return null;
              const SectionIcon = section.icon;
              return (
                <section
                  key={sectionId}
                  className="shrink-0 flex flex-col border border-gray-100 rounded-lg overflow-hidden"
                >
                  <div className="flex items-center gap-2.5 h-12 px-3 bg-gray-50">
                    <span
                      className="w-6.5 h-6.5 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: section.accent }}
                    >
                      <SectionIcon className="h-3.5 w-3.5 text-white" strokeWidth={2.25} />
                    </span>
                    <span className="flex-1 type-overline text-gray-700">
                      {t(section.title.en, section.title.sk, section.title.hu)}
                    </span>
                    <span className="text-caption font-bold text-gray-400">{presets.length}</span>
                  </div>

                  {presets.map((preset) => {
                    const added = presentPresetIds.includes(preset.id);
                    const PresetIcon = preset.icon;
                    return (
                      <div
                        key={preset.id}
                        className="flex items-center gap-3 px-3 py-2.5 border-t border-gray-100"
                      >
                        <span className="w-8.5 h-8.5 rounded-[10px] bg-gray-50 border border-gray-100 flex items-center justify-center shrink-0">
                          <PresetIcon className="h-4 w-4 text-gray-500" strokeWidth={2.25} />
                        </span>
                        <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className={cn(
                                "text-ui font-bold truncate",
                                added ? "text-gray-500" : "text-gray-800"
                              )}
                            >
                              {localize(preset.title)}
                            </span>
                            <span className="type-overline text-gray-400 shrink-0">
                              {kindLabel(preset.kind, t)}
                            </span>
                          </span>
                          <span className="text-ui font-medium text-gray-500 truncate">
                            {localize(preset.description)}
                          </span>
                        </div>
                        {added ? (
                          <span className="flex items-center gap-1.5 h-7.5 px-2.5 rounded-lg bg-gray-100 text-gray-500 text-caption font-bold shrink-0">
                            <Check className="h-3 w-3" strokeWidth={3} />
                            {t("Added", "Pridané", "Hozzáadva")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onAdd(preset)}
                            aria-label={`${t("Add", "Pridať", "Hozzáadás")} ${localize(preset.title)}`}
                            className="flex items-center gap-1.5 h-7.5 px-2.5 rounded-lg bg-indigo-50 border border-entity-border text-entity-text hover:bg-indigo-100 transition-colors type-overline cursor-pointer shrink-0"
                          >
                            <Plus className="h-3 w-3" strokeWidth={3} />
                            {t("Add", "Pridať", "Hozzáadať")}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </section>
              );
            })
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onGenerate();
              }}
              className="space-y-4"
            >
              <div className="p-3.5 rounded-lg bg-indigo-50/50 border border-entity-border text-caption text-gray-600 leading-relaxed flex gap-2">
                <Info className="h-4 w-4 text-indigo-500 shrink-0 mt-0.5" />
                <span>
                  {t(
                    "Describe one widget. The AI writes the query against your live data and adds a single card to this dashboard.",
                    "Opíšte jeden modul. AI napíše dopyt nad vašimi živými dátami a pridá na nástenku jednu kartu.",
                    "Írjon le egy modult. Az AI lekérdezést ír az élő adataira, és egyetlen kártyát ad az irányítópulthoz."
                  )}
                </span>
              </div>

              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => onPrompt(e.target.value)}
                placeholder={t(
                  "e.g. a bar chart of won deals per month this year",
                  "napr. stĺpcový graf uzavretých obchodov po mesiacoch",
                  "pl. oszlopdiagram a havi megnyert üzletekről"
                )}
                className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity text-body bg-gray-50 transition-all font-semibold resize-none"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onGenerate();
                  }
                }}
              />

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between w-full gap-3">
                  <span className="type-overline text-gray-400 shrink-0">
                    {t("Model Power", "Výkon modelu", "Modell Teljesítmény")}
                  </span>
                  <span className="type-overline text-purple-600 whitespace-nowrap">
                    {modelLabel}
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2"
                  value={modelIndex}
                  onChange={(e) => onModelIndex(Number(e.target.value))}
                  className="w-full accent-purple-600 h-1.5 bg-gray-200 rounded-lg appearance-none cursor-pointer"
                />
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-100 text-rose-700 text-ui font-semibold flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isGenerating || !prompt.trim()}
                className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-entity-solid hover:bg-entity-solid-hover disabled:bg-gray-200 text-white disabled:text-gray-400 rounded-lg text-ui font-bold transition-all shadow-md shadow-indigo-600/10 cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    {t("Generating...", "Generujem...", "Generálás...")}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    {t("Generate widget", "Vytvoriť modul", "Modul létrehozása")}
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-lg bg-gray-900 hover:bg-gray-800 text-white type-overline transition-colors cursor-pointer"
          >
            {t("Done", "Hotovo", "Kész")}
          </button>
        </div>
      </aside>
    </>
  );
};
