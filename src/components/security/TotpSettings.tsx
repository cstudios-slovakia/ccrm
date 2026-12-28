import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { generateQrMatrix } from "../../utils/trmnlQr";
import { PasswordInput } from "../PasswordInput";

export interface TotpSettingsProps {
  systemLanguage: Language;
  /** Automatically launch QR setup if 2FA is not yet enabled (used in login enrollment gate). */
  autoStart?: boolean;
  /** Invoked after successful enrollment & recovery acknowledgement. */
  onEnrolled?: () => void;
}

const ENDPOINT = "/api/totp.php";

const LocalQrSvg: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  if (!matrix) return null;
  const n = matrix.length;
  const qz = 3;
  const total = n + qz * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`M${c + qz},${r + qz}h1v1h-1z`);
      }
    }
  }
  return (
    <div className="inline-flex rounded-lg border border-gray-200 bg-white p-2 shadow-2xs">
      <svg
        viewBox={`0 0 ${total} ${total}`}
        className="size-40 shrink-0"
        shapeRendering="crispEdges"
        role="img"
        aria-label={label}
        data-testid="totp-qr-svg"
      >
        <rect width={total} height={total} fill="#ffffff" />
        <path d={rects.join("")} fill="#000000" />
      </svg>
    </div>
  );
};

export const TotpSettings: React.FC<TotpSettingsProps> = ({
  systemLanguage,
  autoStart = false,
  onEnrolled,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [recoveryRemaining, setRecoveryRemaining] = useState(0);

  // Setup wizard state
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [setupOtpauthUrl, setSetupOtpauthUrl] = useState<string | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [codesCopied, setCodesCopied] = useState(false);

  // Manage flows
  const [showRegen, setShowRegen] = useState(false);
  const [regenCode, setRegenCode] = useState("");
  const [showDisable, setShowDisable] = useState(false);
  const [disableInput, setDisableInput] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toast = (msg: string) => {
    (window as unknown as { showToast?: (m: string) => void }).showToast?.(msg);
  };

  const beginSetup = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setRecoveryCodes(null);
    try {
      const res = await fetch(`${ENDPOINT}?action=begin_setup`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => null);
      const otpauth = data?.otpauthUri || data?.otpauthUrl;
      if (res.ok && data?.success && data.secret && otpauth) {
        setSetupSecret(String(data.secret));
        setSetupOtpauthUrl(String(otpauth));
        setConfirmCode("");
      } else {
        setError(
          data?.message ||
            t(
              "Could not start 2FA setup.",
              "Nepodarilo sa spustiť nastavenie 2FA.",
              "Nem sikerült elindítani a 2FA beállítását."
            )
        );
      }
    } catch {
      setError(t("Network error.", "Chyba siete.", "Hálózati hiba."));
    } finally {
      setBusy(false);
    }
  }, [systemLanguage]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=status`, { credentials: "same-origin" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const isOn = Boolean(data.enabled);
        setEnabled(isOn);
        setRecoveryRemaining(Number(data.recoveryRemaining) || 0);
        if (autoStart && !isOn) {
          void beginSetup();
        }
      }
    } catch {
      /* ignore transient fetch error */
    } finally {
      setLoading(false);
    }
  }, [autoStart, beginSetup]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const confirmSetup = async () => {
    const clean = confirmCode.replace(/\s+/g, "");
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${ENDPOINT}?action=confirm_setup`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const codes = Array.isArray(data.recoveryCodes) ? data.recoveryCodes.map(String) : [];
        setEnabled(true);
        setRecoveryRemaining(codes.length);
        setRecoveryCodes(codes);
        setSetupSecret(null);
        setSetupOtpauthUrl(null);
        setConfirmCode("");
        const msg = t(
          "Two-factor authentication enabled.",
          "Dvojfaktorové overenie bolo zapnuté.",
          "A kétfaktoros hitelesítés engedélyezve."
        );
        setNotice(msg);
        toast(msg);
      } else {
        setError(
          data?.message ||
            t(
              "Invalid verification code. Please try again.",
              "Neplatný overovací kód. Skúste to znova.",
              "Érvénytelen ellenőrző kód. Próbálja újra."
            )
        );
      }
    } catch {
      setError(t("Network error.", "Chyba siete.", "Hálózati hiba."));
    } finally {
      setBusy(false);
    }
  };

  const verifySudo = async (payload: { code?: string; password?: string }): Promise<string | null> => {
    const res = await fetch("/api/sudo.php?action=verify", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) return null;
    return data?.message || t("Verification failed.", "Overenie zlyhalo.", "A hitelesítés sikertelen.");
  };

  const regenerateCodes = async () => {
    const clean = regenCode.replace(/\s+/g, "");
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      let res = await fetch(`${ENDPOINT}?action=regenerate_recovery`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean }),
      });
      let data = await res.json().catch(() => null);
      if (res.status === 403 && data?.code === "SUDO_REQUIRED") {
        const sudoErr = await verifySudo({ code: clean });
        if (sudoErr) {
          setError(sudoErr);
          return;
        }
        res = await fetch(`${ENDPOINT}?action=regenerate_recovery`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: clean }),
        });
        data = await res.json().catch(() => null);
      }
      if (res.ok && data?.success) {
        const codes = Array.isArray(data.recoveryCodes) ? data.recoveryCodes.map(String) : [];
        setRecoveryCodes(codes);
        setRecoveryRemaining(codes.length);
        setShowRegen(false);
        setRegenCode("");
        setNotice(
          t(
            "Recovery codes regenerated. Save the new set now.",
            "Obnovovacie kódy boli obnovené. Uložte si novú sadu.",
            "A helyreállító kódok újragenerálva. Mentse el az új készletet."
          )
        );
      } else {
        setError(
          data?.message ||
            t("Invalid code.", "Neplatný kód.", "Érvénytelen kód.")
        );
      }
    } catch {
      setError(t("Network error.", "Chyba siete.", "Hálózati hiba."));
    } finally {
      setBusy(false);
    }
  };

  const disableTotp = async () => {
    const raw = disableInput.trim();
    if (!raw || busy) return;
    setBusy(true);
    setError(null);
    try {
      let res = await fetch(`${ENDPOINT}?action=disable`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeOrPassword: raw }),
      });
      let data = await res.json().catch(() => null);
      if (res.status === 403 && data?.code === "SUDO_REQUIRED") {
        const looksLikeCode = /^\d{6}$/.test(raw.replace(/\s+/g, ""));
        const sudoErr = await verifySudo(looksLikeCode ? { code: raw.replace(/\s+/g, "") } : { password: raw });
        if (sudoErr) {
          setError(sudoErr);
          return;
        }
        res = await fetch(`${ENDPOINT}?action=disable`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ codeOrPassword: raw }),
        });
        data = await res.json().catch(() => null);
      }
      if (res.ok && data?.success) {
        setEnabled(false);
        setRecoveryRemaining(0);
        setRecoveryCodes(null);
        setShowDisable(false);
        setDisableInput("");
        const msg = t(
          "Two-factor authentication disabled.",
          "Dvojfaktorové overenie bolo vypnuté.",
          "A kétfaktoros hitelesítés kikapcsolva."
        );
        setNotice(msg);
        toast(msg);
      } else {
        setError(
          data?.message ||
            t(
              "Could not disable 2FA. Check your code or password.",
              "Nepodarilo sa vypnúť 2FA. Skontrolujte kód alebo heslo.",
              "Nem sikerült kikapcsolni a 2FA-t. Ellenőrizze a kódot vagy jelszót."
            )
        );
      }
    } catch {
      setError(t("Network error.", "Chyba siete.", "Hálózati hiba."));
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, onDone: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
      setTimeout(() => onDone(false), 2000);
    } catch {
      /* clipboard may be blocked in headless contexts */
    }
  };

  const downloadRecoveryCodes = (codes: string[]) => {
    const content = [
      "CCRM 2FA Recovery Codes",
      "Keep these codes in a safe place. Each code can be used once.",
      "",
      ...codes,
      "",
    ].join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ccrm-2fa-recovery-codes.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border-t border-gray-200/80 pt-4 space-y-3" data-testid="totp-settings">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <label className="type-overline text-gray-600 block">
            {t(
              "Authenticator app (2FA / TOTP)",
              "Overovacia aplikácia (2FA / TOTP)",
              "Hitelesítő alkalmazás (2FA / TOTP)"
            )}
          </label>
          <p className="text-ui text-gray-500 font-medium mt-0.5">
            {t(
              "Require a 6-digit code from an authenticator app alongside your password when signing in.",
              "Pri prihlásení vyžadovať 6-miestny kód z overovacej aplikácie spolu s heslom.",
              "Bejelentkezéskor a jelszó mellett kérjen 6 jegyű kódot a hitelesítő alkalmazásból."
            )}
          </p>
        </div>
        {!loading && (
          <span
            data-testid="totp-status-badge"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-micro font-bold border shrink-0 ${
              enabled
                ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                : "bg-gray-100 border-gray-200 text-gray-600"
            }`}
          >
            {enabled ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
            {enabled
              ? t("Enabled", "Zapnuté", "Bekapcsolva")
              : t("Not configured", "Nenastavené", "Nincs beállítva")}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-ui font-semibold text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && !recoveryCodes && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-ui font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-2 text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
        </div>
      ) : recoveryCodes ? (
        <div className="rounded-md border border-amber-200 bg-amber-50/70 p-4 space-y-3" data-testid="totp-recovery-codes">
          <div className="space-y-1">
            <h4 className="type-label font-bold text-amber-900">
              {t(
                "Save your recovery codes",
                "Uložte si svoje obnovovacie kódy",
                "Mentse el a helyreállító kódjait"
              )}
            </h4>
            <p className="text-ui text-amber-800 font-medium">
              {t(
                "Each code works once if you lose access to your authenticator app. Store them safely — they will not be shown again.",
                "Každý kód funguje raz, ak stratíte prístup k aplikácii. Uložte si ich bezpečne — znova sa nezobrazia.",
                "Minden kód egyszer használható, ha elveszíti a hozzáférést az alkalmazáshoz. Tárolja őket biztonságban — később nem jelennek meg újra."
              )}
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {recoveryCodes.map((c) => (
              <code
                key={c}
                className="rounded-md border border-amber-200 bg-white px-2.5 py-1.5 text-center font-mono text-caption font-bold text-gray-900 select-all"
              >
                {c}
              </code>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void copyText(recoveryCodes.join("\n"), setCodesCopied)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-800 cursor-pointer"
            >
              {codesCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {codesCopied ? t("Copied", "Skopírované", "Másolva") : t("Copy all", "Kopírovať všetko", "Összes másolása")}
            </button>
            <button
              type="button"
              onClick={() => downloadRecoveryCodes(recoveryCodes)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-800 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {t("Download .txt", "Stiahnuť .txt", "Letöltés .txt")}
            </button>
            <button
              type="button"
              data-testid="totp-recovery-done-btn"
              onClick={() => {
                setRecoveryCodes(null);
                onEnrolled?.();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-caption font-bold text-white cursor-pointer ml-auto"
            >
              {onEnrolled
                ? t("I saved them — Continue", "Mám ich uložené — Pokračovať", "Elmentettem — Folytatás")
                : t("Done", "Hotovo", "Kész")}
            </button>
          </div>
        </div>
      ) : setupOtpauthUrl && setupSecret ? (
        <div className="rounded-md border border-gray-200 bg-gray-50/60 p-4 space-y-4" data-testid="totp-setup-panel">
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            <LocalQrSvg
              value={setupOtpauthUrl}
              label={t("2FA QR Code", "2FA QR kód", "2FA QR-kód")}
            />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <p className="type-label font-bold text-gray-800 flex items-center gap-1.5">
                  <Smartphone className="h-4 w-4 text-entity-text" />
                  {t(
                    "Scan with your authenticator app",
                    "Naskenujte v overovacej aplikácii",
                    "Olvassa be a hitelesítő alkalmazással"
                  )}
                </p>
                <p className="text-ui text-gray-500">
                  {t(
                    "Use Google Authenticator, 1Password, Bitwarden, or Apple Passwords.",
                    "Použite Google Authenticator, 1Password, Bitwarden alebo Apple Passwords.",
                    "Használja a Google Authenticator, 1Password, Bitwarden vagy Apple Passwords alkalmazást."
                  )}
                </p>
              </div>
              <div className="space-y-1">
                <span className="type-overline text-gray-500 block">
                  {t("Manual key (Base32)", "Manuálny kľúč (Base32)", "Kézi kulcs (Base32)")}
                </span>
                <div className="flex items-center gap-2">
                  <code
                    data-testid="totp-secret-key"
                    className="flex-1 min-w-0 truncate rounded-md border border-gray-200 bg-white px-3 py-1.5 font-mono text-caption font-bold text-gray-900 select-all"
                  >
                    {setupSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText(setupSecret, setSecretCopied)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-700 cursor-pointer shrink-0"
                  >
                    {secretCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {secretCopied ? t("Copied", "OK", "OK") : t("Copy", "Kopírovať", "Másolás")}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-gray-200 pt-3">
            <label htmlFor="totp-confirm-input" className="type-overline text-gray-600 block">
              {t(
                "Enter the 6-digit code to verify",
                "Zadajte 6-miestny kód na overenie",
                "Adja meg a 6 jegyű kódot az ellenőrzéshez"
              )}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="totp-confirm-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                data-testid="totp-confirm-input"
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void confirmSetup();
                  }
                }}
                placeholder="123456"
                className="w-40 px-3.5 py-2 rounded-md border border-gray-300 bg-white font-mono text-ui font-bold tracking-widest text-gray-900 focus:outline-none focus:border-entity-border focus:ring-1 focus:ring-entity-solid/25"
              />
              <button
                type="button"
                disabled={busy || !confirmCode.trim()}
                data-testid="totp-confirm-btn"
                onClick={() => void confirmSetup()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover disabled:opacity-50 text-ui font-bold text-white cursor-pointer"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {t("Verify & Enable", "Overiť a zapnúť", "Ellenőrzés és aktiválás")}
              </button>
              {!autoStart && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSetupSecret(null);
                    setSetupOtpauthUrl(null);
                    setConfirmCode("");
                  }}
                  className="px-3.5 py-2 rounded-md bg-gray-100 hover:bg-gray-200 text-ui font-semibold text-gray-700 cursor-pointer"
                >
                  {t("Cancel", "Zrušiť", "Mégse")}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : enabled ? (
        <div className="space-y-3">
          <div className="rounded-md border border-gray-200 bg-gray-50/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <KeyRound className="h-4 w-4 text-emerald-600 shrink-0" />
              <span className="text-ui font-semibold text-gray-700">
                {t(
                  `Recovery codes remaining: ${recoveryRemaining}`,
                  `Zostávajúce obnovovacie kódy: ${recoveryRemaining}`,
                  `Hátralévő helyreállító kódok: ${recoveryRemaining}`
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowRegen((v) => !v);
                  setShowDisable(false);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-caption font-bold text-gray-700 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t("Regenerate codes", "Obnoviť kódy", "Kódok újragenerálása")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDisable((v) => !v);
                  setShowRegen(false);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-caption font-bold text-rose-700 cursor-pointer"
              >
                <ShieldOff className="h-3.5 w-3.5" />
                {t("Disable 2FA", "Vypnúť 2FA", "2FA kikapcsolása")}
              </button>
            </div>
          </div>

          {showRegen && (
            <div className="rounded-md border border-gray-200 bg-gray-50/60 p-3.5 flex flex-wrap items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={regenCode}
                onChange={(e) => setRegenCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void regenerateCodes();
                  }
                }}
                placeholder={t("Current 6-digit code", "Aktuálny 6-miestny kód", "Aktuális 6 jegyű kód")}
                className="w-48 px-3 py-2 rounded-md border border-gray-300 bg-white font-mono text-ui font-bold text-gray-900"
              />
              <button
                type="button"
                disabled={busy || !regenCode.trim()}
                onClick={() => void regenerateCodes()}
                className="px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover disabled:opacity-50 text-caption font-bold text-white cursor-pointer"
              >
                {t("Generate new codes", "Vygenerovať nové kódy", "Új kódok generálása")}
              </button>
            </div>
          )}

          {showDisable && (
            <div className="rounded-md border border-rose-200 bg-rose-50/50 p-3.5 flex flex-wrap items-center gap-2">
              <div className="w-56">
                <PasswordInput
                  value={disableInput}
                  onChange={(e) => setDisableInput(e.target.value)}
                  placeholder={t("2FA code or password", "2FA kód alebo heslo", "2FA kód vagy jelszó")}
                  className="w-full pl-3 pr-9 py-2 rounded-md border border-rose-200 bg-white text-ui font-semibold text-gray-900"
                />
              </div>
              <button
                type="button"
                disabled={busy || !disableInput.trim()}
                onClick={() => void disableTotp()}
                className="px-3.5 py-2 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-caption font-bold text-white cursor-pointer"
              >
                {t("Confirm disable", "Potvrdiť vypnutie", "Kikapcsolás megerősítése")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          data-testid="totp-begin-btn"
          onClick={() => void beginSetup()}
          className="px-4 py-2 bg-entity-soft hover:bg-entity-soft text-entity-text rounded-md text-ui font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />}
          <span>{t("Set up 2FA", "Nastaviť 2FA", "2FA beállítása")}</span>
        </button>
      )}
    </div>
  );
};
