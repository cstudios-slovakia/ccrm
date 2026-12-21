import React from "react";
import { CheckCircle2, KeyRound, Loader2, RefreshCw, RotateCcw, Sparkles, Terminal } from "lucide-react";

interface AgentSubscriptionStatusBarProps {
  title: string;
  description: string;
  isConnected: boolean;
  account?: string;
  notice?: { kind: "ok" | "info"; text: string } | null;
  busy: string | null;
  canInstallCli: boolean;
  installLabel: string;
  signInLabel: string;
  accentBtnClass: string;
  onInstallCli: () => void;
  onStartOAuth: () => void;
  onReset: () => void;
}

export const AgentSubscriptionStatusBar: React.FC<AgentSubscriptionStatusBarProps> = ({
  title,
  description,
  isConnected,
  account,
  notice,
  busy,
  canInstallCli,
  installLabel,
  signInLabel,
  accentBtnClass,
  onInstallCli,
  onStartOAuth,
  onReset,
}) => {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="type-label text-gray-900 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4" /> {title}
          </div>
          <p className="text-micro text-gray-600 mt-0.5">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canInstallCli && (
            <button
              type="button"
              onClick={onInstallCli}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-white text-micro font-semibold disabled:opacity-40"
            >
              {busy === "cli" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Terminal className="w-3.5 h-3.5" />
              )}
              {installLabel}
            </button>
          )}
          {!isConnected && (
            <button
              type="button"
              data-testid="agent-start-oauth-btn"
              onClick={onStartOAuth}
              disabled={busy !== null}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-caption font-semibold shadow-xs disabled:opacity-40 ${accentBtnClass}`}
            >
              {busy === "login" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <KeyRound className="w-3.5 h-3.5" />
              )}
              {signInLabel}
            </button>
          )}
        </div>
      </div>

      {isConnected && (
        <div
          data-testid="agent-subscription-status-banner"
          className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800"
        >
          <div className="flex items-start gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-caption font-semibold truncate">
                {account ? `Signed in as ${account}` : "Subscription authenticated and verified with runtime"}
              </div>
              <div className="text-micro text-emerald-700">
                {notice?.kind === "ok"
                  ? notice.text
                  : "Active subscription session stored in worker runtime."}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="agent-start-oauth-btn"
              onClick={onStartOAuth}
              disabled={busy !== null}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-micro font-semibold disabled:opacity-40"
            >
              {busy === "login" ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              Re-authenticate
            </button>
            <button
              type="button"
              data-testid="agent-reset-auth-btn"
              onClick={onReset}
              disabled={busy !== null}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-micro font-semibold disabled:opacity-40"
            >
              {busy === "logout" ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RotateCcw className="w-3 h-3" />
              )}
              Reset
            </button>
          </div>
        </div>
      )}

      {!isConnected && notice && (
        <div className="px-3.5 py-2 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-caption font-medium">
          {notice.text}
        </div>
      )}
    </div>
  );
};
