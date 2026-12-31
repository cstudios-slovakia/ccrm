import { useEffect, useMemo, useState } from "react";
import type { Task } from "../types";
import { getTasksBatchMeta, type TaskChainBatchMeta } from "../utils/advancedTasksApi";

const CHUNK_SIZE = 250;

/**
 * Fetches lightweight dependency, blocking, subtask, follow-up, and dev-spec
 * metadata for all visible CRM tasks in chunked batches.
 * Fails soft so the task list stays usable offline or in unit tests.
 */
export function useTaskChainMeta(tasks: readonly Task[]): Record<string, TaskChainBatchMeta> {
  const [meta, setMeta] = useState<Record<string, TaskChainBatchMeta>>({});
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const bump = () => setRefreshTick((t) => t + 1);
    window.addEventListener("ccrm-task-chains-updated", bump);
    return () => window.removeEventListener("ccrm-task-chains-updated", bump);
  }, []);

  const { ids, signature } = useMemo(() => {
    const filtered: string[] = [];
    const parts: string[] = [];
    for (const tk of tasks) {
      if (!tk.id || tk.externalSource === "clickup") continue;
      filtered.push(tk.id);
      parts.push(`${tk.id}:${tk.status}`);
    }
    parts.sort();
    return { ids: filtered, signature: parts.join("|") };
  }, [tasks]);

  useEffect(() => {
    if (ids.length === 0) {
      setMeta({});
      return;
    }
    let alive = true;
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      chunks.push(ids.slice(i, i + CHUNK_SIZE));
    }

    Promise.all(chunks.map((c) => getTasksBatchMeta(c).catch(() => ({} as Record<string, TaskChainBatchMeta>))))
      .then((results) => {
        if (!alive) return;
        const merged: Record<string, TaskChainBatchMeta> = {};
        for (const r of results) {
          Object.assign(merged, r);
        }
        setMeta(merged);
      })
      .catch(() => {
        if (alive) setMeta({});
      });

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, refreshTick]);

  return meta;
}
