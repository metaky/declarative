import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  ANALYTICS_OPT_OUT_STORAGE_KEY,
  MAX_QUEUED_EVENTS,
  POSTHOG_INIT_OPTIONS,
  POSTHOG_PROJECT_KEY,
  __resetAnalyticsForTests,
  getQueuedEventCount,
  identifyUser,
  isAnalyticsOptedOut,
  isDoNotTrackEnabled,
  scheduleAnalyticsInit,
  setAnalyticsOptOut,
  trackEvent,
  trackPageview,
} from '../services/analytics.ts';
import {
  CACHE_PREFIX,
  CORE_SHELL_URLS,
  extractModernAssetsFromHtml,
  renderServiceWorkerSource,
} from '../scripts/build-sw.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    _map: map,
  };
}

function createMockPosthog() {
  const calls = {
    init: [],
    capture: [],
    identify: [],
    optOut: 0,
    optIn: 0,
  };
  let optedOut = false;

  return {
    calls,
    client: {
      init(apiKey, config) {
        calls.init.push({ apiKey, config });
      },
      capture(eventName, properties) {
        calls.capture.push({ eventName, properties });
      },
      identify(userId, properties) {
        calls.identify.push({ userId, properties });
      },
      opt_out_capturing() {
        optedOut = true;
        calls.optOut += 1;
      },
      opt_in_capturing() {
        optedOut = false;
        calls.optIn += 1;
      },
      has_opted_out_capturing() {
        return optedOut;
      },
    },
  };
}

function createMockBrowserEnv({
  readyState = 'loading',
  withIdleCallback = true,
  dnt = null,
  storage = createMockStorage(),
} = {}) {
  const loadListeners = [];
  const idleCallbacks = new Map();
  const timers = new Map();
  let nextHandle = 1;

  const win = {
    localStorage: storage,
    doNotTrack: null,
    addEventListener(type, fn) {
      if (type === 'load') loadListeners.push(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'load') {
        const idx = loadListeners.indexOf(fn);
        if (idx >= 0) loadListeners.splice(idx, 1);
      }
    },
    ...(withIdleCallback
      ? {
          requestIdleCallback(cb, opts) {
            const id = nextHandle++;
            idleCallbacks.set(id, { cb, opts });
            return id;
          },
          cancelIdleCallback(id) {
            idleCallbacks.delete(id);
          },
        }
      : {}),
    setTimeout(cb, delayMs) {
      const id = nextHandle++;
      timers.set(id, { cb, delayMs });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };

  const doc = { readyState };
  const nav = { doNotTrack: dnt };

  return {
    win,
    doc,
    nav,
    storage,
    triggerLoad() {
      doc.readyState = 'complete';
      const pending = loadListeners.splice(0, loadListeners.length);
      for (const fn of pending) fn();
    },
    triggerIdle() {
      const entries = [...idleCallbacks.entries()];
      idleCallbacks.clear();
      for (const [, { cb }] of entries) cb();
    },
    triggerTimers() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, { cb }] of entries) cb();
    },
    getPendingIdleCount: () => idleCallbacks.size,
    getPendingTimerCount: () => timers.size,
  };
}

async function withMockGlobals(win, nav, fn) {
  const prevWindow = globalThis.window;
  const prevNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  try {
    return await fn();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
    }
    if (prevNavigator === undefined) {
      delete globalThis.navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true, writable: true });
    }
  }
}

test('queues early capture/pageview/identify calls with a 50-event cap and flushes in order after idle init', async () => {
  __resetAnalyticsForTests();
  const env = createMockBrowserEnv({ readyState: 'loading', withIdleCallback: true });
  const mockPh = createMockPosthog();
  let loaderCalls = 0;

  await withMockGlobals(env.win, env.nav, async () => {
    const handle = scheduleAnalyticsInit({
      storage: env.storage,
      nav: env.nav,
      win: env.win,
      doc: env.doc,
      loader: async () => {
        loaderCalls += 1;
        return mockPh.client;
      },
    });

    assert.equal(loaderCalls, 0, 'Loader must not run before load + idle');
    assert.equal(env.getPendingIdleCount(), 0, 'Idle callback must wait for window load');

    trackEvent('first_event', { step: 1 });
    trackPageview('https://declarativeapp.org/learn');
    identifyUser('user-123', { role: 'parent' });
    for (let i = 0; i < MAX_QUEUED_EVENTS + 10; i += 1) {
      trackEvent(`burst_${i}`, { index: i });
    }

    assert.equal(getQueuedEventCount(), MAX_QUEUED_EVENTS, 'Queue must cap at MAX_QUEUED_EVENTS');
    assert.equal(mockPh.calls.capture.length, 0);

    env.triggerLoad();
    assert.equal(env.getPendingIdleCount(), 1, 'Should schedule requestIdleCallback after load');
    assert.equal(loaderCalls, 0, 'Loader must not run until idle callback fires');

    env.triggerIdle();
    const client = await handle.ready;
    assert.equal(client, mockPh.client);
    assert.equal(loaderCalls, 1);

    assert.equal(mockPh.calls.init.length, 1);
    assert.equal(mockPh.calls.init[0].apiKey, POSTHOG_PROJECT_KEY);
    assert.equal(mockPh.calls.init[0].config.disable_surveys, true);
    assert.equal(mockPh.calls.init[0].config.capture_dead_clicks, false);
    assert.equal(mockPh.calls.init[0].config.capture_exceptions, false);
    assert.notEqual(mockPh.calls.init[0].config.disable_session_recording, true);
    assert.deepEqual(mockPh.calls.init[0].config.session_recording, {
      maskAllInputs: true,
      maskTextSelector: '[data-ph-mask]',
    });
    assert.equal(mockPh.calls.init[0].config.respect_dnt, true);
    assert.equal(mockPh.calls.init[0].config.autocapture, true);

    assert.equal(getQueuedEventCount(), 0, 'Queue must be drained after flush');
    // 1 identify + 49 capture calls = 50 total queued actions
    assert.equal(mockPh.calls.identify.length, 1);
    assert.deepEqual(mockPh.calls.identify[0], { userId: 'user-123', properties: { role: 'parent' } });
    assert.equal(mockPh.calls.capture.length, MAX_QUEUED_EVENTS - 1);
    assert.deepEqual(mockPh.calls.capture[0], { eventName: 'first_event', properties: { step: 1 } });
    assert.deepEqual(mockPh.calls.capture[1], {
      eventName: '$pageview',
      properties: { $current_url: 'https://declarativeapp.org/learn' },
    });
    assert.equal(mockPh.calls.capture[2].eventName, 'burst_0');
    assert.equal(mockPh.calls.capture[mockPh.calls.capture.length - 1].eventName, `burst_${MAX_QUEUED_EVENTS - 4}`);

    // Post-init events go directly to PostHog
    trackEvent('post_init_event', { ok: true });
    assert.equal(mockPh.calls.capture[mockPh.calls.capture.length - 1].eventName, 'post_init_event');
  });
});

test('falls back to setTimeout when requestIdleCallback is unavailable', async () => {
  __resetAnalyticsForTests();
  const env = createMockBrowserEnv({ readyState: 'complete', withIdleCallback: false });
  const mockPh = createMockPosthog();
  let loaderCalls = 0;

  await withMockGlobals(env.win, env.nav, async () => {
    const handle = scheduleAnalyticsInit({
      storage: env.storage,
      nav: env.nav,
      win: env.win,
      doc: env.doc,
      loader: async () => {
        loaderCalls += 1;
        return mockPh.client;
      },
    });

    assert.equal(env.getPendingTimerCount(), 1);
    assert.equal(loaderCalls, 0);

    env.triggerTimers();
    const client = await handle.ready;
    assert.equal(client, mockPh.client);
    assert.equal(loaderCalls, 1);
  });
});

test('skips loading posthog-js completely when localStorage opt-out or Do Not Track is set', async () => {
  // 1. localStorage opt-out
  __resetAnalyticsForTests();
  const optedOutStorage = createMockStorage({ [ANALYTICS_OPT_OUT_STORAGE_KEY]: 'true' });
  const envOptOut = createMockBrowserEnv({ readyState: 'complete', storage: optedOutStorage });
  let loaderCalls = 0;

  await withMockGlobals(envOptOut.win, envOptOut.nav, async () => {
    assert.equal(isAnalyticsOptedOut(optedOutStorage), true);
    const handle = scheduleAnalyticsInit({
      storage: optedOutStorage,
      nav: envOptOut.nav,
      win: envOptOut.win,
      doc: envOptOut.doc,
      loader: async () => {
        loaderCalls += 1;
        return createMockPosthog().client;
      },
    });
    trackEvent('should_not_queue');
    assert.equal(getQueuedEventCount(), 0);
    assert.equal(envOptOut.getPendingIdleCount(), 0);
    assert.equal(await handle.ready, null);
    assert.equal(loaderCalls, 0);
  });

  // 2. Do Not Track ('1' and 'yes')
  for (const dntValue of ['1', 'yes']) {
    __resetAnalyticsForTests();
    const envDnt = createMockBrowserEnv({ readyState: 'complete', dnt: dntValue });
    let dntLoaderCalls = 0;

    await withMockGlobals(envDnt.win, envDnt.nav, async () => {
      assert.equal(isDoNotTrackEnabled(envDnt.nav, envDnt.win), true);
      const handle = scheduleAnalyticsInit({
        storage: envDnt.storage,
        nav: envDnt.nav,
        win: envDnt.win,
        doc: envDnt.doc,
        loader: async () => {
          dntLoaderCalls += 1;
          return createMockPosthog().client;
        },
      });
      trackEvent('dnt_blocked');
      assert.equal(getQueuedEventCount(), 0);
      assert.equal(envDnt.getPendingIdleCount(), 0);
      assert.equal(await handle.ready, null);
      assert.equal(dntLoaderCalls, 0);
    });
  }
});

test('setAnalyticsOptOut cancels pending load, clears queue, and notifies loaded PostHog instance', async () => {
  // Case A: Opt out before idle callback fires
  __resetAnalyticsForTests();
  const envA = createMockBrowserEnv({ readyState: 'complete' });
  let loaderCallsA = 0;

  await withMockGlobals(envA.win, envA.nav, async () => {
    const handle = scheduleAnalyticsInit({
      storage: envA.storage,
      nav: envA.nav,
      win: envA.win,
      doc: envA.doc,
      loader: async () => {
        loaderCallsA += 1;
        return createMockPosthog().client;
      },
    });
    trackEvent('queued_before_opt_out');
    assert.equal(getQueuedEventCount(), 1);
    assert.equal(envA.getPendingIdleCount(), 1);

    setAnalyticsOptOut(true, envA.storage);
    assert.equal(envA.storage.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY), 'true');
    assert.equal(getQueuedEventCount(), 0);
    assert.equal(envA.getPendingIdleCount(), 0);
    assert.equal(await handle.ready, null);
    assert.equal(loaderCallsA, 0);
  });

  // Case B: Opt out / opt in after PostHog is already loaded
  __resetAnalyticsForTests();
  const envB = createMockBrowserEnv({ readyState: 'complete' });
  const mockPh = createMockPosthog();

  await withMockGlobals(envB.win, envB.nav, async () => {
    const handle = scheduleAnalyticsInit({
      storage: envB.storage,
      nav: envB.nav,
      win: envB.win,
      doc: envB.doc,
      loader: async () => mockPh.client,
    });
    envB.triggerIdle();
    await handle.ready;

    setAnalyticsOptOut(true, envB.storage);
    assert.equal(mockPh.calls.optOut, 1);
    assert.equal(isAnalyticsOptedOut(envB.storage), true);

    setAnalyticsOptOut(false, envB.storage);
    assert.equal(mockPh.calls.optIn, 1);
    assert.equal(envB.storage.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY), null);
    assert.equal(isAnalyticsOptedOut(envB.storage), false);
  });
});

test('source files contain no static posthog-js imports and POSTHOG_INIT_OPTIONS disables unused extensions', async () => {
  for (const relPath of ['index.tsx', 'services/analytics.ts', 'services/geminiService.ts']) {
    const source = await fs.readFile(path.join(ROOT_DIR, relPath), 'utf8');
    // Only `import type ... from 'posthog-js'` or dynamic `import('posthog-js')` is permitted
    const staticImportRegex = /^\s*import\s+(?!type\b)[^;\n]*['"]posthog-js['"]/m;
    assert.equal(
      staticImportRegex.test(source),
      false,
      `${relPath} must not statically import posthog-js`
    );
  }

  assert.equal(POSTHOG_INIT_OPTIONS.disable_surveys, true);
  assert.equal(POSTHOG_INIT_OPTIONS.capture_dead_clicks, false);
  assert.equal(POSTHOG_INIT_OPTIONS.capture_exceptions, false);
  assert.notEqual(POSTHOG_INIT_OPTIONS.disable_session_recording, true);
  assert.deepEqual(POSTHOG_INIT_OPTIONS.session_recording, {
    maskAllInputs: true,
    maskTextSelector: '[data-ph-mask]',
  });
});

test('Service Worker excludes posthog chunks from precache and retains prior /assets/* entries across activations', async () => {
  const htmlWithPreload = `
    <!DOCTYPE html>
    <html>
      <head>
        <script type="module" src="/assets/index-NEW111.js"></script>
        <link rel="modulepreload" href="/assets/posthog-LAZY222.js">
        <link rel="stylesheet" href="/assets/index-CSS333.css">
      </head>
    </html>
  `;
  const extracted = extractModernAssetsFromHtml(htmlWithPreload);
  assert.deepEqual(extracted, ['/assets/index-CSS333.css', '/assets/index-NEW111.js']);

  const oldCacheName = `${CACHE_PREFIX}oldbuild0001`;
  const newCacheName = `${CACHE_PREFIX}newbuild0002`;
  const swSource = renderServiceWorkerSource({
    cacheName: newCacheName,
    precacheUrls: [...CORE_SHELL_URLS, '/assets/index-NEW111.js', '/assets/index-CSS333.css'],
  });

  const ORIGIN = 'https://declarativeapp.org';
  const listeners = { install: [], activate: [], fetch: [] };
  const stores = new Map([
    [
      oldCacheName,
      new Map([
        [`${ORIGIN}/`, { body: 'old-root-html', status: 200, ok: true, type: 'basic', redirected: false }],
        [
          `${ORIGIN}/assets/posthog-OLD999.js`,
          { body: '/* old lazy posthog chunk */', status: 200, ok: true, type: 'basic', redirected: false },
        ],
        [
          `${ORIGIN}/assets/index-OLD888.js`,
          { body: '/* old entry */', status: 200, ok: true, type: 'basic', redirected: false },
        ],
      ]),
    ],
  ]);

  const wrapResp = (entry) => ({
    ...entry,
    clone() {
      return wrapResp(entry);
    },
    async text() {
      return entry.body;
    },
  });

  const normalizeKey = (reqOrUrl) => new URL(typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url, ORIGIN).href;

  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async keys() {
          return [...store.keys()].map((url) => ({ url }));
        },
        async match(reqOrUrl) {
          const hit = store.get(normalizeKey(reqOrUrl));
          return hit ? wrapResp(hit) : undefined;
        },
        async put(reqOrUrl, resp) {
          store.set(normalizeKey(reqOrUrl), {
            body: await resp.text(),
            status: resp.status,
            ok: resp.ok,
            type: resp.type,
            redirected: resp.redirected,
          });
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };

  let networkFetches = 0;
  const sandbox = {
    self: {
      location: new URL(`${ORIGIN}/sw.js`),
      addEventListener(type, fn) {
        if (listeners[type]) listeners[type].push(fn);
      },
      async skipWaiting() {},
      clients: { async claim() {} },
    },
    caches,
    Request: class {
      constructor(input, init = {}) {
        this.url = new URL(typeof input === 'string' ? input : input.url, ORIGIN).href;
        this.method = (init.method || 'GET').toUpperCase();
        this.mode = init.mode || 'cors';
      }
    },
    Response: class {
      constructor(body = '', init = {}) {
        this.body = body;
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.type = init.type ?? 'basic';
        this.redirected = false;
      }
      clone() {
        return this;
      }
      async text() {
        return String(this.body);
      }
    },
    URL,
    Set,
    Promise,
    JSON,
    fetch: async () => {
      networkFetches += 1;
      return {
        status: 404,
        ok: false,
        type: 'basic',
        redirected: false,
        clone() {
          return this;
        },
        async text() {
          return 'Not Found';
        },
      };
    },
  };
  vm.runInNewContext(swSource, sandbox);

  // Run activate lifecycle
  const waitPromises = [];
  for (const fn of listeners.activate) {
    fn({ waitUntil: (p) => waitPromises.push(Promise.resolve(p)) });
  }
  await Promise.all(waitPromises);

  // Old shell cache is deleted, new cache retains old /assets/* but NOT old '/'
  assert.equal(stores.has(oldCacheName), false);
  const newStore = stores.get(newCacheName);
  assert.ok(newStore);
  assert.equal(newStore.has(`${ORIGIN}/`), false, 'Stale route HTML must not be copied into new cache');
  assert.equal(newStore.has(`${ORIGIN}/assets/posthog-OLD999.js`), true, 'Prior lazy posthog chunk must be retained');
  assert.equal(newStore.has(`${ORIGIN}/assets/index-OLD888.js`), true, 'Prior entry asset must be retained');

  // Fetching old hashed posthog chunk from an open tab hits cache with 200 and zero network requests
  let fetchResponsePromise = null;
  for (const fn of listeners.fetch) {
    fn({
      request: new sandbox.Request('/assets/posthog-OLD999.js'),
      respondWith: (p) => {
        fetchResponsePromise = Promise.resolve(p);
      },
      waitUntil: () => {},
    });
  }
  const served = await fetchResponsePromise;
  assert.equal(served.status, 200);
  assert.equal(await served.text(), '/* old lazy posthog chunk */');
  assert.equal(networkFetches, 0, 'Retained lazy chunk must be served from cache without hitting server');
});

test('built dist/ entry bundle excludes posthog-js, emits separate posthog chunk, and excludes it from sw.js precache', async () => {
  const distDir = path.join(ROOT_DIR, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  try {
    await fs.access(distIndexPath);
  } catch {
    return;
  }

  const assetsDir = path.join(distDir, 'assets');
  const assetFiles = await fs.readdir(assetsDir);

  const modernEntry = assetFiles.find((f) => /^index-[^.]+\.js$/.test(f) && !f.includes('legacy'));
  const posthogChunk = assetFiles.find((f) => /^posthog-[^.]+\.js$/.test(f) && !f.includes('legacy'));

  assert.ok(modernEntry, `Expected modern entry chunk in dist/assets, found: ${assetFiles.join(', ')}`);
  assert.ok(posthogChunk, `Expected separate async posthog chunk in dist/assets, found: ${assetFiles.join(', ')}`);

  const entryStat = await fs.stat(path.join(assetsDir, modernEntry));
  const posthogStat = await fs.stat(path.join(assetsDir, posthogChunk));
  const entrySource = await fs.readFile(path.join(assetsDir, modernEntry), 'utf8');

  // Pre-split baseline entry bundle was 534,309 B with ~176 KB posthog-js statically included.
  // Keep a generous ceiling for legitimate UI growth while still catching accidental re-bundling of posthog-js (~546 KB+).
  assert.ok(
    entryStat.size <= 420_000,
    `Expected entry bundle <= 420,000 B (excluding ~176 KB posthog-js), got ${entryStat.size} B`
  );
  assert.ok(posthogStat.size >= 100_000, `Expected posthog async chunk to contain posthog-js, got ${posthogStat.size} B`);
  assert.equal(
    entrySource.includes('posthog-recorder'),
    false,
    'Entry bundle must not statically contain posthog-js runtime internals'
  );

  const indexHtml = await fs.readFile(distIndexPath, 'utf8');
  assert.equal(
    indexHtml.includes(posthogChunk),
    false,
    `dist/index.html must not statically reference or preload lazy chunk ${posthogChunk}`
  );

  const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');
  assert.equal(
    swSource.includes(posthogChunk),
    false,
    `dist/sw.js PRECACHE_URLS must not include lazy chunk ${posthogChunk}`
  );
});
