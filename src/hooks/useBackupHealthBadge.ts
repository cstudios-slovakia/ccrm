import { useCallback, useEffect, useState } from "react";

export interface BackupBadgeTarget {
  id: string;
  name: string;
  status: "stale" | "error";
  message: string;
}

export interface SecurityBadgeAlert {
  kind: "lockdown" | "file_integrity" | "audit_chain" | "canary";
  severity: "error" | "stale";
  message: string;
  href: string;
}

export interface BackupHealthBadgeState {
  unhealthyCount: number;
  worstStatus: "ok" | "stale" | "error" | "none";
  targets: BackupBadgeTarget[];
  securityAlerts: SecurityBadgeAlert[];
  lockdownActive: boolean;
}

export const BACKUP_HEALTH_EVENT = "ccrm:backup-health-changed";

const POLL_MS = 5 * 60 * 1000;
const EMPTY: BackupHealthBadgeState = {
  unhealthyCount: 0,
  worstStatus: "none",
  targets: [],
  securityAlerts: [],
  lockdownActive: false,
};

/**
 * Polls `/api/backups.php?action=badge` every 5 minutes for administrators only,
 * skips background tabs, and refreshes immediately on `ccrm:backup-health-changed`.
 */
export function useBackupHealthBadge(isAdmin: boolean): BackupHealthBadgeState {
  const [state, setState] = useState<BackupHealthBadgeState>(EMPTY);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch("/api/backups.php?action=badge", { credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || data.success !== true || data.isAdmin === false) {
        setState(EMPTY);
        return;
      }
      const unhealthyCount = Math.max(0, Number(data.unhealthyCount) || 0);
      const rawWorst = String(data.worstStatus || "none");
      const worstStatus =
        rawWorst === "ok" || rawWorst === "stale" || rawWorst === "error" || rawWorst === "none"
          ? rawWorst
          : "none";
      const targets = Array.isArray(data.targets)
        ? data.targets.filter((x: unknown): x is BackupBadgeTarget => !!x && typeof x === "object")
        : [];
      const securityAlerts = Array.isArray(data.securityAlerts)
        ? data.securityAlerts.filter((x: unknown): x is SecurityBadgeAlert => !!x && typeof x === "object")
        : [];
      const lockdownActive = Boolean(data.lockdownActive);
      setState({ unhealthyCount, worstStatus, targets, securityAlerts, lockdownActive });
    } catch {
      // Transient network error: keep previous state until next poll.
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) {
      setState(EMPTY);
      return;
    }

    let cancelled = false;
    const safeLoad = () => {
      if (!cancelled) void load();
    };

    safeLoad();

    const interval = window.setInterval(() => {
      if (!document.hidden) safeLoad();
    }, POLL_MS);

    const onVisibility = () => {
      if (!document.hidden) safeLoad();
    };
    const onHealthChanged = () => safeLoad();

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(BACKUP_HEALTH_EVENT, onHealthChanged);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(BACKUP_HEALTH_EVENT, onHealthChanged);
    };
  }, [isAdmin, load]);

  return state;
}
