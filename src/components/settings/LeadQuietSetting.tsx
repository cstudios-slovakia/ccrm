import React, { useEffect, useState } from "react";
import { MoonStar } from "lucide-react";
import { saveLeadQuietDays, useLeadQuietDays } from "../../utils/leadQuietApi";
import { normalizeQuietDays } from "../../utils/quietLeads";

interface LeadQuietSettingProps {
  t: (en: string, sk: string, hu: string) => string;
  canEdit: boolean;
}

/**
 * Settings -> Leads, beside the per-phase SLA limits: "Remind after N days without movement".
 * Empty or 0 = off. It saves on its own (api/lead_quiet.php), not through the settings blob, so the
 * backend cron can read the same number (see utils/leadQuietApi.ts).
 */
export const LeadQuietSetting: React.FC<LeadQuietSettingProps> = ({ t, canEdit }) => {
  const stored = useLeadQuietDays();
  const [draft, setDraft] = useState(stored ? String(stored) : "");
  const [error, setError] = useState(false);
  useEffect(() => setDraft(stored ? String(stored) : ""), [stored]);

  const commit = async () => {
    const next = normalizeQuietDays(draft);
    setDraft(next ? String(next) : "");
    if (next === stored) return;
    setError(false);
    try {
      await saveLeadQuietDays(next);
    } catch {
      setError(true);
      setDraft(stored ? String(stored) : "");
    }
  };

  return (
    <div data-testid="lead-quiet-setting" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-gray-200 bg-white px-4 py-3">
      <MoonStar className="h-4 w-4 shrink-0 text-amber-500" />
      <div className="min-w-0 flex-1">
        <div className="text-ui font-bold text-gray-800">
          {t("Remind after days without movement", "Pripomenúť po dňoch bez pohybu", "Emlékeztető mozgás nélküli napok után")}
        </div>
        <div className="text-caption text-gray-500">
          {t(
            "Open leads nobody has touched for this long come back to their owner in My Tasks and in the bell. Empty = off.",
            "Otvorené leady, ktorých sa nikto tak dlho nedotkol, sa vrátia ich vlastníkovi v Mojich úlohách a v zvončeku. Prázdne = vypnuté.",
            "Az ennyi ideje érintetlen nyitott leadek visszakerülnek a felelőshöz a Saját feladatokba és a csengőbe. Üres = kikapcsolva.",
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          min={0}
          max={3650}
          step={1}
          inputMode="numeric"
          value={draft}
          placeholder="—"
          disabled={!canEdit}
          aria-label={t("Days without movement", "Dni bez pohybu", "Mozgás nélküli napok")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className={`w-16 px-2.5 py-1.5 rounded-lg bg-white border text-ui font-bold text-gray-700 text-center focus:outline-none focus:border-entity-border transition-colors ${stored ? "border-amber-300 bg-amber-50/60" : "border-gray-200"} ${canEdit ? "" : "opacity-50 cursor-not-allowed"}`}
        />
        <span className={`type-overline ${stored ? "text-amber-600" : "text-gray-300"}`}>{t("days", "dní", "nap")}</span>
      </div>
      {error && (
        <div role="alert" className="basis-full text-caption font-semibold text-rose-600">
          {t("Could not be saved.", "Nepodarilo sa uložiť.", "Nem sikerült menteni.")}
        </div>
      )}
    </div>
  );
};
