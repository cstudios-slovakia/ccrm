import { ClipboardCheck, GitBranch, Loader2, Mic, X } from "lucide-react";
import { DICTATION_BARS } from "../../../hooks/useTaskDictation";
import { viewSizeScale } from "../../../utils/viewSize";
import type { Translate } from "./composerModel";

const BAR_HEIGHTS = [10, 18, 24, 14, 26, 20, 12, 22, 28, 16, 11, 24, 15, 26, 13, 19, 27, 12, 17, 22];

const BUTTON_BASE =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-ui font-semibold shadow-2xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

/**
 * "Úloha" overline, "Nová úloha" title, the Dictate button (it records, the server transcribes, the
 * fields fill in) and close. The button keeps `voice-record-button`.
 */
export function ComposerHeader({
  t,
  compact,
  manyTasks,
  isRecording,
  isProcessing,
  seconds,
  dictatedFilled,
  onToggleDictation,
  onOpenAdvanced,
  onClose,
}: {
  t: Translate;
  compact: boolean;
  manyTasks: boolean;
  isRecording: boolean;
  isProcessing: boolean;
  seconds: number;
  /** A dictation filled at least one field that is still unedited. */
  dictatedFilled: boolean;
  onToggleDictation: () => void;
  /** Optional handler to promote the current draft to the full-page Advanced Task builder. */
  onOpenAdvanced?: () => void;
  onClose: () => void;
}) {
  const busy = isRecording || isProcessing;
  // The live strip below carries the transcript while processing; the header says what to do.
  const subtitle = isRecording
    ? t("Listening… say what, when and for whom", "Počúvam… povedzte čo, kedy a pre koho", "Figyelek… mondja el, mit, mikor és kinek")
    : !isProcessing && dictatedFilled
      ? t("Check the fields filled from dictation", "Skontrolujte polia vyplnené z diktátu", "Ellenőrizze a diktálásból kitöltött mezőket")
      : "";
  return (
    <header className={`flex shrink-0 items-start gap-2 ${compact ? "px-4 pb-2.5 pt-3" : "px-5 pb-3.5 pt-4"}`}>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <span className="type-overline inline-flex items-center gap-1.5 rounded-md border border-entity-border bg-entity-subtle px-2 py-0.5 text-entity-text">
          <ClipboardCheck className="size-3" aria-hidden="true" />
          {t("Task", "Úloha", "Feladat")}
        </span>
        <h2 id="nt-title" className="m-0 text-title font-bold leading-[1.3] tracking-tight text-gray-900">
          {manyTasks ? t("New tasks", "Nové úlohy", "Új feladatok") : t("New task", "Nová úloha", "Új feladat")}
        </h2>
        {subtitle && (
          <p aria-live="polite" className="m-0 text-caption leading-[1.4] text-gray-500">
            {subtitle}
          </p>
        )}
      </div>
      {onOpenAdvanced && (
        <button
          type="button"
          data-testid="open-advanced-task-button"
          onClick={onOpenAdvanced}
          className={`${BUTTON_BASE} nt-press h-9 border border-indigo-200 bg-indigo-50 px-3 text-indigo-700 hover:bg-indigo-100`}
        >
          <GitBranch aria-hidden="true" className="size-4" />
          <span className="hidden @sm:inline">
            {t("Advanced task", "Pokročilá úloha", "Haladó feladat")}
          </span>
        </button>
      )}
      <button
        type="button"
        data-testid="voice-record-button"
        aria-pressed={isRecording}
        disabled={isProcessing}
        onClick={onToggleDictation}
        className={`${BUTTON_BASE} nt-press h-9 px-3.5 disabled:cursor-wait ${
          busy ? "bg-rose-600 text-white hover:bg-rose-700" : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 hover:text-gray-900"
        }`}
      >
        {isRecording ? (
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none" className="size-3.5">
            <rect width="16" height="16" x="4" y="4" rx="3" />
          </svg>
        ) : isProcessing ? (
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <Mic aria-hidden="true" className="size-4" />
        )}
        <span className="hidden @sm:inline">
          {isRecording ? t("Stop", "Zastaviť", "Leállítás") : isProcessing ? t("Transcribing", "Prepisujem", "Átírás") : t("Dictate", "Diktovať", "Diktálás")}
        </span>
        {isRecording && (
          <span className="font-medium tabular-nums opacity-90">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("Close", "Zavrieť", "Bezárás")}
        className="nt-press grid size-9 shrink-0 cursor-pointer place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </header>
  );
}

/** The live "listening" strip under the header while dictating, and its finish animation. */
export function ComposerListeningStrip({
  t,
  leaving,
  isRecording,
  levels,
  liveText,
}: {
  t: Translate;
  leaving: boolean;
  isRecording: boolean;
  levels: number[];
  liveText: string;
}) {
  const scale = viewSizeScale();
  const liveWords = liveText ? liveText.split(/\s+/) : [];
  return (
    <div className={`${leaving ? "nt-strip-out" : "nt-strip"} flex shrink-0 items-center gap-3.5 border-y border-rose-100 bg-rose-50 px-5 py-3.5`}>
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full bg-rose-600 ${isRecording ? "nt-dot" : ""}`} />
      <div aria-hidden="true" className="flex h-7 shrink-0 items-center gap-0.75">
        {Array.from({ length: DICTATION_BARS }, (_, i) => (
          <span
            key={i}
            className={`block w-0.75 rounded-full bg-rose-600 transition-[height] duration-75 ${isRecording ? "" : "nt-wave-stop"}`}
            style={{ height: `${Math.max(3, BAR_HEIGHTS[i] * (levels[i] ?? 0.3)) * scale}px` }}
          />
        ))}
      </div>
      <p aria-live="polite" className="m-0 min-h-4.5 min-w-0 grow text-caption leading-[1.4] text-rose-800">
        {isRecording
          ? liveWords.map((w, i) => (
              <span key={i} className="nt-word">
                {w}{" "}
              </span>
            ))
          : t("Transcribing…", "Prepisujem…", "Átírás…")}
      </p>
    </div>
  );
}
