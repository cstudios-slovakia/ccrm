import React, { useCallback, useEffect, useState } from "react";
import { Loader2, LogOut, Monitor, RefreshCw } from "lucide-react";
import type { Language } from "../../utils/translations";
import { formatTimestampLocalized } from "../../utils/localTime";

export interface UserSessionDto {
  id: string | number;
  deviceLabel: string;
  ip: string;
  authMethod: string;
  createdAt: string;
  lastSeenAt: string;
  isCurrent: boolean;
}

export interface ActiveSessionsCardProps {
  systemLanguage: Language;
}

const ENDPOINT = "/api/sessions.php";

export const ActiveSessionsCard: React.FC<ActiveSessionsCardProps> = ({ systemLanguage }) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [sessions, setSessions] = useState<UserSessionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);

  const toast = (msg: string, variant?: "error") => {
    (window as unknown as { showToast?: (m: string, v?: string) => void }).showToast?.(msg, variant);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=list_mine`, { credentials: "same-origin" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.sessions)) {
        setSessions(data.sessions as UserSessionDto[]);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revokeOne = async (id: string | number) => {
    setBusyId(String(id));
    try {
      const res = await fetch(`${ENDPOINT}?action=revoke_mine`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setSessions((prev) => prev.filter((s) => String(s.id) !== String(id)));
        toast(t("Device signed out.", "Zariadenie bolo odhlásené.", "Az eszköz kijelentkeztetve."));
      } else {
        toast(data?.message || t("Could not revoke session.", "Nepodarilo sa zrušiť reláciu.", "Nem sikerült visszavonni a munkamenetet."), "error");
      }
    } finally {
      setBusyId(null);
    }
  };

  const revokeOthers = async () => {
    setBusyAll(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=revoke_other_mine`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setSessions((prev) => prev.filter((s) => s.isCurrent));
        toast(
          t(
            "Signed out of all other devices.",
            "Odhlásené zo všetkých ostatných zariadení.",
            "Minden más eszközről kijelentkeztetve."
          )
        );
      } else {
        toast(data?.message || t("Could not sign out other devices.", "Nepodarilo sa odhlásiť ostatné zariadenia.", "Nem sikerült kijelentkeztetni a többi eszközt."), "error");
      }
    } finally {
      setBusyAll(false);
    }
  };

  const otherCount = sessions.filter((s) => !s.isCurrent).length;

  return (
    <div className="border-t border-gray-200/80 pt-4 space-y-3" data-testid="active-sessions-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <label className="type-overline text-gray-600 block">
            {t("Where you're signed in", "Kde ste prihlásení", "Aktív bejelentkezések")}
          </label>
          <p className="text-ui text-gray-500 font-medium mt-0.5">
            {t(
              "Review your active browser sessions and sign out any device you don't recognize.",
              "Skontrolujte aktívne relácie prehliadača a odhláste zariadenia, ktoré nepoznáte.",
              "Ellenőrizze aktív böngésző-munkameneteit, és jelentkeztesse ki az ismeretlen eszközöket."
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-micro font-bold text-gray-600 cursor-pointer"
          title={t("Refresh", "Obnoviť", "Frissítés")}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("Refresh", "Obnoviť", "Frissítés")}
        </button>
      </div>

      {loading && sessions.length === 0 ? (
        <div className="flex items-center gap-2 py-2 text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
        </div>
      ) : sessions.length === 0 ? (
        <p className="text-ui text-gray-400 italic py-1">
          {t("No active sessions found.", "Žiadne aktívne relácie.", "Nincsenek aktív munkamenetek.")}
        </p>
      ) : (
        <div className="rounded-md border border-gray-200 divide-y divide-gray-100 overflow-hidden bg-white">
          {sessions.map((s) => (
            <div
              key={s.id}
              data-testid={`session-row-${s.id}`}
              className="p-3.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-md bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-600 shrink-0">
                  <Monitor className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="type-label font-bold text-gray-800 truncate">
                      {s.deviceLabel || t("Browser session", "Relácia prehliadača", "Böngésző-munkamenet")}
                    </span>
                    {s.isCurrent && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-micro font-bold shrink-0">
                        {t("Current device", "Toto zariadenie", "Jelenlegi eszköz")}
                      </span>
                    )}
                    {s.authMethod && (
                      <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-micro font-semibold uppercase shrink-0">
                        {s.authMethod}
                      </span>
                    )}
                  </div>
                  <p className="text-caption text-gray-500 font-medium truncate mt-0.5">
                    {s.ip || "—"} · {t("Last seen", "Naposledy aktívne", "Utoljára aktív")}{" "}
                    {s.lastSeenAt ? formatTimestampLocalized(s.lastSeenAt, systemLanguage) : "—"}
                  </p>
                </div>
              </div>
              {!s.isCurrent && (
                <button
                  type="button"
                  disabled={busyId === String(s.id)}
                  data-testid={`session-revoke-${s.id}`}
                  onClick={() => void revokeOne(s.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-caption font-bold text-rose-700 transition-colors cursor-pointer shrink-0"
                >
                  {busyId === String(s.id) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <LogOut className="h-3.5 w-3.5" />
                  )}
                  {t("Revoke", "Odhlásiť", "Visszavonás")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {otherCount > 0 && (
        <button
          type="button"
          disabled={busyAll}
          data-testid="sessions-revoke-others-btn"
          onClick={() => void revokeOthers()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-caption font-bold text-gray-700 transition-colors cursor-pointer"
        >
          {busyAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
          {t(
            "Sign out all other devices",
            "Odhlásiť všetky ostatné zariadenia",
            "Kijelentkezés minden más eszközről"
          )}
        </button>
      )}
    </div>
  );
};
