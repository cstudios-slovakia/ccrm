import { Mic, Plus } from "lucide-react";
import type { ComposerOrigin, Translate } from "./composerModel";

/**
 * Veil of the grow / shrink animation: the clicked bar button's colour and label, dissolving as the
 * card grows out of it (and returning as the card shrinks back). The create button is the entity
 * colour, the dictate button is white, like the two buttons of `TaskComposerBar`.
 */
export function ComposerVeil({
  t,
  origin,
  closing,
  box,
  cx,
  cy,
}: {
  t: Translate;
  origin: ComposerOrigin | undefined;
  closing: boolean;
  /** The button's rect in the card's coordinates. */
  box: { left: number; top: number; width: number; height: number };
  /** The click point in the card's coordinates. */
  cx: number;
  cy: number;
}) {
  const mic = origin?.kind === "mic";
  return (
    <div
      aria-hidden="true"
      className={`${closing ? "nt-veil-in" : "nt-veil-out"} pointer-events-none absolute inset-0 z-10 overflow-hidden ${mic ? "bg-white" : "bg-entity-solid"}`}
    >
      <span
        className={`nt-ripple absolute -ml-2 -mt-2 size-4 rounded-full ${mic ? "bg-gray-200" : "bg-white"}`}
        style={{ left: `${cx}px`, top: `${cy}px` }}
      />
      <span
        className={`nt-label absolute flex items-center justify-center gap-2 text-ui font-semibold ${mic ? "text-gray-700" : "text-white"}`}
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      >
        {mic ? (
          <>
            <Mic className="size-4" />
            {t("Dictate", "Diktovať", "Diktálás")}
          </>
        ) : (
          <>
            <Plus className="size-4" strokeWidth={2.25} />
            {t("Create New Task", "Vytvoriť novú úlohu", "Új feladat")}
          </>
        )}
      </span>
    </div>
  );
}
