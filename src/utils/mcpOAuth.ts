import { mcpServerUrl } from "./mcpConnect.ts";

/**
 * Frontend pieces of the MCP OAuth sign-in (backend: public/api/oauth_lib.php).
 */

/**
 * claude.ai's documented install link: it opens "Add custom connector" with the name and URL
 * filled in. The user still confirms, and Claude then runs the sign-in. Nothing secret is in it.
 */
export const buildClaudeConnectorLink = (origin: string, connectorName: string): string =>
  "https://claude.ai/customize/connectors?modal=add-custom-connector" +
  `&connectorName=${encodeURIComponent(connectorName)}` +
  `&connectorUrl=${encodeURIComponent(mcpServerUrl(origin))}`;

const AUTHORIZE_PATH = "/api/oauth_authorize.php";

/**
 * Where to go after logging in, when the login was started by the OAuth consent page
 * (`?oauth_continue=<path>`, set by oauth_authorize.php for a signed-out user). Only a same-origin
 * path to that page is accepted, so the parameter cannot be used to send someone elsewhere.
 * Returns the path + query to open, or null.
 */
export const oauthContinueTarget = (search: string, origin: string): string | null => {
  let raw: string | null;
  try {
    raw = new URLSearchParams(search).get("oauth_continue");
  } catch {
    return null;
  }
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin || !url.pathname.endsWith(AUTHORIZE_PATH)) return null;
  return url.pathname + url.search;
};
