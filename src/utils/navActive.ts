/**
 * Detail routes whose hash does not start with their module's id (`#client-Name` belongs to
 * `clients`, `#user-Name` is a user opened from Settings → Users). Routes of the form
 * `#module/id` need no entry.
 */
const DETAIL_PREFIXES: Record<string, string[]> = {
  clients: ["client-"],
  tasks: ["task-"],
  leads: ["lead-"],
  projects: ["project-"],
  employees: ["employee-"],
  orders: ["order-"],
  tickets: ["ticket-"],
  settings: ["user-"],
};

/**
 * Whether a navigation entry (dock, sidebar, start menu, mobile dock) is the one for the route on
 * screen: the module itself, any of its sub-routes or query variants, and its detail routes.
 * One rule for every menu, so a client detail lights up "Clients" everywhere. The module part is
 * compared without case: a typed or bookmarked `#Tickets/5` keeps its case in the route.
 */
export function isNavItemActive(itemId: string, activeTab: string): boolean {
  if (!itemId) return false;
  const id = itemId.toLowerCase();
  const tab = activeTab.toLowerCase();
  if (tab === id || tab.startsWith(id + "/") || tab.startsWith(id + "?")) return true;
  return (DETAIL_PREFIXES[itemId] ?? []).some((p) => tab.startsWith(p));
}
