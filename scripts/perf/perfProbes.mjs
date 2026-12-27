/**
 * Runtime browser probes injected into Playwright via page.addInitScript()
 * plus CDP Performance.getMetrics helpers. Zero app code modifications required.
 */

export function summarizeFrameDeltas(deltasMs) {
  const valid = deltasMs.filter((d) => Number.isFinite(d) && d > 0 && d < 10_000);
  if (valid.length === 0) {
    return { frames: 0, avgFps: 0, p1LowFps: 0, p95FrameMs: 0, maxFrameMs: 0, framesOver20ms: 0, framesOver50ms: 0 };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const total = valid.reduce((a, b) => a + b, 0);
  const avgMs = total / valid.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  let over20 = 0;
  let over50 = 0;
  for (const d of valid) {
    if (d > 20) over20++;
    if (d > 50) over50++;
  }
  return {
    frames: valid.length,
    avgFps: Math.round((1000 / avgMs) * 10) / 10,
    p1LowFps: Math.round((1000 / p99) * 10) / 10,
    p95FrameMs: Math.round(p95 * 10) / 10,
    maxFrameMs: Math.round(sorted[sorted.length - 1] * 10) / 10,
    framesOver20ms: over20,
    framesOver50ms: over50,
  };
}

/**
 * Installs before React boots:
 * - rAF frame-delta collector
 * - Chromium long-animation-frame (LoAF) & longtask observers
 * - Lightweight React Fiber commit profiler (counts commits + top components)
 * - Optional MutationObserver killer for Ablation C
 */
export function buildInitProbeScript({ disableWorkspaceObserver = false } = {}) {
  return `
(() => {
  const state = {
    deltas: [],
    loafs: [],
    longTasks: [],
    commits: 0,
    fibersMutated: 0,
    componentHits: Object.create(null),
    lastTs: performance.now(),
    windowStart: performance.now(),
  };

  if (${disableWorkspaceObserver ? "true" : "false"}) {
    const origObserve = MutationObserver.prototype.observe;
    MutationObserver.prototype.observe = function (target, opts) {
      if (target && (target.matches?.("main.workspace") || target.tagName === "MAIN") && opts?.subtree && opts?.childList) {
        return;
      }
      return origObserve.call(this, target, opts);
    };
  }

  // Install React DevTools hook shim before React mounts to count commits + top fibers
  const existingHook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const getFiberName = (fiber) => {
    try {
      const t = fiber?.type;
      if (!t) return null;
      if (typeof t === "string") return null;
      return t.displayName || t.name || t.render?.displayName || t.render?.name || null;
    } catch { return null; }
  };
  const walkMutated = (fiber, depth, limit) => {
    if (!fiber || depth > 24 || limit.count <= 0) return;
    if (
      fiber.alternate &&
      fiber.child === fiber.alternate.child &&
      (fiber.lanes || 0) === 0 &&
      (fiber.childLanes || 0) === 0
    ) {
      if (fiber.sibling) walkMutated(fiber.sibling, depth, limit);
      return;
    }
    limit.count--;
    const flags = fiber.flags || fiber.effectTag || 0;
    const subtreeFlags = fiber.subtreeFlags || 0;
    if ((flags & 0b11101110) !== 0) {
      state.fibersMutated++;
      const name = getFiberName(fiber);
      if (name) state.componentHits[name] = (state.componentHits[name] || 0) + 1;
    } else if (depth <= 2) {
      const name = getFiberName(fiber);
      if (name) state.componentHits[name] = (state.componentHits[name] || 0) + 1;
    }
    if ((subtreeFlags !== 0 || depth <= 4) && fiber.child) {
      walkMutated(fiber.child, depth + 1, limit);
    }
    if (fiber.sibling) walkMutated(fiber.sibling, depth, limit);
  };

  if (!existingHook) {
    let nextId = 1;
    const renderers = new Map();
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      isDisabled: false,
      supportsFiber: true,
      renderers,
      inject(renderer) {
        const id = nextId++;
        renderers.set(id, renderer);
        return id;
      },
      onScheduleFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot(_id, root) {
        state.commits++;
        try {
          if (root?.current) walkMutated(root.current, 0, { count: 400 });
        } catch {}
      },
    };
  } else if (typeof existingHook.onCommitFiberRoot === "function") {
    const orig = existingHook.onCommitFiberRoot.bind(existingHook);
    existingHook.onCommitFiberRoot = function (...args) {
      state.commits++;
      try {
        if (args[1]?.current) walkMutated(args[1].current, 0, { count: 400 });
      } catch {}
      return orig(...args);
    };
  }

  // rAF frame delta sampler
  const onFrame = (now) => {
    const dt = now - state.lastTs;
    state.lastTs = now;
    if (dt > 0 && dt < 10000) state.deltas.push(dt);
    requestAnimationFrame(onFrame);
  };
  requestAnimationFrame(onFrame);

  // LoAF & longtask observers
  try {
    const supported = PerformanceObserver.supportedEntryTypes || [];
    if (supported.includes("long-animation-frame")) {
      const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const styleMs = e.styleAndLayoutStart > 0 ? Math.max(0, e.startTime + e.duration - e.styleAndLayoutStart) : 0;
          if (state.loafs.length < 150) {
            state.loafs.push({
              durationMs: Math.round(e.duration * 10) / 10,
              blockingMs: Math.round((e.blockingDuration || 0) * 10) / 10,
              styleAndLayoutMs: Math.round(styleMs * 10) / 10,
              scripts: (e.scripts || []).slice(0, 4).map((s) => ({
                source: (() => { try { return new URL(s.sourceURL || "", location.href).pathname.replace(/^\\/+/, ""); } catch { return String(s.sourceURL || "inline"); } })(),
                fn: String(s.sourceFunctionName || s.invoker || "anonymous").slice(0, 80),
                durationMs: Math.round((s.duration || 0) * 10) / 10,
              })),
            });
          }
        }
      });
      obs.observe({ type: "long-animation-frame", buffered: false });
    }
    if (supported.includes("longtask")) {
      const obs2 = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (state.longTasks.length < 150) {
            state.longTasks.push(Math.round(e.duration * 10) / 10);
          }
        }
      });
      obs2.observe({ type: "longtask", buffered: false });
    }
  } catch {}

  window.__CCRM_PERF__ = {
    reset() {
      state.deltas = [];
      state.loafs = [];
      state.longTasks = [];
      state.commits = 0;
      state.fibersMutated = 0;
      state.componentHits = Object.create(null);
      state.lastTs = performance.now();
      state.windowStart = performance.now();
    },
    snapshot() {
      const elapsedSec = Math.max(0.05, (performance.now() - state.windowStart) / 1000);
      const topComponents = Object.entries(state.componentHits)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({ name, count }));
      const totalBlockingMs = state.loafs.reduce((s, l) => s + l.blockingMs, 0);
      const totalStyleLayoutMs = state.loafs.reduce((s, l) => s + l.styleAndLayoutMs, 0);
      return {
        elapsedSec: Math.round(elapsedSec * 100) / 100,
        deltas: state.deltas.slice(),
        commits: state.commits,
        commitsPerSec: Math.round((state.commits / elapsedSec) * 100) / 100,
        fibersMutated: state.fibersMutated,
        topComponents,
        loafCount: state.loafs.length,
        totalBlockingMs: Math.round(totalBlockingMs * 10) / 10,
        totalStyleLayoutMs: Math.round(totalStyleLayoutMs * 10) / 10,
        worstLoafs: state.loafs.slice().sort((a, b) => b.durationMs - a.durationMs).slice(0, 5),
        longTaskCount: state.longTasks.length,
        domNodes: document.getElementsByTagName("*").length,
      };
    },
  };
})();
`;
}

export async function readCdpMetrics(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    nodes: Math.round(map.Nodes || 0),
    listeners: Math.round(map.JSEventListeners || 0),
    layoutCount: Math.round(map.LayoutCount || 0),
    layoutMs: Math.round((map.LayoutDuration || 0) * 1000 * 10) / 10,
    recalcStyleMs: Math.round((map.RecalcStyleDuration || 0) * 1000 * 10) / 10,
    scriptMs: Math.round((map.ScriptDuration || 0) * 1000 * 10) / 10,
    taskMs: Math.round((map.TaskDuration || 0) * 1000 * 10) / 10,
    heapMb: Math.round(((map.JSHeapUsedSize || 0) / (1024 * 1024)) * 10) / 10,
  };
}

export function diffCdpMetrics(before, after) {
  return {
    nodes: after.nodes,
    listeners: after.listeners,
    heapMb: after.heapMb,
    layoutCount: after.layoutCount - before.layoutCount,
    layoutMs: Math.round((after.layoutMs - before.layoutMs) * 10) / 10,
    recalcStyleMs: Math.round((after.recalcStyleMs - before.recalcStyleMs) * 10) / 10,
    scriptMs: Math.round((after.scriptMs - before.scriptMs) * 10) / 10,
    taskMs: Math.round((after.taskMs - before.taskMs) * 10) / 10,
  };
}
