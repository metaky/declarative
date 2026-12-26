import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { OFFLINE_TRANSLATION_MESSAGE } from '../services/networkErrors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadViteModules(paths) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await Promise.all(paths.map((modulePath) => vite.ssrLoadModule(modulePath)));
  } finally {
    await vite.close();
  }
}

test('useOnlineStatus helpers default to true for SSR, sync from navigator.onLine, handle online/offline events, and clean up', async () => {
  const [{ readNavigatorOnlineStatus, subscribeOnlineStatus, useOnlineStatus }] = await loadViteModules([
    '/hooks/useOnlineStatus.ts',
  ]);

  // SSR / missing navigator defaults to true
  assert.equal(readNavigatorOnlineStatus(undefined), true);
  assert.equal(readNavigatorOnlineStatus({ onLine: true }), true);
  assert.equal(readNavigatorOnlineStatus({ onLine: false }), false);

  // SSR render of a component using useOnlineStatus deterministically renders online (true)
  const StatusProbe = () => {
    const isOnline = useOnlineStatus();
    return React.createElement('span', { 'data-online': String(isOnline) }, isOnline ? 'online' : 'offline');
  };
  const ssrHtml = renderToStaticMarkup(React.createElement(StatusProbe));
  assert.match(ssrHtml, /data-online="true"/);

  // Event subscription syncs initial navigator state, reacts to offline/online, and removes listeners on cleanup
  const listeners = new Map();
  const fakeWindow = {
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    },
  };

  const observed = [];
  const unsubscribe = subscribeOnlineStatus(fakeWindow, (state) => observed.push(state), { onLine: false });

  assert.deepEqual(observed, [false]);
  assert.equal(listeners.get('online')?.size, 1);
  assert.equal(listeners.get('offline')?.size, 1);

  fakeWindow.dispatch('online');
  fakeWindow.dispatch('offline');
  assert.deepEqual(observed, [false, true, false]);

  unsubscribe();
  assert.equal(listeners.get('online')?.size, 0);
  assert.equal(listeners.get('offline')?.size, 0);

  fakeWindow.dispatch('online');
  assert.deepEqual(observed, [false, true, false]);
});

test('createDemandRadarSessionAnalyzer returns [] immediately when navigator.onLine is false with zero network calls', async () => {
  const [{ createDemandRadarSessionAnalyzer }] = await loadViteModules(['/hooks/useDemandRadar.ts']);

  const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });

  try {
    let challengeCalls = 0;
    let fetchCalls = 0;
    const loadingStates = [];

    const analyzer = createDemandRadarSessionAnalyzer({
      fetchChallengeTokenFn: async () => {
        challengeCalls += 1;
        return 'should-not-be-called';
      },
      fetchFn: async () => {
        fetchCalls += 1;
        return {
          ok: true,
          headers: new Headers(),
          json: async () => ({ signals: [] }),
        };
      },
      onLoadingChange: (isLoading) => {
        loadingStates.push(isLoading);
      },
    });

    const result = await analyzer.analyzeSubmittedText('It would be nice if the dishes were done before dinner');
    assert.deepEqual(result, []);
    assert.equal(challengeCalls, 0, 'Expected zero fetchChallengeToken calls while offline');
    assert.equal(fetchCalls, 0, 'Expected zero /api/demand-radar fetch calls while offline');
    assert.deepEqual(loadingStates, [], 'Expected zero loading transitions while offline');
    assert.equal(analyzer.inFlightRequests.size, 0);
    assert.equal(analyzer.sessionCache.size, 0);
  } finally {
    if (originalNavigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
});

test('OFFLINE_TRANSLATION_MESSAGE references Practice instead of Learn tab', () => {
  assert.match(OFFLINE_TRANSLATION_MESSAGE, /\bPractice\b/);
  assert.doesNotMatch(OFFLINE_TRANSLATION_MESSAGE, /Learn tab/i);
});

test('Translator SSR omits offline banner text and wires offline banner, submit guards, and recovery links', async () => {
  const [{ Translator }] = await loadViteModules(['/components/Translator.tsx']);
  const ssrHtml = renderToStaticMarkup(
    React.createElement(Translator, {
      history: [],
      onHistorySave: () => {},
      onClearHistory: () => {},
    })
  );

  // Deterministic SSR: polite status container is mounted, offline banner copy is absent
  assert.match(ssrHtml, /data-testid="offline-status-banner"/);
  assert.doesNotMatch(ssrHtml, /You&#x27;re offline/);
  assert.doesNotMatch(ssrHtml, /Offline \(needs connection\)/);

  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');
  assert.match(source, /const isOnline = useOnlineStatus\(\);/);
  assert.match(source, /if \(!isOnline \|\| !getCurrentRequestText\(\) \|\| isLoading \|\| isInterestBasedMissingInterest\) return;/);
  assert.match(source, /const canSubmitInitialTranslation = isOnline && Boolean\(inputValue\.trim\(\)\) && !isLoading && !isInterestBasedMissingInterest;/);
  assert.match(source, /role="status"\s+aria-live="polite"\s+data-testid="offline-status-banner"/);
  assert.match(source, /motion-reduce:transition-none/);
  assert.match(source, /href="\/learn"/);
  assert.match(source, /Open Practice/);
  assert.match(source, /Recent Translations/);
  assert.match(source, /const isOfflineError = error === OFFLINE_TRANSLATION_MESSAGE;/);

  // Get more ideas guards on isOnline and shows offline label
  assert.match(
    source,
    /const canGenerateMore = Boolean\(isOnline && activeRunSnapshot && activeRunSnapshot\.imperativeText && !isLoading && !isGeneratingMore && !isActiveRunInterestMissing\);/
  );
  assert.match(
    source,
    /if \(!isOnline \|\| !activeRunSnapshot \|\| !activeRunSnapshot\.imperativeText \|\| isLoading \|\| isGeneratingMore \|\| isActiveRunInterestMissing\) return;/
  );
  assert.match(
    source,
    /\{!isOnline \? 'Offline \(needs connection\)' : isGeneratingMore \? 'Generating\.\.\.' : 'Get more ideas'\}/
  );

  // Uncached variations fail fast when offline while cache hits remain accessible
  const cacheHitIdx = source.indexOf("trackEvent('variation_cache_hit'");
  const variationOfflineIdx = source.indexOf('if (!isOnline) {\n      setVariationStates(', cacheHitIdx);
  const variationRequestIdx = source.indexOf("trackEvent('variation_requested'", cacheHitIdx);
  assert.ok(cacheHitIdx !== -1 && variationOfflineIdx > cacheHitIdx && variationOfflineIdx < variationRequestIdx, 'Expected offline guard in handleVariationSelect after cache hit branch and before variation_requested');
  assert.match(
    source.slice(variationOfflineIdx, variationRequestIdx),
    /error:\s*OFFLINE_TRANSLATION_MESSAGE/
  );

  // Stale OFFLINE_TRANSLATION_MESSAGE errors clear automatically when connectivity returns
  assert.match(
    source,
    /useEffect\(\(\) => \{\s*if \(!isOnline\) return;\s*if \(error === OFFLINE_TRANSLATION_MESSAGE\) \{\s*setError\(null\);\s*\}[\s\S]*?state\.error === OFFLINE_TRANSLATION_MESSAGE/
  );
});
