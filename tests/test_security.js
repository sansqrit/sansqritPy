// NEW-001 / G-08: a web page must not be able to use the builder's server. Run: node tests/test_security.js
// The server runs from a temporary copy, so that the git calls in this test change nothing here.
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-sec-'));
for (const name of ['src', 'public', 'precomputed', 'package.json']) fs.cpSync(path.join(root, name), path.join(work, name), { recursive: true });
const git = (...a) => execFileSync('git', ['-C', work, ...a], { encoding: 'utf8' });
git('init', '-q'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.invalid');

const port = 3100 + Math.floor(Math.random() * 800);
const server = spawn(process.execPath, [path.join(work, 'src/server/server.js')], { env: { ...process.env, PORT: String(port), SANSQRIT_BUILDER_NO_BROWSER: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
server.stdout.on('data', d => { log += d; });
server.stderr.on('data', d => { log += d; });

const call = (method, url, headers = {}, body) => new Promise((done, fail) => {
  const req = http.request({ host: 'localhost', port, method, path: url, headers: { host: `localhost:${port}`, ...headers } }, res => {
    let text = '';
    res.on('data', d => { text += d; if (url.startsWith('/api/events')) { res.destroy(); done({ status: res.statusCode, text, headers: res.headers }); } });
    res.on('end', () => done({ status: res.statusCode, text, headers: res.headers }));
  });
  req.on('error', fail);
  req.end(body === undefined ? undefined : JSON.stringify(body));
});

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + ': ' + e.message); }
}
const equal = (a, b) => { if (a !== b) throw new Error(`${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };

try {
  for (let i = 0; ; i++) {
    try { await call('GET', '/'); break; } catch (e) { if (i > 100) throw new Error('server did not start: ' + log); await new Promise(r => setTimeout(r, 200)); }
  }
  const page = await call('GET', '/');
  const token = /const t="([0-9a-f]{64})"/.exec(page.text)?.[1];
  const own = { 'x-builder-token': token, origin: `http://localhost:${port}` };

  await test('the page is given the token and no cross-origin permission', async () => {
    equal(page.status, 200); equal(!!token, true); equal(page.headers['access-control-allow-origin'], undefined);
  });
  await test('the page can use the API', async () => equal((await call('GET', '/api/health', own)).status, 200));
  await test('its event stream takes the token in the address', async () => equal((await call('GET', '/api/events?token=' + token)).status, 200));
  await test('no token, no API', async () => equal((await call('GET', '/api/health')).status, 403));
  await test('a wrong token is refused', async () => equal((await call('GET', '/api/health', { 'x-builder-token': 'x'.repeat(64) })).status, 403));
  await test('a hostile Origin is refused, even with the token', async () => {
    for (const origin of ['https://evil.example', 'null', `http://localhost:${port + 1}`]) {
      equal((await call('POST', '/api/run', { ...own, origin }, { code: 'print(1)' })).status, 403);
    }
  });
  await test('a hostile preflight gets no permission', async () => {
    const r = await call('OPTIONS', '/api/run', { origin: 'https://evil.example', 'access-control-request-method': 'POST' });
    equal(r.status, 403); equal(r.headers['access-control-allow-origin'], undefined);
  });
  await test('a request from another site is refused', async () => equal((await call('GET', '/api/health', { ...own, 'sec-fetch-site': 'cross-site' })).status, 403));
  await test('a hostile page cannot read the page under another host name', async () => {
    const r = await call('GET', '/', { host: `evil.example:${port}` });
    equal(r.status, 403); equal(r.text.includes(token), false);
  });
  await test('files outside the public folder are not served', async () => {
    const up = '/' + '..';
    for (const url of [up + '/package.json', up + '%2fpackage.json', up + '/src/server/guard.js']) {
      const r = await call('GET', url);
      equal(r.text.includes('"sanskrit-builder"') || r.text.includes('timingSafeEqual'), false);
    }
  });
  await test('text from a request never reaches a shell', async () => {
    const message = 'a"; echo x > injected.txt; echo "b & echo x > injected.txt & $(echo x > injected.txt)';
    const r = await call('POST', '/api/github/commit', own, { message });
    equal(JSON.parse(r.text).ok, true);
    equal(fs.existsSync(path.join(work, 'injected.txt')), false);
    equal(git('log', '-1', '--format=%s').trim(), message);
  });
  await test('remote names and addresses that git would run are refused', async () => {
    for (const [url, body] of [['/api/github/push', { remote: '--upload-pack=echo' }], ['/api/github/pull', { branch: 'main; echo x' }], ['/api/github/init', { remote_url: 'ext::sh -c echo' }]]) {
      const r = JSON.parse((await call('POST', url, own, body)).text);
      equal(r.ok, false);
      if (!/not a remote|must be an https/.test(r.error)) throw new Error('refused for another reason: ' + r.error);
    }
  });
  await test('server.js builds no shell command', async () => {
    const source = fs.readFileSync(path.join(root, 'src/server/server.js'), 'utf8');
    equal(/(?<![.\w])exec(Sync)?\(|shell\s*:\s*true/.test(source), false);
  });
  await test('a program in the builder runs on the Python engine', async () => {
    const r = JSON.parse((await call('POST', '/api/run', own, { code: 'print(1)' })).text);
    equal(r.success, true);
  });
} finally {
  server.kill();
  await new Promise(r => setTimeout(r, 500));
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* Windows may still hold a file */ }
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
