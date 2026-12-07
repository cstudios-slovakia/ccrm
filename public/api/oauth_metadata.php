<?php
/**
 * OAuth discovery documents for the MCP gateway (see oauth_lib.php).
 *
 *   ?doc=protected-resource    RFC 9728, what api/mcp.php's 401 points to
 *   ?doc=authorization-server  RFC 8414
 *
 * .htaccess routes /.well-known/oauth-protected-resource[/...] and
 * /.well-known/oauth-authorization-server[/...] here, which is where clients look for them.
 */

require_once __DIR__ . '/oauth_lib.php';

ccrm_oauth_api_headers('GET, OPTIONS');
header('Cache-Control: public, max-age=300');

if (!ccrm_oauth_enabled()) {
    ccrm_oauth_error(404, 'not_found', 'OAuth sign-in is switched off on this server. Connect with a personal key.');
}

$doc = (string)($_GET['doc'] ?? '');
if ($doc === 'protected-resource') {
    ccrm_oauth_json(200, ccrm_oauth_protected_resource_metadata());
}
if ($doc === 'authorization-server') {
    ccrm_oauth_json(200, ccrm_oauth_authorization_server_metadata());
}
ccrm_oauth_error(404, 'not_found', 'Unknown metadata document');
