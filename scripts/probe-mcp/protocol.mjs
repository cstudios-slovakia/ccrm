/**
 * Protocol framing of the MCP gateway (public/api/mcp_protocol.php), over real HTTP.
 *
 * The rest of the probe asks what a key may read and write; this section asks whether the gateway
 * speaks MCP correctly in both eras it serves on one URL:
 *
 *   legacy  - clients that open with `initialize` (2024-11-05 ... 2025-11-25) get exactly what
 *             they always got, plus version negotiation;
 *   modern  - the stateless 2026-07-28 revision: per-request `_meta`, mirrored headers,
 *             `server/discover`, `resultType`, cache hints, the -3202x errors with HTTP 400/404.
 *
 * Run alone with `npm run test:mcp -- --only=protocol`.
 */

const MODERN = '2026-07-28';
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPS = 'io.modelcontextprotocol/clientCapabilities';
const META_CLIENT = 'io.modelcontextprotocol/clientInfo';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';

export async function protocolChecks({ endpoint, tokens, check, section }) {
  let id = 9000;
  const post = async (token, message, headers = {}) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-CCRM-MCP-KEY': token, ...headers },
      body: JSON.stringify(message),
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* empty or not JSON */ }
    return { status: res.status, text, body };
  };
  const legacy = (token, method, params, headers) => post(token, { jsonrpc: '2.0', id: id++, method, ...(params === undefined ? {} : { params }) }, headers);
  const meta = (version = MODERN) => ({ [META_VERSION]: version, [META_CLIENT]: { name: 'ccrm-probe', version: '1.0.0' }, [META_CAPS]: {} });
  /** A well-formed 2026-07-28 request; `headers` overrides a header, `drop` removes one, `meta` replaces `_meta`. */
  const modern = (token, method, params = {}, { headers = {}, drop = [], meta: m = meta() } = {}) => {
    const h = { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...(method === 'tools/call' && typeof params.name === 'string' ? { 'Mcp-Name': params.name } : {}), ...headers };
    for (const name of drop) delete h[name];
    return post(token, { jsonrpc: '2.0', id: id++, method, params: { ...params, ...(m ? { _meta: m } : {}) } }, h);
  };
  const errorIs = (r, status, code) => r.status === status && r.body?.error?.code === code && r.body?.result === undefined;
  const show = (r) => `${r.status} ${r.text.slice(0, 220)}`;
  const A = tokens.admin, N = tokens.none;

  // --------------------------------------------------------------------------- legacy era
  section('protocol: legacy clients (initialize handshake)');
  for (const [asked, answered] of [['2024-11-05', '2024-11-05'], ['2025-03-26', '2025-03-26'], ['2025-06-18', '2025-06-18'], ['2025-11-25', '2025-11-25'], ['2099-01-01', '2025-11-25'], [undefined, '2024-11-05']]) {
    const r = await legacy(A, 'initialize', { ...(asked ? { protocolVersion: asked } : {}), capabilities: {}, clientInfo: { name: 'ccrm-probe', version: '1.0.0' } });
    check(`initialize asking for ${asked ?? 'no version'} is answered with ${answered}`, r.status === 200 && r.body?.result?.protocolVersion === answered, show(r));
  }
  const init = await legacy(A, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ccrm-probe', version: '1.0.0' } });
  check('initialize keeps serverInfo.name, the tools capability and instructions', init.body?.result?.serverInfo?.name === 'ccrm-mcp-server' && init.body?.result?.capabilities?.tools?.listChanged === false && typeof init.body?.result?.instructions === 'string', show(init));
  check('a legacy result carries no resultType', init.body?.result && !('resultType' in init.body.result), show(init));
  const inited = await post(A, { jsonrpc: '2.0', method: 'notifications/initialized' });
  check('notifications/initialized is accepted with no body (204)', inited.status === 204 && inited.text === '', show(inited));
  const ping = await legacy(A, 'ping');
  check('legacy ping is answered with an empty result', ping.status === 200 && ping.body?.result && Object.keys(ping.body.result).length === 0, show(ping));
  const legacyList = await legacy(A, 'tools/list', {});
  const legacyNames = (legacyList.body?.result?.tools || []).map((t) => t.name);
  check('legacy tools/list is unchanged: tools only, no cache hints', legacyNames.length > 0 && JSON.stringify(Object.keys(legacyList.body.result)) === '["tools"]', show(legacyList));
  // A 2025-06-18+ client repeats its negotiated version in a header; that must not make it "modern".
  const legacyHeader = await legacy(A, 'tools/call', { name: 'list_team_members', arguments: {} }, { 'MCP-Protocol-Version': '2025-11-25' });
  check('a legacy MCP-Protocol-Version header keeps the request legacy', legacyHeader.status === 200 && legacyHeader.body?.result?.isError === false && !('resultType' in legacyHeader.body.result), show(legacyHeader));
  const legacyDenied = await legacy(N, 'tools/call', { name: 'list_tasks', arguments: {} });
  check('legacy: a tool the key may not call is still JSON-RPC -32003 with HTTP 200', errorIs(legacyDenied, 200, -32003), show(legacyDenied));
  const legacyUnknown = await legacy(A, 'resources/list', {});
  check('legacy: an unknown method is still -32601 with HTTP 200', errorIs(legacyUnknown, 200, -32601), show(legacyUnknown));

  // --------------------------------------------------------------------------- modern era
  section('protocol: 2026-07-28 (stateless)');
  const disc = await modern(A, 'server/discover');
  const d = disc.body?.result || {};
  check('server/discover answers without a handshake', disc.status === 200 && d.resultType === 'complete', show(disc));
  check('server/discover lists the modern and the legacy versions', Array.isArray(d.supportedVersions) && d.supportedVersions[0] === MODERN && d.supportedVersions.includes('2025-11-25') && d.supportedVersions.includes('2024-11-05'), JSON.stringify(d.supportedVersions));
  check('server/discover declares tools, instructions, cache hints and serverInfo', d.capabilities?.tools && typeof d.instructions === 'string' && Number.isInteger(d.ttlMs) && d.ttlMs >= 0 && d.cacheScope === 'public' && d._meta?.[META_SERVER]?.name === 'ccrm-mcp-server', show(disc));
  check('server/discover instructions match the initialize ones', d.instructions === init.body?.result?.instructions, `${d.instructions} / ${init.body?.result?.instructions}`);

  const list = await modern(A, 'tools/list');
  const l = list.body?.result || {};
  const names = (l.tools || []).map((t) => t.name);
  check('modern tools/list: resultType, private cache scope, ttl, serverInfo', list.status === 200 && l.resultType === 'complete' && l.cacheScope === 'private' && Number.isInteger(l.ttlMs) && l.ttlMs >= 0 && l._meta?.[META_SERVER]?.name === 'ccrm-mcp-server' && !('nextCursor' in l), show(list));
  check('modern tools/list returns the same tools, in the same order, as the legacy one', names.length > 0 && JSON.stringify(names) === JSON.stringify(legacyNames), `${names.length} vs ${legacyNames.length}`);
  const noneList = await modern(N, 'tools/list');
  check('modern tools/list is filtered by the key owner\'s permissions', JSON.stringify((noneList.body?.result?.tools || []).map((t) => t.name).sort()) === '["list_team_members","search_entities"]', show(noneList));
  const cursor = await modern(A, 'tools/list', { cursor: 'abc' });
  check('a cursor the gateway never issued is -32602', errorIs(cursor, 200, -32602), show(cursor));

  const ok = await modern(A, 'tools/call', { name: 'list_team_members', arguments: {} });
  const o = ok.body?.result || {};
  check('modern tools/call: complete result with text content', ok.status === 200 && o.resultType === 'complete' && o.isError === false && o.content?.[0]?.type === 'text' && Array.isArray(JSON.parse(o.content[0].text)), show(ok));
  const noArgs = await modern(A, 'tools/call', { name: 'list_team_members' });
  check('modern tools/call without arguments is accepted', noArgs.status === 200 && noArgs.body?.result?.isError === false, show(noArgs));
  const denied = await modern(N, 'tools/call', { name: 'list_tasks', arguments: {} });
  check('modern: a tool the key may not call is a tool error the model can read, naming the permission', denied.status === 200 && denied.body?.result?.isError === true && denied.body.result.resultType === 'complete' && /^Forbidden: this key may not call list_tasks \(.*tasks/.test(denied.body.result.content?.[0]?.text || ''), show(denied));
  const unknownTool = await modern(A, 'tools/call', { name: 'drop_everything', arguments: {} });
  check('modern: an unknown tool is -32602 "Unknown tool"', errorIs(unknownTool, 200, -32602) && /Unknown tool: drop_everything/.test(unknownTool.body.error.message), show(unknownTool));
  const badArgs = await modern(A, 'tools/call', { name: 'list_team_members', arguments: 'nope' });
  check('modern: arguments that are not an object are -32602', errorIs(badArgs, 200, -32602), show(badArgs));
  const toolError = await modern(A, 'tools/call', { name: 'get_task', arguments: { id: 'no-such-task' } });
  check('modern: an error thrown by a tool is a tool error, not a protocol error', toolError.status === 200 && toolError.body?.result?.isError === true && toolError.body.result.resultType === 'complete', show(toolError));

  // Malformed modern requests: HTTP 400 with a JSON-RPC body a client can recognise.
  const noVersion = await modern(A, 'tools/list', {}, { meta: { [META_CAPS]: {} } });
  check('missing _meta protocolVersion is 400 / -32602', errorIs(noVersion, 400, -32602), show(noVersion));
  const noMeta = await modern(A, 'tools/list', {}, { meta: null });
  check('a modern header without any _meta is 400 / -32602', errorIs(noMeta, 400, -32602), show(noMeta));
  const noCaps = await modern(A, 'tools/list', {}, { meta: { [META_VERSION]: MODERN } });
  check('missing _meta clientCapabilities is 400 / -32602', errorIs(noCaps, 400, -32602), show(noCaps));
  const oldVersion = await modern(A, 'tools/list', {}, { meta: meta('1900-01-01'), headers: { 'MCP-Protocol-Version': '1900-01-01' } });
  check('an unsupported version is 400 / -32022 with the supported list', errorIs(oldVersion, 400, -32022) && oldVersion.body.error.data?.requested === '1900-01-01' && oldVersion.body.error.data?.supported?.includes(MODERN) && oldVersion.body.error.data.supported.includes('2025-11-25'), show(oldVersion));
  const noHeader = await modern(A, 'tools/list', {}, { drop: ['MCP-Protocol-Version'] });
  check('missing MCP-Protocol-Version header is 400 / -32020', errorIs(noHeader, 400, -32020), show(noHeader));
  const wrongHeader = await modern(A, 'tools/list', {}, { headers: { 'MCP-Protocol-Version': '2025-11-25' } });
  check('MCP-Protocol-Version header that differs from the body is 400 / -32020', errorIs(wrongHeader, 400, -32020), show(wrongHeader));
  const noMethod = await modern(A, 'tools/list', {}, { drop: ['Mcp-Method'] });
  check('missing Mcp-Method header is 400 / -32020', errorIs(noMethod, 400, -32020), show(noMethod));
  const wrongMethod = await modern(A, 'tools/list', {}, { headers: { 'Mcp-Method': 'tools/call' } });
  check('Mcp-Method header that differs from the body is 400 / -32020', errorIs(wrongMethod, 400, -32020), show(wrongMethod));
  const noName = await modern(A, 'tools/call', { name: 'list_team_members', arguments: {} }, { drop: ['Mcp-Name'] });
  check('tools/call without Mcp-Name is 400 / -32020', errorIs(noName, 400, -32020), show(noName));
  const wrongName = await modern(A, 'tools/call', { name: 'list_team_members', arguments: {} }, { headers: { 'Mcp-Name': 'list_tasks' } });
  check('Mcp-Name that differs from the body is 400 / -32020, and the tool does not run', errorIs(wrongName, 400, -32020) && /list_tasks.*list_team_members/.test(wrongName.body.error.message), show(wrongName));
  const encoded = await modern(A, 'tools/call', { name: 'list_team_members', arguments: {} }, { headers: { 'Mcp-Name': `=?base64?${Buffer.from('list_team_members').toString('base64')}?=` } });
  check('a base64-sentinel Mcp-Name is decoded before it is compared', encoded.status === 200 && encoded.body?.result?.isError === false, show(encoded));

  const modernPing = await modern(A, 'ping');
  check('a method this revision removed (ping) is 404 / -32601', errorIs(modernPing, 404, -32601), show(modernPing));
  const note = await post(A, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { _meta: meta() } }, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'notifications/cancelled' });
  check('a modern notification is accepted with no body (202)', note.status === 202 && note.text === '', show(note));
  const badKey = await modern('nope', 'server/discover');
  check('a modern request with a bad key is still 401', badKey.status === 401, show(badKey));

  // --------------------------------------------------------------------------- tool labels
  // public/api/mcp_tool_labels.php: a title and read/write hints on every tool, in both eras.
  section('protocol: tool labels (title, read-only and destructive hints)');
  const tools = l.tools || [];
  const legacyTools = legacyList.body?.result?.tools || [];
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  const hint = (name) => byName[name]?.annotations || {};
  check('both eras list identical tool definitions, labels included', tools.length > 0 && JSON.stringify(tools) === JSON.stringify(legacyTools), `${tools.length} vs ${legacyTools.length}`);
  const unlabelled = tools.filter((t) => typeof t.title !== 'string' || t.title === '' || /_/.test(t.title) || t.annotations?.title !== t.title || typeof t.annotations?.readOnlyHint !== 'boolean').map((t) => t.name);
  check('every tool has a readable title and a readOnlyHint', unlabelled.length === 0, unlabelled.join(', '));
  check('titles read as names', byName.list_leads?.title === 'List leads' && byName.validate_eu_vat?.title === 'Validate EU VAT' && byName.whatsapp_send_message?.title === 'WhatsApp send message' && byName.get_ai_usage_summary?.title === 'Get AI usage summary', JSON.stringify(['list_leads', 'validate_eu_vat', 'whatsapp_send_message', 'get_ai_usage_summary'].map((n) => byName[n]?.title)));

  // The two sides of "read-only" are checked separately, so a wrong label cannot hide behind the
  // rule that produced it: by name here, by the permission table through a view-only key below.
  const READS = /^(list|get|search|lookup|validate|preview|calculate|download)_|^whatsapp_(list|read)_/;
  const readsNotMarked = tools.filter((t) => READS.test(t.name) && t.annotations?.readOnlyHint !== true).map((t) => t.name);
  const writesMarkedRead = tools.filter((t) => !READS.test(t.name) && t.annotations?.readOnlyHint !== false).map((t) => t.name);
  check('every reading tool is marked read-only', readsNotMarked.length === 0, readsNotMarked.join(', '));
  check('no writing tool is marked read-only', writesMarkedRead.length === 0, writesMarkedRead.join(', '));
  const viewerTools = (await legacy(tokens.viewer, 'tools/list', {})).body?.result?.tools || [];
  const viewerWrites = viewerTools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);
  check('everything a view-only key may call is marked read-only', viewerTools.length > 20 && viewerWrites.length === 0, `${viewerTools.length} tools; ${viewerWrites.join(', ')}`);

  const badDestructive = tools.filter((t) => (t.annotations?.readOnlyHint ? 'destructiveHint' in t.annotations : typeof t.annotations?.destructiveHint !== 'boolean')).map((t) => t.name);
  check('destructiveHint is set on writing tools only', badDestructive.length === 0, badDestructive.join(', '));
  check('adding tools are not destructive, changing tools are', hint('create_task').destructiveHint === false && hint('log_communication').destructiveHint === false && hint('record_expense').destructiveHint === false
    && hint('update_task').destructiveHint === true && hint('adjust_stock').destructiveHint === true && hint('set_financial_mode').destructiveHint === true && hint('whatsapp_send_message').destructiveHint === true,
    JSON.stringify(['create_task', 'log_communication', 'record_expense', 'update_task', 'adjust_stock', 'set_financial_mode', 'whatsapp_send_message'].map((n) => hint(n).destructiveHint)));
  check('labels leave the definition itself alone', byName.list_leads?.name === 'list_leads' && typeof byName.list_leads?.description === 'string' && byName.list_leads?.inputSchema?.type === 'object', JSON.stringify(Object.keys(byName.list_leads || {})));
}
