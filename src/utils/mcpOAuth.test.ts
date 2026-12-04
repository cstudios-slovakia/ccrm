import assert from "node:assert/strict";
import test from "node:test";
import { buildClaudeConnectorLink, oauthContinueTarget } from "./mcpOAuth.ts";

const ORIGIN = "https://crm.example.com";

test("Claude install link: documented parameters, URL and name percent-encoded", () => {
  const link = new URL(buildClaudeConnectorLink(ORIGIN, "Lapidea (Koperniq)"));
  assert.equal(link.origin + link.pathname, "https://claude.ai/customize/connectors");
  assert.equal(link.searchParams.get("modal"), "add-custom-connector");
  assert.equal(link.searchParams.get("connectorName"), "Lapidea (Koperniq)");
  assert.equal(link.searchParams.get("connectorUrl"), "https://crm.example.com/api/mcp.php");
  assert.ok(buildClaudeConnectorLink(ORIGIN, "A & B").includes("connectorName=A%20%26%20B"));
});

test("oauth_continue: the consent page on this origin is followed", () => {
  const back = "/api/oauth_authorize.php?client_id=kpc_1&state=x%20y";
  assert.equal(oauthContinueTarget("?oauth_continue=" + encodeURIComponent(back), ORIGIN), back);
  // An installation in a folder.
  const nested = "/crm/api/oauth_authorize.php?client_id=kpc_1";
  assert.equal(oauthContinueTarget("?oauth_continue=" + encodeURIComponent(nested), ORIGIN), nested);
});

test("oauth_continue: anything else is ignored", () => {
  for (const bad of [
    "",
    "?oauth_continue=",
    "?oauth_continue=https%3A%2F%2Fevil.example%2Fapi%2Foauth_authorize.php",
    "?oauth_continue=%2F%2Fevil.example%2Fapi%2Foauth_authorize.php",
    "?oauth_continue=%2F%5Cevil.example%2Fapi%2Foauth_authorize.php",
    "?oauth_continue=%2Fapi%2Fsync.php",
    "?oauth_continue=javascript%3Aalert(1)",
    "?oauth_continue=%2Fapi%2Foauth_authorize.php.evil",
  ]) {
    assert.equal(oauthContinueTarget(bad, ORIGIN), null, bad);
  }
});
