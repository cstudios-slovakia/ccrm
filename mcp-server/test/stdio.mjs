/**
 * Drives the built bridge (dist/index.js) over stdio, once as a client that opens with
 * `initialize` and once as a 2026-07-28 client with no handshake, against a stand-in gateway.
 * Needs no database and no key:  npm run build && npm test
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const bridge = process.argv[2] || fileURLToPath(new URL('../dist/index.js', import.meta.url));
const seen = [];
const gateway = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const rpc = JSON.parse(raw);
    seen.push({ method: rpc.method, key: req.headers['x-ccrm-mcp-key'], auth: req.headers.authorization });
    const result = rpc.method === 'tools/list'
      ? { tools: [{ name: 'list_things', description: 'Lists things', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }] }
      : { content: [{ type: 'text', text: JSON.stringify({ echoed: rpc.params }) }], isError: false };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  });
});
await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
const port = gateway.address().port;

function session(messages, expectReplies) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bridge], { env: { ...process.env, CCRM_API_URL: `http://127.0.0.1:${port}/api`, CCRM_MCP_KEY: 'test-key' }, stdio: ['pipe', 'pipe', 'pipe'] });
    const replies = [];
    let buf = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`timeout; got ${replies.length} replies; stderr: ${err}`)); }, 15000);
    child.stderr.on('data', (c) => (err += c));
    child.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) replies.push(JSON.parse(line));
        if (replies.length === expectReplies) { clearTimeout(timer); child.kill(); resolve(replies); }
      }
    });
    (async () => {
      for (const m of messages) { child.stdin.write(JSON.stringify(m) + '\n'); await new Promise((r) => setTimeout(r, 400)); }
    })();
  });
}

let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ' — ' + JSON.stringify(detail).slice(0, 400)}`); };

// Legacy client.
const legacy = await session([
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_things', arguments: { q: 'x' } } },
], 3);
check('legacy initialize negotiates 2025-06-18', legacy[0]?.result?.protocolVersion === '2025-06-18' && legacy[0].result.serverInfo?.name === 'ccrm-mcp-server', legacy[0]);
check('legacy tools/list passes the gateway tools through', legacy[1]?.result?.tools?.[0]?.name === 'list_things' && legacy[1].result.tools[0].inputSchema?.properties?.q?.type === 'string', legacy[1]);
check('legacy tools/call passes arguments and the result through', legacy[2]?.result?.isError === false && JSON.parse(legacy[2].result.content[0].text).echoed.arguments.q === 'x', legacy[2]);

// 2026-07-28 client: no handshake.
const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const modern = await session([
  { jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: meta } },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta } },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_things', arguments: { q: 'y' }, _meta: meta } },
], 3);
check('modern server/discover lists 2026-07-28 and the tools capability', modern[0]?.result?.supportedVersions?.includes('2026-07-28') && !!modern[0].result.capabilities?.tools && modern[0].result.resultType === 'complete', modern[0]);
check('modern tools/list: tools, resultType and cache hints', modern[1]?.result?.tools?.[0]?.name === 'list_things' && modern[1].result.resultType === 'complete' && typeof modern[1].result.ttlMs === 'number' && ['public', 'private'].includes(modern[1].result.cacheScope), modern[1]);
check('modern tools/call passes arguments and the result through', modern[2]?.result?.isError === false && modern[2].result.resultType === 'complete' && JSON.parse(modern[2].result.content[0].text).echoed.arguments.q === 'y', modern[2]);
check('the key reached the gateway in headers on every call', seen.length === 4 && seen.every((s) => s.key === 'test-key' && s.auth === 'Bearer test-key'), seen);

gateway.close();
console.log(failed ? `FAILED (${failed})` : 'OK');
process.exit(failed ? 1 : 0);
