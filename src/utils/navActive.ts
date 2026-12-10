/**
 * Detail routes whose hash does not start with their module's id (`#client-Name` belongs to
 * `clients`). Routes of the form `#module/id` need no entry.
 */
const DETAIL_PREFIXES: Record<string, string[]> = {
  clients: ["client-"],
  tasks: ["task-"],
  leads: ["lead-"],
  projects: ["project-"],
  employees: ["employee-"],
  orders: ["order-"],
  tickets: ["ticket-"],
};

/**
 * Whether a navigation entry (dock, sidebar, start menu) is the one for the route on screen:
 * the module itself, any of its sub-routes or query variants, and its detail routes.
 * One rule for every menu, so a client detail lights up "Clients" everywhere.
 */
export function isNavItemActive(itemId: string, activeTab: string): boolean {
  if (!itemId) return false;
  if (activeTab === itemId || activeTab.startsWith(itemId + "/") || activeTab.startsWith(itemId + "?")) return true;
  return (DETAIL_PREFIXES[itemId] ?? []).some((p) => activeTab.startsWith(p));
}
