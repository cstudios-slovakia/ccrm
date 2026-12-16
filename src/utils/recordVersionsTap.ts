// Every response of this page passes through here. A request the tab itself made to any endpoint that bumps a
// record (approve a scope, convert an order, snooze a lead, a workflow a save started) announces the records it
// moved in `X-Record-Versions` (api/record_versions.php, from ccrm_bump_version, so no endpoint can forget).
// The tab then drops its version of those records: the server holds something the tab has not seen, and a base it
// kept would refuse the person's next edit of the same record. Its next save goes without a base, as before record
// versions, and the answer brings the fresh one. One place, no per-endpoint code.
import { dropAnnouncedVersions, recordVersionStore } from "./recordVersions.ts";

const MARK = "__ccrmRecordVersionTap";

export function installRecordVersionTap(target: { fetch?: typeof fetch; [MARK]?: boolean } = globalThis as never): void {
  if (!target || typeof target.fetch !== "function" || target[MARK]) return;
  const original = target.fetch.bind(target);
  target.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await original(...args);
    try {
      const header = res.headers?.get?.("X-Record-Versions");
      if (header) recordVersionStore.current = dropAnnouncedVersions(recordVersionStore.current, header);
    } catch { /* a header that cannot be read changes nothing */ }
    return res;
  };
  target[MARK] = true;
}
