import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  GlobeLock,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  XCircle,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { cn } from "../../utils/cn";
import { formatTimestampLocalized } from "../../utils/localTime";
import { BACKUP_HEALTH_EVENT } from "../../hooks/useBackupHealthBadge";
import { SectionCard, SettingsGroup } from "./SectionCard";
import { SudoModal } from "../security/SudoModal";

interface SecurityPolicies {
  requireAdminMfa: boolean;
  lockdownActive: boolean;
  lockdownReason: string | null;
  lockdownByEmail: string | null;
  lockdownAt: string | null;
  ssrfBlockPrivate: boolean;
  exportAlarmEnabled: boolean;
  exportAlarmThreshold: number;
  fileWatchdogEnabled: boolean;
}

interface AdminMfaCoverage {
  id: string | number;
  name: string;
  email: string;
  hasTotp: boolean;
  hasPasskey: boolean;
  ready: boolean;
}

interface AuditChainStatus {
  ok: boolean;
  checkedCount: number;
  legacyUnchainedCount: number;
  firstBrokenId: string | number | null;
  reason: string | null;
}

interface FileIntegrityStatus {
  ok: boolean;
  status: string;
  checkedCount: number;
  modified: string[];
  added: string[];
  missing: string[];
  uploadsSuspect: string[];
  scannedAt: string | null;
}

interface CanaryStatus {
  ok: boolean;
  status: string;
  tableCount: number;
  rowCount: number;
  detail: string | null;
  durationMs: number;
  checkedAt: string | null;
}

interface RecentExportItem {
  id: string | number;
  userEmail: string;
  surface: string;
  itemCount: number;
  ip: string;
  createdAt: string;
}

interface SecurityStatusResponse {
  success: boolean;
  sudoActive: boolean;
  sudoUntil: string | null;
  policies: SecurityPolicies;
  adminMfaCoverage: AdminMfaCoverage[];
  currentAdminHasMfa: boolean;
  auditChain: AuditChainStatus;
  fileIntegrity: FileIntegrityStatus;
  latestCanary: CanaryStatus | null;
  recentExports: RecentExportItem[];
}

interface OrgSessionDto {
  id: string | number;
  deviceLabel: string;
  ip: string;
  authMethod: string;
  createdAt: string;
  lastSeenAt: string;
  isCurrent: boolean;
  userName?: string;
  userEmail?: string;
  userRole?: string;
}

const ENDPOINT = "/api/security.php";
const SESSIONS_ENDPOINT = "/api/sessions.php";

const notifyHeaderBadge = () => {
  window.dispatchEvent(new CustomEvent(BACKUP_HEALTH_EVENT));
};

const showToast = (msg: string, variant?: "error" | "warning") => {
  (window as unknown as { showToast?: (m: string, v?: string) => void }).showToast?.(msg, variant);
};

const ToggleRow: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  description?: string;
  testId?: string;
  onChange: (next: boolean) => void;
}> = ({ checked, disabled, label, description, testId, onChange }) => (
  <div className="flex items-start justify-between gap-4 py-1">
    <div className="min-w-0">
      <div className="text-ui font-bold text-gray-800">{label}</div>
      {description && <p className="text-caption text-gray-500 mt-0.5 leading-relaxed">{description}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
        checked ? "bg-entity-solid" : "bg-gray-300"
      )}
    >
      <span
        className={cn(
          "pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform",
          checked ? "translate-x-5" : "translate-x-0"
        )}
      />
    </button>
  </div>
);

export const SecuritySettings: React.FC<{ language: Language }> = ({ language }) => {
  const t = (en: string, sk: string, hu: string) =>
    language === "sk" ? sk : language === "hu" ? hu : en;

  const [status, setStatus] = useState<SecurityStatusResponse | null>(null);
  const [sessions, setSessions] = useState<OrgSessionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lockdownReason, setLockdownReason] = useState("");
  const [thresholdDraft, setThresholdDraft] = useState("200");

  // Sudo step-up modal + auto-retry ref
  const [sudoOpen, setSudoOpen] = useState(false);
  const pendingRetryRef = useRef<(() => Promise<void>) | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [secRes, sesRes] = await Promise.all([
        fetch(`${ENDPOINT}?action=status`, { credentials: "same-origin" }),
        fetch(`${SESSIONS_ENDPOINT}?action=list_all`, { credentials: "same-origin" }),
      ]);
      const secData = await secRes.json().catch(() => null);
      if (secRes.ok && secData?.success) {
        const next = secData as SecurityStatusResponse;
        setStatus(next);
        setThresholdDraft(String(next.policies.exportAlarmThreshold ?? 200));
        if (next.policies.lockdownReason) {
          setLockdownReason(next.policies.lockdownReason);
        }
      }
      const sesData = await sesRes.json().catch(() => null);
      if (sesRes.ok && sesData?.success && Array.isArray(sesData.sessions)) {
        setSessions(sesData.sessions as OrgSessionDto[]);
      }
    } catch {
      /* ignore transient fetch failure */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const callWithSudo = useCallback(
    async (
      actionKey: string,
      url: string,
      body: Record<string, unknown>,
      onSuccess: (data: any) => void | Promise<void>
    ) => {
      setBusyAction(actionKey);
      try {
        const res = await fetch(url, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (res.status === 403 && data?.code === "SUDO_REQUIRED") {
          pendingRetryRef.current = () => callWithSudo(actionKey, url, body, onSuccess);
          setSudoOpen(true);
          return;
        }
        if (!res.ok || !data?.success) {
          showToast(
            data?.error || data?.message || t("Action failed.", "Akcia zlyhala.", "A művelet sikertelen."),
            "error"
          );
          return;
        }
        await onSuccess(data);
      } catch {
        showToast(t("Network error.", "Chyba siete.", "Hálózati hiba."), "error");
      } finally {
        setBusyAction(null);
      }
    },
    [language]
  );

  const handleSudoVerified = () => {
    setSudoOpen(false);
    const retry = pendingRetryRef.current;
    pendingRetryRef.current = null;
    if (retry) {
      void retry();
    }
  };

  const savePolicies = (patch: Partial<SecurityPolicies>) => {
    if (!status) return;
    const next = { ...status.policies, ...patch };
    return callWithSudo(
      "policies",
      `${ENDPOINT}?action=save_policies`,
      patch as Record<string, unknown>,
      async () => {
        setStatus((prev) => (prev ? { ...prev, policies: next } : prev));
        showToast(t("Security policy saved.", "Bezpečnostná politika uložená.", "Biztonsági házirend elmentve."));
        notifyHeaderBadge();
      }
    );
  };

  const toggleLockdown = (active: boolean) =>
    callWithSudo(
      "lockdown",
      `${ENDPOINT}?action=set_lockdown`,
      { active, reason: lockdownReason.trim() },
      async () => {
        showToast(
          active
            ? t("Emergency lockdown activated.", "Núdzové uzamknutie aktivované.", "Vészhelyzeti zárolás aktiválva.")
            : t("System lockdown lifted.", "Uzamknutie systému zrušené.", "Rendszerzárolás feloldva.")
        );
        await loadAll();
        notifyHeaderBadge();
      }
    );

  const verifyAuditChain = () =>
    callWithSudo("audit", `${ENDPOINT}?action=verify_audit_chain`, {}, async (data) => {
      if (data.auditChain) {
        setStatus((prev) => (prev ? { ...prev, auditChain: data.auditChain } : prev));
      } else {
        await loadAll();
      }
      showToast(t("Audit chain verified.", "Auditný reťazec overený.", "Auditlánc ellenőrizve."));
      notifyHeaderBadge();
    });

  const scanFiles = () =>
    callWithSudo("scan", `${ENDPOINT}?action=scan_files`, {}, async (data) => {
      if (data.fileIntegrity) {
        setStatus((prev) => (prev ? { ...prev, fileIntegrity: data.fileIntegrity } : prev));
      } else {
        await loadAll();
      }
      showToast(t("File integrity scan finished.", "Kontrola integrity súborov dokončená.", "Fájlintegritási ellenőrzés kész."));
      notifyHeaderBadge();
    });

  const sealFiles = () =>
    callWithSudo("seal", `${ENDPOINT}?action=seal_files`, {}, async (data) => {
      if (data.fileIntegrity) {
        setStatus((prev) => (prev ? { ...prev, fileIntegrity: data.fileIntegrity } : prev));
      } else {
        await loadAll();
      }
      showToast(t("Integrity baseline re-sealed.", "Referenčný stav súborov obnovený.", "Az alapállapot újrahitelesítve."));
      notifyHeaderBadge();
    });

  const runCanary = () =>
    callWithSudo("canary", `${ENDPOINT}?action=run_canary`, {}, async (data) => {
      if (data.latestCanary !== undefined) {
        setStatus((prev) => (prev ? { ...prev, latestCanary: data.latestCanary } : prev));
      } else {
        await loadAll();
      }
      showToast(t("Backup self-test completed.", "Test obnovy zálohy dokončený.", "A mentés önellenőrzése kész."));
      notifyHeaderBadge();
    });

  const revokeOrgSession = (id: string | number) =>
    callWithSudo(`revoke-${id}`, `${SESSIONS_ENDPOINT}?action=revoke_any`, { id }, async () => {
      setSessions((prev) => prev.filter((s) => String(s.id) !== String(id)));
      showToast(t("Session revoked.", "Relácia bola zrušená.", "Munkamenet visszavonva."));
    });

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-gray-500">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span className="text-ui font-semibold">
          {t("Loading security center…", "Načítavam bezpečnostné centrum…", "Biztonsági központ betöltése…")}
        </span>
      </div>
    );
  }

  if (!status) {
    return (
      <SectionCard title={t("Security center", "Bezpečnostné centrum", "Biztonsági központ")}>
        <p className="text-ui text-gray-500">
          {t(
            "Unable to load security status. Please refresh.",
            "Nepodarilo sa načítať stav bezpečnosti. Obnovte stránku.",
            "Nem sikerült betölteni a biztonsági állapotot. Frissítse az oldalt."
          )}
        </p>
      </SectionCard>
    );
  }

  const policies: SecurityPolicies = status.policies ?? {
    requireAdminMfa: false,
    lockdownActive: false,
    lockdownReason: null,
    lockdownByEmail: null,
    lockdownAt: null,
    ssrfBlockPrivate: true,
    exportAlarmEnabled: false,
    exportAlarmThreshold: 1000,
    fileWatchdogEnabled: true,
  };
  const adminMfaCoverage = Array.isArray(status.adminMfaCoverage) ? status.adminMfaCoverage : [];
  const currentAdminHasMfa = Boolean(status.currentAdminHasMfa);
  const auditChain: AuditChainStatus = status.auditChain ?? {
    ok: true,
    checkedCount: 0,
    legacyUnchainedCount: 0,
    firstBrokenId: null,
    reason: null,
  };
  const fileIntegrity: FileIntegrityStatus = status.fileIntegrity ?? {
    ok: true,
    status: "ok",
    checkedCount: 0,
    modified: [],
    added: [],
    missing: [],
    uploadsSuspect: [],
    scannedAt: null,
  };
  const latestCanary = status.latestCanary ?? null;
  const recentExports = Array.isArray(status.recentExports) ? status.recentExports : [];
  const isLockedDown = policies.lockdownActive;
  const fileIssueCount =
    (fileIntegrity.modified?.length || 0) +
    (fileIntegrity.added?.length || 0) +
    (fileIntegrity.missing?.length || 0) +
    (fileIntegrity.uploadsSuspect?.length || 0);

  return (
    <div className="space-y-6" data-testid="security-settings-root">
      {/* Card 1: Emergency Incident Lockdown */}
      <SectionCard
        testId="security-lockdown-card"
        tone={isLockedDown ? "danger" : "default"}
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldAlert className={cn("h-5 w-5", isLockedDown ? "text-rose-600" : "text-gray-700")} />
            {t("Emergency Incident Lockdown", "Núdzové uzamknutie systému", "Vészhelyzeti rendszerzárolás")}
          </span>
        }
        description={t(
          "Immediately freeze sign-ins for non-administrators, public API writes, webhooks, and bulk exports during a suspected incident.",
          "Okamžite pozastaví prihlasovanie neadministrátorov, zápisy cez verejné API, webhooky a hromadné exporty pri podozrení na incident.",
          "Gyanús incidens esetén azonnal zárolja a nem adminisztrátori bejelentkezéseket, a nyilvános API-írásokat, a webhookokat és a tömeges exportokat."
        )}
      >
        <div
          data-testid="security-lockdown-banner"
          className={cn(
            "rounded-md border px-4 py-3 flex items-start gap-3",
            isLockedDown
              ? "border-rose-300 bg-rose-100/70 text-rose-900"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          )}
        >
          {isLockedDown ? (
            <Lock className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="text-ui font-bold">
              {isLockedDown
                ? t("LOCKDOWN ACTIVE", "UZAMKNUTIE AKTÍVNE", "ZÁROLÁS AKTÍV")
                : t("Normal operations", "Normálna prevádzka", "Normál működés")}
            </div>
            {isLockedDown && (
              <p className="text-caption font-medium">
                {policies.lockdownReason || t("No reason recorded.", "Bez uvedeného dôvodu.", "Nincs megadva ok.")}
                {policies.lockdownByEmail ? ` · ${policies.lockdownByEmail}` : ""}
                {policies.lockdownAt ? ` · ${formatTimestampLocalized(policies.lockdownAt, language)}` : ""}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="security-lockdown-reason" className="type-overline text-gray-600 block">
              {t("Incident reason", "Dôvod uzamknutia", "Zárolás oka")}
            </label>
            <input
              id="security-lockdown-reason"
              type="text"
              data-testid="security-lockdown-reason"
              value={lockdownReason}
              onChange={(e) => setLockdownReason(e.target.value)}
              placeholder={t(
                "e.g. Investigating suspicious API activity",
                "napr. Preverovanie podozrivej API aktivity",
                "pl. Gyanús API-tevékenység kivizsgálása"
              )}
              className="w-full px-3.5 py-2.5 rounded-md border border-gray-300 bg-white text-ui text-gray-900 font-medium focus:outline-none focus:border-entity-border focus:ring-1 focus:ring-entity-solid/25"
            />
          </div>
          <button
            type="button"
            disabled={busyAction === "lockdown"}
            data-testid="security-lockdown-toggle-btn"
            onClick={() => void toggleLockdown(!isLockedDown)}
            className={cn(
              "inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md text-ui font-bold text-white shadow-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0",
              isLockedDown ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
            )}
          >
            {busyAction === "lockdown" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isLockedDown ? (
              <Unlock className="h-4 w-4" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
            {isLockedDown
              ? t("Lift Lockdown", "Zrušiť uzamknutie", "Zárolás feloldása")
              : t("Activate Lockdown", "Aktivovať uzamknutie", "Zárolás aktiválása")}
          </button>
        </div>
      </SectionCard>

      {/* Card 2: Admin 2FA Policy & Active Sessions */}
      <SectionCard
        testId="security-mfa-sessions-card"
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-entity-text" />
            {t("Admin 2FA Policy & Active Sessions", "Politika 2FA administrátorov a aktívne relácie", "Admin 2FA házirend és aktív munkamenetek")}
          </span>
        }
        description={t(
          "Require multi-factor authentication for all administrator accounts and revoke active sessions across the organization.",
          "Vyžadujte dvojfaktorové overenie pre všetkých administrátorov a spravujte aktívne relácie v celej organizácii.",
          "Követelje meg a kétfaktoros hitelesítést minden adminisztrátornál, és kezelje a szervezet aktív munkameneteit."
        )}
      >
        <div className="space-y-4">
          <ToggleRow
            checked={policies.requireAdminMfa}
            disabled={busyAction === "policies" || (!currentAdminHasMfa && !policies.requireAdminMfa)}
            testId="security-require-mfa-toggle"
            label={t(
              "Require 2FA for all administrators",
              "Vyžadovať 2FA pre všetkých administrátorov",
              "2FA megkövetelése minden adminisztrátortól"
            )}
            description={
              !currentAdminHasMfa && !policies.requireAdminMfa
                ? t(
                    "Set up TOTP or a passkey on your own account first before enforcing 2FA for everyone.",
                    "Pred vynútením 2FA pre všetkých si najprv nastavte TOTP alebo prístupový kľúč na svojom účte.",
                    "Mielőtt mindenki számára kötelezővé teszi, először állítson be TOTP-t vagy hozzáférési kulcsot a saját fiókjában."
                  )
                : t(
                    "Unenrolled admins will be prompted to set up an authenticator app on their next sign-in.",
                    "Administrátori bez 2FA budú pri ďalšom prihlásení vyzvaní na nastavenie overovacej aplikácie.",
                    "A 2FA nélküli adminisztrátoroknak a következő belépéskor be kell állítaniuk egy hitelesítő alkalmazást."
                  )
            }
            onChange={(next) => void savePolicies({ requireAdminMfa: next })}
          />

          <SettingsGroup title={t("Administrator readiness", "Pripravenosť administrátorov", "Adminisztrátorok készültsége")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {adminMfaCoverage.map((adm) => (
                <div
                  key={adm.id}
                  className="rounded-md border border-gray-200 bg-gray-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-caption font-bold text-gray-800 truncate">{adm.name}</div>
                    <div className="text-micro text-gray-500 truncate">{adm.email}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {adm.hasTotp && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-micro font-bold">
                        TOTP
                      </span>
                    )}
                    {adm.hasPasskey && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-micro font-bold">
                        Passkey
                      </span>
                    )}
                    {!adm.ready && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-micro font-bold">
                        {t("Missing", "Chýba", "Hiányzik")}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </SettingsGroup>

          <SettingsGroup title={t("Organization active sessions", "Aktívne relácie v organizácii", "Szervezeti aktív munkamenetek")}>
            {sessions.length === 0 ? (
              <p className="text-ui text-gray-400 italic">
                {t("No active sessions reported.", "Žiadne aktívne relácie.", "Nincsenek aktív munkamenetek.")}
              </p>
            ) : (
              <div className="rounded-md border border-gray-200 divide-y divide-gray-100 overflow-hidden bg-white">
                {sessions.map((s) => (
                  <div key={s.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-caption font-bold text-gray-800 truncate">
                          {s.userName || s.userEmail || "—"}
                        </span>
                        {s.userRole && (
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-micro font-semibold">
                            {s.userRole}
                          </span>
                        )}
                        {s.isCurrent && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-micro font-bold">
                            {t("Current", "Aktuálna", "Jelenlegi")}
                          </span>
                        )}
                      </div>
                      <p className="text-micro text-gray-500 truncate mt-0.5">
                        {s.deviceLabel || "Browser"} · {s.ip || "—"} ·{" "}
                        {s.lastSeenAt ? formatTimestampLocalized(s.lastSeenAt, language) : "—"}
                      </p>
                    </div>
                    {!s.isCurrent && (
                      <button
                        type="button"
                        disabled={busyAction === `revoke-${s.id}`}
                        data-testid={`org-session-revoke-${s.id}`}
                        onClick={() => void revokeOrgSession(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-micro font-bold text-rose-700 cursor-pointer shrink-0"
                      >
                        {busyAction === `revoke-${s.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <LogOut className="h-3 w-3" />
                        )}
                        {t("Revoke", "Odhlásiť", "Visszavonás")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SettingsGroup>
        </div>
      </SectionCard>

      {/* Card 3: File-Tampering Watchdog, SSRF Guard & Exfiltration Alarm */}
      <SectionCard
        testId="security-defense-card"
        title={
          <span className="inline-flex items-center gap-2">
            <GlobeLock className="h-5 w-5 text-gray-700" />
            {t("File Integrity, SSRF Guard & Export Alarm", "Integrita súborov, ochrana SSRF a alarm exportov", "Fájlintegritás, SSRF-védelem és exportriasztás")}
          </span>
        }
        description={t(
          "Detect unexpected PHP/code changes, block outbound requests to private network addresses, and monitor unusually large exports.",
          "Odhaľte neočakávané zmeny v kóde, blokujte požiadavky na súkromné siete a sledujte neobvykle veľké exporty.",
          "Észlelje a váratlan kódmódosításokat, tiltsa le a belső hálózati kéréseket, és figyelje a szokatlanul nagy exportokat."
        )}
      >
        <div className="space-y-5">
          <div className="space-y-3">
            <ToggleRow
              checked={policies.fileWatchdogEnabled}
              disabled={busyAction === "policies"}
              testId="security-watchdog-toggle"
              label={t("File-tampering watchdog", "Strážca integrity súborov", "Fájlintegritás-figyelő")}
              description={t(
                "Compares application code hashes against the sealed baseline and checks uploads for executable scripts.",
                "Porovnáva hash súborov aplikácie so zapečateným stavom a kontroluje nahrané súbory na spustiteľné skripty.",
                "Összeveti az alkalmazásfájlok hash-ét az alapállapottal, és futtatható szkripteket keres a feltöltésekben."
              )}
              onChange={(next) => void savePolicies({ fileWatchdogEnabled: next })}
            />
            <div className="rounded-md border border-gray-200 bg-gray-50/50 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 text-caption font-bold">
                  {fileIntegrity.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  )}
                  <span className={fileIntegrity.ok ? "text-emerald-800" : "text-rose-800"} data-testid="security-file-status">
                    {fileIntegrity.ok
                      ? t(`Baseline intact (${fileIntegrity.checkedCount} files)`, `Stav v poriadku (${fileIntegrity.checkedCount} súborov)`, `Alapállapot rendben (${fileIntegrity.checkedCount} fájl)`)
                      : t(`${fileIssueCount} integrity issue(s) detected`, `Zistených problémov integrity: ${fileIssueCount}`, `${fileIssueCount} integritási probléma észlelve`)}
                  </span>
                </div>
                {fileIntegrity.scannedAt && (
                  <p className="text-micro text-gray-500">
                    {t("Last scan", "Posledná kontrola", "Utolsó ellenőrzés")}: {formatTimestampLocalized(fileIntegrity.scannedAt, language)}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === "scan"}
                  data-testid="security-scan-files-btn"
                  onClick={() => void scanFiles()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-800 cursor-pointer"
                >
                  {busyAction === "scan" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSearch className="h-3.5 w-3.5" />}
                  {t("Scan Files Now", "Skontrolovať súbory", "Fájlok ellenőrzése")}
                </button>
                <button
                  type="button"
                  disabled={busyAction === "seal"}
                  data-testid="security-seal-files-btn"
                  onClick={() => void sealFiles()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-caption font-bold text-amber-900 cursor-pointer"
                >
                  {busyAction === "seal" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                  {t("Re-seal Baseline", "Zapečatiť stav", "Alapállapot frissítése")}
                </button>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-4">
            <ToggleRow
              checked={policies.ssrfBlockPrivate}
              disabled={busyAction === "policies"}
              testId="security-ssrf-toggle"
              label={t("SSRF guard (block private IPs)", "SSRF ochrana (blokovať súkromné IP)", "SSRF-védelem (belső IP-k tiltása)")}
              description={t(
                "Prevents webhooks and outbound fetches from reaching localhost, RFC1918, and cloud metadata addresses.",
                "Zabraňuje webhookom a požiadavkám pristupovať na localhost, interné siete a cloudové metadáta.",
                "Megakadályozza, hogy a webhookok és kérések elérjék a localhost, belső és felhős metaadat-címeket."
              )}
              onChange={(next) => void savePolicies({ ssrfBlockPrivate: next })}
            />
          </div>

          <div className="border-t border-gray-100 pt-4 space-y-3">
            <ToggleRow
              checked={policies.exportAlarmEnabled}
              disabled={busyAction === "policies"}
              testId="security-export-alarm-toggle"
              label={t("Bulk export exfiltration alarm", "Alarm hromadného exportu dát", "Tömeges export riasztás")}
              description={t(
                "Flags accounts exporting more than the threshold of records within 15 minutes.",
                "Upozorní na účty, ktoré exportujú viac ako stanovený limit záznamov za 15 minút.",
                "Figyelmeztet, ha egy fiók 15 percen belül a küszöbértéknél több rekordot exportál."
              )}
              onChange={(next) => void savePolicies({ exportAlarmEnabled: next })}
            />
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="security-export-threshold" className="text-caption font-semibold text-gray-600">
                {t("Threshold (records / 15m)", "Limit (záznamov / 15m)", "Küszöb (rekord / 15p)")}
              </label>
              <input
                id="security-export-threshold"
                type="number"
                min={10}
                max={100000}
                value={thresholdDraft}
                onChange={(e) => setThresholdDraft(e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-md border border-gray-300 bg-white text-caption font-bold text-gray-900 tabular-nums"
              />
              <button
                type="button"
                disabled={busyAction === "policies"}
                onClick={() => void savePolicies({ exportAlarmThreshold: Math.max(10, Number(thresholdDraft) || 200) })}
                className="px-3 py-1.5 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-caption font-bold text-white cursor-pointer"
              >
                {t("Save threshold", "Uložiť limit", "Küszöb mentése")}
              </button>
            </div>
            {recentExports.length > 0 && (
              <div className="rounded-md border border-gray-200 divide-y divide-gray-100 bg-white overflow-hidden">
                {recentExports.slice(0, 5).map((ex) => (
                  <div key={ex.id} className="px-3 py-2 flex items-center justify-between gap-2 text-micro">
                    <span className="font-semibold text-gray-700 truncate">
                      {ex.userEmail} · {ex.surface}
                    </span>
                    <span className="text-gray-500 tabular-nums shrink-0">
                      {ex.itemCount} · {ex.createdAt ? formatTimestampLocalized(ex.createdAt, language) : "—"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      {/* Card 4: Tamper-Proof Audit Log & Weekly Backup Self-Test */}
      <SectionCard
        testId="security-integrity-card"
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            {t("Tamper-Proof Audit Log & Backup Self-Test", "Auditný reťazec a test obnovy záloh", "Hamisításbiztos auditnapló és mentésteszt")}
          </span>
        }
        description={t(
          "Verify the cryptographic HMAC chain of audit entries and test restoring the latest backup snapshot in an isolated canary database.",
          "Overte kryptografický HMAC reťazec auditných záznamov a otestujte obnovu poslednej zálohy v izolovanej testovacej databáze.",
          "Ellenőrizze az auditbejegyzések HMAC-láncát, és tesztelje a legutóbbi biztonsági mentés visszaállítását izolált adatbázisban."
        )}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-md border border-gray-200 bg-gray-50/50 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                {auditChain.ok ? (
                  <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-4.5 w-4.5 text-rose-600 shrink-0" />
                )}
                <h4 className="type-label font-bold text-gray-900">
                  {t("Audit Log HMAC Chain", "HMAC reťazec auditného logu", "Auditnapló HMAC-lánc")}
                </h4>
              </div>
              <p className="text-caption font-semibold text-gray-600" data-testid="security-audit-status">
                {auditChain.ok
                  ? t(
                      `Chain intact — ${auditChain.checkedCount} entries verified`,
                      `Reťazec v poriadku — overených záznamov: ${auditChain.checkedCount}`,
                      `A lánc ép — ${auditChain.checkedCount} bejegyzés ellenőrizve`
                    )
                  : auditChain.reason ||
                    t(
                      `Chain broken at #${auditChain.firstBrokenId}`,
                      `Reťazec porušený pri #${auditChain.firstBrokenId}`,
                      `A lánc sérült itt: #${auditChain.firstBrokenId}`
                    )}
              </p>
              {auditChain.legacyUnchainedCount > 0 && (
                <p className="text-micro text-gray-500">
                  {t(
                    `Legacy pre-chain entries: ${auditChain.legacyUnchainedCount}`,
                    `Staršie záznamy pred reťazením: ${auditChain.legacyUnchainedCount}`,
                    `Régebbi lánc előtti bejegyzések: ${auditChain.legacyUnchainedCount}`
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busyAction === "audit"}
              data-testid="security-verify-chain-btn"
              onClick={() => void verifyAuditChain()}
              className="w-fit inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-800 cursor-pointer"
            >
              {busyAction === "audit" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {t("Verify Chain Now", "Overiť reťazec", "Lánc ellenőrzése")}
            </button>
          </div>

          <div className="rounded-md border border-gray-200 bg-gray-50/50 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                {latestCanary?.ok ? (
                  <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
                ) : latestCanary ? (
                  <XCircle className="h-4.5 w-4.5 text-rose-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4.5 w-4.5 text-amber-500 shrink-0" />
                )}
                <h4 className="type-label font-bold text-gray-900">
                  {t("Backup Restore Self-Test", "Test obnovy zálohy (Canary)", "Mentés-visszaállítási önellenőrzés")}
                </h4>
              </div>
              <p className="text-caption font-semibold text-gray-600" data-testid="security-canary-status">
                {latestCanary
                  ? latestCanary.ok
                    ? t(
                        `Passed — ${latestCanary.tableCount} tables, ${latestCanary.rowCount} rows (${latestCanary.durationMs} ms)`,
                        `Úspešný — ${latestCanary.tableCount} tabuliek, ${latestCanary.rowCount} riadkov (${latestCanary.durationMs} ms)`,
                        `Sikeres — ${latestCanary.tableCount} tábla, ${latestCanary.rowCount} sor (${latestCanary.durationMs} ms)`
                      )
                    : latestCanary.detail || t("Canary test failed", "Test obnovy zlyhal", "A teszt sikertelen")
                  : t("No self-test run yet.", "Test ešte nebol spustený.", "Még nem futott önellenőrzés.")}
              </p>
              {latestCanary?.checkedAt && (
                <p className="text-micro text-gray-500">
                  {t("Last run", "Posledný test", "Utolsó futás")}: {formatTimestampLocalized(latestCanary.checkedAt, language)}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busyAction === "canary"}
              data-testid="security-run-canary-btn"
              onClick={() => void runCanary()}
              className="w-fit inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-800 cursor-pointer"
            >
              {busyAction === "canary" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {t("Run Self-Test Now", "Spustiť test obnovy", "Teszt futtatása")}
            </button>
          </div>
        </div>
      </SectionCard>

      <SudoModal
        open={sudoOpen}
        language={language}
        onClose={() => {
          setSudoOpen(false);
          pendingRetryRef.current = null;
        }}
        onVerified={handleSudoVerified}
      />
    </div>
  );
};
