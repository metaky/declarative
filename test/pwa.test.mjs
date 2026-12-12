import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  CACHE_PREFIX,
  CORE_SHELL_URLS,
  buildServiceWorker,
  computeCacheName,
  discoverModernAssetChunks,
  extractModernAssetsFromHtml,
  renderServiceWorkerSource,
} from '../scripts/build-sw.mjs';
import { ROUTES, ROUTE_PATHS } from '../constants/routeManifest.js';
import {
  DEV_UNREACHABLE_TRANSLATION_MESSAGE,
  OFFLINE_TRANSLATION_MESSAGE,
  UNREACHABLE_TRANSLATION_MESSAGE,
  formatTranslationErrorMessage,
  isNetworkFetchError,
} from '../services/networkErrors.ts';
import {
  DEFAULT_UPDATE_CHECK_INTERVAL_MS,
  initServiceWorker,
} from '../services/swRegistration.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngChunksAndInfo(buffer) {
  assert.ok(buffer.length >= 26, `PNG buffer too small: ${buffer.length} bytes`);
  assert.ok(buffer.subarray(0, 8).equals(PNG_SIGNATURE), 'Missing valid PNG signature');
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'IHDR', 'First PNG chunk must be IHDR');

  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    chunks.push(type);
    offset += 12 + length;
    if (type === 'IEND') break;
  }

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bitDepth: buffer[24],
    colorType: buffer[25],
    chunks,
    hasTrnsChunk: chunks.includes('tRNS'),
  };
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((err) => (err ? reject(err) : resolve())));
  return port;
}

function requestHttp(port, pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          buffer,
          body: buffer.toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

async function startMockServer() {
  const port = await findAvailablePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'development',
      DEV_USE_MOCK_TRANSLATIONS: 'true',
      DEV_BYPASS_CHALLENGE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`mock server did not start within 10s: ${output}`)),
      10_000
    );
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(`Server listening on port ${port}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once('exit', (exitCode) => {
      clearTimeout(timeout);
      reject(new Error(`mock server exited before accepting traffic (${exitCode}): ${output}`));
    });
  });

  return { child, port };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  await stopped;
}

function createServiceWorkerTestHarness(swSource, initialCaches = {}) {
  const ORIGIN = 'https://declarativeapp.org';
  const listeners = { install: [], activate: [], fetch: [] };
  const cacheStores = new Map();

  class MockHeaders {
    constructor(init = {}) {
      this._map = new Map();
      for (const [key, value] of Object.entries(init)) {
        this._map.set(key.toLowerCase(), String(value));
      }
    }
    get(name) {
      return this._map.get(String(name).toLowerCase()) ?? null;
    }
  }

  class MockRequest {
    constructor(input, init = {}) {
      const rawUrl = typeof input === 'string' ? input : input.url;
      this.url = new URL(rawUrl, ORIGIN).href;
      this.method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
      this.mode = init.mode || (typeof input === 'object' && input.mode) || 'cors';
      this.cache = init.cache || (typeof input === 'object' && input.cache) || 'default';
    }
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type ?? 'basic';
      this.redirected = Boolean(init.redirected);
      this.headers = new MockHeaders(init.headers || {});
    }
    clone() {
      return new MockResponse(this.body, {
        status: this.status,
        type: this.type,
        redirected: this.redirected,
        headers: Object.fromEntries(this.headers._map.entries()),
      });
    }
    async text() {
      return String(this.body);
    }
  }

  function normalizeCacheKey(reqOrUrl) {
    const raw = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    return new URL(raw, ORIGIN).href;
  }

  function makeCacheWrapper(storeMap) {
    return {
      async put(reqOrUrl, response) {
        storeMap.set(normalizeCacheKey(reqOrUrl), response.clone());
      },
      async match(reqOrUrl) {
        const hit = storeMap.get(normalizeCacheKey(reqOrUrl));
        return hit ? hit.clone() : undefined;
      },
      async keys() {
        return [...storeMap.keys()].map((url) => new MockRequest(url));
      },
    };
  }

  for (const [cacheName, entries] of Object.entries(initialCaches)) {
    const store = new Map();
    for (const [url, respInit] of Object.entries(entries)) {
      store.set(
        normalizeCacheKey(url),
        respInit instanceof MockResponse ? respInit : new MockResponse(respInit.body ?? '', respInit)
      );
    }
    cacheStores.set(cacheName, store);
  }

  const caches = {
    async open(name) {
      if (!cacheStores.has(name)) {
        cacheStores.set(name, new Map());
      }
      return makeCacheWrapper(cacheStores.get(name));
    },
    async keys() {
      return [...cacheStores.keys()];
    },
    async delete(name) {
      return cacheStores.delete(name);
    },
    async match(reqOrUrl) {
      const key = normalizeCacheKey(reqOrUrl);
      for (const store of cacheStores.values()) {
        if (store.has(key)) {
          return store.get(key).clone();
        }
      }
      return undefined;
    },
  };

  let fetchImpl = async () => new MockResponse('ok', { status: 200, type: 'basic' });
  const fetchCalls = [];
  let skipWaitingCalls = 0;
  let clientsClaimCalls = 0;

  const selfObj = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener(type, fn) {
      if (listeners[type]) listeners[type].push(fn);
    },
    async skipWaiting() {
      skipWaitingCalls += 1;
    },
    clients: {
      async claim() {
        clientsClaimCalls += 1;
      },
    },
  };

  const sandbox = {
    self: selfObj,
    caches,
    Request: MockRequest,
    Response: MockResponse,
    URL,
    Set,
    Promise,
    JSON,
    fetch: async (input, init) => {
      const req = input instanceof MockRequest ? input : new MockRequest(input, init);
      fetchCalls.push({ url: req.url, cache: req.cache, method: req.method });
      return fetchImpl(req);
    },
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(swSource, sandbox);

  async function dispatchLifecycle(type) {
    const waitPromises = [];
    const event = {
      waitUntil(promise) {
        waitPromises.push(Promise.resolve(promise));
      },
    };
    for (const handler of listeners[type]) {
      handler(event);
    }
    await Promise.all(waitPromises);
  }

  async function dispatchFetch(requestInput) {
    const request = requestInput instanceof MockRequest ? requestInput : new MockRequest(requestInput);
    const waitPromises = [];
    let responsePromise = null;
    const event = {
      request,
      respondWith(promise) {
        responsePromise = Promise.resolve(promise);
      },
      waitUntil(promise) {
        waitPromises.push(Promise.resolve(promise));
      },
    };

    for (const handler of listeners.fetch) {
      handler(event);
    }

    if (!responsePromise) {
      return { responded: false, response: null, waitUntilDone: Promise.all(waitPromises) };
    }

    const response = await responsePromise;
    await Promise.all(waitPromises);
    return { responded: true, response, waitUntilDone: Promise.all(waitPromises) };
  }

  return {
    MockRequest,
    MockResponse,
    cacheStores,
    fetchCalls,
    setFetchImpl(fn) {
      fetchImpl = fn;
    },
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClientsClaimCalls: () => clientsClaimCalls,
    dispatchLifecycle,
    dispatchFetch,
  };
}

// ---------------------------------------------------------------------------
// 1. Icon PNG integrity & opacity
// ---------------------------------------------------------------------------
test('all PWA and touch PNG icons exist with opaque RGB encoding and exact dimensions', async () => {
  const expectedIcons = [
    { file: 'apple-touch-icon.png', width: 180, height: 180 },
    { file: 'icon-192.png', width: 192, height: 192 },
    { file: 'icon-512.png', width: 512, height: 512 },
    { file: 'icon-maskable-192.png', width: 192, height: 192 },
    { file: 'icon-maskable-512.png', width: 512, height: 512 },
  ];

  for (const icon of expectedIcons) {
    const buf = await fs.readFile(path.join(ROOT_DIR, 'public', icon.file));
    const info = parsePngChunksAndInfo(buf);
    assert.equal(info.width, icon.width, `${icon.file} width mismatch`);
    assert.equal(info.height, icon.height, `${icon.file} height mismatch`);
    assert.equal(info.bitDepth, 8, `${icon.file} bitDepth must be 8`);
    assert.equal(info.colorType, 2, `${icon.file} must be opaque RGB (colorType=2)`);
    assert.equal(info.hasTrnsChunk, false, `${icon.file} must not contain a tRNS transparency chunk`);
  }

  const any512 = await fs.readFile(path.join(ROOT_DIR, 'public', 'icon-512.png'));
  const maskable512 = await fs.readFile(path.join(ROOT_DIR, 'public', 'icon-maskable-512.png'));
  assert.notEqual(
    Buffer.compare(any512, maskable512),
    0,
    'icon-maskable-512.png should have safe-zone padding distinct from icon-512.png'
  );
});

// ---------------------------------------------------------------------------
// 2. Manifest & HTML hygiene
// ---------------------------------------------------------------------------
test('public/manifest.json has explicit id, clean metadata, separated icon purposes, and no SVG data URI', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'public', 'manifest.json'), 'utf8'));

  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#0284c7');
  assert.equal(manifest.background_color, '#f9fafb');
  assert.ok(typeof manifest.description === 'string' && manifest.description.includes('PDA'));
  assert.ok(Array.isArray(manifest.categories) && manifest.categories.length >= 1);

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length === 4);
  for (const icon of manifest.icons) {
    assert.equal(icon.src.startsWith('data:'), false, `Unexpected data URI in manifest icon: ${icon.src}`);
    assert.notEqual(icon.purpose, 'any maskable', 'Do not combine any and maskable in one icon entry');
    assert.ok(icon.purpose === 'any' || icon.purpose === 'maskable', `Unexpected purpose: ${icon.purpose}`);
    const diskPath = path.join(ROOT_DIR, 'public', icon.src.replace(/^\//, ''));
    assert.equal(await fileExists(diskPath), true, `Missing manifest icon file: ${diskPath}`);
  }

  assert.deepEqual(
    manifest.icons.map((icon) => ({ src: icon.src, sizes: icon.sizes, purpose: icon.purpose })),
    [
      { src: '/icon-192.png', sizes: '192x192', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', purpose: 'any' },
      { src: '/icon-maskable-192.png', sizes: '192x192', purpose: 'maskable' },
      { src: '/icon-maskable-512.png', sizes: '512x512', purpose: 'maskable' },
    ]
  );

  const indexHtml = await fs.readFile(path.join(ROOT_DIR, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />'));
  assert.ok(indexHtml.includes('<link rel="manifest" href="/manifest.json" />'));
});

// ---------------------------------------------------------------------------
// 3. Service Worker build generator unit tests
// ---------------------------------------------------------------------------
test('extractModernAssetsFromHtml selects only modern assets and excludes legacy nomodule chunks', () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <script type="module" crossorigin src="/assets/index-MOD123.js"></script>
        <link rel="modulepreload" href="/assets/vendor-PRE456.js">
        <link rel="stylesheet" crossorigin href="/assets/index-CSS789.css">
      </head>
      <body>
        <script nomodule crossorigin id="vite-legacy-polyfill" src="/assets/polyfills-legacy-OLD1.js"></script>
        <script nomodule crossorigin id="vite-legacy-entry" data-src="/assets/index-legacy-OLD2.js"></script>
      </body>
    </html>
  `;

  const assets = extractModernAssetsFromHtml(html);
  assert.deepEqual(assets, [
    '/assets/index-CSS789.css',
    '/assets/index-MOD123.js',
    '/assets/vendor-PRE456.js',
  ]);

  assert.throws(
    () => extractModernAssetsFromHtml('<html><head><link rel="stylesheet" href="/assets/app.css"></head></html>'),
    /Expected both modern JS and CSS assets/
  );
  assert.throws(
    () => extractModernAssetsFromHtml('<html><head><script type="module" src="/assets/app.js"></script></head></html>'),
    /Expected both modern JS and CSS assets/
  );
});

test('buildServiceWorker creates valid, deterministically hashed sw.js and fails closed on missing files', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'declarative-sw-build-'));
  try {
    await fs.mkdir(path.join(tempRoot, 'assets'), { recursive: true });
    for (const rel of [
      'manifest.json',
      'icon-192.png',
      'icon-512.png',
      'icon-maskable-192.png',
      'icon-maskable-512.png',
      'apple-touch-icon.png',
      'og-image.png',
      'assets/index-AAA111.js',
      'assets/index-BBB222.css',
      'assets/LearningHub-RT1111.js',
      'assets/LearningHub-RT1111.js.gz',
      'assets/LearningHub-RT1111.js.br',
      'assets/DemandRadarPanel-DR2222.js',
      'assets/posthog-PH3333.js',
      'assets/index-legacy-CCC333.js',
      'assets/LearningHub-legacy-LC4444.js',
    ]) {
      await fs.writeFile(path.join(tempRoot, rel), 'stub', 'utf8');
    }

    const htmlV1 = `<!DOCTYPE html><html><head>
      <script type="module" src="/assets/index-AAA111.js"></script>
      <link rel="stylesheet" href="/assets/index-BBB222.css">
    </head><body>
      <script nomodule data-src="/assets/index-legacy-CCC333.js"></script>
    </body></html>`;
    for (const route of ROUTES) {
      const target = path.join(tempRoot, route.htmlOutputPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, `${htmlV1}<!-- ${route.path} -->`, 'utf8');
    }

    const res1 = await buildServiceWorker(tempRoot);
    const swSource1 = await fs.readFile(res1.swPath, 'utf8');
    new vm.Script(swSource1);

    assert.match(res1.cacheName, /^declarative-shell-[a-f0-9]{12}$/);
    for (const routePath of ROUTE_PATHS) {
      assert.ok(res1.precacheUrls.includes(routePath), `precacheUrls missing ${routePath}`);
    }
    assert.ok(res1.precacheUrls.includes('/assets/index-AAA111.js'));
    assert.ok(res1.precacheUrls.includes('/assets/index-BBB222.css'));
    assert.ok(res1.precacheUrls.includes('/assets/LearningHub-RT1111.js'));
    assert.ok(res1.precacheUrls.includes('/assets/DemandRadarPanel-DR2222.js'));
    assert.equal(res1.precacheUrls.some((u) => u.includes('legacy')), false);
    assert.equal(res1.precacheUrls.some((u) => u.includes('posthog')), false);
    assert.equal(res1.precacheUrls.some((u) => u.endsWith('.gz') || u.endsWith('.br')), false);
    assert.equal(res1.precacheUrls.includes('/og-image.png'), false);

    const discovered = await discoverModernAssetChunks(tempRoot);
    assert.deepEqual(discovered, [
      '/assets/DemandRadarPanel-DR2222.js',
      '/assets/LearningHub-RT1111.js',
      '/assets/index-AAA111.js',
      '/assets/index-BBB222.css',
    ]);

    // Identical build yields identical cache name; modifying a subroute or index yields a different cache name.
    const res1Repeat = await buildServiceWorker(tempRoot);
    assert.equal(res1Repeat.cacheName, res1.cacheName);

    const learnHtmlPath = path.join(tempRoot, 'learn', 'index.html');
    const learnOriginal = await fs.readFile(learnHtmlPath, 'utf8');
    await fs.writeFile(learnHtmlPath, `${learnOriginal}<!-- updated -->`, 'utf8');
    const resSubrouteEdited = await buildServiceWorker(tempRoot);
    assert.notEqual(resSubrouteEdited.cacheName, res1.cacheName);
    await fs.writeFile(learnHtmlPath, learnOriginal, 'utf8');

    const cacheNameDifferentTemplate = computeCacheName({
      html: htmlV1,
      precacheUrls: res1.precacheUrls,
      templateFingerprint: 'changed-template',
    });
    assert.notEqual(cacheNameDifferentTemplate, res1.cacheName);

    const htmlV2 = htmlV1.replace('index-AAA111.js', 'index-DDD444.js');
    await fs.writeFile(path.join(tempRoot, 'index.html'), htmlV2, 'utf8');
    // Missing asset file must fail closed.
    await assert.rejects(() => buildServiceWorker(tempRoot), /Precache target missing/);

    await fs.writeFile(path.join(tempRoot, 'assets/index-DDD444.js'), 'stub2', 'utf8');
    const res2 = await buildServiceWorker(tempRoot);
    assert.notEqual(res2.cacheName, res1.cacheName);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. Service Worker runtime behavior in vm sandbox
// ---------------------------------------------------------------------------
test('generated sw.js handles install, activate cleanup, bypasses, and offline fallback safely', async () => {
  const precacheUrls = [...CORE_SHELL_URLS, '/assets/index-TEST1.js', '/assets/index-TEST1.css'];
  const cacheName = `${CACHE_PREFIX}abc123def456`;
  const swSource = renderServiceWorkerSource({ cacheName, precacheUrls });

  // 4a. Install precaches all routes and '/manifest.json' with cache:'reload' + skipWaiting()
  const harness = createServiceWorkerTestHarness(swSource, {
    [`${CACHE_PREFIX}old999999999`]: {
      '/': { body: 'old-shell', status: 200 },
      '/assets/LearningHub-PREV11.js': { body: 'old-learn-chunk', status: 200 },
    },
    'third-party-cache': { '/keep-me': { body: 'keep', status: 200 } },
  });

  const routeSet = new Set(ROUTE_PATHS);
  harness.setFetchImpl(async (req) => {
    const pathname = new URL(req.url).pathname;
    const headers = routeSet.has(pathname) ? { 'content-type': 'text/html; charset=utf-8' } : {};
    return new harness.MockResponse(`body:${pathname}`, { status: 200, type: 'basic', headers });
  });

  await harness.dispatchLifecycle('install');
  assert.equal(harness.getSkipWaitingCalls(), 1);
  assert.equal(harness.fetchCalls.length, precacheUrls.length);

  for (const call of harness.fetchCalls) {
    const pathname = new URL(call.url).pathname;
    const expectedMode =
      routeSet.has(pathname) || pathname === '/manifest.json' ? 'reload' : 'default';
    assert.equal(call.cache, expectedMode, `Unexpected cache mode for ${pathname}`);
  }
  const activeCacheMap = harness.cacheStores.get(cacheName);
  assert.ok(activeCacheMap, 'Expected new precache bucket to exist');
  assert.equal(activeCacheMap.size, precacheUrls.length);

  // 4b. Activate removes old declarative-shell-* caches only, preserves unrelated caches,
  // carries forward prior /assets/* chunks for open tabs, and claims clients
  await harness.dispatchLifecycle('activate');
  assert.equal(harness.getClientsClaimCalls(), 1);
  assert.equal(harness.cacheStores.has(`${CACHE_PREFIX}old999999999`), false);
  assert.equal(harness.cacheStores.has(cacheName), true);
  assert.equal(harness.cacheStores.has('third-party-cache'), true);
  assert.equal(
    activeCacheMap.has('https://declarativeapp.org/assets/LearningHub-PREV11.js'),
    true,
    'Activate must retain prior /assets/* route chunks so open tabs do not hit missing chunks'
  );
  assert.equal(
    await activeCacheMap.get('https://declarativeapp.org/').text(),
    'body:/',
    'Activate must not overwrite fresh route HTML with stale HTML from prior cache'
  );

  // 4c. Non-GET, cross-origin, /api/*, and non-shell static files are never intercepted
  for (const bypassReq of [
    new harness.MockRequest('/api/translate', { method: 'POST' }),
    new harness.MockRequest('/api/challenge', { method: 'GET' }),
    new harness.MockRequest('/api/healthz', { method: 'GET' }),
    new harness.MockRequest('https://us.i.posthog.com/i/v0/e/', { method: 'POST' }),
    new harness.MockRequest('https://us.i.posthog.com/static/array.js', { method: 'GET' }),
    new harness.MockRequest('chrome-extension://abcdef/content.js', { method: 'GET' }),
    new harness.MockRequest('/og-image.png', { method: 'GET' }),
    new harness.MockRequest('/robots.txt', { method: 'GET' }),
  ]) {
    const result = await harness.dispatchFetch(bypassReq);
    assert.equal(result.responded, false, `Expected SW to skip ${bypassReq.method} ${bypassReq.url}`);
  }

  // 4d. Navigate online updates that route's cache key without overwriting '/'
  harness.setFetchImpl(async () =>
    new harness.MockResponse('fresh-learn-html-v2', {
      status: 200,
      type: 'basic',
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  );
  const navLearnOnline = await harness.dispatchFetch(
    new harness.MockRequest('/learn', { mode: 'navigate' })
  );
  assert.equal(navLearnOnline.responded, true);
  assert.equal(await navLearnOnline.response.text(), 'fresh-learn-html-v2');
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/learn').text(), 'fresh-learn-html-v2');
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/').text(), 'body:/');

  // Update '/' directly and verify it updates '/' only
  harness.setFetchImpl(async () =>
    new harness.MockResponse('fresh-root-html-v2', {
      status: 200,
      type: 'basic',
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  );
  await harness.dispatchFetch(new harness.MockRequest('/', { mode: 'navigate' }));
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/').text(), 'fresh-root-html-v2');
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/learn').text(), 'fresh-learn-html-v2');

  // 404 on unknown route must NOT be cached
  harness.setFetchImpl(async () =>
    new harness.MockResponse('not-found-page', {
      status: 404,
      type: 'basic',
      headers: { 'content-type': 'text/html' },
    })
  );
  const nav404 = await harness.dispatchFetch(new harness.MockRequest('/unknown-route', { mode: 'navigate' }));
  assert.equal(nav404.response.status, 404);
  assert.equal(activeCacheMap.has('https://declarativeapp.org/unknown-route'), false);

  // 503 or redirected navigation must NOT poison cached '/'
  harness.setFetchImpl(async () =>
    new harness.MockResponse('bad-gateway', {
      status: 503,
      type: 'basic',
      headers: { 'content-type': 'text/html' },
    })
  );
  const nav503 = await harness.dispatchFetch(new harness.MockRequest('/', { mode: 'navigate' }));
  assert.equal(nav503.response.status, 503);
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/').text(), 'fresh-root-html-v2');

  harness.setFetchImpl(async () =>
    new harness.MockResponse('redirected-html', {
      status: 200,
      type: 'basic',
      redirected: true,
      headers: { 'content-type': 'text/html' },
    })
  );
  await harness.dispatchFetch(new harness.MockRequest('/', { mode: 'navigate' }));
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/').text(), 'fresh-root-html-v2');

  // Offline navigation returns route-specific cached HTML for '/learn' and '/', and falls back to '/' for unknown routes
  harness.setFetchImpl(async () => {
    throw new TypeError('Failed to fetch');
  });
  const navOfflineLearn = await harness.dispatchFetch(new harness.MockRequest('/learn', { mode: 'navigate' }));
  assert.equal(navOfflineLearn.response.status, 200);
  assert.equal(await navOfflineLearn.response.text(), 'fresh-learn-html-v2');

  const navOfflineRoot = await harness.dispatchFetch(new harness.MockRequest('/', { mode: 'navigate' }));
  assert.equal(navOfflineRoot.response.status, 200);
  assert.equal(await navOfflineRoot.response.text(), 'fresh-root-html-v2');

  const navOfflineUnknown = await harness.dispatchFetch(new harness.MockRequest('/unknown', { mode: 'navigate' }));
  assert.equal(navOfflineUnknown.response.status, 200);
  assert.equal(await navOfflineUnknown.response.text(), 'fresh-root-html-v2');

  // 4e. Hashed /assets/* is cache-first, and uncached 500 does not cache
  const callsBeforeAssetHit = harness.fetchCalls.length;
  const assetHit = await harness.dispatchFetch(new harness.MockRequest('/assets/index-TEST1.js'));
  assert.equal(assetHit.response.status, 200);
  assert.equal(await assetHit.response.text(), 'body:/assets/index-TEST1.js');
  assert.equal(harness.fetchCalls.length, callsBeforeAssetHit);

  harness.setFetchImpl(async () => new harness.MockResponse('missing', { status: 404, type: 'basic' }));
  const asset404 = await harness.dispatchFetch(new harness.MockRequest('/assets/missing.js'));
  assert.equal(asset404.response.status, 404);
  assert.equal(activeCacheMap.has('https://declarativeapp.org/assets/missing.js'), false);

  // 4f. SWR paths return cached immediately and refresh in background on 200 basic
  harness.setFetchImpl(async () => new harness.MockResponse('manifest-v2', { status: 200, type: 'basic' }));
  const swrFirst = await harness.dispatchFetch(new harness.MockRequest('/manifest.json'));
  assert.equal(await swrFirst.response.text(), 'body:/manifest.json');
  assert.equal(await activeCacheMap.get('https://declarativeapp.org/manifest.json').text(), 'manifest-v2');

  // 4g. Failed precache rejects install and avoids skipWaiting()
  const badInstallHarness = createServiceWorkerTestHarness(swSource);
  badInstallHarness.setFetchImpl(async () => new harness.MockResponse('err', { status: 500, type: 'basic' }));
  await assert.rejects(() => badInstallHarness.dispatchLifecycle('install'), /Failed to precache/);
  assert.equal(badInstallHarness.getSkipWaitingCalls(), 0);
});

test('generated sw.js returns clean 503 Response on uncached offline navigation', async () => {
  const swSource = renderServiceWorkerSource({
    cacheName: `${CACHE_PREFIX}emptytest01`,
    precacheUrls: [...CORE_SHELL_URLS, '/assets/index-TEST1.js', '/assets/index-TEST1.css'],
  });
  const harness = createServiceWorkerTestHarness(swSource);
  harness.setFetchImpl(async () => {
    throw new TypeError('Failed to fetch');
  });

  const result = await harness.dispatchFetch(new harness.MockRequest('/', { mode: 'navigate' }));
  assert.equal(result.responded, true);
  assert.equal(result.response.status, 503);
  assert.equal(await result.response.text(), 'Offline');
});

// ---------------------------------------------------------------------------
// 5. SW registration & offline error formatting
// ---------------------------------------------------------------------------
test('initServiceWorker registers in prod, throttles visibility updates, and unregisters in dev', async () => {
  // Prod with readyState === 'loading' waits for load event
  const winListeners = new Map();
  const docListeners = new Map();
  let updateCalls = 0;
  let registerArgs = null;

  const mockDoc = {
    readyState: 'loading',
    visibilityState: 'visible',
    addEventListener: (type, fn) => docListeners.set(type, fn),
    removeEventListener: (type) => docListeners.delete(type),
  };
  const mockWin = {
    addEventListener: (type, fn) => winListeners.set(type, fn),
    removeEventListener: (type) => winListeners.delete(type),
  };
  const mockSwContainer = {
    register: async (url, opts) => {
      registerArgs = { url, opts };
      return {
        update: async () => {
          updateCalls += 1;
        },
        unregister: async () => true,
      };
    },
    getRegistrations: async () => [],
  };

  let fakeNow = 1_000_000;
  const prodHandle = initServiceWorker({
    isProd: true,
    isDev: false,
    swContainer: mockSwContainer,
    win: mockWin,
    doc: mockDoc,
    now: () => fakeNow,
    updateIntervalMs: DEFAULT_UPDATE_CHECK_INTERVAL_MS,
  });

  assert.equal(registerArgs, null, 'Should wait for window load before registering');
  winListeners.get('load')?.();
  const registration = await prodHandle.ready;
  assert.ok(registration);
  assert.deepEqual(registerArgs, { url: '/sw.js', opts: { updateViaCache: 'none' } });

  // Throttling visibilitychange updates
  const onVisibility = docListeners.get('visibilitychange');
  assert.ok(onVisibility);
  onVisibility();
  assert.equal(updateCalls, 0, 'Should throttle immediate visibilitychange');

  fakeNow += DEFAULT_UPDATE_CHECK_INTERVAL_MS - 1;
  onVisibility();
  assert.equal(updateCalls, 0, 'Should throttle before interval expires');

  fakeNow += 1;
  mockDoc.visibilityState = 'hidden';
  onVisibility();
  assert.equal(updateCalls, 0, 'Should ignore hidden visibilityState');

  mockDoc.visibilityState = 'visible';
  onVisibility();
  assert.equal(updateCalls, 1, 'Should call registration.update() once interval elapses');

  prodHandle.cleanup();
  fakeNow += DEFAULT_UPDATE_CHECK_INTERVAL_MS * 2;
  onVisibility();
  assert.equal(updateCalls, 1, 'Should not call update after cleanup');

  // Dev mode unregisters leftover registrations and never registers
  let unregisteredCount = 0;
  let devRegistered = false;
  const devHandle = initServiceWorker({
    isProd: false,
    isDev: true,
    swContainer: {
      register: async () => {
        devRegistered = true;
        return { update: async () => {}, unregister: async () => true };
      },
      getRegistrations: async () => [
        { update: async () => {}, unregister: async () => { unregisteredCount += 1; return true; } },
        { update: async () => {}, unregister: async () => { unregisteredCount += 1; return true; } },
      ],
    },
    win: mockWin,
    doc: mockDoc,
  });
  await devHandle.ready;
  assert.equal(devRegistered, false);
  assert.equal(unregisteredCount, 2);

  // Registration rejection never throws
  const failingHandle = initServiceWorker({
    isProd: true,
    isDev: false,
    swContainer: {
      register: async () => {
        throw new Error('Blocked');
      },
      getRegistrations: async () => [],
    },
    win: null,
    doc: { ...mockDoc, readyState: 'complete' },
  });
  assert.equal(await failingHandle.ready, null);
});

test('formatTranslationErrorMessage handles offline, browser network errors, and online fallbacks', () => {
  for (const rawMsg of [
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    'The Internet connection appears to be offline.',
  ]) {
    const err = new TypeError(rawMsg);
    assert.equal(isNetworkFetchError(err), true);
    assert.equal(formatTranslationErrorMessage(err, { isOnline: false, isDev: false }), OFFLINE_TRANSLATION_MESSAGE);
    assert.equal(formatTranslationErrorMessage(err, { isOnline: true, isDev: false }), UNREACHABLE_TRANSLATION_MESSAGE);
    assert.equal(formatTranslationErrorMessage(err, { isOnline: true, isDev: true }), DEV_UNREACHABLE_TRANSLATION_MESSAGE);
  }

  assert.equal(
    formatTranslationErrorMessage(new Error('Rate limit reached. Please wait 12 seconds before trying again.'), {
      isOnline: false,
      isDev: false,
    }),
    'Rate limit reached. Please wait 12 seconds before trying again.'
  );
  assert.equal(
    formatTranslationErrorMessage(new Error(''), { isOnline: false, isDev: false }),
    OFFLINE_TRANSLATION_MESSAGE
  );
});

// ---------------------------------------------------------------------------
// 6. Express server.js integration & dist parity
// ---------------------------------------------------------------------------
test('server.js serves sw.js, manifest.json, and maskable icons with expected headers and built dist parity', async () => {
  const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!(await fileExists(distIndexPath))) {
    return;
  }

  const distIndexHtml = await fs.readFile(distIndexPath, 'utf8');
  const modernAssets = extractModernAssetsFromHtml(distIndexHtml);

  const { child, port } = await startMockServer();
  try {
    const swRes = await requestHttp(port, '/sw.js');
    assert.equal(swRes.statusCode, 200);
    assert.match(String(swRes.headers['content-type']), /javascript/i);
    assert.equal(swRes.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    for (const asset of modernAssets) {
      assert.ok(swRes.body.includes(asset), `sw.js missing modern built asset ${asset}`);
    }
    for (const routePath of ROUTE_PATHS) {
      assert.ok(swRes.body.includes(JSON.stringify(routePath)), `sw.js missing route ${routePath}`);
    }
    assert.equal(swRes.body.includes('-legacy-'), false, 'sw.js must not precache legacy bundles');
    assert.equal(swRes.body.includes('og-image.png'), false, 'sw.js must not precache og-image.png');

    const manifestRes = await requestHttp(port, '/manifest.json');
    assert.equal(manifestRes.statusCode, 200);
    assert.match(String(manifestRes.headers['content-type']), /application\/manifest\+json/i);
    assert.equal(manifestRes.headers['cache-control'], 'no-cache');
    const manifestJson = JSON.parse(manifestRes.body);
    assert.equal(manifestJson.id, '/');

    for (const maskableFile of ['/icon-maskable-192.png', '/icon-maskable-512.png']) {
      const iconRes = await requestHttp(port, maskableFile);
      assert.equal(iconRes.statusCode, 200);
      assert.match(String(iconRes.headers['content-type']), /image\/png/i);
      assert.equal(iconRes.headers['cross-origin-resource-policy'], 'cross-origin');
      assert.equal(iconRes.headers['cache-control'], 'public, max-age=86400');
      const info = parsePngChunksAndInfo(iconRes.buffer);
      const expectedDim = maskableFile.includes('192') ? 192 : 512;
      assert.equal(info.width, expectedDim);
      assert.equal(info.height, expectedDim);
    }

    for (const routePath of ROUTE_PATHS) {
      const routeRes = await requestHttp(port, routePath);
      assert.equal(routeRes.statusCode, 200, `Expected 200 for ${routePath}`);
      assert.equal(routeRes.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    }
  } finally {
    await stopServer(child);
  }
});
