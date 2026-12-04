<?php
/**
 * MCP protocol layer of the gateway (mcp.php): which spec revision a request speaks, and the
 * JSON-RPC answer to it. The tools themselves are untouched by the revision; mcp.php hands them in
 * through $ctx.
 *
 * One URL serves two eras ("dual-era" in the spec's Versioning and Compatibility page):
 *
 *   legacy  2024-11-05 ... 2025-11-25. The client opens with `initialize`. Everything a legacy
 *           client receives is what the gateway always sent (same codes, same HTTP statuses), so a
 *           stored connection keeps working; the one change is that `initialize` now answers with
 *           the version the client asked for instead of always "2024-11-05".
 *   modern  2026-07-28. No handshake and no session: every request names its version in
 *           params._meta and repeats it, with the method and the tool name, in HTTP headers.
 *           New here: `server/discover`, `resultType` on every result, cache hints on lists, the
 *           -3202x error codes with HTTP 400/404.
 *
 * A request is modern when it carries the per-request version (in `_meta` or as a 2026+ header) or
 * is `server/discover`; `initialize` and everything else is legacy.
 *
 * Pure on purpose: no database, no globals, no output. Checked over real HTTP by
 * scripts/probe-mcp/protocol.mjs (`npm run test:mcp -- --only=protocol`).
 */

const MCP_MODERN_VERSIONS = ['2026-07-28'];
const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
/** What `initialize` answered before negotiation existed; still the answer to a client that names no version. */
const MCP_LEGACY_DEFAULT_VERSION = '2024-11-05';

const MCP_META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const MCP_META_CLIENT_CAPS = 'io.modelcontextprotocol/clientCapabilities';
const MCP_META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

const MCP_ERR_HEADER_MISMATCH = -32020;
const MCP_ERR_UNSUPPORTED_VERSION = -32022;

/** How long a client may reuse `server/discover` and `tools/list` (a hint; permissions are checked on every call anyway). */
const MCP_CACHE_TTL_MS = 300000;

/**
 * serverInfo.name stays "ccrm-mcp-server" on purpose: it is the one identifier clients may have
 * stored, so renaming it could force a reconnect (docs/BRANDING.md).
 */
function mcp_proto_server_info(): array {
    return ['name' => 'ccrm-mcp-server', 'version' => '1.0.0'];
}

function mcp_proto_supported_versions(): array {
    return array_merge(MCP_MODERN_VERSIONS, MCP_LEGACY_VERSIONS);
}

/** The version `initialize` answers with: the client's own when we speak it, else our newest legacy one. */
function mcp_proto_negotiate_legacy($requested): string {
    if (!is_string($requested) || $requested === '') return MCP_LEGACY_DEFAULT_VERSION;
    return in_array($requested, MCP_LEGACY_VERSIONS, true) ? $requested : MCP_LEGACY_VERSIONS[0];
}

function mcp_proto_params(array $rpc): array {
    return is_array($rpc['params'] ?? null) ? $rpc['params'] : [];
}

function mcp_proto_meta(array $rpc): array {
    $params = mcp_proto_params($rpc);
    return is_array($params['_meta'] ?? null) ? $params['_meta'] : [];
}

/** $headers: lower-case names ('mcp-protocol-version', 'mcp-method', 'mcp-name') => raw value or null. */
function mcp_proto_header(array $headers, string $name): string {
    return trim((string)($headers[$name] ?? ''));
}

function mcp_proto_is_modern(array $rpc, array $headers): bool {
    $method = (string)($rpc['method'] ?? '');
    if ($method === 'initialize') return false;
    if ($method === 'server/discover') return true;
    if (array_key_exists(MCP_META_VERSION, mcp_proto_meta($rpc))) return true;
    // Legacy clients (2025-06-18 and later) send this header too, with their negotiated version.
    $header = mcp_proto_header($headers, 'mcp-protocol-version');
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $header) === 1 && strcmp($header, MCP_MODERN_VERSIONS[0]) >= 0;
}

/**
 * Mcp-Name travels as `=?base64?<utf-8 bytes>?=` when the value is not plain ASCII (or looks like
 * that sentinel itself); the header is compared decoded.
 */
function mcp_proto_decode_header_value(string $value): string {
    if (preg_match('/^=\?base64\?(.*)\?=$/s', $value, $m) === 1) {
        $decoded = base64_decode($m[1], true);
        if ($decoded !== false) return $decoded;
    }
    return $value;
}

/** ['status' => HTTP status, 'body' => JSON-RPC message or null for "no body"]. */
function mcp_proto_reply(int $status, ?array $body): array {
    return ['status' => $status, 'body' => $body];
}

function mcp_proto_error(int $status, $id, int $code, string $message, ?array $data = null): array {
    $error = ['code' => $code, 'message' => $message];
    if ($data !== null) $error['data'] = $data;
    return mcp_proto_reply($status, ['jsonrpc' => '2.0', 'id' => $id, 'error' => $error]);
}

/**
 * The checks every modern request passes before it is dispatched: the required `_meta` fields, a
 * version we speak, and headers that repeat the body. Returns the error reply, or null when valid.
 * All of these are HTTP 400 with a JSON-RPC body: a client tells a modern server from an old one
 * by that body, so a bare 400 would send it back to `initialize`.
 */
function mcp_proto_validate_modern(array $rpc, array $headers): ?array {
    $id = $rpc['id'] ?? null;
    $method = (string)($rpc['method'] ?? '');
    $params = mcp_proto_params($rpc);
    $meta = mcp_proto_meta($rpc);

    $version = $meta[MCP_META_VERSION] ?? null;
    if (!is_string($version) || $version === '') {
        return mcp_proto_error(400, $id, -32602, 'Invalid params: _meta["' . MCP_META_VERSION . '"] is required');
    }
    if (!in_array($version, MCP_MODERN_VERSIONS, true)) {
        return mcp_proto_error(400, $id, MCP_ERR_UNSUPPORTED_VERSION, 'Unsupported protocol version', [
            'supported' => mcp_proto_supported_versions(),
            'requested' => $version,
        ]);
    }
    if (!is_array($meta[MCP_META_CLIENT_CAPS] ?? null)) {
        return mcp_proto_error(400, $id, -32602, 'Invalid params: _meta["' . MCP_META_CLIENT_CAPS . '"] is required (an empty object is enough)');
    }

    $mismatch = fn(string $text) => mcp_proto_error(400, $id, MCP_ERR_HEADER_MISMATCH, 'Header mismatch: ' . $text);

    $headerVersion = mcp_proto_header($headers, 'mcp-protocol-version');
    if ($headerVersion === '') return $mismatch('the MCP-Protocol-Version header is required');
    if ($headerVersion !== $version) {
        return $mismatch("MCP-Protocol-Version header value '{$headerVersion}' does not match body value '{$version}'");
    }

    $headerMethod = mcp_proto_header($headers, 'mcp-method');
    if ($headerMethod === '') return $mismatch('the Mcp-Method header is required');
    if ($headerMethod !== $method) {
        return $mismatch("Mcp-Method header value '{$headerMethod}' does not match body value '{$method}'");
    }

    if ($method === 'tools/call') {
        $headerName = mcp_proto_decode_header_value(mcp_proto_header($headers, 'mcp-name'));
        if ($headerName === '') return $mismatch('the Mcp-Name header is required for tools/call');
        $name = $params['name'] ?? null;
        if (is_string($name) && $headerName !== $name) {
            return $mismatch("Mcp-Name header value '{$headerName}' does not match body value '{$name}'");
        }
    }
    return null;
}

/**
 * Answers one JSON-RPC message in whichever era it speaks.
 *
 * $ctx (all from mcp.php, already bound to the key owner):
 *   instructions : string for the `instructions` field
 *   tools        : fn(): array            the tool definitions this key may call
 *   known        : fn(string): bool       the tool exists at all
 *   allowed      : fn(string): bool       this key may call it
 *   refusal      : fn(string): string     "Forbidden: this key may not call X (why)."
 *   call         : fn(string, array): array{text: string, isError: bool}   runs the tool, never throws
 */
function mcp_proto_handle(array $rpc, array $headers, array $ctx): array {
    return mcp_proto_is_modern($rpc, $headers)
        ? mcp_proto_handle_modern($rpc, $headers, $ctx)
        : mcp_proto_handle_legacy($rpc, $ctx);
}

function mcp_proto_handle_legacy(array $rpc, array $ctx): array {
    $id = $rpc['id'] ?? null;
    $method = $rpc['method'] ?? '';
    $params = mcp_proto_params($rpc);
    $result = fn($value) => mcp_proto_reply(200, ['jsonrpc' => '2.0', 'id' => $id, 'result' => $value]);

    switch ($method) {
        case 'initialize':
            return $result([
                'protocolVersion' => mcp_proto_negotiate_legacy($params['protocolVersion'] ?? null),
                'capabilities' => ['tools' => ['listChanged' => false]],
                'serverInfo' => mcp_proto_server_info(),
                // Optional field, ignored by clients that do not use it: tells the assistant whose
                // installation this is ("Lapidea (Koperniq)"; just "Koperniq" with no title of its own).
                'instructions' => $ctx['instructions'],
            ]);

        case 'notifications/initialized':
            // 204 rather than the 202 the Streamable HTTP transport names: clients have connected
            // against it for as long as the gateway exists, and a 202 makes some of them open a GET
            // stream the gateway does not offer.
            return $id !== null ? $result(new \stdClass()) : mcp_proto_reply(204, null);

        case 'ping':
            return $result(new \stdClass());

        case 'tools/list':
            return $result(['tools' => ($ctx['tools'])()]);

        case 'tools/call':
            $tool = (string)($params['name'] ?? '');
            $args = is_array($params['arguments'] ?? null) ? $params['arguments'] : [];
            if (!($ctx['allowed'])($tool)) {
                return mcp_proto_error(200, $id, -32003, ($ctx['refusal'])($tool));
            }
            $out = ($ctx['call'])($tool, $args);
            return $result([
                'content' => [['type' => 'text', 'text' => $out['text']]],
                'isError' => $out['isError'],
            ]);

        default:
            return mcp_proto_error(200, $id, -32601, 'Method not found: ' . htmlspecialchars((string)$method));
    }
}

function mcp_proto_handle_modern(array $rpc, array $headers, array $ctx): array {
    $id = $rpc['id'] ?? null;
    $method = (string)($rpc['method'] ?? '');
    $params = mcp_proto_params($rpc);

    // A notification is accepted and never answered. This revision defines none from client to
    // server over HTTP, so there is nothing to act on.
    if ($id === null) return mcp_proto_reply(202, null);

    $invalid = mcp_proto_validate_modern($rpc, $headers);
    if ($invalid !== null) return $invalid;

    $result = fn(array $value) => mcp_proto_reply(200, ['jsonrpc' => '2.0', 'id' => $id, 'result' =>
        ['resultType' => 'complete'] + $value + ['_meta' => [MCP_META_SERVER_INFO => mcp_proto_server_info()]]]);

    switch ($method) {
        case 'server/discover':
            return $result([
                'supportedVersions' => mcp_proto_supported_versions(),
                'capabilities' => ['tools' => ['listChanged' => false]],
                'instructions' => $ctx['instructions'],
                'ttlMs' => MCP_CACHE_TTL_MS,
                // The same for every key of this installation.
                'cacheScope' => 'public',
            ]);

        case 'tools/list':
            // The list is one page, so no cursor of ours exists to come back.
            if (array_key_exists('cursor', $params)) {
                return mcp_proto_error(200, $id, -32602, 'Invalid params: unknown cursor');
            }
            return $result([
                'tools' => ($ctx['tools'])(),
                'ttlMs' => MCP_CACHE_TTL_MS,
                // Filtered by the key owner's permissions: never shared between keys.
                'cacheScope' => 'private',
            ]);

        case 'tools/call':
            $tool = $params['name'] ?? null;
            if (!is_string($tool) || $tool === '') {
                return mcp_proto_error(200, $id, -32602, "Invalid params for tools/call: 'name' must be a string");
            }
            if (isset($params['arguments']) && !is_array($params['arguments'])) {
                return mcp_proto_error(200, $id, -32602, "Invalid params for tools/call: 'arguments' must be an object");
            }
            if (!($ctx['known'])($tool)) {
                return mcp_proto_error(200, $id, -32602, 'Unknown tool: ' . $tool);
            }
            // A tool the key may not call is a tool result, not a protocol error: results reach the
            // model, so it can say which permission is missing (legacy clients get -32003 instead).
            $out = ($ctx['allowed'])($tool)
                ? ($ctx['call'])($tool, $params['arguments'] ?? [])
                : ['text' => ($ctx['refusal'])($tool), 'isError' => true];
            return $result([
                'content' => [['type' => 'text', 'text' => $out['text']]],
                'isError' => $out['isError'],
            ]);

        default:
            // `ping`, `initialize` with modern metadata and the rest: not part of this revision.
            return mcp_proto_error(404, $id, -32601, 'Method not found: ' . $method);
    }
}
