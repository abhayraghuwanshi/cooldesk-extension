// Run: node --test src/features/terminal/shellServers.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUrlScanner, localUrlsIn, serverChips, stripAnsi } from './shellServers.js';

test('Vite: the port is bolded, the Network line is not local', () => {
  const out = '  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\r\n'
    + '  \x1b[32m➜\x1b[39m  \x1b[1mNetwork\x1b[22m: http://192.168.1.4:5173/\r\n';
  assert.deepEqual(localUrlsIn(out), [{ port: 5173, url: 'http://localhost:5173/' }]);
});

test('common servers', () => {
  assert.deepEqual(localUrlsIn('   - Local:        http://localhost:3000\n'), [{ port: 3000, url: 'http://localhost:3000/' }]);
  assert.deepEqual(localUrlsIn('Starting development server at http://127.0.0.1:8000/\n'), [{ port: 8000, url: 'http://127.0.0.1:8000/' }]);
  assert.deepEqual(localUrlsIn(' * Running on http://127.0.0.1:5000\n'), [{ port: 5000, url: 'http://127.0.0.1:5000/' }]);
  assert.deepEqual(localUrlsIn('Serving HTTP on :: port 8000 (http://[::]:8000/) ...\n'), [{ port: 8000, url: 'http://localhost:8000/' }]);
  assert.deepEqual(localUrlsIn('Listening on http://0.0.0.0:4000.'), [{ port: 4000, url: 'http://localhost:4000/' }]);
  assert.deepEqual(localUrlsIn('┃ Local    http://localhost:4321/docs/'), [{ port: 4321, url: 'http://localhost:4321/docs/' }]);
  assert.deepEqual(localUrlsIn('HTTPS://LOCALHOST:8443/app'), [{ port: 8443, url: 'https://localhost:8443/app' }]);
});

test('no port, other hosts, and one entry per port', () => {
  assert.deepEqual(localUrlsIn('see http://localhost/docs and https://example.com:8080/'), []);
  assert.deepEqual(localUrlsIn('http://localhost:5173/ then http://localhost:5173/about'), [{ port: 5173, url: 'http://localhost:5173/' }]);
});

test('matches inside the carried tail are skipped', () => {
  const tail = 'Local: http://localhost:5173/\n';
  assert.deepEqual(localUrlsIn(`${tail}hmr update /src/App.jsx`, tail.length), []);
  // An address split across chunks completes in the new text: counted.
  const split = 'Local: http://local';
  assert.deepEqual(localUrlsIn(`${split}host:5173/\n`, split.length), [{ port: 5173, url: 'http://localhost:5173/' }]);
});

test('stripAnsi drops colours and titles', () => {
  assert.equal(stripAnsi('\x1b]0;~/x\x07\x1b[1;32mok\x1b[0m'), 'ok');
});

test('serverChips prefers the printed address', () => {
  const printed = new Map([[4321, 'http://localhost:4321/docs/']]);
  assert.deepEqual(serverChips([{ port: 4321, pid: 1, process: 'node' }, { port: 9000, pid: 2 }], printed), [
    { port: 4321, process: 'node', url: 'http://localhost:4321/docs/' },
    { port: 9000, process: '', url: 'http://localhost:9000/' },
  ]);
});

test('the scanner reports an address once, even split across reads', () => {
  const scan = createUrlScanner();
  assert.deepEqual(scan('\x1b[36mLocal: http://local'), []);
  assert.deepEqual(scan('host:\x1b[1m5173\x1b[22m/\x1b[39m\r\n'), [{ port: 5173, url: 'http://localhost:5173/' }]);
  assert.deepEqual(scan('\x1b[2m12:00:01\x1b[22m hmr update /src/App.jsx\r\n'), []);
  assert.deepEqual(scan('compiled in 12ms'), []);
});
