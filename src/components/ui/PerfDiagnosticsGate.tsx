import React, { lazy, Suspense, useEffect, useState } from "react";
import { PERF_HUD_STORAGE_KEY, resolvePerfHudEnabled } from "../../utils/perfHudState";
import type { PerfEntityCounts } from "./PerfDiagnosticsHud";

const LazyPerfDiagnosticsHud = lazy(() => import("./PerfDiagnosticsHud"));

/**
 * Zero-cost gate for the opt-in `?perf=1` Performance Diagnostics HUD.
 * Normal sessions never download or mount PerfDiagnosticsHud.
 */
export const PerfDiagnosticsGate: React.FC<{ getEntityCounts: () => PerfEntityCounts }> = ({ getEntityCounts }) => {
  const [enabled, setEnabled] = useState(() =>
    typeof window !== "undefined"
      ? resolvePerfHudEnabled(window.location.search, window.location.hash, window.localStorage)
      : false
  );

  useEffect(() => {
    const sync = () =>
      setEnabled(resolvePerfHudEnabled(window.location.search, window.location.hash, window.localStorage));
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  if (!enabled) return null;

  return (
    <Suspense fallback={null}>
      <LazyPerfDiagnosticsHud
        getEntityCounts={getEntityCounts}
        onClose={() => {
          try {
            window.localStorage.removeItem(PERF_HUD_STORAGE_KEY);
          } catch {
            /* ignore */
          }
          setEnabled(false);
        }}
      />
    </Suspense>
  );
};
