import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderLock,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { cn } from "../../utils/cn";
import { backdropDismiss } from "../../hooks/useOutsideDismiss";

export type BackupDriver =
  | "webdav"
  | "sftp"
  | "s3"
  | "pull_token"
  | "gdrive"
  | "onedrive"
  | "dropbox"
  | "local";

export type BackupFormat = "sqlite" | "sql";
export type BackupEncryptionMode = "public_key" | "passphrase" | "none";
export type BackupRetentionMode = "append_only" | "gfs" | "days";

export interface BackupCapabilities {
  pdoSqlite: boolean;
  zlib: boolean;
  openssl: boolean;
  sodium: boolean;
  sftp: boolean;
  ftps: boolean;
  m365AppConfigured: boolean;
  oauthRedirectUri: string;
}

export interface BackupDestinationDto {
  id: string;
  name: string;
  driver: BackupDriver;
  format: BackupFormat;
  includeUploads: boolean;
  isEnabled: boolean;
  intervalMinutes: number;
  preferredTime: string | null;
  preferredWeekday: number | null;
  skipUnchanged: boolean;
  encryptionMode: BackupEncryptionMode;
  redactSecrets: boolean;
  retentionMode: BackupRetentionMode;
  keepRemoteDays: number | null;
  config: Record<string, any>;
  syncedFilesCount: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  healthStatus: "ok" | "stale" | "error" | "idle";
}

type T = (en: string, sk: string, hu: string) => string;

const ENDPOINT = "/api/backups.php";

const DRIVER_META: Array<{
  id: BackupDriver;
  label: string;
  subtitle: (t: T) => string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: "webdav", label: "WebDAV", subtitle: (t) => t("Synology / Nextcloud", "Synology / Nextcloud", "Synology / Nextcloud"), icon: Cloud },
  { id: "sftp", label: "SFTP / FTPS", subtitle: (t) => t("NAS or VPS over SSH/TLS", "NAS alebo VPS cez SSH/TLS", "NAS vagy VPS SSH/TLS felett"), icon: Server },
  { id: "s3", label: "S3 Object", subtitle: (t) => t("C2 / MinIO / R2 / B2 / AWS", "C2 / MinIO / R2 / B2 / AWS", "C2 / MinIO / R2 / B2 / AWS"), icon: HardDrive },
  { id: "pull_token", label: "Pull Token", subtitle: (t) => t("Air-gapped NAS pull", "Externé stiahnutie z NAS", "Lezárt NAS letöltés"), icon: ShieldCheck },
  { id: "gdrive", label: "Google Drive", subtitle: (t) => t("Service account or OAuth", "Servisný účet alebo OAuth", "Szervizfiók vagy OAuth"), icon: Cloud },
  { id: "onedrive", label: "OneDrive", subtitle: (t) => t("Microsoft 365 cloud", "Microsoft 365 cloud", "Microsoft 365 felhő"), icon: Cloud },
  { id: "dropbox", label: "Dropbox", subtitle: (t) => t("OAuth app folder", "OAuth priečinok", "OAuth mappa"), icon: Cloud },
  { id: "local", label: "Local Folder", subtitle: (t) => t("Outside docroot", "Mimo webrootu", "Docrooton kívül"), icon: FolderLock },
];

const FREQUENCY_OPTIONS: Array<{ minutes: number; label: (t: T) => string }> = [
  { minutes: 15, label: () => "15m" },
  { minutes: 60, label: () => "1h" },
  { minutes: 360, label: () => "6h" },
  { minutes: 720, label: () => "12h" },
  { minutes: 1440, label: (t) => t("Daily", "Denne", "Naponta") },
  { minutes: 10080, label: (t) => t("Weekly", "Týždenne", "Hetente") },
];

const WEEKDAYS = (t: T) => [
  { value: 1, label: t("Monday", "Pondelok", "Hétfő") },
  { value: 2, label: t("Tuesday", "Utorok", "Kedd") },
  { value: 3, label: t("Wednesday", "Streda", "Szerda") },
  { value: 4, label: t("Thursday", "Štvrtok", "Csütörtök") },
  { value: 5, label: t("Friday", "Piatok", "Péntek") },
  { value: 6, label: t("Saturday", "Sobota", "Szombat") },
  { value: 0, label: t("Sunday", "Nedeľa", "Vasárnap") },
];

export const buildSynologyPullScript = (token?: string | null): string => {
  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-crm.example";
  const bearer = token && token.trim() ? token.trim() : "<YOUR_PULL_TOKEN>";
  return [
    "#!/bin/sh",
    'DEST_DIR="/volume1/backups/koperniq"',
    'mkdir -p "$DEST_DIR"',
    'STAMP="$(date -u +%Y%m%dT%H%M%SZ)"',
    "curl -fsSL \\",
    `  -H "Authorization: Bearer ${bearer}" \\`,
    `  "${origin}/api/backup_pull.php" \\`,
    '  -o "$DEST_DIR/koperniq-${STAMP}.sqlite.gz"',
  ].join("\n");
};

const arrayBufferToBase64 = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

async function generateBrowserP256Keypair(): Promise<{
  publicKeySpkiB64: string;
  privateKeyPem: string;
  fingerprint: string;
}> {
  if (!window.crypto?.subtle) {
    throw new Error("WebCrypto is unavailable (requires HTTPS or localhost).");
  }
  const pair = await window.crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const spkiBuf = await window.crypto.subtle.exportKey("spki", pair.publicKey);
  const pkcs8Buf = await window.crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const spkiB64 = arrayBufferToBase64(spkiBuf);
  const pkcs8B64 = arrayBufferToBase64(pkcs8Buf);
  const wrapped = pkcs8B64.match(/.{1,64}/g)?.join("\n") ?? pkcs8B64;
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${wrapped}\n-----END PRIVATE KEY-----\n`;
  const digest = await window.crypto.subtle.digest("SHA-256", spkiBuf);
  const fingerprint = Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(":");
  return { publicKeySpkiB64: spkiB64, privateKeyPem, fingerprint };
}

const triggerTextDownload = (filename: string, content: string, mime = "application/x-pem-file") => {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const hasStoredSecret = (cfg: Record<string, any>, key: string): boolean => {
  const cap = key.charAt(0).toUpperCase() + key.slice(1);
  if (cfg[`has${cap}`] === true || cfg[`${key}Set`] === true) return true;
  const val = cfg[key];
  return typeof val === "string" && (val === "********" || val.includes("••") || val === "__STORED__");
};

const fieldCls =
  "w-full min-h-10 rounded-md border border-gray-200 bg-white px-3 py-2 text-ui text-gray-900 placeholder:text-gray-400 focus:border-entity-solid focus:outline-none focus:ring-2 focus:ring-entity-ring disabled:opacity-60";
const labelCls = "block text-caption font-semibold text-gray-700 mb-1";
const secondaryBtnCls =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3.5 text-ui font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";
const primaryBtnCls =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-entity-solid px-4 text-ui font-semibold text-white shadow-xs transition-colors hover:bg-entity-solid-hover disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

const InlineCopyBtn: React.FC<{ text: string; t: T; testId?: string }> = ({ text, t, testId }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId}
      className={secondaryBtnCls}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        } catch {
          // Ignore clipboard refusal in restricted contexts
        }
      }}
    >
      {copied ? <Check className="size-4 text-emerald-600" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {copied ? t("Copied", "Skopírované", "Másolva") : t("Copy", "Kopírovať", "Másolás")}
    </button>
  );
};

interface BackupDestinationModalProps {
  open: boolean;
  language: Language;
  capabilities: BackupCapabilities;
  initial: BackupDestinationDto | null;
  onClose: () => void;
  onSaved: (dest: BackupDestinationDto, generatedPullToken?: string | null) => void;
  onRotatedToken?: (id: string, token: string) => void;
}

const SECRET_KEYS = [
  "password",
  "secretAccessKey",
  "sshPrivateKey",
  "sshKeyPassphrase",
  "serviceAccountJson",
  "clientSecret",
  "appSecret",
  "passphrase",
];

function makeInitialDraft(initial: BackupDestinationDto | null, capabilities: BackupCapabilities): {
  name: string;
  driver: BackupDriver;
  format: BackupFormat;
  includeUploads: boolean;
  isEnabled: boolean;
  intervalMinutes: number;
  preferredTime: string;
  preferredWeekday: number;
  skipUnchanged: boolean;
  encryptionMode: BackupEncryptionMode;
  redactSecrets: boolean;
  retentionMode: BackupRetentionMode;
  keepRemoteDays: number;
  config: Record<string, any>;
} {
  if (initial) {
    const cfg: Record<string, any> = { ...(initial.config || {}) };
    for (const k of SECRET_KEYS) {
      if (typeof cfg[k] === "string" && (cfg[k] === "********" || cfg[k].includes("••") || cfg[k] === "__STORED__")) {
        delete cfg[k];
      }
    }
    return {
      name: initial.name || "",
      driver: initial.driver || "webdav",
      format: initial.format || "sqlite",
      includeUploads: !!initial.includeUploads,
      isEnabled: initial.isEnabled !== false,
      intervalMinutes: Number(initial.intervalMinutes) || 360,
      preferredTime: initial.preferredTime || "03:00",
      preferredWeekday: typeof initial.preferredWeekday === "number" ? initial.preferredWeekday : 1,
      skipUnchanged: initial.skipUnchanged !== false,
      encryptionMode: initial.encryptionMode || "public_key",
      redactSecrets: initial.redactSecrets !== false,
      retentionMode: initial.retentionMode || "append_only",
      keepRemoteDays: Number(initial.keepRemoteDays) || 30,
      config: cfg,
    };
  }
  return {
    name: "",
    driver: "webdav",
    format: "sqlite",
    includeUploads: false,
    isEnabled: true,
    intervalMinutes: 360,
    preferredTime: "03:00",
    preferredWeekday: 1,
    skipUnchanged: true,
    encryptionMode: "public_key",
    redactSecrets: true,
    retentionMode: "append_only",
    keepRemoteDays: 30,
    config: {
      verifySsl: true,
      allowInsecureHttp: false,
      protocol: "sftp",
      port: 22,
      authType: "password",
      urlStyle: "path",
      authMode: "service_account",
      useM365EmailApp: !!capabilities.m365AppConfigured,
      minCacheMinutes: 15,
    },
  };
}

export const BackupDestinationModal: React.FC<BackupDestinationModalProps> = ({
  open,
  language,
  capabilities,
  initial,
  onClose,
  onSaved,
  onRotatedToken,
}) => {
  const t: T = (en, sk, hu) => (language === "sk" ? sk : language === "hu" ? hu : en);
  const [draft, setDraft] = useState(() => makeInitialDraft(initial, capabilities));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [keygenState, setKeygenState] = useState<{ fingerprint: string; privateKeyPem: string } | null>(null);
  const [keygenBusy, setKeygenBusy] = useState(false);
  const [oauthState, setOauthState] = useState<{ ok: boolean; message: string } | null>(null);

  const storedCfg = initial?.config || {};

  useEffect(() => {
    if (!open) return;
    setDraft(makeInitialDraft(initial, capabilities));
    setError(null);
    setTestResult(null);
    setRotatedToken(null);
    setKeygenState(null);
    setOauthState(null);
  }, [open, initial, capabilities]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object" || msg.type !== "ccrm-backup-oauth") return;
      if (msg.ok) {
        setOauthState({
          ok: true,
          message: t(
            `Connected ${String(msg.provider || "").toUpperCase()} account successfully.`,
            `Účet ${String(msg.provider || "").toUpperCase()} bol úspešne pripojený.`,
            `A(z) ${String(msg.provider || "").toUpperCase()} fiók sikeresen csatlakoztatva.`,
          ),
        });
        setDraft((prev) => ({ ...prev, config: { ...prev.config, oauthConnected: true } }));
      } else {
        setOauthState({
          ok: false,
          message: String(msg.error || t("OAuth authorization failed.", "OAuth autorizácia zlyhala.", "Az OAuth hitelesítés sikertelen.")),
        });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [open, language]);

  const setCfg = (patch: Record<string, any>) =>
    setDraft((prev) => ({ ...prev, config: { ...prev.config, ...patch } }));

  const redirectUri = useMemo(
    () => capabilities.oauthRedirectUri || `${typeof window !== "undefined" ? window.location.origin : ""}/api/backup_oauth.php?action=callback`,
    [capabilities.oauthRedirectUri],
  );

  const isHttpWebdav = draft.driver === "webdav" && /^http:\/\//i.test(String(draft.config.url || "").trim());

  const buildPayload = () => {
    const cleanCfg: Record<string, any> = { ...draft.config };
    for (const k of SECRET_KEYS) {
      if (cleanCfg[k] === "" || cleanCfg[k] === undefined) {
        delete cleanCfg[k];
      }
    }
    return {
      ...(initial?.id ? { id: initial.id } : {}),
      name: draft.name.trim() || DRIVER_META.find((d) => d.id === draft.driver)?.label || "Backup",
      driver: draft.driver,
      format: draft.format,
      includeUploads: draft.includeUploads,
      isEnabled: draft.isEnabled,
      intervalMinutes: draft.intervalMinutes,
      preferredTime: draft.intervalMinutes >= 1440 ? draft.preferredTime || "03:00" : null,
      preferredWeekday: draft.intervalMinutes === 10080 ? draft.preferredWeekday : null,
      skipUnchanged: draft.skipUnchanged,
      encryptionMode: draft.encryptionMode,
      redactSecrets: draft.redactSecrets,
      retentionMode: draft.retentionMode,
      keepRemoteDays: draft.retentionMode === "days" ? Math.max(1, Number(draft.keepRemoteDays) || 30) : null,
      config: cleanCfg,
    };
  };

  const handleGenerateKeypair = async () => {
    setKeygenBusy(true);
    setError(null);
    try {
      const kp = await generateBrowserP256Keypair();
      setCfg({
        publicKeySpkiB64: kp.publicKeySpkiB64,
        publicKeyFingerprint: kp.fingerprint,
      });
      setKeygenState({ fingerprint: kp.fingerprint, privateKeyPem: kp.privateKeyPem });
      triggerTextDownload("koperniq-backup-recovery.pem", kp.privateKeyPem);
    } catch (e: any) {
      setError(e?.message || t("Could not generate keypair.", "Nepodarilo sa vygenerovať pár kľúčov.", "Nem sikerült kulcspárt generálni."));
    } finally {
      setKeygenBusy(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await fetch(`${ENDPOINT}?action=test_destination`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(initial?.id ? { id: initial.id } : {}),
          destination: buildPayload(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setTestResult({
          ok: true,
          latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : undefined,
          message: String(data.message || t("Connection succeeded.", "Pripojenie bolo úspešné.", "A kapcsolat sikeres.")),
        });
      } else {
        setTestResult({
          ok: false,
          message: String(data?.error || data?.message || t("Connection test failed.", "Test pripojenia zlyhal.", "A kapcsolatteszt sikertelen.")),
        });
      }
    } catch {
      setTestResult({
        ok: false,
        message: t("Could not reach the backup endpoint.", "Nepodarilo sa kontaktovať endpoint záloh.", "Nem sikerült elérni a biztonsági mentési végpontot."),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setError(t("Enter a target name.", "Zadajte názov cieľa.", "Adja meg a célpont nevét."));
      return;
    }
    if (draft.encryptionMode === "public_key" && !draft.config.publicKeySpkiB64 && !storedCfg.publicKeySpkiB64) {
      setError(t("Generate or paste a P-256 public key for sealed encryption.", "Vygenerujte alebo vložte verejný kľúč P-256 pre šifrovanie.", "Generáljon vagy illesszen be egy P-256 nyilvános kulcsot a titkosításhoz."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${ENDPOINT}?action=save_destination`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: buildPayload() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(String(data?.error || data?.message || t("Could not save destination.", "Cieľ sa nepodarilo uložiť.", "A célpontot nem sikerült menteni.")));
        return;
      }
      onSaved(data.destination, data.generatedPullToken ?? null);
    } catch {
      setError(t("Network error while saving.", "Chyba siete pri ukladaní.", "Hálózati hiba mentés közben."));
    } finally {
      setSaving(false);
    }
  };

  const handleRotateToken = async () => {
    if (!initial?.id) return;
    setRotating(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=rotate_pull_token`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: initial.id }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success && typeof data.pullToken === "string") {
        setRotatedToken(data.pullToken);
        onRotatedToken?.(initial.id, data.pullToken);
      } else {
        setError(String(data?.error || data?.message || t("Could not rotate token.", "Token sa nepodarilo obnoviť.", "A tokent nem sikerült lecserélni.")));
      }
    } finally {
      setRotating(false);
    }
  };

  const openOAuthPopup = (provider: "gdrive" | "onedrive" | "dropbox") => {
    if (!initial?.id) {
      setOauthState({
        ok: false,
        message: t(
          "Save this destination first, then click Connect to launch OAuth.",
          "Najprv tento cieľ uložte, potom kliknite na Pripojiť pre OAuth.",
          "Először mentse el ezt a célpontot, majd kattintson a Csatlakozás gombra.",
        ),
      });
      return;
    }
    const url = `/api/backup_oauth.php?action=start&provider=${encodeURIComponent(provider)}&destinationId=${encodeURIComponent(initial.id)}`;
    window.open(url, "ccrm-backup-oauth", "width=560,height=680,noopener=false");
  };

  if (!open || typeof document === "undefined") return null;

  const secretHint = (key: string) =>
    hasStoredSecret(storedCfg, key)
      ? t(" (stored — leave blank to keep)", " (uložené — nechajte prázdne pre zachovanie)", " (tárolva — hagyja üresen a megtartáshoz)")
      : "";

  const isOAuthConnected = Boolean(draft.config.oauthConnected || storedCfg.oauthConnected);
  const effectiveFingerprint = String(draft.config.publicKeyFingerprint || storedCfg.publicKeyFingerprint || "");

  return createPortal(
    <div
      className="fixed inset-0 z-[100010] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      {...backdropDismiss(onClose)}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="backup-destination-modal"
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 bg-gray-50/70 px-6 py-4">
          <div className="min-w-0">
            <h2 className="type-panel-title font-heading text-gray-900">
              {initial
                ? t("Edit backup target", "Upraviť cieľ zálohy", "Mentési célpont szerkesztése")
                : t("Add backup target", "Pridať cieľ zálohy", "Mentési célpont hozzáadása")}
            </h2>
            <p className="text-caption text-gray-500">
              {t(
                "Configure where snapshots go, how often they run, and how they are sealed.",
                "Nastavte, kam sa zálohy ukladajú, ako často bežia a ako sú šifrované.",
                "Állítsa be a mentések célját, gyakoriságát és titkosítását.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="rounded-md p-2 text-gray-500 hover:bg-gray-200/70 hover:text-gray-800 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Body */}
        <form id="backup-dest-form" onSubmit={handleSave} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Name & Method */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="bkp-name" className={labelCls}>
                {t("Target name", "Názov cieľa", "Célpont neve")}
              </label>
              <input
                id="bkp-name"
                data-testid="backup-dest-name"
                type="text"
                className={fieldCls}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder={t("e.g. Office Synology NAS", "napr. Firemné Synology NAS", "pl. Irodai Synology NAS")}
                required
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2.5 text-ui font-semibold text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.isEnabled}
                  onChange={(e) => setDraft({ ...draft, isEnabled: e.target.checked })}
                />
                {t("Enabled", "Aktívny", "Engedélyezve")}
              </label>
            </div>
          </div>

          <div>
            <span className={labelCls}>{t("Backup method", "Metóda zálohy", "Mentési mód")}</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DRIVER_META.map((m) => {
                const Icon = m.icon;
                const active = draft.driver === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`backup-driver-${m.id}`}
                    onClick={() => {
                      setDraft((prev) => ({
                        ...prev,
                        driver: m.id,
                        config:
                          m.id === "onedrive" && prev.config.useM365EmailApp === undefined
                            ? { ...prev.config, useM365EmailApp: !!capabilities.m365AppConfigured }
                            : prev.config,
                      }));
                      setTestResult(null);
                      setOauthState(null);
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer",
                      active
                        ? "border-entity-border bg-entity-soft text-entity-text ring-2 ring-entity-solid/20"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50",
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-caption font-bold">
                      <Icon className="size-3.5 shrink-0" />
                      {m.label}
                    </span>
                    <span className="text-micro text-gray-500 leading-tight">{m.subtitle(t)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Connection Fields per Driver */}
          <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-4 space-y-4">
            <h3 className="type-overline text-gray-600">
              {t("Connection settings", "Nastavenia pripojenia", "Kapcsolati beállítások")}
            </h3>

            {draft.driver === "webdav" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>WebDAV URL</label>
                  <input
                    type="url"
                    data-testid="backup-webdav-url"
                    className={fieldCls}
                    placeholder="https://nas.example.com:5006"
                    value={draft.config.url || ""}
                    onChange={(e) => setCfg({ url: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("Remote folder", "Vzdialený priečinok", "Távoli mappa")}</label>
                  <input
                    type="text"
                    className={fieldCls}
                    placeholder="/koperniq-backups"
                    value={draft.config.remotePath || ""}
                    onChange={(e) => setCfg({ remotePath: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("Username", "Používateľské meno", "Felhasználónév")}</label>
                  <input
                    type="text"
                    className={fieldCls}
                    value={draft.config.username || ""}
                    onChange={(e) => setCfg({ username: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>
                    {t("Password", "Heslo", "Jelszó")}
                    <span className="font-normal text-gray-400">{secretHint("password")}</span>
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    className={fieldCls}
                    value={draft.config.password || ""}
                    onChange={(e) => setCfg({ password: e.target.value })}
                  />
                </div>
                <label className="flex items-center gap-2 text-caption font-semibold text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.config.verifySsl !== false}
                    onChange={(e) => setCfg({ verifySsl: e.target.checked })}
                  />
                  {t("Verify TLS/SSL certificate", "Overovať TLS/SSL certifikát", "TLS/SSL tanúsítvány ellenőrzése")}
                </label>
                {isHttpWebdav && (
                  <label className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption font-semibold text-amber-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!draft.config.allowInsecureHttp}
                      onChange={(e) => setCfg({ allowInsecureHttp: e.target.checked })}
                    />
                    {t("Allow insecure HTTP (not recommended)", "Povoliť nezabezpečené HTTP (neodporúča sa)", "Nem biztonságos HTTP engedélyezése")}
                  </label>
                )}
              </div>
            )}

            {draft.driver === "sftp" && (
              <div className="space-y-3">
                {((draft.config.protocol || "sftp") === "sftp" && !capabilities.sftp) ||
                (draft.config.protocol === "ftps" && !capabilities.ftps) ? (
                  <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption font-semibold text-amber-800">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>
                      {(draft.config.protocol || "sftp") === "sftp"
                        ? t(
                            "This PHP server does not report SFTP support (ssh2 / curl sftp). Connection test will confirm.",
                            "Tento PHP server nehlási podporu SFTP (ssh2 / curl sftp). Test pripojenia to overí.",
                            "Ez a PHP szerver nem jelez SFTP támogatást (ssh2 / curl sftp). A teszt ellenőrzi.",
                          )
                        : t(
                            "This PHP server does not report FTPS support (curl ftps / ftp_ssl_connect).",
                            "Tento PHP server nehlási podporu FTPS (curl ftps / ftp_ssl_connect).",
                            "Ez a PHP szerver nem jelez FTPS támogatást.",
                          )}
                    </span>
                  </div>
                ) : null}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={labelCls}>{t("Protocol", "Protokol", "Protokoll")}</label>
                    <select
                      className={fieldCls}
                      value={draft.config.protocol || "sftp"}
                      onChange={(e) => {
                        const proto = e.target.value;
                        setCfg({ protocol: proto, port: proto === "ftps" ? 990 : 22 });
                      }}
                    >
                      <option value="sftp">SFTP (SSH)</option>
                      <option value="ftps">FTPS (TLS)</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>{t("Host", "Hostiteľ", "Kiszolgáló")}</label>
                    <input
                      type="text"
                      className={fieldCls}
                      placeholder="backup.example.com"
                      value={draft.config.host || ""}
                      onChange={(e) => setCfg({ host: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("Port", "Port", "Port")}</label>
                    <input
                      type="number"
                      className={fieldCls}
                      value={draft.config.port ?? ((draft.config.protocol || "sftp") === "ftps" ? 990 : 22)}
                      onChange={(e) => setCfg({ port: Number(e.target.value) || 22 })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("Remote path", "Vzdialená cesta", "Távoli elérési út")}</label>
                    <input
                      type="text"
                      className={fieldCls}
                      placeholder="/backups/koperniq"
                      value={draft.config.remotePath || ""}
                      onChange={(e) => setCfg({ remotePath: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("Username", "Používateľ", "Felhasználónév")}</label>
                    <input
                      type="text"
                      className={fieldCls}
                      value={draft.config.username || ""}
                      onChange={(e) => setCfg({ username: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("Auth method", "Spôsob prihlásenia", "Hitelesítés")}</label>
                    <select
                      className={fieldCls}
                      value={draft.config.authType || "password"}
                      onChange={(e) => setCfg({ authType: e.target.value })}
                    >
                      <option value="password">{t("Password", "Heslo", "Jelszó")}</option>
                      <option value="ssh_key">{t("SSH private key", "SSH privátny kľúč", "SSH privát kulcs")}</option>
                    </select>
                  </div>
                  {(draft.config.authType || "password") === "password" ? (
                    <div className="sm:col-span-2">
                      <label className={labelCls}>
                        {t("Password", "Heslo", "Jelszó")}
                        <span className="font-normal text-gray-400">{secretHint("password")}</span>
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        className={fieldCls}
                        value={draft.config.password || ""}
                        onChange={(e) => setCfg({ password: e.target.value })}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>
                          {t("SSH private key (PEM)", "SSH privátny kľúč (PEM)", "SSH privát kulcs (PEM)")}
                          <span className="font-normal text-gray-400">{secretHint("sshPrivateKey")}</span>
                        </label>
                        <textarea
                          rows={3}
                          className={cn(fieldCls, "font-mono text-caption")}
                          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                          value={draft.config.sshPrivateKey || ""}
                          onChange={(e) => setCfg({ sshPrivateKey: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>
                          {t("Key passphrase", "Heslo kľúča", "Kulcs jelszava")}
                          <span className="font-normal text-gray-400">{secretHint("sshKeyPassphrase")}</span>
                        </label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          className={fieldCls}
                          value={draft.config.sshKeyPassphrase || ""}
                          onChange={(e) => setCfg({ sshKeyPassphrase: e.target.value })}
                        />
                      </div>
                    </>
                  )}
                  <div className="sm:col-span-3">
                    <label className={labelCls}>
                      {t("Host key fingerprint pin (optional)", "Odtlačok hostiteľa (voliteľné)", "Szerver ujjlenyomat (opcionális)")}
                    </label>
                    <input
                      type="text"
                      className={cn(fieldCls, "font-mono text-caption")}
                      placeholder="SHA256:..."
                      value={draft.config.hostFingerprint || ""}
                      onChange={(e) => setCfg({ hostFingerprint: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            {draft.driver === "s3" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>{t("Endpoint URL", "Endpoint URL", "Végpont URL")}</label>
                  <input
                    type="url"
                    className={fieldCls}
                    placeholder="https://eu-001.c2.synology.com"
                    value={draft.config.endpoint || ""}
                    onChange={(e) => setCfg({ endpoint: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("Region", "Región", "Régió")}</label>
                  <input
                    type="text"
                    className={fieldCls}
                    placeholder="eu-central-1"
                    value={draft.config.region || ""}
                    onChange={(e) => setCfg({ region: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("Bucket", "Bucket", "Bucket")}</label>
                  <input
                    type="text"
                    className={fieldCls}
                    placeholder="koperniq-backups"
                    value={draft.config.bucket || ""}
                    onChange={(e) => setCfg({ bucket: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("Prefix / folder", "Prefix / priečinok", "Előtag / mappa")}</label>
                  <input
                    type="text"
                    className={fieldCls}
                    placeholder="prod/"
                    value={draft.config.prefix || ""}
                    onChange={(e) => setCfg({ prefix: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("URL style", "Štýl URL", "URL stílus")}</label>
                  <select
                    className={fieldCls}
                    value={draft.config.urlStyle || "path"}
                    onChange={(e) => setCfg({ urlStyle: e.target.value })}
                  >
                    <option value="path">{t("Path style (MinIO / C2)", "Path style (MinIO / C2)", "Path stílus (MinIO / C2)")}</option>
                    <option value="virtual">{t("Virtual host (AWS)", "Virtual host (AWS)", "Virtuális hoszt (AWS)")}</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Access Key ID</label>
                  <input
                    type="text"
                    className={cn(fieldCls, "font-mono text-caption")}
                    value={draft.config.accessKeyId || ""}
                    onChange={(e) => setCfg({ accessKeyId: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    Secret Access Key
                    <span className="font-normal text-gray-400">{secretHint("secretAccessKey")}</span>
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    className={fieldCls}
                    value={draft.config.secretAccessKey || ""}
                    onChange={(e) => setCfg({ secretAccessKey: e.target.value })}
                  />
                </div>
              </div>
            )}

            {draft.driver === "pull_token" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>
                      {t("Allowed IPs / CIDRs (optional)", "Povolené IP / CIDR (voliteľné)", "Engedélyezett IP / CIDR (opcionális)")}
                    </label>
                    <input
                      type="text"
                      className={cn(fieldCls, "font-mono text-caption")}
                      placeholder="203.0.113.10, 10.0.0.0/8"
                      value={draft.config.allowedIps || ""}
                      onChange={(e) => setCfg({ allowedIps: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      {t("Min cache interval (minutes)", "Min. čas cache (minúty)", "Min. gyorsítótár (perc)")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      className={fieldCls}
                      value={draft.config.minCacheMinutes ?? 15}
                      onChange={(e) => setCfg({ minCacheMinutes: Math.max(1, Number(e.target.value) || 15) })}
                    />
                  </div>
                </div>
                <div className="rounded-md border border-gray-200 bg-white p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-caption font-bold text-gray-700">
                      {t("Synology DSM Task Scheduler script", "Skript pre Synology DSM Task Scheduler", "Synology DSM feladatütemező szkript")}
                    </span>
                    <div className="flex items-center gap-2">
                      {initial?.id && (
                        <button
                          type="button"
                          onClick={handleRotateToken}
                          disabled={rotating}
                          className={secondaryBtnCls}
                        >
                          {rotating ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                          {t("Rotate token", "Obnoviť token", "Token cseréje")}
                        </button>
                      )}
                      <InlineCopyBtn text={buildSynologyPullScript(rotatedToken)} t={t} />
                    </div>
                  </div>
                  <pre className="overflow-x-auto rounded-md bg-gray-900 p-3 font-mono text-micro text-gray-100">
                    {buildSynologyPullScript(rotatedToken)}
                  </pre>
                  {!initial?.id && (
                    <p className="text-micro text-gray-500">
                      {t(
                        "A unique pull token is generated when you save and shown once.",
                        "Jedinečný pull token sa vygeneruje pri uložení a zobrazí raz.",
                        "Mentéskor egyedi pull token generálódik, amely egyszer jelenik meg.",
                      )}
                    </p>
                  )}
                </div>
              </div>
            )}

            {draft.driver === "gdrive" && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-2 text-caption font-semibold text-gray-700 cursor-pointer">
                    <input
                      type="radio"
                      name="gdriveAuthMode"
                      checked={(draft.config.authMode || "service_account") === "service_account"}
                      onChange={() => setCfg({ authMode: "service_account" })}
                    />
                    {t("Service Account JSON", "Service Account JSON", "Service Account JSON")}
                  </label>
                  <label className="flex items-center gap-2 text-caption font-semibold text-gray-700 cursor-pointer">
                    <input
                      type="radio"
                      name="gdriveAuthMode"
                      checked={draft.config.authMode === "oauth"}
                      onChange={() => setCfg({ authMode: "oauth" })}
                    />
                    {t("OAuth 2.0", "OAuth 2.0", "OAuth 2.0")}
                  </label>
                </div>
                <div>
                  <label className={labelCls}>Google Drive Folder ID</label>
                  <input
                    type="text"
                    className={cn(fieldCls, "font-mono text-caption")}
                    placeholder="1AbCdEfGhIjKlMnOpQrStUvWxYz"
                    value={draft.config.folderId || ""}
                    onChange={(e) => setCfg({ folderId: e.target.value })}
                  />
                </div>
                {(draft.config.authMode || "service_account") === "service_account" ? (
                  <div>
                    <label className={labelCls}>
                      Service Account JSON
                      <span className="font-normal text-gray-400">{secretHint("serviceAccountJson")}</span>
                    </label>
                    <textarea
                      rows={4}
                      className={cn(fieldCls, "font-mono text-caption")}
                      placeholder='{"type":"service_account",...}'
                      value={draft.config.serviceAccountJson || ""}
                      onChange={(e) => setCfg({ serviceAccountJson: e.target.value })}
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Client ID</label>
                      <input
                        type="text"
                        className={fieldCls}
                        value={draft.config.clientId || ""}
                        onChange={(e) => setCfg({ clientId: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>
                        Client Secret
                        <span className="font-normal text-gray-400">{secretHint("clientSecret")}</span>
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        className={fieldCls}
                        value={draft.config.clientSecret || ""}
                        onChange={(e) => setCfg({ clientSecret: e.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>{t("OAuth Redirect URI", "OAuth Redirect URI", "OAuth átirányítási URI")}</label>
                      <div className="flex gap-2">
                        <input type="text" readOnly className={cn(fieldCls, "bg-gray-100 font-mono text-caption")} value={redirectUri} />
                        <InlineCopyBtn text={redirectUri} t={t} />
                      </div>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                      <button type="button" className={secondaryBtnCls} onClick={() => openOAuthPopup("gdrive")}>
                        <ExternalLink className="size-4" />
                        {t("Connect Google Drive", "Pripojiť Google Drive", "Google Drive csatlakoztatása")}
                      </button>
                      {isOAuthConnected && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-micro font-semibold text-emerald-700">
                          <CheckCircle2 className="size-3.5" />
                          {t("Connected", "Pripojené", "Csatlakoztatva")}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {draft.driver === "onedrive" && (
              <div className="space-y-3">
                <label className="flex items-center gap-2 text-caption font-semibold text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.config.useM365EmailApp !== false && (capabilities.m365AppConfigured || !!draft.config.useM365EmailApp)}
                    onChange={(e) => setCfg({ useM365EmailApp: e.target.checked })}
                  />
                  {t(
                    "Reuse Microsoft 365 email app registration",
                    "Použiť existujúcu Microsoft 365 e-mailovú registráciu",
                    "Meglévő Microsoft 365 e-mail alkalmazás újrahasználata",
                  )}
                </label>
                {!draft.config.useM365EmailApp && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className={labelCls}>Client ID</label>
                      <input type="text" className={fieldCls} value={draft.config.clientId || ""} onChange={(e) => setCfg({ clientId: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>Tenant ID</label>
                      <input type="text" className={fieldCls} value={draft.config.tenantId || "common"} onChange={(e) => setCfg({ tenantId: e.target.value })} />
                    </div>
                    <div>
                      <label className={labelCls}>
                        Client Secret
                        <span className="font-normal text-gray-400">{secretHint("clientSecret")}</span>
                      </label>
                      <input type="password" autoComplete="new-password" className={fieldCls} value={draft.config.clientSecret || ""} onChange={(e) => setCfg({ clientSecret: e.target.value })} />
                    </div>
                  </div>
                )}
                <div>
                  <label className={labelCls}>{t("Remote folder", "Vzdialený priečinok", "Távoli mappa")}</label>
                  <input type="text" className={fieldCls} placeholder="/KoperniqBackups" value={draft.config.remotePath || ""} onChange={(e) => setCfg({ remotePath: e.target.value })} />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className={secondaryBtnCls} onClick={() => openOAuthPopup("onedrive")}>
                    <ExternalLink className="size-4" />
                    {t("Connect OneDrive", "Pripojiť OneDrive", "OneDrive csatlakoztatása")}
                  </button>
                  {isOAuthConnected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-micro font-semibold text-emerald-700">
                      <CheckCircle2 className="size-3.5" />
                      {t("Connected", "Pripojené", "Csatlakoztatva")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {draft.driver === "dropbox" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>App Key</label>
                  <input type="text" className={fieldCls} value={draft.config.appKey || ""} onChange={(e) => setCfg({ appKey: e.target.value })} />
                </div>
                <div>
                  <label className={labelCls}>
                    App Secret
                    <span className="font-normal text-gray-400">{secretHint("appSecret")}</span>
                  </label>
                  <input type="password" autoComplete="new-password" className={fieldCls} value={draft.config.appSecret || ""} onChange={(e) => setCfg({ appSecret: e.target.value })} />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>{t("OAuth Redirect URI", "OAuth Redirect URI", "OAuth átirányítási URI")}</label>
                  <div className="flex gap-2">
                    <input type="text" readOnly className={cn(fieldCls, "bg-gray-100 font-mono text-caption")} value={redirectUri} />
                    <InlineCopyBtn text={redirectUri} t={t} />
                  </div>
                </div>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                  <button type="button" className={secondaryBtnCls} onClick={() => openOAuthPopup("dropbox")}>
                    <ExternalLink className="size-4" />
                    {t("Connect Dropbox", "Pripojiť Dropbox", "Dropbox csatlakoztatása")}
                  </button>
                  {isOAuthConnected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-micro font-semibold text-emerald-700">
                      <CheckCircle2 className="size-3.5" />
                      {t("Connected", "Pripojené", "Csatlakoztatva")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {draft.driver === "local" && (
              <div>
                <label className={labelCls}>{t("Server folder path (outside docroot)", "Cesta k priečinku na serveri (mimo webrootu)", "Szerver mappa útvonal (docrooton kívül)")}</label>
                <input
                  type="text"
                  className={cn(fieldCls, "font-mono text-caption")}
                  placeholder="/var/backups/koperniq"
                  value={draft.config.localPath || draft.config.path || ""}
                  onChange={(e) => setCfg({ localPath: e.target.value, path: e.target.value })}
                />
              </div>
            )}

            {oauthState && (
              <div
                className={cn(
                  "rounded-md border px-3 py-2 text-caption font-semibold",
                  oauthState.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700",
                )}
              >
                {oauthState.message}
              </div>
            )}
          </div>

          {/* Schedule & Frequency */}
          <div className="space-y-3">
            <h3 className="type-overline text-gray-600">{t("Frequency & schedule", "Frekvencia a plán", "Gyakoriság és ütemezés")}</h3>
            <div className="flex flex-wrap gap-2">
              {FREQUENCY_OPTIONS.map((opt) => {
                const active = draft.intervalMinutes === opt.minutes;
                return (
                  <button
                    key={opt.minutes}
                    type="button"
                    data-testid={`backup-freq-${opt.minutes}`}
                    onClick={() => setDraft({ ...draft, intervalMinutes: opt.minutes })}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-caption font-bold transition-colors cursor-pointer",
                      active
                        ? "border-entity-border bg-entity-soft text-entity-text"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50",
                    )}
                  >
                    {opt.label(t)}
                  </button>
                );
              })}
            </div>
            {draft.intervalMinutes >= 1440 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {draft.intervalMinutes === 10080 && (
                  <div>
                    <label className={labelCls}>{t("Day of week", "Deň v týždni", "A hét napja")}</label>
                    <select
                      className={fieldCls}
                      value={draft.preferredWeekday}
                      onChange={(e) => setDraft({ ...draft, preferredWeekday: Number(e.target.value) })}
                    >
                      {WEEKDAYS(t).map((w) => (
                        <option key={w.value} value={w.value}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className={labelCls}>{t("Preferred time (HH:MM)", "Preferovaný čas (HH:MM)", "Preferált idő (ÓÓ:PP)")}</label>
                  <input
                    type="time"
                    data-testid="backup-preferred-time"
                    className={fieldCls}
                    value={draft.preferredTime}
                    onChange={(e) => setDraft({ ...draft, preferredTime: e.target.value })}
                  />
                </div>
              </div>
            )}
            <label className="flex items-start gap-2.5 text-caption text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={draft.skipUnchanged}
                onChange={(e) => setDraft({ ...draft, skipUnchanged: e.target.checked })}
              />
              <span>
                <span className="font-semibold text-gray-800">{t("Skip unchanged databases", "Preskočiť nezmenené databázy", "Változatlan adatbázisok kihagyása")}</span>
                {" — "}
                {t("Still writes a heartbeat backup every 24h.", "Raz za 24 hodín sa vždy zapíše kontrolná záloha.", "24 óránként akkor is készül egy ellenőrző mentés.")}
              </span>
            </label>
          </div>

          {/* Format, Encryption & Retention */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="space-y-3">
              <h3 className="type-overline text-gray-600">{t("Format & content", "Formát a obsah", "Formátum és tartalom")}</h3>
              <select
                className={fieldCls}
                value={draft.format}
                onChange={(e) => setDraft({ ...draft, format: e.target.value as BackupFormat })}
              >
                <option value="sqlite">SQLite (.sqlite.gz — {t("recommended", "odporúčané", "ajánlott")})</option>
                <option value="sql">SQL dump (.sql.gz)</option>
              </select>
              <label className="flex items-start gap-2.5 text-caption text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="backup-include-uploads"
                  className="mt-0.5"
                  checked={draft.includeUploads}
                  onChange={(e) => setDraft({ ...draft, includeUploads: e.target.checked })}
                />
                <span>
                  <span className="font-semibold text-gray-800">{t("Include uploads/ files", "Zahrnúť súbory z uploads/", "uploads/ fájlok csatolása")}</span>
                  <span className="block text-micro text-gray-500">
                    {t(
                      "Excludes .marveen, .waai and .htaccess automatically.",
                      "Automaticky vylučuje .marveen, .waai a .htaccess.",
                      "Automatikusan kihagyja a .marveen, .waai és .htaccess fájlokat.",
                    )}
                  </span>
                </span>
              </label>
              <label className="flex items-center gap-2.5 text-caption font-semibold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.redactSecrets}
                  onChange={(e) => setDraft({ ...draft, redactSecrets: e.target.checked })}
                />
                {t("Redact API secrets in snapshot", "Skryť API tajomstvá v zálohe", "API titkok elrejtése a mentésben")}
              </label>
            </div>

            <div className="space-y-3">
              <h3 className="type-overline text-gray-600">{t("Retention", "Uchovávanie", "Megőrzés")}</h3>
              <select
                data-testid="backup-retention-select"
                className={fieldCls}
                value={draft.retentionMode}
                onChange={(e) => setDraft({ ...draft, retentionMode: e.target.value as BackupRetentionMode })}
              >
                <option value="append_only">{t("Append-only (never delete)", "Iba pridávať (nikdy nemazať)", "Csak hozzáfűzés (soha nem töröl)")}</option>
                <option value="gfs">{t("GFS (24h / 14d / 12m)", "GFS (24h / 14d / 12m)", "GFS (24ó / 14n / 12h)")}</option>
                <option value="days">{t("Keep N days", "Držať N dní", "N napig megőrizni")}</option>
              </select>
              {draft.retentionMode === "days" && (
                <div>
                  <label className={labelCls}>{t("Days to keep remote backups", "Počet dní uchovania", "Megőrzési napok száma")}</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    className={fieldCls}
                    value={draft.keepRemoteDays}
                    onChange={(e) => setDraft({ ...draft, keepRemoteDays: Math.max(1, Number(e.target.value) || 30) })}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Encryption */}
          <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 type-overline text-gray-700">
                <Lock className="size-3.5" />
                {t("Encryption", "Šifrovanie", "Titkosítás")}
              </h3>
              <select
                data-testid="backup-encryption-select"
                className="min-h-9 rounded-md border border-gray-200 bg-white px-3 text-caption font-semibold text-gray-800"
                value={draft.encryptionMode}
                onChange={(e) => setDraft({ ...draft, encryptionMode: e.target.value as BackupEncryptionMode })}
              >
                <option value="public_key">{t("Sealed P-256 public key (recommended)", "Pečatené verejným kľúčom P-256", "Lezárt P-256 nyilvános kulcs")}</option>
                <option value="passphrase">{t("AES-256 passphrase", "AES-256 prístupová fráza", "AES-256 jelszó")}</option>
                <option value="none">{t("Plain (gzip only)", "Nešifrované (len gzip)", "Titkosítatlan (csak gzip)")}</option>
              </select>
            </div>

            {draft.encryptionMode === "public_key" && (
              <div className="space-y-2.5">
                <p className="text-caption text-gray-500">
                  {t(
                    "The P-256 ECDH keypair is generated in your browser. Only the public key is sent to the server — your recovery private key downloads straight to your device.",
                    "Pár kľúčov P-256 ECDH sa vygeneruje vo vašom prehliadači. Na server ide len verejný kľúč — súkromný kľúč na obnovenie sa stiahne priamo k vám.",
                    "A P-256 ECDH kulcspár a böngészőben jön létre. Csak a nyilvános kulcs kerül a szerverre — a helyreállító privát kulcs közvetlenül Önhöz töltődik le.",
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="backup-keygen-btn"
                    className={secondaryBtnCls}
                    onClick={handleGenerateKeypair}
                    disabled={keygenBusy}
                  >
                    {keygenBusy ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                    {t("Generate P-256 keypair in browser", "Vygenerovať P-256 kľúče v prehliadači", "P-256 kulcspár generálása böngészőben")}
                  </button>
                  {keygenState && (
                    <button
                      type="button"
                      className={secondaryBtnCls}
                      onClick={() => triggerTextDownload("koperniq-backup-recovery.pem", keygenState.privateKeyPem)}
                    >
                      <Download className="size-4" />
                      {t("Re-download .pem", "Stiahnuť .pem znova", ".pem újbóli letöltése")}
                    </button>
                  )}
                  {effectiveFingerprint && (
                    <span
                      data-testid="backup-key-fingerprint"
                      className="rounded-md bg-emerald-50 px-2.5 py-1 font-mono text-micro font-semibold text-emerald-700"
                    >
                      {effectiveFingerprint}
                    </span>
                  )}
                </div>
                <textarea
                  rows={2}
                  data-testid="backup-pubkey-input"
                  className={cn(fieldCls, "font-mono text-micro")}
                  placeholder={t("Base64 SPKI P-256 public key", "Base64 SPKI verejný kľúč P-256", "Base64 SPKI P-256 nyilvános kulcs")}
                  value={draft.config.publicKeySpkiB64 || ""}
                  onChange={(e) => setCfg({ publicKeySpkiB64: e.target.value.trim() })}
                />
              </div>
            )}

            {draft.encryptionMode === "passphrase" && (
              <div>
                <label className={labelCls}>
                  {t("Encryption passphrase", "Šifrovacia fráza", "Titkosítási jelszó")}
                  <span className="font-normal text-gray-400">{secretHint("passphrase")}</span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={fieldCls}
                  value={draft.config.passphrase || ""}
                  onChange={(e) => setCfg({ passphrase: e.target.value })}
                />
              </div>
            )}

            {draft.encryptionMode === "none" && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption font-semibold text-amber-800">
                {t(
                  "Backups will only be gzip-compressed without encryption. Use only on trusted encrypted storage.",
                  "Zálohy budú len komprimované bez šifrovania. Použite len na dôveryhodnom šifrovanom úložisku.",
                  "A mentések titkosítás nélkül csak tömörítve lesznek. Csak megbízható, titkosított tárhelyen használja.",
                )}
              </p>
            )}
          </div>

          {testResult && (
            <div
              role="status"
              data-testid="backup-test-result"
              className={cn(
                "flex items-start gap-2 rounded-md border px-3 py-2.5 text-caption font-semibold",
                testResult.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-700",
              )}
            >
              {testResult.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}
              <span>
                {testResult.message}
                {typeof testResult.latencyMs === "number" ? ` (${testResult.latencyMs} ms)` : ""}
              </span>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption font-semibold text-rose-700">
              {error}
            </p>
          )}
        </form>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50/70 px-6 py-3.5">
          <button
            type="button"
            data-testid="backup-modal-test-btn"
            className={secondaryBtnCls}
            onClick={handleTest}
            disabled={testing || saving}
          >
            {testing ? <LoaderCircle className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            {t("Test Connection", "Otestovať pripojenie", "Kapcsolat tesztelése")}
          </button>
          <div className="flex items-center gap-2">
            <button type="button" className={secondaryBtnCls} onClick={onClose} disabled={saving}>
              {t("Cancel", "Zrušiť", "Mégse")}
            </button>
            <button type="submit" form="backup-dest-form" data-testid="backup-modal-save-btn" className={primaryBtnCls} disabled={saving}>
              {saving && <LoaderCircle className="size-4 animate-spin" />}
              {t("Save", "Uložiť", "Mentés")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
