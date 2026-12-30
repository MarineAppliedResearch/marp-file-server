import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { api } from '../../src/api.js';
import { describeCode, docsPages, markdown, openApi } from '../../src/docs.js';
import { findRoute } from '../../src/server.js';

const routes = api({});

async function get(path) {
  const docs = docsPages(routes, '1.2.3');
  const server = http.createServer(async (req, res) => { if (!await docs(req.url, res)) res.writeHead(404).end(); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { redirect: 'manual' });
    return { status: res.status, headers: res.headers, text: await res.text() };
  } finally { server.closeAllConnections(); server.close(); }
}

test('every address is described in full', () => {
  for (const r of routes) {
    const name = `${r.method} ${r.path}`;
    assert.ok(r.summary && r.description && r.tag && r.replies && r.run, name);
    assert.ok(['anyone', 'signedIn', 'marp', 'writer', 'manager'].includes(r.who), name);
    const inPath = [...r.path.matchAll(/\{(\w+)\}/g)].map(([, p]) => p);
    assert.deepEqual((r.params || []).filter((p) => p.in === 'path').map((p) => p.name), inPath, name);
  }
});

test('the reference covers every address, and says who may use each', () => {
  const doc = openApi(routes, '1.2.3');
  for (const r of routes) assert.match(doc.paths[r.path][r.method.toLowerCase()].description, /\*\*Who may:\*\*/);
  const ids = Object.values(doc.paths).flatMap((p) => Object.values(p).map((o) => o.operationId));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(doc.paths['/healthz'].get.security, []);
  assert.deepEqual(doc.paths['/v1/kinds'].get.security, [{ marpKey: [] }]);
});

test('an address finds its entry, and nothing else does', () => {
  const found = (method, path) => { const { route, values } = findRoute(routes, method, path); return [route.path, values]; };
  assert.deepEqual(found('GET', '/v1/files/pictures/a/b%2Fc.jpg'), ['/v1/files/{kind}/{path}', { kind: 'pictures', path: 'a/b%2Fc.jpg' }]);
  assert.deepEqual(found('HEAD', '/v1/files/pictures/a'), ['/v1/files/{kind}/{path}', { kind: 'pictures', path: 'a' }]);
  assert.deepEqual(found('GET', '/v1/files/pictures'), ['/v1/files/{kind}', { kind: 'pictures' }]);
  for (const path of ['/', '/v1', '/v1/files', '/v1/files/', '/v1/kinds/a/b', '/v2/status', '//v1/status']) assert.throws(() => findRoute(routes, 'GET', path), { status: 404 }, path);
  assert.throws(() => findRoute(routes, 'POST', '/v1/status'), { status: 405 });
  assert.throws(() => findRoute(routes, 'HEAD', '/v1/status'), { status: 405 });
});

test('the pages are there, need nothing from elsewhere, and keep to themselves', async () => {
  for (const path of ['/api-docs', '/developer-docs', '/developer-docs/src/copies.js']) {
    const { status, headers, text } = await get(path);
    assert.equal(status, 200, path);
    assert.match(headers.get('content-security-policy'), /default-src 'self'/);
    for (const [, src] of text.matchAll(/<(?:script|link|img)[^>]*(?:src|href)="([^"]+)"/g)) {
      assert.match(src, /^\/(docs-)?assets\//, `${path}: ${src}`);
      assert.equal((await get(src)).status, 200, src);
    }
  }
  assert.equal(JSON.parse((await get('/openapi.json')).text).info.version, '1.2.3');
  for (const path of ['/developer-docs/.env', '/developer-docs/../.env', '/developer-docs/%2e%2e/.env', '/developer-docs/data/config/engine-keys.json', '/docs-assets/x']) assert.equal((await get(path)).status, 404, path);
});

test('the developer documentation says something about every file of code', () => {
  for (const file of [...readdirSync('src').filter((f) => f.endsWith('.js')).map((f) => `src/${f}`), ...readdirSync('src/engine').map((f) => `src/engine/${f}`)]) assert.ok(describeCode(readFileSync(file, 'utf8')).about, file);
  const { about, items } = describeCode('/** A file. @module x */\n\n/**\n * Adds.\n *\n * @param {number} a the first.\n * @returns {number} both.\n */\nexport function add(a, b) {\n');
  assert.equal(about, 'A file.');
  assert.deepEqual(items, [{ name: 'add', what: 'function', line: 'export function add(a, b)', description: 'Adds.', tags: [{ tag: 'param', type: 'number', rest: 'a the first.' }, { tag: 'returns', type: 'number', rest: 'both.' }] }]);
  assert.equal(describeCode('/** @param {number} a the first. */\nfunction b(a) {\n').items[0].description, '');
});

test('text from the repository cannot become code on the page', () => {
  assert.equal(markdown('<script>x</script>'), '');
  assert.equal(markdown('a <b> `<i>` [x](javascript:1)'), '<p>a &lt;b&gt; <code>&lt;i&gt;</code> <a href="https://github.com/MarineAppliedResearch/marp-file-server/blob/master/javascript:1">x</a></p>');
  assert.match(markdown('```bash\na\n\n# b\n```'), /<pre><code>a\n\n# b<\/code><\/pre>/);
});
