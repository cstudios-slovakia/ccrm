/**
 * OAuth 2.1 sign-in for the MCP gateway (public/api/oauth_*.php), end to end against real PHP:
 * discovery, registration, the consent page with a real login session, code + PKCE, refresh
 * rotation and reuse detection, revocation, and that personal keys keep working beside it.
 *
 * Run by run.mjs (`npm run test:mcp -- --only=oauth`), inside its scratch database and directory.
 * The dev Apache ignores .htaccess, so the /.well-known/ rewrite is not exercised here; the
 * documents are fetched from api/oauth_metadata.php, which is what the rewrite points to.
 */
import { createHash, randomBytes } from 'node:crypto';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkce = () => {
  const verifier = b64url(randomBytes(48));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};
const decodeHtml = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
/** The URL a "continue" page moves on to (meta refresh). */
const refreshTarget = (html) => {
  const m = /<meta http-equiv="refresh" content="0;url=([^"]+)">/.exec(html || '');
  return m ? new URL(decodeHtml(m[1])) : null;
};

/**
 * @param {object} o
 * @param {string} o.base       e.g. http://127.0.0.1:8085/mcpprobe
 * @param {object} o.tokens     personal keys of the probe users (editor is used)
 * @param {Function} o.check
 * @param {Function} o.section
 * @param {Function} o.sql      runs SQL in the scratch database
 * @param {Function} o.cell     first cell of a query
 * @param {Function} o.listTools personal-key tools/list
 * @param {Function} o.hashPassword bcrypt via the web container's PHP
 */
export async function oauthChecks({ base, tokens, check, section, sql, cell, listTools, hashPassword }) {
  section('oauth');
  const api = (f) => `${base}/api/${f}`;
  const origin = new URL(base).origin;
  const REDIRECT = 'https://client.example/callback';

  const getJson = async (url, init) => {
    const res = await fetch(url, { redirect: 'manual', ...init });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  const mcp = async (headers, method = 'tools/list', params = {}) => {
    const res = await fetch(api('mcp.php'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });
  const toolNames = (r) => (r.body?.result?.tools || []).map((t) => t.name).sort();
  const token = (params) => getJson(api('oauth_token.php'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });

  // ------------------------------------------------------------ discovery
  const prm = await getJson(api('oauth_metadata.php?doc=protected-resource'));
  const asm = await getJson(api('oauth_metadata.php?doc=authorization-server'));
  const issuer = asm.body?.issuer;
  const resource = prm.body?.resource;
  check('protected resource metadata names the MCP endpoint and this issuer', prm.status === 200 && resource === `${base}/api/mcp.php` && prm.body.authorization_servers?.[0] === base, JSON.stringify(prm.body));
  check('authorization server metadata: S256 only, code flow, registration, CIMD', asm.status === 200 && issuer === base
    && JSON.stringify(asm.body.code_challenge_methods_supported) === '["S256"]' && JSON.stringify(asm.body.response_types_supported) === '["code"]'
    && asm.body.registration_endpoint === `${base}/api/oauth_register.php` && asm.body.client_id_metadata_document_supported === true
    && asm.body.authorization_response_iss_parameter_supported === true, JSON.stringify(asm.body));
  check('metadata is readable cross-origin (Access-Control-Allow-Origin: *)', prm.headers.get('access-control-allow-origin') === '*', prm.headers.get('access-control-allow-origin'));

  const anon = await mcp({});
  const wa = anon.headers.get('www-authenticate') || '';
  check('mcp.php without credentials: 401 + WWW-Authenticate pointing at the resource metadata', anon.status === 401 && wa.startsWith('Bearer ') && wa.includes(`resource_metadata="${base}/api/oauth_metadata.php?doc=protected-resource"`) && !wa.includes('invalid_token'), wa);
  const badKey = await mcp({ 'X-API-Key': 'ccrm_mcp_' + '0'.repeat(64) });
  check('a wrong personal key: 401 with error="invalid_token"', badKey.status === 401 && (badKey.headers.get('www-authenticate') || '').includes('error="invalid_token"'), badKey.headers.get('www-authenticate'));

  // ------------------------------------------------------------ personal keys keep working
  const keyTools = await listTools(tokens.editor);
  const viaXApi = toolNames(await mcp({ 'X-API-Key': tokens.editor }));
  const viaBearer = toolNames(await mcp(bearer(tokens.editor)));
  check('personal key still works as X-API-Key and as Authorization: Bearer', keyTools.length > 10 && viaXApi.length === keyTools.length && viaBearer.length === keyTools.length, `${keyTools.length}/${viaXApi.length}/${viaBearer.length}`);

  // ------------------------------------------------------------ registration
  const reg = await getJson(api('oauth_register.php'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Probe App', redirect_uris: [REDIRECT, 'http://127.0.0.1/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }) });
  const clientId = reg.body?.client_id;
  check('a public client registers (201, no secret)', reg.status === 201 && /^kpc_[0-9a-f]{32}$/.test(clientId || '') && !('client_secret' in (reg.body || {})), JSON.stringify(reg.body));
  for (const [label, uris] of [['http to another host', ['http://evil.example/cb']], ['javascript:', ['javascript:alert(1)']], ['a fragment', ['https://client.example/cb#x']], ['no redirect URI', []]]) {
    const r = await getJson(api('oauth_register.php'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Bad', redirect_uris: uris, token_endpoint_auth_method: 'none' }) });
    check(`registration refuses ${label}`, r.status === 400 && r.body?.error === 'invalid_redirect_uri', JSON.stringify(r.body));
  }
  const conf = await getJson(api('oauth_register.php'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Probe Confidential', redirect_uris: [REDIRECT] }) });
  check('without token_endpoint_auth_method a client gets a secret (RFC 7591 default client_secret_basic)', conf.status === 201 && conf.body?.token_endpoint_auth_method === 'client_secret_basic' && /^kpcs_/.test(conf.body?.client_secret || ''), JSON.stringify(conf.body));
  const noSecret = await token({ grant_type: 'authorization_code', client_id: conf.body?.client_id, code: 'x', code_verifier: 'y' });
  check('a confidential client without its secret is refused (invalid_client)', noSecret.status === 401 && noSecret.body?.error === 'invalid_client', JSON.stringify(noSecret.body));

  // ------------------------------------------------------------ authorize: errors before trust
  const authUrl = (over = {}) => {
    const p = { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'st-1', scope: 'mcp', resource, ...over };
    for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
    return api('oauth_authorize.php?' + new URLSearchParams(p).toString());
  };
  let r = await fetch(authUrl({ client_id: 'kpc_unknown' }), { redirect: 'manual' });
  check('authorize: an unknown client gets an error page, no redirect', r.status === 400 && !r.headers.get('location'), r.status);
  r = await fetch(authUrl({ redirect_uri: 'https://evil.example/callback' }), { redirect: 'manual' });
  check('authorize: an unregistered redirect URI gets an error page, no redirect', r.status === 400 && !r.headers.get('location'), r.status);
  r = await fetch(authUrl({ client_id: 'https://127.0.0.1/client.json' }), { redirect: 'manual' });
  check('authorize: a metadata-document client on a private address is not fetched', r.status === 400 && !r.headers.get('location'), r.status);

  // ------------------------------------------------------------ authorize: errors to the app
  const loc = (res) => (res.headers.get('location') ? new URL(res.headers.get('location'), base) : null);
  r = await fetch(authUrl({ code_challenge: undefined, code_challenge_method: undefined }), { redirect: 'manual' });
  let l = loc(r);
  check('authorize without PKCE: back to the app with invalid_request, state and iss', r.status === 302 && l?.origin + l?.pathname === REDIRECT && l.searchParams.get('error') === 'invalid_request' && l.searchParams.get('state') === 'st-1' && l.searchParams.get('iss') === issuer, r.headers.get('location'));
  r = await fetch(authUrl({ code_challenge_method: 'plain' }), { redirect: 'manual' });
  check('authorize with PKCE plain is refused', loc(r)?.searchParams.get('error') === 'invalid_request', r.headers.get('location'));
  r = await fetch(authUrl({ resource: 'https://evil.example/mcp' }), { redirect: 'manual' });
  check('authorize for another resource: invalid_target', loc(r)?.searchParams.get('error') === 'invalid_target', r.headers.get('location'));

  r = await fetch(authUrl(), { redirect: 'manual' });
  l = loc(r);
  const back = l ? new URL(l.searchParams.get('oauth_continue') || '', base) : null;
  check('authorize signed out: sent to the app login with oauth_continue back to the same request', r.status === 302 && l?.pathname === new URL(base).pathname + '/' && back?.pathname.endsWith('/api/oauth_authorize.php') && back.searchParams.get('client_id') === clientId && back.searchParams.get('state') === 'st-1', r.headers.get('location'));

  // ------------------------------------------------------------ a signed-in user approves
  const email = 'probe-oauth@probe.test';
  const password = 'Probe-OAuth-' + randomBytes(6).toString('hex');
  sql(`DELETE FROM users WHERE id='probe-oauth' OR email='${email}';
       INSERT INTO users (id,name,email,password_hash,role) VALUES ('probe-oauth','Probe OAuth','${email}','${hashPassword(password)}','ProbeEditor');`);
  const login = await fetch(api('login.php'), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email, password }) });
  const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).filter((c) => c.startsWith('CCRMSESSID=')).pop() || '';
  check('the probe user can sign in (session cookie)', login.status === 200 && cookie !== '', `${login.status} ${cookie}`);

  const consent = async (pk, state) => {
    const res = await fetch(authUrl({ code_challenge: pk.challenge, state }), { headers: { Cookie: cookie }, redirect: 'manual' });
    const html = await res.text();
    return { res, html, csrf: /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] };
  };
  const decide = async (pk, state, decision, csrf) => {
    const form = { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: pk.challenge, code_challenge_method: 'S256', state, scope: 'mcp', resource, csrf, decision };
    const res = await fetch(api('oauth_authorize.php'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Origin: origin }, body: new URLSearchParams(form).toString(), redirect: 'manual' });
    return { res, html: await res.text() };
  };

  let pk = pkce();
  let c = await consent(pk, 'st-2');
  check('consent page names the app, the user and where it sends back to; framing forbidden', c.res.status === 200 && c.html.includes('Probe App') && c.html.includes(email) && c.html.includes('https://client.example') && !!c.csrf
    && (c.res.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"),
  JSON.stringify({ status: c.res.status, app: c.html.includes('Probe App'), email: c.html.includes(email), target: c.html.includes('https://client.example'), csrf: !!c.csrf, csp: c.res.headers.get('content-security-policy') }));
  let d = await decide(pk, 'st-2', 'allow', 'f'.repeat(64));
  check('a form with a wrong CSRF token is refused', d.res.status === 400 && !refreshTarget(d.html), d.res.status);
  d = await decide(pk, 'st-2', 'deny', c.csrf);
  let t = refreshTarget(d.html);
  check('Deny: back to the app with access_denied (by page, not a 302 the CSP form-action would block)', d.res.status === 200 && t?.searchParams.get('error') === 'access_denied' && t.searchParams.get('state') === 'st-2', d.html.slice(0, 300));

  /** A full approval; returns { code, verifier }. */
  const approve = async (state) => {
    const p = pkce();
    const cc = await consent(p, state);
    const dd = await decide(p, state, 'allow', cc.csrf);
    const tt = refreshTarget(dd.html);
    return { code: tt?.searchParams.get('code'), target: tt, verifier: p.verifier };
  };
  let a = await approve('st-3');
  check('Allow: back to the app with a code, the state and iss', !!a.code && a.target.origin + a.target.pathname === REDIRECT && a.target.searchParams.get('state') === 'st-3' && a.target.searchParams.get('iss') === issuer, String(a.target));

  // ------------------------------------------------------------ code exchange
  let tk = await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: pkce().verifier, resource });
  check('a wrong PKCE verifier is refused', tk.status === 400 && tk.body?.error === 'invalid_grant', JSON.stringify(tk.body));
  tk = await token({ grant_type: 'authorization_code', client_id: 'kpc_' + '0'.repeat(32), code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier });
  check('another client cannot redeem the code', tk.status === 401 || tk.body?.error === 'invalid_grant', JSON.stringify(tk.body));
  tk = await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier, resource });
  check('the code exchanges for an access + refresh token', tk.status === 200 && /^kpat_[0-9a-f]{64}$/.test(tk.body?.access_token || '') && /^kprt_[0-9a-f]{64}$/.test(tk.body?.refresh_token || '') && tk.body.expires_in === 3600 && tk.body.token_type === 'Bearer', JSON.stringify(tk.body));
  check('token responses are not cached', (tk.headers.get('cache-control') || '').includes('no-store'), tk.headers.get('cache-control'));
  const first = tk.body || {};
  const oauthTools = toolNames(await mcp(bearer(first.access_token)));
  check('the access token sees exactly the tools of the same role\'s personal key', oauthTools.length > 10 && JSON.stringify(oauthTools) === JSON.stringify(keyTools.slice().sort()), `${oauthTools.length} vs ${keyTools.length}`);
  const grantId = cell(`SELECT id FROM oauth_grants WHERE user_id='probe-oauth' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`);
  check('the connection is recorded and marked used', !!grantId && cell(`SELECT last_used_at IS NOT NULL FROM oauth_grants WHERE id='${grantId}'`) === '1', grantId);
  check('nothing secret is stored in plain text', cell(`SELECT COUNT(*) FROM oauth_tokens WHERE token_hash='${createHash('sha256').update(first.access_token || '').digest('hex')}'`) === '1'
    && cell(`SELECT COUNT(*) FROM oauth_tokens WHERE token_hash LIKE 'kp%'`) === '0', '');

  tk = await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier });
  const afterReplay = await mcp(bearer(first.access_token));
  check('a replayed code is refused and revokes the connection it created', tk.body?.error === 'invalid_grant' && afterReplay.status === 401, `${JSON.stringify(tk.body)} / ${afterReplay.status}`);

  // ------------------------------------------------------------ refresh rotation
  a = await approve('st-4');
  const pair = (await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })).body || {};
  const rotated = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: pair.refresh_token, resource });
  check('refresh issues a new pair', rotated.status === 200 && rotated.body.refresh_token !== pair.refresh_token && /^kpat_/.test(rotated.body.access_token || ''), JSON.stringify(rotated.body));
  check('the new access token works', (await mcp(bearer(rotated.body?.access_token))).status === 200, '');
  const race = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: pair.refresh_token });
  check('the old refresh token still works within the grace window (two requests racing)', race.status === 200, JSON.stringify(race.body));
  sql(`UPDATE oauth_tokens SET rotated_at = NOW() - INTERVAL 120 SECOND WHERE token_hash='${createHash('sha256').update(pair.refresh_token || '').digest('hex')}'`);
  const reuse = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: pair.refresh_token });
  check('reusing a rotated refresh token later revokes the whole connection', reuse.body?.error === 'invalid_grant' && (await mcp(bearer(rotated.body?.access_token))).status === 401, JSON.stringify(reuse.body));

  // ------------------------------------------------------------ expiry, revocation from Settings, password change
  a = await approve('st-5');
  let live = (await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })).body || {};
  sql(`UPDATE oauth_tokens SET expires_at = NOW() - INTERVAL 1 SECOND WHERE token_hash='${createHash('sha256').update(live.access_token || '').digest('hex')}'`);
  const expired = await mcp(bearer(live.access_token));
  check('an expired access token: 401 invalid_token', expired.status === 401 && (expired.headers.get('www-authenticate') || '').includes('invalid_token'), expired.status);
  live = (await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: live.refresh_token })).body || {};
  check('…and the refresh token gets a fresh one', (await mcp(bearer(live.access_token))).status === 200, JSON.stringify(live).slice(0, 120));

  const listed = await getJson(api('oauth_grants.php'), { headers: { Cookie: cookie } });
  const mine = (listed.body?.grants || []).find((g) => g.client_name === 'Probe App');
  check('Settings lists the connected app (without its client_id)', listed.status === 200 && !!mine && !('client_id' in mine), JSON.stringify(listed.body).slice(0, 300));
  const anonList = await getJson(api('oauth_grants.php'));
  check('the list needs a session', anonList.status === 401, anonList.status);
  const del = await getJson(api(`oauth_grants.php?id=${encodeURIComponent(mine?.id || '')}`), { method: 'DELETE', headers: { Cookie: cookie, Origin: origin } });
  check('disconnecting in Settings stops the token at once', del.body?.success === true && (await mcp(bearer(live.access_token))).status === 401, JSON.stringify(del.body));
  const refreshAfterRevoke = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: live.refresh_token });
  check('…and its refresh token', refreshAfterRevoke.body?.error === 'invalid_grant', JSON.stringify(refreshAfterRevoke.body));

  a = await approve('st-6');
  live = (await token({ grant_type: 'authorization_code', client_id: clientId, code: a.code, redirect_uri: REDIRECT, code_verifier: a.verifier })).body || {};
  sql(`UPDATE oauth_grants SET created_at = NOW() - INTERVAL 1 MINUTE WHERE user_id='probe-oauth'; UPDATE users SET sessions_valid_from = NOW() WHERE id='probe-oauth';`);
  check('a password change ends every connection of that user', (await mcp(bearer(live.access_token))).status === 401
    && (await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: live.refresh_token })).body?.error === 'invalid_grant', '');
  check('personal keys of other users are untouched by all of this', (await listTools(tokens.editor)).length === keyTools.length, '');
}
