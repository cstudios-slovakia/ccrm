import React, { useEffect, useRef, useState } from "react";
import { Activity, Check, EyeOff, Play, Square, X } from "lucide-react";
import { useTimeTracking } from "../../hooks/useTimeTracking";
import {
  normalizeRouteForDiagnostics,
  sanitizeScriptUrl,
  summarizeFrameDeltas,
} from "../../utils/perfHudState";

export interface PerfEntityCounts {
  leads: number;
  clients: number;
  projects: number;
  tasks: number;
  financialRecords: number;
  invoicesOffers: number;
  tickets: number;
  warehouseItems: number;
}

interface PerfDiagnosticsHudProps {
  getEntityCounts: () => PerfEntityCounts;
  onClose: () => void;
}

interface LoafSample {
  durationMs: number;
  blockingMs: number;
  styleAndLayoutMs: number;
  route: string;
  scripts: Array<{ source: string; fn: string; durationMs: number }>;
}

const GPU_ABLATION_STYLE_ID = "ccrm-perf-gpu-ablation";
const RECORD_SECONDS = 15;

export const PerfDiagnosticsHud: React.FC<PerfDiagnosticsHudProps> = ({ getEntityCounts, onClose }) => {
  const { running } = useTimeTracking();
  const [fps, setFps] = useState(0);
  const [p1Low, setP1Low] = useState(0);
  const [maxFrameMs, setMaxFrameMs] = useState(0);
  const [longTasks, setLongTasks] = useState(0);
  const [domNodes, setDomNodes] = useState(0);
  const [heapMb, setHeapMb] = useState<number | null>(null);
  const [gpuEffectsOff, setGpuEffectsOff] = useState(false);
  const [recordingLeft, setRecordingLeft] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const recordingRef = useRef<{
    active: boolean;
    startedAt: number;
    deltas: number[];
    loafs: LoafSample[];
    routes: string[];
  }>({ active: false, startedAt: 0, deltas: [], loafs: [], routes: [] });

  const getCountsRef = useRef(getEntityCounts);
  getCountsRef.current = getEntityCounts;
  const timerCountRef = useRef(running.length);
  timerCountRef.current = running.length;

  useEffect(() => {
    const existing = document.getElementById(GPU_ABLATION_STYLE_ID);
    if (gpuEffectsOff) {
      if (!existing) {
        const style = document.createElement("style");
        style.id = GPU_ABLATION_STYLE_ID;
        style.textContent = [
          "* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }",
          ".aurora-blob, .aurora-blob-layer { animation-play-state: paused !important; display: none !important; }",
        ].join("\n");
        document.head.appendChild(style);
      }
    } else if (existing) {
      existing.remove();
    }
    return () => {
      document.getElementById(GPU_ABLATION_STYLE_ID)?.remove();
    };
  }, [gpuEffectsOff]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let windowDeltas: number[] = [];
    let longTaskCount = 0;

    const onFrame = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      if (dt > 0 && dt < 5000) {
        windowDeltas.push(dt);
        if (recordingRef.current.active) {
          recordingRef.current.deltas.push(dt);
        }
      }
      rafId = requestAnimationFrame(onFrame);
    };
    rafId = requestAnimationFrame(onFrame);

    let loafObserver: PerformanceObserver | null = null;
    let ltObserver: PerformanceObserver | null = null;
    try {
      const supported =
        (PerformanceObserver as unknown as { supportedEntryTypes?: string[] }).supportedEntryTypes ?? [];
      if (supported.includes("long-animation-frame")) {
        loafObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & {
              blockingDuration?: number;
              styleAndLayoutStart?: number;
              scripts?: Array<{ sourceURL?: string; invoker?: string; sourceFunctionName?: string; duration?: number }>;
            }
          >) {
            if (entry.duration >= 50) longTaskCount++;
            if (recordingRef.current.active && recordingRef.current.loafs.length < 120) {
              const styleMs =
                entry.styleAndLayoutStart && entry.styleAndLayoutStart > 0
                  ? Math.max(0, entry.startTime + entry.duration - entry.styleAndLayoutStart)
                  : 0;
              recordingRef.current.loafs.push({
                durationMs: Math.round(entry.duration * 10) / 10,
                blockingMs: Math.round((entry.blockingDuration ?? 0) * 10) / 10,
                styleAndLayoutMs: Math.round(styleMs * 10) / 10,
                route: normalizeRouteForDiagnostics(window.location.hash),
                scripts: (entry.scripts ?? []).slice(0, 4).map((s) => ({
                  source: sanitizeScriptUrl(s.sourceURL),
                  fn: String(s.sourceFunctionName || s.invoker || "anonymous").slice(0, 80),
                  durationMs: Math.round((s.duration ?? 0) * 10) / 10,
                })),
              });
            }
          }
        });
        loafObserver.observe({ type: "long-animation-frame", buffered: false });
      } else if (supported.includes("longtask")) {
        ltObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            longTaskCount++;
            if (recordingRef.current.active && recordingRef.current.loafs.length < 120) {
              recordingRef.current.loafs.push({
                durationMs: Math.round(entry.duration * 10) / 10,
                blockingMs: Math.round(Math.max(0, entry.duration - 50) * 10) / 10,
                styleAndLayoutMs: 0,
                route: normalizeRouteForDiagnostics(window.location.hash),
                scripts: [],
              });
            }
          }
        });
        ltObserver.observe({ type: "longtask", buffered: false });
      }
    } catch {
      /* observer unsupported */
    }

    const onHash = () => {
      if (recordingRef.current.active) {
        const norm = normalizeRouteForDiagnostics(window.location.hash);
        const list = recordingRef.current.routes;
        if (list[list.length - 1] !== norm) list.push(norm);
      }
    };
    window.addEventListener("hashchange", onHash);

    const ticker = window.setInterval(() => {
      const stats = summarizeFrameDeltas(windowDeltas);
      windowDeltas = [];
      setFps(stats.avgFps);
      setP1Low(stats.p1LowFps);
      setMaxFrameMs(stats.maxFrameMs);
      setLongTasks(longTaskCount);
      setDomNodes(document.getElementsByTagName("*").length);
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      setHeapMb(mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null);
    }, 1000);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(ticker);
      window.removeEventListener("hashchange", onHash);
      loafObserver?.disconnect();
      ltObserver?.disconnect();
    };
  }, []);

  const downloadFallback = (json: string) => {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `koperniq-perf-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportSnapshot = () => {
    const rec = recordingRef.current;
    rec.active = false;
    setRecordingLeft(null);
    const frameStats = summarizeFrameDeltas(rec.deltas);
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const payload = {
      schema: "koperniq-perf-snapshot-v1",
      capturedAt: new Date().toISOString(),
      durationSec: Math.round(((Date.now() - rec.startedAt) / 1000) * 10) / 10,
      environment: {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        dpr: window.devicePixelRatio || 1,
        cores: navigator.hardwareConcurrency || null,
        gpuEffectsDisabled: gpuEffectsOff,
        activeTimersCount: timerCountRef.current,
      },
      entityCounts: getCountsRef.current(),
      routesVisited: rec.routes,
      domNodesEnd: document.getElementsByTagName("*").length,
      heapMbEnd: mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null,
      frames: frameStats,
      worstLongAnimationFrames: [...rec.loafs].sort((a, b) => b.durationMs - a.durationMs).slice(0, 20),
    };
    const json = JSON.stringify(payload, null, 2);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(json).then(
        () => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 3000);
        },
        () => downloadFallback(json)
      );
    } else {
      downloadFallback(json);
    }
  };

  useEffect(() => {
    if (recordingLeft === null) return;
    if (recordingLeft <= 0) {
      exportSnapshot();
      return;
    }
    const id = window.setTimeout(() => setRecordingLeft((n) => (n !== null ? n - 1 : null)), 1000);
    return () => window.clearTimeout(id);
  }, [recordingLeft]); // eslint-disable-line react-hooks/exhaustive-deps

  const startRecording = () => {
    recordingRef.current = {
      active: true,
      startedAt: Date.now(),
      deltas: [],
      loafs: [],
      routes: [normalizeRouteForDiagnostics(window.location.hash)],
    };
    setCopied(false);
    setRecordingLeft(RECORD_SECONDS);
  };

  const fpsTone =
    fps === 0 ? "text-slate-300" : fps < 30 ? "text-rose-400" : fps < 50 ? "text-amber-300" : "text-emerald-400";

  return (
    <aside
      data-testid="perf-diagnostics-hud"
      className="fixed bottom-4 left-4 z-[99999] rounded-xl border border-slate-700 bg-slate-950/95 text-slate-100 shadow-2xl px-3 py-2.5 space-y-2 select-none max-w-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-caption font-bold">
          <Activity className="size-3.5 text-emerald-400" />
          <span>Perf HUD</span>
          <span className="text-micro font-mono text-slate-400">
            {normalizeRouteForDiagnostics(window.location.hash)}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close Perf HUD"
          className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 font-mono text-micro">
        <div className="rounded bg-slate-900 px-2 py-1 border border-slate-800">
          <div className="text-slate-400">FPS / 1%L</div>
          <div className={`font-bold ${fpsTone}`}>
            {fps} / {p1Low}
          </div>
        </div>
        <div className="rounded bg-slate-900 px-2 py-1 border border-slate-800">
          <div className="text-slate-400">Max / LT</div>
          <div className="font-bold text-slate-100">
            {maxFrameMs}ms / {longTasks}
          </div>
        </div>
        <div className="rounded bg-slate-900 px-2 py-1 border border-slate-800">
          <div className="text-slate-400">DOM / MB</div>
          <div className="font-bold text-slate-100">
            {domNodes.toLocaleString()}
            {heapMb !== null ? ` / ${heapMb}` : ""}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setGpuEffectsOff((v) => !v)}
          data-testid="perf-hud-gpu-toggle"
          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-micro font-semibold cursor-pointer ${
            gpuEffectsOff
              ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
              : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
          }`}
        >
          <EyeOff className="size-3" />
          <span>{gpuEffectsOff ? "Blur/Aurora OFF" : "Pause Blur/Aurora"}</span>
        </button>

        {recordingLeft !== null ? (
          <button
            type="button"
            onClick={exportSnapshot}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500 bg-rose-500/20 text-rose-200 text-micro font-semibold cursor-pointer"
          >
            <Square className="size-3" />
            <span>Stop & Copy ({recordingLeft}s)</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={startRecording}
            data-testid="perf-hud-record-button"
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-500 bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 text-micro font-semibold cursor-pointer"
          >
            {copied ? <Check className="size-3 text-emerald-400" /> : <Play className="size-3" />}
            <span>{copied ? "Copied JSON (no PII)" : "Record 15s & Copy"}</span>
          </button>
        )}
      </div>
    </aside>
  );
};

export default PerfDiagnosticsHud;
