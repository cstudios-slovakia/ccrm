import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, KeyRound, Loader2, ShieldCheck, X } from "lucide-react";
import type { Language } from "../../utils/translations";
import { PasswordInput } from "../PasswordInput";
import { cn } from "../../utils/cn";

export interface SudoModalProps {
  open: boolean;
  language: Language;
  title?: string;
  description?: string;
  onClose: () => void;
  onVerified: (sudoUntil: string | null) => void;
}

type SudoMode = "password" | "code";

export const SudoModal: React.FC<SudoModalProps> = ({
  open,
  language,
  title,
  description,
  onClose,
  onVerified,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    language === "sk" ? sk : language === "hu" ? hu : en;

  const [mode, setMode] = useState<SudoMode>("password");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword("");
    setCode("");
    setMode("password");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, submitting]);

  useEffect(() => {
    if (open && mode === "code") {
      codeInputRef.current?.focus();
    }
  }, [open, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const payload = mode === "code" ? { code: code.trim() } : { password };
    if (mode === "code" && !code.trim()) return;
    if (mode === "password" && !password) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/sudo.php?action=verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setPassword("");
        setCode("");
        onVerified(
          typeof data.sudoUntil === "string"
            ? data.sudoUntil
            : typeof data.sudoUntil === "number"
              ? new Date(data.sudoUntil * 1000).toISOString()
              : null
        );
        return;
      }
      setError(
        data?.message ||
          t(
            "Verification failed. Check your credentials and try again.",
            "Overenie zlyhalo. Skontrolujte údaje a skúste to znova.",
            "A hitelesítés sikertelen. Ellenőrizze az adatokat, és próbálja újra."
          )
      );
    } catch {
      setError(
        t(
          "Could not reach the server. Please try again.",
          "Server neodpovedá. Skúste to znova.",
          "A szerver nem érhető el. Próbálja újra."
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100020] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      data-testid="sudo-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sudo-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white shadow-2xl overflow-hidden animate-fade-in">
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 border border-amber-200 text-amber-700">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 id="sudo-modal-title" className="type-panel-title font-heading text-gray-900">
                {title ||
                  t(
                    "Confirm your identity",
                    "Potvrďte svoju identitu",
                    "Erősítse meg személyazonosságát"
                  )}
              </h3>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
            aria-label={t("Close", "Zatvoriť", "Bezárás")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-ui text-gray-600 leading-relaxed">
            {description ||
              t(
                "This sensitive security action requires recent verification. Enter your password or a 2FA code to continue.",
                "Táto citlivá bezpečnostná akcia vyžaduje nedávne overenie. Pre pokračovanie zadajte heslo alebo 2FA kód.",
                "Ez az érzékeny biztonsági művelet friss hitelesítést igényel. A folytatáshoz adja meg jelszavát vagy egy 2FA kódot."
              )}
          </p>

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 border border-gray-200">
            <button
              type="button"
              data-testid="sudo-mode-password"
              onClick={() => {
                setMode("password");
                setError(null);
              }}
              className={cn(
                "py-2 rounded-md text-caption font-bold transition-all cursor-pointer",
                mode === "password"
                  ? "bg-white text-gray-900 shadow-2xs border border-gray-200"
                  : "text-gray-500 hover:text-gray-800 border border-transparent"
              )}
            >
              {t("Password", "Heslo", "Jelszó")}
            </button>
            <button
              type="button"
              data-testid="sudo-mode-code"
              onClick={() => {
                setMode("code");
                setError(null);
              }}
              className={cn(
                "py-2 rounded-md text-caption font-bold transition-all cursor-pointer",
                mode === "code"
                  ? "bg-white text-gray-900 shadow-2xs border border-gray-200"
                  : "text-gray-500 hover:text-gray-800 border border-transparent"
              )}
            >
              {t("2FA / Recovery code", "2FA / Obnovovací kód", "2FA / Helyreállító kód")}
            </button>
          </div>

          {mode === "password" ? (
            <div className="space-y-1.5">
              <label htmlFor="sudo-password-input" className="type-overline text-gray-600 block">
                {t("Account password", "Heslo k účtu", "Fiók jelszava")}
              </label>
              <PasswordInput
                id="sudo-password-input"
                autoFocus
                autoComplete="current-password"
                data-testid="sudo-password-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-4 pr-10 py-2.5 rounded-md bg-white border border-gray-300 text-ui text-gray-900 font-semibold focus:outline-none focus:border-entity-border focus:ring-2 focus:ring-entity-solid/20"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor="sudo-code-input" className="type-overline text-gray-600 block">
                {t(
                  "6-digit code or XXXX-XXXX",
                  "6-miestny kód alebo XXXX-XXXX",
                  "6 jegyű kód vagy XXXX-XXXX"
                )}
              </label>
              <div className="relative">
                <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <input
                  ref={codeInputRef}
                  id="sudo-code-input"
                  type="text"
                  autoComplete="one-time-code"
                  data-testid="sudo-code-input"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  className="w-full pl-10 pr-4 py-2.5 rounded-md bg-white border border-gray-300 text-ui font-mono text-gray-900 font-bold tracking-wider focus:outline-none focus:border-entity-border focus:ring-2 focus:ring-entity-solid/20"
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              data-testid="sudo-error"
              className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-ui font-semibold text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-ui font-semibold text-gray-700 transition-colors cursor-pointer"
            >
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button
              type="submit"
              disabled={submitting || (mode === "code" ? !code.trim() : !password)}
              data-testid="sudo-submit-btn"
              className="px-4 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover disabled:opacity-50 disabled:cursor-not-allowed text-ui font-bold text-white transition-colors flex items-center gap-2 cursor-pointer"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              <span>{t("Verify & Continue", "Overiť a pokračovať", "Ellenőrzés és folytatás")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
