import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  HardDriveDownload,
  LoaderCircle,
  Lock,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { cn } from "../../utils/cn";
import { BACKUP_HEALTH_EVENT } from "../../hooks/useBackupHealthBadge";
import { SaveStatus, SectionCard, SettingsGroup } from "./SectionCard";
import { useAutosave } from "./useAutosave";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { SudoModal } from "../security/SudoModal";
import {
  BackupDestinationModal,
  buildSynologyPullScript,
  type BackupCapabilities,
  type BackupDestinationDto,
} from "./BackupDestinationModal";

export interface BackupRunDto {
  id: string;
  destinationId: string | null;
  destinationName: string;
  driver: string;
  triggerSource: string;
  format: string;
  status: string;
  filename: string | null;
  remoteRef: string | null;
  tableCount: number;
  rowCount: number;
  filesSynced: number;
  filesBytes: number;
  rawBytes: number;
  uploadedBytes: number;
  sha256: string | null;
  durationMs: number;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

interface BackupHealthSummary {
  overall: "ok" | "stale" | "error" | "unconfigured";
  lastOkAt: string | null;
  lastRowCount: number;
  lastTableCount: number;
  lastBytes: number;
}

interface BackupAlertsConfig {
  enabled: boolean;
  emails: string;
}

interface BackupStatusResponse {
  success: boolean;
  capabilities: BackupCapabilities;
  alerts: BackupAlertsConfig;
  health: BackupHealthSummary;
  destinations: BackupDestinationDto[];
  runs: BackupRunDto[];
}

type T = (en: string, sk: string, hu: string) => string;

const ENDPOINT = "/api/backups.php";

const notifyHealthChanged = () => {
  window.dispatchEvent(new CustomEvent(BACKUP_HEALTH_EVENT));
};

const showToast = (msg: string, variant?: "error" | "warning") => {
  (window as unknown as { showToast?: (m: string, v?: string) => void }).showToast?.(msg, variant);
};

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
};

const formatDate = (value: string | null, lang: Language): string => {
  if (!value) return "—";
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  const locale = lang === "sk" ? "sk-SK" : lang === "hu" ? "hu-HU" : "en-GB";
  return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
};

const scheduleLabel = (d: BackupDestinationDto, t: T): string => {
  const m = Number(d.intervalMinutes) || 360;
  if (m === 15) return "15m";
  if (m === 60) return "1h";
  if (m === 360) return "6h";
  if (m === 720) return "12h";
  if (m === 1440) return `${t("Daily", "Denne", "Naponta")}${d.preferredTime ? ` ${d.preferredTime}` : ""}`;
  if (m === 10080) {
    const names = [
      t("Sun", "Ne", "V"),
      t("Mon", "Po", "H"),
      t("Tue", "Ut", "K"),
      t("Wed", "St", "Sze"),
      t("Thu", "Št", "Cs"),
      t("Fri", "Pi", "P"),
      t("Sat", "So", "Szo"),
    ];
    const day = typeof d.preferredWeekday === "number" ? names[d.preferredWeekday] ?? "" : "";
    return `${t("Weekly", "Týždenne", "Hetente")}${day ? ` ${day}` : ""}${d.preferredTime ? ` ${d.preferredTime}` : ""}`;
  }
  return `${m}m`;
};

const destinationSummary = (d: BackupDestinationDto): string => {
  const c = d.config || {};
  switch (d.driver) {
    case "webdav":
      return [c.url, c.remotePath].filter(Boolean).join(" ") || "WebDAV";
    case "sftp":
      return `${(c.protocol || "sftp").toUpperCase()} ${c.host || ""}${c.remotePath ? `:${c.remotePath}` : ""}`.trim();
    case "s3":
      return [c.bucket, c.prefix].filter(Boolean).join("/") || c.endpoint || "S3";
    case "pull_token":
      return c.allowedIps ? `IP: ${c.allowedIps}` : "/api/backup_pull.php";
    case "gdrive":
      return c.folderId ? `Folder: ${c.folderId}` : "Google Drive";
    case "onedrive":
      return c.remotePath || "OneDrive";
    case "dropbox":
      return c.remotePath || "Dropbox";
    case "local":
      return c.localPath || c.path || "Local folder";
    default:
      return d.driver;
  }
};

const secondaryBtnCls =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-caption font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer no-underline";
const primaryBtnCls =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md bg-entity-solid px-3.5 text-caption font-semibold text-white shadow-xs transition-colors hover:bg-entity-solid-hover disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";

const CopyBtn: React.FC<{ text: string; t: T }> = ({ text, t }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={secondaryBtnCls}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        } catch {
          showToast(t("Could not copy.", "Kopírovanie sa nepodarilo.", "A másolás sikertelen."), "error");
        }
      }}
    >
      {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
      {copied ? t("Copied", "Skopírované", "Másolva") : t("Copy", "Kopírovať", "Másolás")}
    </button>
  );
};

export const BackupSettings: React.FC<{ language: Language }> = ({ language }) => {
  const t: T = (en, sk, hu) => (language === "sk" ? sk : language === "hu" ? hu : en);
  const [confirm, confirmNode] = useConfirmDialog();
  const [sudoOpen, setSudoOpen] = useState(false);
  const [downloadingSqlite, setDownloadingSqlite] = useState(false);
  const pendingSudoRef = React.useRef<(() => Promise<void>) | null>(null);

  const [data, setData] = useState<BackupStatusResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [runningAll, setRunningAll] = useState(false);
  const [busyDestId, setBusyDestId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BackupDestinationDto | null>(null);
  const [freshPullToken, setFreshPullToken] = useState<{ destName: string; token: string } | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  // Autosaved alerts
  const [alertsStored, setAlertsStored] = useState<BackupAlertsConfig | null>(null);
  const [alertsDraft, setAlertsDraft] = useState<BackupAlertsConfig | null>(null);
  const [alertsError, setAlertsError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${ENDPOINT}?action=status`, { credentials: "same-origin" });
      const json = (await res.json().catch(() => null)) as BackupStatusResponse | null;
      if (!res.ok || !json?.success) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setData(json);
      const alerts = { enabled: !!json.alerts?.enabled, emails: String(json.alerts?.emails ?? "") };
      setAlertsStored(alerts);
      setAlertsDraft(alerts);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const alertSaveStatus = useAutosave({
    value: alertsDraft,
    dirty: !!alertsDraft && JSON.stringify(alertsDraft) !== JSON.stringify(alertsStored),
    enabled: !!alertsDraft,
    save: (cfg) => {
      if (!cfg) return;
      setAlertsStored(cfg);
      setAlertsError(false);
      fetch(`${ENDPOINT}?action=save_alerts`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch(() => setAlertsError(true));
    },
  });

  const handleRunNow = async (destId?: string) => {
    if (destId) setBusyDestId(destId);
    else setRunningAll(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=run_now`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(destId ? { id: destId, force: true } : { force: true }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        showToast(json.message || t("Backup finished.", "Záloha bola dokončená.", "A biztonsági mentés elkészült."));
      } else {
        showToast(json?.message || t("Backup failed.", "Záloha zlyhala.", "A biztonsági mentés sikertelen."), "error");
      }
      await load();
      notifyHealthChanged();
    } catch {
      showToast(t("Could not reach the backup server.", "Nepodarilo sa kontaktovať server záloh.", "Nem sikerült elérni a mentési szervert."), "error");
    } finally {
      setBusyDestId(null);
      setRunningAll(false);
    }
  };

  const handleTestDest = async (dest: BackupDestinationDto) => {
    setBusyDestId(dest.id);
    try {
      const res = await fetch(`${ENDPOINT}?action=test_destination`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dest.id }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        const ms = typeof json.latencyMs === "number" ? ` (${json.latencyMs} ms)` : "";
        showToast(`${json.message || t("Connection OK", "Pripojenie OK", "Kapcsolat OK")}${ms}`);
      } else {
        showToast(json?.message || t("Connection test failed.", "Test pripojenia zlyhal.", "A kapcsolatteszt sikertelen."), "error");
      }
    } finally {
      setBusyDestId(null);
    }
  };

  const handleToggleEnabled = async (dest: BackupDestinationDto) => {
    setBusyDestId(dest.id);
    try {
      const res = await fetch(`${ENDPOINT}?action=save_destination`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: { ...dest, isEnabled: !dest.isEnabled } }),
      });
      if (res.ok) {
        await load();
        notifyHealthChanged();
      } else {
        showToast(t("Could not update target.", "Cieľ sa nepodarilo aktualizovať.", "Nem sikerült frissíteni a célpontot."), "error");
      }
    } finally {
      setBusyDestId(null);
    }
  };

  const handleDownloadSqlite = async () => {
    setDownloadingSqlite(true);
    try {
      const res = await fetch(`${ENDPOINT}?action=download_sqlite`, {
        method: "GET",
        credentials: "same-origin",
      });
      if (res.status === 403) {
        const json = await res.json().catch(() => null);
        if (json?.code === "SUDO_REQUIRED") {
          pendingSudoRef.current = handleDownloadSqlite;
          setSudoOpen(true);
          return;
        }
        showToast(json?.error || json?.message || t("Download forbidden.", "Sťahovanie zamietnuté.", "A letöltés tiltott."), "error");
        return;
      }
      if (!res.ok) {
        showToast(t("Could not download snapshot.", "Nepodarilo sa stiahnuť zálohu.", "Nem sikerült letölteni a mentést."), "error");
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const match = cd.match(/filename="?([^";]+)"?/i);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match ? match[1] : "koperniq-backup.sqlite.gz";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast(t("Network error while downloading.", "Chyba siete pri sťahovaní.", "Hálózati hiba letöltés közben."), "error");
    } finally {
      setDownloadingSqlite(false);
    }
  };

  const handleDeleteDest = async (dest: BackupDestinationDto) => {
    const ok = await confirm({
      title: t("Delete backup target?", "Odstrániť cieľ zálohy?", "Törli a mentési célpontot?"),
      message: t(
        `Remove “${dest.name}” from scheduled backups. Existing files on the remote server are not touched.`,
        `Odstráni „${dest.name}“ z plánovaných záloh. Existujúce súbory na vzdialenom serveri zostanú nedotknuté.`,
        `Eltávolítja a(z) „${dest.name}” célpontot. A távoli szerveren lévő fájlok érintetlenek maradnak.`,
      ),
      confirmLabel: t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    const execDelete = async () => {
      setBusyDestId(dest.id);
      try {
        const res = await fetch(`${ENDPOINT}?action=delete_destination`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: dest.id }),
        });
        if (res.status === 403) {
          const json = await res.json().catch(() => null);
          if (json?.code === "SUDO_REQUIRED") {
            pendingSudoRef.current = execDelete;
            setSudoOpen(true);
            return;
          }
        }
        if (res.ok) {
          await load();
          notifyHealthChanged();
        } else {
          showToast(t("Could not delete target.", "Cieľ sa nepodarilo odstrániť.", "A célpontot nem sikerült törölni."), "error");
        }
      } finally {
        setBusyDestId(null);
      }
    };
    await execDelete();
  };

  if (loadError) {
    return (
      <SectionCard
        testId="backup-health-card"
        title={t("Backups", "Zálohy", "Biztonsági mentések")}
        tone="warning"
      >
        <p className="type-body text-amber-800">
          {t(
            "Could not load backup settings. Reload the page and verify administrator access.",
            "Nepodarilo sa načítať nastavenia záloh. Obnovte stránku a overte oprávnenie administrátora.",
            "Nem sikerült betölteni a biztonsági mentési beállításokat. Frissítse az oldalt, és ellenőrizze az admin jogosultságot.",
          )}
        </p>
      </SectionCard>
    );
  }

  if (!data) {
    return <div className="h-48 rounded-lg bg-gray-100 animate-pulse" />;
  }

  const health = data.health || { overall: "unconfigured", lastOkAt: null, lastRowCount: 0, lastTableCount: 0, lastBytes: 0 };
  const destinations = Array.isArray(data.destinations) ? data.destinations : [];
  const runs = Array.isArray(data.runs) ? data.runs : [];
  const capabilities: BackupCapabilities = data.capabilities ?? {
    pdoSqlite: false,
    zlib: false,
    openssl: false,
    sodium: false,
    sftp: false,
    ftps: false,
    m365AppConfigured: false,
    oauthRedirectUri: "",
  };
  const healthBadge =
    health.overall === "ok"
      ? { label: t("Healthy", "V poriadku", "Rendben"), cls: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 }
      : health.overall === "stale"
        ? { label: t("Stale", "Zastarané", "Elavult"), cls: "bg-amber-50 text-amber-800 border-amber-200", icon: ShieldAlert }
        : health.overall === "error"
          ? { label: t("Error", "Chyba", "Hiba"), cls: "bg-rose-50 text-rose-700 border-rose-200", icon: XCircle }
          : { label: t("Not configured", "Nenastavené", "Nincs beállítva"), cls: "bg-gray-100 text-gray-600 border-gray-200", icon: HardDriveDownload };
  const HealthIcon = healthBadge.icon;

  return (
    <div className="flex flex-col gap-6">
      {/* Card 1: Health, Actions & Alerts */}
      <SectionCard
        testId="backup-health-card"
        title={t("Backup health & actions", "Zdravie záloh a akcie", "Mentések állapota és műveletek")}
        description={t(
          "Encrypted off-site snapshots of your database and optional uploads/ directory. Changes sync to the header health badge immediately.",
          "Šifrované externé zálohy databázy a voliteľného priečinka uploads/. Zmeny sa ihneď prejavia v indikátore v hlavičke.",
          "Az adatbázis és opcionálisan az uploads/ mappa titkosított külső mentései. A változások azonnal frissítik a fejléc jelzőjét.",
        )}
        action={<SaveStatus lang={language} status={alertSaveStatus} />}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50/60 p-4">
          <div className="flex flex-wrap items-center gap-4">
            <span
              data-testid="backup-health-pill"
              className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-caption font-bold", healthBadge.cls)}
            >
              <HealthIcon className="size-3.5" />
              {healthBadge.label}
            </span>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-caption text-gray-600">
              <span>
                <strong className="text-gray-800">{t("Last OK:", "Posledná OK:", "Utolsó OK:")}</strong>{" "}
                {formatDate(health.lastOkAt, language)}
              </span>
              <span>
                <strong className="text-gray-800">{t("Tables / rows:", "Tabuľky / riadky:", "Táblák / sorok:")}</strong>{" "}
                {health.lastTableCount} / {Number(health.lastRowCount || 0).toLocaleString()}
              </span>
              <span>
                <strong className="text-gray-800">{t("Size:", "Veľkosť:", "Méret:")}</strong>{" "}
                {formatBytes(health.lastBytes)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="backup-run-now-btn"
              className={primaryBtnCls}
              onClick={() => handleRunNow()}
              disabled={runningAll}
            >
              {runningAll ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              {t("Back Up Now", "Zálohovať teraz", "Mentés most")}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadSqlite()}
              disabled={downloadingSqlite}
              className={secondaryBtnCls}
              data-testid="backup-download-sqlite"
            >
              {downloadingSqlite ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              {t("Download .sqlite.gz", "Stiahnuť .sqlite.gz", ".sqlite.gz letöltése")}
            </button>
            <a
              href={`${ENDPOINT}?action=download_decryptor`}
              className={secondaryBtnCls}
              data-testid="backup-download-decryptor"
            >
              <Lock className="size-3.5" />
              {t("Offline Decryptor", "Offline dešifrovač", "Offline dekódoló")}
            </a>
          </div>
        </div>

        {alertsDraft && (
          <SettingsGroup
            title={t("Failure e-mail alerts", "E-mailové upozornenia na zlyhanie", "Hiba e-mail értesítések")}
            description={t(
              "Uses the outgoing mail server configured in Email › Outgoing server. Autosaves when changed.",
              "Používa odchádzajúci server nastavený v E-mail › Odchádzajúci server. Ukladá sa automaticky.",
              "Az E-mail › Kimenő szerver beállítást használja. Automatikusan mentésre kerül.",
            )}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <label className="flex shrink-0 items-center gap-2.5 text-ui font-semibold text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="backup-alerts-enabled"
                  checked={alertsDraft.enabled}
                  onChange={(e) => setAlertsDraft({ ...alertsDraft, enabled: e.target.checked })}
                />
                {t("Send failure alerts", "Posielať upozornenia", "Értesítések küldése")}
              </label>
              <input
                type="text"
                data-testid="backup-alerts-emails"
                disabled={!alertsDraft.enabled}
                className="min-h-9 flex-1 rounded-md border border-gray-200 bg-white px-3 text-ui text-gray-800 disabled:opacity-60"
                placeholder="ops@example.com, admin@example.com"
                value={alertsDraft.emails}
                onChange={(e) => setAlertsDraft({ ...alertsDraft, emails: e.target.value })}
              />
            </div>
            {alertsError && (
              <p role="alert" className="text-caption font-semibold text-rose-600">
                {t("Could not save alert settings.", "Upozornenia sa nepodarilo uložiť.", "Az értesítéseket nem sikerült menteni.")}
              </p>
            )}
          </SettingsGroup>
        )}
      </SectionCard>

      {/* One-time Pull Token Reveal Banner */}
      {freshPullToken && (
        <div
          role="status"
          data-testid="backup-pull-token-banner"
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-ui font-bold text-amber-900">
                {t(
                  `Pull token for “${freshPullToken.destName}” — copy now`,
                  `Pull token pre „${freshPullToken.destName}“ — skopírujte teraz`,
                  `Pull token a(z) „${freshPullToken.destName}” célponthoz — másolja ki most`,
                )}
              </h4>
              <p className="text-caption text-amber-800">
                {t(
                  "This token is shown once and cannot be read again. Paste it into your Synology DSM Task Scheduler script.",
                  "Tento token sa zobrazí len raz. Vložte ho do skriptu v Synology DSM Task Scheduler.",
                  "Ez a token csak egyszer látható. Illessze be a Synology DSM feladatütemező szkriptjébe.",
                )}
              </p>
            </div>
            <button type="button" className={secondaryBtnCls} onClick={() => setFreshPullToken(null)}>
              {t("Dismiss", "Zavrieť", "Bezárás")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 truncate rounded-md border border-amber-200 bg-white px-3 py-2 font-mono text-caption text-gray-900">
              {freshPullToken.token}
            </code>
            <CopyBtn text={freshPullToken.token} t={t} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-micro font-bold uppercase tracking-wider text-amber-800">
                Synology DSM Task Scheduler
              </span>
              <CopyBtn text={buildSynologyPullScript(freshPullToken.token)} t={t} />
            </div>
            <pre className="overflow-x-auto rounded-md bg-gray-900 p-3 font-mono text-micro text-gray-100">
              {buildSynologyPullScript(freshPullToken.token)}
            </pre>
          </div>
        </div>
      )}

      {/* Card 2: Destinations */}
      <SectionCard
        testId="backup-destinations-card"
        title={t("Backup servers & cloud targets", "Zálohovacie servery a cloud ciele", "Mentési szerverek és felhő célpontok")}
        description={t(
          "Configure one or more off-site destinations (WebDAV, SFTP/FTPS, S3, Pull Token, Google Drive, OneDrive, Dropbox or local folder).",
          "Nastavte jeden alebo viac externých cieľov (WebDAV, SFTP/FTPS, S3, Pull Token, Google Drive, OneDrive, Dropbox alebo lokálny priečinok).",
          "Állítson be egy vagy több külső célpontot (WebDAV, SFTP/FTPS, S3, Pull Token, Google Drive, OneDrive, Dropbox vagy helyi mappa).",
        )}
        action={
          <button
            type="button"
            data-testid="backup-add-dest-btn"
            className={primaryBtnCls}
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus className="size-3.5" />
            {t("Add Backup Target", "Pridať cieľ zálohy", "Célpont hozzáadása")}
          </button>
        }
      >
        {destinations.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50/50 px-6 py-8 text-center">
            <p className="text-ui font-semibold text-gray-700">
              {t("No backup targets configured yet.", "Zatiaľ nie sú nastavené žiadne ciele záloh.", "Még nincs beállított mentési célpont.")}
            </p>
            <p className="mt-1 text-caption text-gray-500">
              {t(
                "Add a Synology NAS, S3 bucket, cloud drive or air-gapped pull target to start scheduled off-site backups.",
                "Pridajte Synology NAS, S3 bucket, cloud disk alebo pull cieľ na spustenie pravidelných záloh.",
                "Adjon hozzá egy Synology NAS, S3 bucket, felhő tárhely vagy pull célpontot az ütemezett mentésekhez.",
              )}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {destinations.map((dest) => {
              const encBadge =
                dest.encryptionMode === "public_key"
                  ? { label: t("Sealed", "Pečatené", "Lezárt"), cls: "bg-emerald-50 text-emerald-700" }
                  : dest.encryptionMode === "passphrase"
                    ? { label: "AES-256", cls: "bg-indigo-50 text-indigo-700" }
                    : { label: t("Plain", "Nešifrované", "Nyílt"), cls: "bg-amber-50 text-amber-800" };
              const retBadge =
                dest.retentionMode === "append_only"
                  ? t("Append-Only", "Iba pridávať", "Csak hozzáfűzés")
                  : dest.retentionMode === "gfs"
                    ? "GFS"
                    : t(`${dest.keepRemoteDays ?? 30} days`, `${dest.keepRemoteDays ?? 30} dní`, `${dest.keepRemoteDays ?? 30} nap`);
              const statusDot =
                dest.healthStatus === "ok"
                  ? "bg-emerald-500"
                  : dest.healthStatus === "stale"
                    ? "bg-amber-500"
                    : dest.healthStatus === "error"
                      ? "bg-rose-500"
                      : "bg-gray-300";
              const busy = busyDestId === dest.id;

              return (
                <div
                  key={dest.id}
                  data-testid={`backup-dest-row-${dest.id}`}
                  className={cn(
                    "flex flex-col gap-3 rounded-lg border p-4 transition-colors",
                    dest.isEnabled ? "border-gray-200 bg-white" : "border-gray-200 bg-gray-50/70 opacity-75",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn("size-2.5 shrink-0 rounded-full", statusDot)} />
                        <span className="text-body font-bold text-gray-900">{dest.name}</span>
                        <span className="rounded-md bg-gray-100 px-2 py-0.5 text-micro font-bold uppercase text-gray-700">
                          {dest.driver}
                        </span>
                        <span className={cn("rounded-md px-2 py-0.5 text-micro font-bold", encBadge.cls)}>
                          {encBadge.label}
                        </span>
                        <span className="rounded-md bg-gray-100 px-2 py-0.5 text-micro font-semibold text-gray-600">
                          {retBadge}
                        </span>
                        {dest.includeUploads && (
                          <span className="rounded-md bg-sky-50 px-2 py-0.5 text-micro font-semibold text-sky-700">
                            + uploads/
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono text-caption text-gray-500">{destinationSummary(dest)}</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-gray-500">
                        <span>
                          <strong className="text-gray-700">{t("Schedule:", "Plán:", "Ütemezés:")}</strong>{" "}
                          {scheduleLabel(dest, t)}
                        </span>
                        <span>
                          <strong className="text-gray-700">{t("Last OK:", "Posledná OK:", "Utolsó OK:")}</strong>{" "}
                          {formatDate(dest.lastOkAt, language)}
                        </span>
                        {dest.syncedFilesCount > 0 && (
                          <span>
                            <strong className="text-gray-700">{t("Files:", "Súbory:", "Fájlok:")}</strong>{" "}
                            {dest.syncedFilesCount}
                          </span>
                        )}
                      </div>
                      {dest.lastError && (
                        <p className="rounded-md bg-rose-50 px-2.5 py-1 text-micro font-semibold text-rose-700">
                          {dest.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button type="button" className={secondaryBtnCls} disabled={busy} onClick={() => handleTestDest(dest)}>
                        <ShieldCheck className="size-3.5" />
                        {t("Test", "Test", "Teszt")}
                      </button>
                      <button type="button" className={secondaryBtnCls} disabled={busy} onClick={() => handleRunNow(dest.id)}>
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                        {t("Run Now", "Spustiť", "Futtatás")}
                      </button>
                      <button type="button" className={secondaryBtnCls} disabled={busy} onClick={() => handleToggleEnabled(dest)}>
                        {dest.isEnabled ? t("Disable", "Vypnúť", "Kikapcsol") : t("Enable", "Zapnúť", "Bekapcsol")}
                      </button>
                      <button
                        type="button"
                        aria-label={t("Edit", "Upraviť", "Szerkesztés")}
                        className={secondaryBtnCls}
                        onClick={() => {
                          setEditing(dest);
                          setModalOpen(true);
                        }}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("Delete", "Odstrániť", "Törlés")}
                        className="inline-flex min-h-9 items-center justify-center rounded-md border border-rose-200 bg-white px-2.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                        disabled={busy}
                        onClick={() => handleDeleteDest(dest)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* Card 3: Run History & CLI Restore Guide */}
      <SectionCard
        testId="backup-history-card"
        title={t("Recent runs & CLI restore guide", "Posledné behy a návod na obnovenie (CLI)", "Legutóbbi futások és CLI helyreállítási útmutató")}
        description={t(
          "Latest 30 backup executions with integrity checksums and file sync statistics.",
          "Posledných 30 spustení zálohy s kontrolnými súčtami a štatistikou synchronizovaných súborov.",
          "A legutóbbi 30 mentési futás ellenőrző összegekkel és fájlszinkron statisztikákkal.",
        )}
      >
        {runs.length === 0 ? (
          <p className="text-caption text-gray-500">
            {t("No backup runs recorded yet.", "Zatiaľ neboli zaznamenané žiadne behy zálohy.", "Még nincs rögzített mentési futás.")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-gray-200">
            <table className="w-full min-w-max border-collapse text-left text-caption">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-micro font-bold uppercase tracking-wider text-gray-500">
                  <th className="px-3 py-2.5">{t("Time", "Čas", "Idő")}</th>
                  <th className="px-3 py-2.5">{t("Target", "Cieľ", "Célpont")}</th>
                  <th className="px-3 py-2.5">{t("Trigger", "Spúšťač", "Indító")}</th>
                  <th className="px-3 py-2.5">{t("Status", "Stav", "Állapot")}</th>
                  <th className="px-3 py-2.5">{t("Tables / rows", "Tabuľky / riadky", "Táblák / sorok")}</th>
                  <th className="px-3 py-2.5">{t("Files", "Súbory", "Fájlok")}</th>
                  <th className="px-3 py-2.5">{t("Size", "Veľkosť", "Méret")}</th>
                  <th className="px-3 py-2.5">{t("Duration", "Trvanie", "Időtartam")}</th>
                  <th className="px-3 py-2.5">SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {runs.slice(0, 30).map((run) => {
                  const ok = run.status === "ok" || run.status === "success";
                  const skipped = run.status === "skipped";
                  const expanded = expandedRunId === run.id;
                  return (
                    <React.Fragment key={run.id}>
                      <tr
                        className={cn(
                          "hover:bg-gray-50",
                          run.errorMessage && "cursor-pointer",
                        )}
                        onClick={() => run.errorMessage && setExpandedRunId(expanded ? null : run.id)}
                      >
                        <td className="px-3 py-2.5 whitespace-nowrap text-gray-700">{formatDate(run.startedAt, language)}</td>
                        <td className="px-3 py-2.5 font-semibold text-gray-800">{run.destinationName || run.driver}</td>
                        <td className="px-3 py-2.5 text-gray-600">{run.triggerSource}</td>
                        <td className="px-3 py-2.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-bold",
                              ok
                                ? "bg-emerald-50 text-emerald-700"
                                : skipped
                                  ? "bg-gray-100 text-gray-600"
                                  : "bg-rose-50 text-rose-700",
                            )}
                          >
                            {run.status}
                            {run.errorMessage && (expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-700">
                          {run.tableCount} / {Number(run.rowCount || 0).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-700">
                          {run.filesSynced > 0 ? `${run.filesSynced} (${formatBytes(run.filesBytes)})` : "—"}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-700">{formatBytes(run.uploadedBytes || run.rawBytes)}</td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-600">{run.durationMs ? `${run.durationMs} ms` : "—"}</td>
                        <td className="px-3 py-2.5 font-mono text-micro text-gray-500">
                          {run.sha256 ? run.sha256.slice(0, 12) : "—"}
                        </td>
                      </tr>
                      {expanded && run.errorMessage && (
                        <tr className="bg-rose-50/60">
                          <td colSpan={9} className="px-4 py-2.5 font-mono text-micro text-rose-800 break-words">
                            {run.errorMessage}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="rounded-lg border border-gray-200 bg-gray-50/60">
          <button
            type="button"
            data-testid="backup-restore-guide-toggle"
            className="flex w-full items-center justify-between px-4 py-3 text-left text-ui font-bold text-gray-800 cursor-pointer"
            onClick={() => setGuideOpen((v) => !v)}
          >
            <span className="flex items-center gap-2">
              <Terminal className="size-4 text-gray-500" />
              {t("CLI restore guide", "Návod na obnovenie cez CLI", "CLI helyreállítási útmutató")}
            </span>
            {guideOpen ? <ChevronUp className="size-4 text-gray-500" /> : <ChevronDown className="size-4 text-gray-500" />}
          </button>
          {guideOpen && (
            <div className="space-y-3 border-t border-gray-200 px-4 py-3.5 text-caption text-gray-700">
              <p>
                {t(
                  "1. Decrypt a sealed or passphrase-encrypted archive using your offline recovery key:",
                  "1. Dešifrujte zapečatenú alebo heslom chránenú zálohu pomocou vášho offline kľúča:",
                  "1. Dekódolja a lezárt vagy jelszóval védett archívumot az offline helyreállító kulccsal:",
                )}
              </p>
              <pre className="overflow-x-auto rounded-md bg-gray-900 p-3 font-mono text-micro text-gray-100">
                {"php kprnq backup decrypt <backup.sqlite.gz.seal> restored.sqlite.gz --key=koperniq-backup-recovery.pem"}
              </pre>
              <p>
                {t(
                  "2. Restore the decrypted snapshot into the CRM database (always takes a safety backup first):",
                  "2. Obnovte dešifrovanú zálohu do databázy CRM (vždy najprv vytvorí bezpečnostnú zálohu):",
                  "2. Állítsa vissza a dekódolt mentést a CRM adatbázisba (előtte biztonsági mentés készül):",
                )}
              </p>
              <pre className="overflow-x-auto rounded-md bg-gray-900 p-3 font-mono text-micro text-gray-100">
                {"php kprnq backup restore restored.sqlite.gz --i-have-a-backup"}
              </pre>
            </div>
          )}
        </div>
      </SectionCard>

      <BackupDestinationModal
        open={modalOpen}
        language={language}
        capabilities={capabilities}
        initial={editing}
        onClose={() => setModalOpen(false)}
        onSaved={async (savedDest, generatedPullToken) => {
          setModalOpen(false);
          if (generatedPullToken) {
            setFreshPullToken({ destName: savedDest.name, token: generatedPullToken });
          }
          await load();
          notifyHealthChanged();
        }}
        onRotatedToken={(_id, token) => {
          setFreshPullToken({ destName: editing?.name || "Pull Token", token });
          notifyHealthChanged();
        }}
      />
      {confirmNode}
      <SudoModal
        open={sudoOpen}
        language={language}
        onClose={() => {
          setSudoOpen(false);
          pendingSudoRef.current = null;
        }}
        onVerified={() => {
          setSudoOpen(false);
          const fn = pendingSudoRef.current;
          pendingSudoRef.current = null;
          if (fn) void fn();
        }}
      />
    </div>
  );
};
