import React, { useEffect, useState } from "react";
import type { Language } from "../../utils/translations";
import { SaveStatus, SectionCard, SettingsGroup } from "./SectionCard";
import { useAutosave } from "./useAutosave";

interface DeleteAlarmConfig {
  enabled: boolean;
  threshold: number;
  emails: string;
}

const ENDPOINT = "/api/delete_alarm_settings.php";

/**
 * Settings -> Audit log: the mass-deletion alarm (api/delete_alarm.php). When one request deletes more
 * than N records, or the server refuses a mass delete, the people who may manage users or settings
 * get one e-mail (at most one per 10 minutes). Administrators only: the server enforces it too.
 * It saves on its own through its own endpoint instead of the big settings blob.
 */
export const DeleteAlarmSettings: React.FC<{ language: Language }> = ({ language }) => {
  const t = (en: string, sk: string, hu: string) => (language === "sk" ? sk : language === "hu" ? hu : en);
  const [stored, setStored] = useState<DeleteAlarmConfig | null>(null);
  const [draft, setDraft] = useState<DeleteAlarmConfig | null>(null);
  const [minThreshold, setMinThreshold] = useState(5);
  const [thresholdText, setThresholdText] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(ENDPOINT, { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (cancelled) return;
        const cfg = { enabled: !!data.enabled, threshold: Number(data.threshold) || 20, emails: String(data.emails ?? "") };
        setMinThreshold(Number(data.minThreshold) || 5);
        setStored(cfg);
        setDraft(cfg);
      })
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const status = useAutosave({
    value: draft,
    dirty: !!draft && JSON.stringify(draft) !== JSON.stringify(stored),
    enabled: !!draft,
    save: (cfg) => {
      if (!cfg) return;
      setStored(cfg);
      setError(false);
      fetch(ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch(() => setError(true));
    },
  });

  const inputClass = "rounded-md border border-gray-200 bg-white px-3 py-1.5 text-ui text-gray-800 disabled:opacity-60";

  return (
    <SectionCard
      testId="delete-alarm-settings"
      title={t("Mass-deletion alarm", "Alarm pri hromadnom mazaní", "Tömeges törlés riasztás")}
      description={t(
        "When one action deletes many records, or the server refuses a mass delete, the people who may manage users or settings get an e-mail within seconds. At most one e-mail per 10 minutes. It needs the outgoing mail server of Integrations.",
        "Keď jedna akcia zmaže veľa záznamov alebo server hromadné mazanie zamietne, ľudia, ktorí môžu spravovať používateľov alebo nastavenia, dostanú do pár sekúnd e-mail. Najviac jeden e-mail za 10 minút. Vyžaduje odchádzajúci poštový server v Integráciách.",
        "Ha egyetlen művelet sok rekordot töröl, vagy a szerver elutasít egy tömeges törlést, a felhasználókat és beállításokat kezelők másodperceken belül e-mailt kapnak. Legfeljebb 10 percenként egy e-mail. Az Integrációk kimenő levelezőszerverét igényli.",
      )}
      action={<SaveStatus lang={language} status={status} />}
    >
      {!draft ? (
        <p className="type-body text-gray-500" role={error ? "alert" : undefined}>
          {error ? t("Could not be loaded.", "Nepodarilo sa načítať.", "Nem sikerült betölteni.") : t("Loading…", "Načítava sa…", "Betöltés…")}
        </p>
      ) : (
        <div className="flex flex-col gap-5">
          <label className="flex items-center gap-3 text-ui font-bold text-gray-800">
            <input
              type="checkbox"
              data-testid="delete-alarm-enabled"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            {t("Send the alarm", "Posielať alarm", "Riasztás küldése")}
          </label>
          <SettingsGroup
            title={t("Records at once", "Záznamov naraz", "Rekord egyszerre")}
            description={t(
              `Alarm when one action deletes more than this many records (at least ${minThreshold}). A refused mass delete always raises it.`,
              `Alarm, keď jedna akcia zmaže viac záznamov, ako je toto číslo (najmenej ${minThreshold}). Zamietnuté hromadné mazanie ho spustí vždy.`,
              `Riasztás, ha egyetlen művelet ennél több rekordot töröl (legalább ${minThreshold}). Az elutasított tömeges törlés mindig kiváltja.`,
            )}
          >
            <input
              type="number"
              min={minThreshold}
              step={1}
              inputMode="numeric"
              data-testid="delete-alarm-threshold"
              className={`w-28 ${inputClass}`}
              value={thresholdText ?? String(draft.threshold)}
              disabled={!draft.enabled}
              onChange={(e) => setThresholdText(e.target.value)}
              onBlur={() => {
                const n = Math.max(minThreshold, Math.round(Number(thresholdText ?? draft.threshold)) || 20);
                setThresholdText(null);
                setDraft({ ...draft, threshold: n });
              }}
            />
          </SettingsGroup>
          <SettingsGroup
            title={t("Extra addresses", "Ďalšie adresy", "További címek")}
            description={t(
              "Besides everyone who may manage users or settings. Separate with commas.",
              "Okrem všetkých, ktorí môžu spravovať používateľov alebo nastavenia. Oddeľte čiarkami.",
              "Mindazok mellett, akik kezelhetik a felhasználókat vagy a beállításokat. Vesszővel válassza el.",
            )}
          >
            <input
              type="text"
              data-testid="delete-alarm-emails"
              className={`w-full max-w-xl ${inputClass}`}
              value={draft.emails}
              disabled={!draft.enabled}
              placeholder="boss@example.com, it@example.com"
              onChange={(e) => setDraft({ ...draft, emails: e.target.value })}
            />
          </SettingsGroup>
          {error && (
            <p role="alert" className="text-caption font-semibold text-rose-600">
              {t("Could not be saved.", "Nepodarilo sa uložiť.", "Nem sikerült menteni.")}
            </p>
          )}
        </div>
      )}
    </SectionCard>
  );
};
