import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function withViteSsr(fn) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await fn(vite);
  } finally {
    await vite.close();
  }
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    _map: map,
  };
}

async function withMockSessionStorage(mockStorage, fn) {
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, 'sessionStorage');
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');

  Object.defineProperty(globalThis, 'sessionStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });

  try {
    return await fn();
  } finally {
    if (hadOwn && originalDescriptor) {
      Object.defineProperty(globalThis, 'sessionStorage', originalDescriptor);
    } else {
      delete globalThis.sessionStorage;
    }
  }
}

test('translatorSessionStorage saves, loads, and normalizes active workspace state cleanly', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      const sampleState = {
        inputValue: 'Put your shoes on now',
        translations: [
          { id: 't-1', translation: 'Your shoes are waiting by the door.' },
          { id: 't-2', translation: 'I am heading to the door to put my shoes on.' },
        ],
        tone: 'Interest Based',
        interest: 'Minecraft',
        useFewerWords: true,
        activeRunSnapshot: {
          runId: 'run-123',
          imperativeText: 'Put your shoes on now',
          tone: 'Interest Based',
          interest: 'Minecraft',
          useFewerWords: true,
          demandSignals: ['imperative', 'urgency', 'imperative'],
        },
        variationCache: {
          't-1': {
            warmer: [{ id: 'v-1', translation: 'Whenever you are ready, your shoes are by the door.' }],
            invalid_kind: [{ id: 'v-bad', translation: 'Should be dropped.' }],
          },
        },
        variationStates: {
          't-1': {
            selectedKind: 'warmer',
            displayKind: 'warmer',
            pendingKind: 'shorter',
            isLoading: true,
            error: 'Transient error that should not persist',
          },
          't-2': {
            selectedKind: 'longer',
            displayKind: undefined,
            pendingKind: 'longer',
            isLoading: true,
            error: null,
          },
          'missing-id': {
            selectedKind: 'warmer',
            displayKind: 'warmer',
            isLoading: false,
            error: null,
          },
        },
        submittedRadarText: 'Put your shoes on now',
        ignoredKeys: ['urgency:now', 'urgency:now', '  ', 'imperative:put your shoes on'],
        aiSignalsByText: {
          'It would help if we left soon': [
            {
              id: 'ai-1',
              start: 0,
              end: 29,
              phrase: 'It would help if we left soon',
              category: 'urgency',
              severity: 'mild',
              note: 'Implied time pressure.',
            },
            {
              id: 'ai-invalid',
              start: 10,
              end: 5,
              phrase: 'invalid range',
              category: 'urgency',
              severity: 'mild',
              note: 'Should be dropped',
            },
          ],
        },
      };

      storageMod.saveTranslatorSessionState(sampleState);

      const raw = mockStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY);
      assert.ok(raw, 'Expected payload to be saved in sessionStorage');
      const parsed = JSON.parse(raw);
      assert.equal(parsed.version, storageMod.TRANSLATOR_SESSION_STORAGE_VERSION);

      const restored = storageMod.loadTranslatorSessionState();
      assert.ok(restored, 'Expected normalized state to load from sessionStorage');
      assert.equal(restored.inputValue, 'Put your shoes on now');
      assert.equal(restored.translations.length, 2);
      assert.equal(restored.tone, 'Interest Based');
      assert.equal(restored.interest, 'Minecraft');
      assert.equal(restored.useFewerWords, true);
      assert.equal(restored.activeRunSnapshot?.runId, 'run-123');
      assert.deepEqual([...restored.activeRunSnapshot.demandSignals], ['imperative', 'urgency']);
      assert.equal(restored.submittedRadarText, 'Put your shoes on now');
      assert.deepEqual(restored.ignoredKeys, ['urgency:now', 'imperative:put your shoes on']);

      // Invalid variation kind is stripped
      assert.equal(restored.variationCache['t-1']?.warmer?.length, 1);
      assert.equal(Object.hasOwn(restored.variationCache['t-1'], 'invalid_kind'), false);

      // Open variation panel is restored cleanly without transient loading/pending/error flags
      assert.deepEqual(restored.variationStates['t-1'], {
        selectedKind: 'warmer',
        displayKind: 'warmer',
        pendingKind: undefined,
        isLoading: false,
        error: null,
      });
      // In-flight panel with no cached displayKind and panel for missing translation ID are dropped
      assert.equal(Object.hasOwn(restored.variationStates, 't-2'), false);
      assert.equal(Object.hasOwn(restored.variationStates, 'missing-id'), false);

      // Valid AI signal is restored; invalid range signal is dropped
      assert.equal(restored.aiSignalsByText['It would help if we left soon']?.length, 1);
      assert.equal(restored.aiSignalsByText['It would help if we left soon'][0].id, 'ai-1');
    });
  });
});

test('translatorSessionStorage falls back safely on version mismatch, malformed JSON, and invalid tone/keys', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      // Version mismatch returns null
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION + 1,
          state: { inputValue: 'Old draft' },
        })
      );
      assert.equal(storageMod.loadTranslatorSessionState(), null);

      // Malformed JSON returns null without throwing
      mockStorage.setItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY, '{not-valid-json');
      assert.equal(storageMod.loadTranslatorSessionState(), null);

      // Unknown tone normalizes to Default and prototype keys are ignored
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION,
          state: {
            inputValue: 'Draft text',
            tone: 'UnknownTone',
            aiSignalsByText: JSON.parse('{"__proto__":[],"constructor":[],"Valid text":[]}'),
          },
        })
      );
      const restored = storageMod.loadTranslatorSessionState();
      assert.ok(restored);
      assert.equal(restored.inputValue, 'Draft text');
      assert.equal(restored.tone, 'Default');
      assert.equal(Object.hasOwn(restored.aiSignalsByText, '__proto__'), false);
      assert.equal(Object.hasOwn(restored.aiSignalsByText, 'constructor'), false);
      assert.equal(Object.hasOwn(restored.aiSignalsByText, 'Valid text'), true);
    });
  });
});

test('translatorSessionStorage removes storage entry when state is cleared to defaults', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        inputValue: 'Temporary draft',
      });
      assert.ok(mockStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY));

      storageMod.saveTranslatorSessionState(storageMod.createDefaultTranslatorSessionState());
      assert.equal(mockStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY), null);
    });
  });
});

test('translatorSessionStorage guards SecurityError and QuotaExceededError without throwing', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const throwingStorage = {
      getItem() {
        throw new DOMException('Blocked by privacy mode', 'SecurityError');
      },
      setItem() {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem() {
        throw new DOMException('Blocked by privacy mode', 'SecurityError');
      },
    };

    await withMockSessionStorage(throwingStorage, async () => {
      assert.equal(storageMod.loadTranslatorSessionState(), null);
      assert.doesNotThrow(() => {
        storageMod.saveTranslatorSessionState({
          ...storageMod.createDefaultTranslatorSessionState(),
          inputValue: 'Still preserved in memory',
        });
      });
      assert.doesNotThrow(() => {
        storageMod.clearTranslatorSessionState();
      });
    });
  });
});

test('SSR prerendering remains deterministic with single h1 per route and no Translator mount on secondary routes', async () => {
  await withViteSsr(async (vite) => {
    const { renderRoute } = await vite.ssrLoadModule('/entry-server.tsx');

    // Simulate throwing sessionStorage getter during SSR to prove render never touches it
    const throwingStorage = {
      getItem() {
        throw new Error('sessionStorage must not be read during SSR render');
      },
      setItem() {
        throw new Error('sessionStorage must not be written during SSR render');
      },
      removeItem() {
        throw new Error('sessionStorage must not be cleared during SSR render');
      },
    };

    await withMockSessionStorage(throwingStorage, async () => {
      const secondaryRoutes = ['/learn', '/other-tools', '/support', '/privacy', '/terms'];
      for (const routePath of secondaryRoutes) {
        const html = renderRoute(routePath);
        const h1Matches = html.match(/<h1\b/g) || [];
        assert.equal(h1Matches.length, 1, `Expected exactly 1 <h1> on ${routePath}, got ${h1Matches.length}`);
        assert.doesNotMatch(
          html,
          /id="demand-statement-input"/,
          `Translator must remain unmounted on ${routePath}`
        );
      }

      const homeHtml = renderRoute('/');
      const homeH1Matches = homeHtml.match(/<h1\b/g) || [];
      assert.equal(homeH1Matches.length, 1, 'Expected exactly 1 <h1> on /');
      assert.match(homeHtml, /id="demand-statement-input"/);
    });
  });
});

test('App mounts TranslatorStateProvider and Translator does not abort in-flight requests on unmount', async () => {
  const [appSource, translatorSource, providerSource] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'App.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'hooks/useTranslatorState.tsx'), 'utf8'),
  ]);

  assert.match(appSource, /<TranslatorStateProvider>/);
  assert.match(translatorSource, /useTranslatorState\(\)/);
  assert.doesNotMatch(
    translatorSource,
    /return \(\) => \{\s*activeMoreIdeasRequestRef\.current\.controller\?\.abort\(\);/,
    'Translator must not abort in-flight requests when unmounted by route changes'
  );
  assert.match(
    providerSource,
    /activeMoreIdeasRequestRef\.current\.controller\?\.abort\(\)/,
    'TranslatorStateProvider must own unmount cleanup for active requests'
  );
  assert.match(
    providerSource,
    /loadTranslatorSessionState\(\)/,
    'TranslatorStateProvider must restore sessionStorage state inside client useEffect'
  );
});

test('normalizeTranslatorPrefill validates tone and scopes interest strictly to Interest Based', async () => {
  await withViteSsr(async (vite) => {
    const { normalizeTranslatorPrefill } = await vite.ssrLoadModule('/hooks/useTranslatorState.tsx');

    // Keeps valid Interest Based tone + interest + useFewerWords
    assert.deepEqual(
      normalizeTranslatorPrefill({
        inputValue: 'Time to go!',
        tone: 'Interest Based',
        interest: 'Minecraft',
        useFewerWords: true,
      }),
      {
        inputValue: 'Time to go!',
        tone: 'Interest Based',
        interest: 'Minecraft',
        useFewerWords: true,
      }
    );

    // Non-Interest Based tone clears interest even when provided
    assert.deepEqual(
      normalizeTranslatorPrefill({
        inputValue: 'Time to go!',
        tone: 'Straightforward',
        interest: 'Minecraft',
        useFewerWords: false,
      }),
      {
        inputValue: 'Time to go!',
        tone: 'Straightforward',
        interest: '',
        useFewerWords: false,
      }
    );

    // Invalid tone falls back to Default and clears interest
    assert.deepEqual(
      normalizeTranslatorPrefill({
        inputValue: 'Time to go!',
        tone: 'Sarcastic',
        interest: 'Minecraft',
      }),
      {
        inputValue: 'Time to go!',
        tone: 'Default',
        interest: '',
        useFewerWords: false,
      }
    );
  });
});

test('prefillTranslator aborts active requests, resets workspace state, and preserves localStorage history', async () => {
  const providerSource = await fs.readFile(
    path.join(ROOT_DIR, 'hooks/useTranslatorState.tsx'),
    'utf8'
  );

  assert.match(providerSource, /prefillTranslator:\s*\(options:\s*TranslatorPrefillOptions\)\s*=>\s*void;/);
  const fnMatch = providerSource.match(/const prefillTranslator = useCallback\(([\s\S]*?)\n  \}, \[\]\);/);
  assert.ok(fnMatch, 'Expected prefillTranslator useCallback in hooks/useTranslatorState.tsx');
  const body = fnMatch[1];

  assert.match(body, /activeMoreIdeasRequestRef\.current\.controller\?\.abort\(\)/);
  assert.match(body, /activeVariationRequestRef\.current\.controller\?\.abort\(\)/);
  assert.match(body, /createIdleVariationRequest\(/);
  assert.match(body, /activeTranslateRequestRef\.current\.requestId \+= 1/);
  assert.match(body, /normalizeTranslatorPrefill\(options\)/);
  assert.match(body, /setInputValue\(next\.inputValue\)/);
  assert.match(body, /setTone\(next\.tone\)/);
  assert.match(body, /setInterest\(next\.interest\)/);
  assert.match(body, /setUseFewerWords\(next\.useFewerWords\)/);
  assert.match(body, /translationsRef\.current = \[\]/);
  assert.match(body, /setTranslations\(\[\]\)/);
  assert.match(body, /setIsLoading\(false\)/);
  assert.match(body, /setIsGeneratingMore\(false\)/);
  assert.match(body, /setError\(null\)/);
  assert.match(body, /activeRunIdRef\.current = null/);
  assert.match(body, /setActiveRunSnapshot\(null\)/);
  assert.match(body, /setVariationCache\(\{\}\)/);
  assert.match(body, /setVariationStates\(\{\}\)/);
  assert.match(body, /setSubmittedRadarText\(''\)/);
  assert.match(body, /setPreviousSubmission\(null\)/);
  assert.doesNotMatch(body, /clearHistoryEntries|translationHistory|localStorage/);
});

test('translatorSessionStorage persists, normalizes, and bounds previousSubmission and Translation batchOrigin', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      const longText = 'a'.repeat(1200);
      const longInterest = 'b'.repeat(200);
      const submittedAt = 1_700_000_000_123.9;

      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        inputValue: 'Put your shoes on',
        translations: [
          { id: 't-initial', translation: 'Your shoes are by the door.', batchOrigin: 'translate' },
          { id: 't-more', translation: 'I am ready to head out when you are.', batchOrigin: 'more_ideas' },
          { id: 't-legacy', translation: 'Legacy card without batchOrigin.' },
        ],
        previousSubmission: {
          text: `  ${longText}  `,
          tone: 'Interest Based',
          useFewerWords: true,
          interest: `  ${longInterest}  `,
          submittedAt,
        },
      });

      const restored = storageMod.loadTranslatorSessionState();
      assert.ok(restored);
      assert.equal(restored.translations[0].batchOrigin, 'translate');
      assert.equal(restored.translations[1].batchOrigin, 'more_ideas');
      assert.equal(restored.translations[2].batchOrigin, 'translate');

      assert.ok(restored.previousSubmission);
      assert.equal(restored.previousSubmission.text.length, 1000);
      assert.equal(restored.previousSubmission.tone, 'Interest Based');
      assert.equal(restored.previousSubmission.useFewerWords, true);
      assert.equal(restored.previousSubmission.interest.length, 120);
      assert.equal(restored.previousSubmission.submittedAt, Math.floor(submittedAt));

      // Non-Interest Based tone strips interest and unknown tone normalizes to Default
      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        previousSubmission: {
          text: 'Failed attempt before reload',
          tone: 'NotARealTone',
          useFewerWords: false,
          interest: 'Minecraft',
          submittedAt: 123_456,
        },
      });

      const failedOnly = storageMod.loadTranslatorSessionState();
      assert.ok(failedOnly, 'previousSubmission alone should keep session state persisted');
      assert.deepEqual(failedOnly.previousSubmission, {
        text: 'Failed attempt before reload',
        tone: 'Default',
        useFewerWords: false,
        submittedAt: 123_456,
      });

      // Invalid previousSubmission (negative or NaN submittedAt, or empty text) normalizes to null
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION,
          state: {
            inputValue: 'Draft',
            previousSubmission: {
              text: 'Valid text',
              tone: 'Default',
              useFewerWords: false,
              submittedAt: -10,
            },
          },
        })
      );
      const invalidTimestamp = storageMod.loadTranslatorSessionState();
      assert.equal(invalidTimestamp?.previousSubmission, null);
    });
  });
});

test('translatorSessionStorage falls back to activeRunSnapshot when upgrading v1 payloads that omit previousSubmission', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      const before = Date.now();
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION,
          state: {
            inputValue: 'Put your shoes on now',
            translations: [{ id: 't-1', translation: 'Your shoes are by the door.' }],
            tone: 'Interest Based',
            interest: 'Lego',
            useFewerWords: true,
            activeRunSnapshot: {
              runId: 'run-legacy-v1',
              imperativeText: 'Put your shoes on now',
              tone: 'Interest Based',
              interest: 'Lego',
              useFewerWords: true,
              demandSignals: ['imperative', 'urgency'],
            },
          },
        })
      );

      const upgraded = storageMod.loadTranslatorSessionState();
      const after = Date.now();
      assert.ok(upgraded);
      assert.equal(upgraded.translations[0].batchOrigin, 'translate');
      assert.ok(upgraded.previousSubmission, 'Expected legacy v1 payload to derive previousSubmission from activeRunSnapshot');
      assert.equal(upgraded.previousSubmission.text, 'Put your shoes on now');
      assert.equal(upgraded.previousSubmission.tone, 'Interest Based');
      assert.equal(upgraded.previousSubmission.interest, 'Lego');
      assert.equal(upgraded.previousSubmission.useFewerWords, true);
      assert.ok(
        upgraded.previousSubmission.submittedAt >= before &&
        upgraded.previousSubmission.submittedAt <= after
      );

      // Explicit previousSubmission: null must stay null and not fabricate from activeRunSnapshot
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION,
          state: {
            inputValue: 'Put your shoes on now',
            translations: [{ id: 't-1', translation: 'Your shoes are by the door.' }],
            activeRunSnapshot: {
              runId: 'run-explicit-null',
              imperativeText: 'Put your shoes on now',
              tone: 'Default',
              useFewerWords: false,
              demandSignals: [],
            },
            previousSubmission: null,
          },
        })
      );
      const explicitNull = storageMod.loadTranslatorSessionState();
      assert.equal(explicitNull?.previousSubmission, null);
    });
  });
});

test('useTranslatorState hydrates and persists previousSubmission alongside workspace fields', async () => {
  const providerSource = await fs.readFile(
    path.join(ROOT_DIR, 'hooks/useTranslatorState.tsx'),
    'utf8'
  );

  assert.match(providerSource, /setPreviousSubmission\(restored\.previousSubmission \?\? null\);/);
  const saveBlock = providerSource.match(/saveTranslatorSessionState\(\{[\s\S]*?\}\);/);
  assert.ok(saveBlock, 'Expected saveTranslatorSessionState call in hooks/useTranslatorState.tsx');
  assert.match(saveBlock[0], /\bpreviousSubmission,/);
});

test('resetWorkspace supports both full and preference-preserving resets without touching localStorage', async () => {
  const providerSource = await fs.readFile(
    path.join(ROOT_DIR, 'hooks/useTranslatorState.tsx'),
    'utf8'
  );

  assert.match(providerSource, /export interface ResetWorkspaceOptions \{\s*preservePreferences\?: boolean;\s*\}/);
  assert.match(providerSource, /resetWorkspace:\s*\(options\?: ResetWorkspaceOptions\)\s*=>\s*void;/);
  const fnMatch = providerSource.match(/const resetWorkspace = useCallback\(([\s\S]*?)\n  \}, \[enableSessionStorage\]\);/);
  assert.ok(fnMatch, 'Expected resetWorkspace useCallback in hooks/useTranslatorState.tsx');
  const body = fnMatch[1];

  // Reads preservePreferences option
  assert.match(body, /const preservePreferences = Boolean\(options\?\.preservePreferences\);/);

  // Aborts in-flight requests and increments translate request ID
  assert.match(body, /activeMoreIdeasRequestRef\.current\.controller\?\.abort\(\)/);
  assert.match(body, /activeVariationRequestRef\.current\.controller\?\.abort\(\)/);
  assert.match(body, /createIdleVariationRequest\(/);
  assert.match(body, /activeTranslateRequestRef\.current\.requestId \+= 1/);

  // Always clears statement, results, run snapshot, variations, and Demand Radar state
  assert.match(body, /setInputValue\(''\)/);
  assert.match(body, /translationsRef\.current = \[\]/);
  assert.match(body, /setTranslations\(\[\]\)/);
  assert.match(body, /activeRunIdRef\.current = null/);
  assert.match(body, /setActiveRunSnapshot\(null\)/);
  assert.match(body, /setPreviousSubmission\(null\)/);
  assert.match(body, /setVariationCache\(\{\}\)/);
  assert.match(body, /setVariationStates\(\{\}\)/);
  assert.match(body, /setSubmittedRadarText\(''\)/);
  assert.match(body, /setIgnoredKeys\(new Set\(\)\)/);
  assert.match(body, /setAiSignalsByText\(\{\}\)/);

  // Only resets preferences and clears sessionStorage outright when preservePreferences is false
  assert.match(
    body,
    /if \(!preservePreferences\) \{\s*setTone\(TONE_DEFINITIONS\[0\]\.name\);\s*setInterest\(''\);\s*setUseFewerWords\(false\);\s*\}/
  );
  assert.match(
    body,
    /if \(enableSessionStorage && !preservePreferences\) \{\s*clearTranslatorSessionState\(\);\s*\}/
  );

  // Clears transient state and Demand Radar caches
  assert.match(body, /setError\(null\)/);
  assert.match(body, /setIsLoading\(false\)/);
  assert.match(body, /setIsGeneratingMore\(false\)/);
  assert.match(body, /setInFlightTexts\(new Set\(\)\)/);
  assert.match(body, /analyzerRef\.current\.sessionCache\.clear\(\)/);

  // Never touches localStorage or unrelated preferences
  assert.doesNotMatch(body, /clearHistoryEntries|translationHistory|localStorage|onboarding|donation|opt_out/);
});

test('sessionStorage persistence after a preference-preserving reset restores preferences without resurrecting cleared results', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      // Initial active run with custom preferences
      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        inputValue: 'Brush your teeth right now',
        translations: [{ id: 't-1', translation: 'The toothbrushes are waiting in the bathroom.' }],
        tone: 'Interest Based',
        interest: 'Minecraft',
        useFewerWords: true,
        activeRunSnapshot: {
          runId: 'run-pref',
          imperativeText: 'Brush your teeth right now',
          tone: 'Interest Based',
          interest: 'Minecraft',
          useFewerWords: true,
          demandSignals: ['imperative', 'urgency'],
        },
        submittedRadarText: 'Brush your teeth right now',
      });

      // Simulate state persisted after resetWorkspace({ preservePreferences: true })
      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        tone: 'Interest Based',
        interest: 'Minecraft',
        useFewerWords: true,
      });

      const reloaded = storageMod.loadTranslatorSessionState();
      assert.ok(reloaded, 'Expected preserved preferences to remain in sessionStorage');
      assert.equal(reloaded.tone, 'Interest Based');
      assert.equal(reloaded.interest, 'Minecraft');
      assert.equal(reloaded.useFewerWords, true);
      assert.equal(reloaded.inputValue, '');
      assert.deepEqual(reloaded.translations, []);
      assert.equal(reloaded.activeRunSnapshot, null);
      assert.equal(reloaded.submittedRadarText, '');
      assert.deepEqual(reloaded.variationCache, {});
      assert.deepEqual(reloaded.variationStates, {});
    });
  });
});

test('clearTranslatorSessionState followed by default state persistence never re-writes an empty payload to sessionStorage', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    let setItemCalls = 0;
    const baseStorage = createMemoryStorage();
    const spyStorage = {
      ...baseStorage,
      setItem(key, value) {
        setItemCalls += 1;
        baseStorage.setItem(key, value);
      },
    };

    await withMockSessionStorage(spyStorage, async () => {
      storageMod.saveTranslatorSessionState({
        ...storageMod.createDefaultTranslatorSessionState(),
        inputValue: 'Sensitive caregiver statement',
        translations: [{ id: 't-1', translation: 'I see shoes by the door.' }],
        submittedRadarText: 'Sensitive caregiver statement',
        ignoredKeys: ['imperative:put on'],
        aiSignalsByText: {
          'Sensitive caregiver statement': [
            {
              id: 'ai-1',
              start: 0,
              end: 9,
              phrase: 'Sensitive',
              category: 'urgency',
              severity: 'mild',
              note: 'Note',
            },
          ],
        },
      });
      assert.equal(setItemCalls, 1);
      assert.ok(spyStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY));

      storageMod.clearTranslatorSessionState();
      assert.equal(spyStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY), null);

      // Simulate the persistence effect running on the next render after resetWorkspace()
      storageMod.saveTranslatorSessionState(storageMod.createDefaultTranslatorSessionState());
      assert.equal(setItemCalls, 1, 'Persistence effect must not re-write an empty payload to sessionStorage');
      assert.equal(spyStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY), null);
    });
  });
});

test('Translator wires New statement, Reset settings, 44x44px clear buttons, actionable cleared-statement banner, and full Clear History reset', async () => {
  const translatorSource = await fs.readFile(
    path.join(ROOT_DIR, 'components/Translator.tsx'),
    'utf8'
  );

  // Start fresh is replaced by New statement, Reset settings, and Clear results
  assert.doesNotMatch(translatorSource, /Start fresh/);
  assert.match(translatorSource, /<span>New statement<\/span>/);
  assert.match(translatorSource, /Reset settings/);

  // handleNewStatement calls resetWorkspace({ preservePreferences: true }), announces, and focuses statement textarea
  const newStatementMatch = translatorSource.match(/const handleNewStatement = useCallback\(([\s\S]*?)\n  \}, \[announcePolite, resetWorkspace\]\);/);
  assert.ok(newStatementMatch, 'Expected handleNewStatement callback in components/Translator.tsx');
  assert.match(newStatementMatch[1], /resetWorkspace\(\{ preservePreferences: true \}\);/);
  assert.match(newStatementMatch[1], /announcePolite\('Statement and ideas cleared\. Preferences kept\.'\);/);
  assert.match(newStatementMatch[1], /demandInputRef\.current\?\.focus\(\);/);

  // handleResetSettings resets tone, interest, and useFewerWords without clearing history
  const resetSettingsMatch = translatorSource.match(/const handleResetSettings = useCallback\(([\s\S]*?)\n  \}, \[announcePolite, setInterest, setTone, setUseFewerWords\]\);/);
  assert.ok(resetSettingsMatch, 'Expected handleResetSettings callback in components/Translator.tsx');
  assert.match(resetSettingsMatch[1], /setTone\(TONE_OPTIONS\[0\]\.name\);/);
  assert.match(resetSettingsMatch[1], /setInterest\(''\);/);
  assert.match(resetSettingsMatch[1], /setUseFewerWords\(false\);/);

  // Both Clear statement and Clear interest buttons use at least 44x44px touch targets (h-11 w-11)
  assert.match(translatorSource, /aria-label="Clear statement"[\s\S]*?className="[^"]*\bh-11 w-11\b[^"]*"/);
  assert.match(translatorSource, /aria-label="Clear interest"[\s\S]*?className="[^"]*\bh-11 w-11\b[^"]*"/);

  // Stale banner hides disabled Update ideas when statement is cleared and offers Focus statement, Restore statement, and Clear results
  assert.match(translatorSource, /const isStatementCleared = !inputValue\.trim\(\);/);
  assert.match(translatorSource, /\{isStatementCleared \? \([\s\S]*?Focus statement[\s\S]*?Restore statement[\s\S]*?Clear results[\s\S]*?\) : \(/);

  // handleConfirmClearHistory still calls full resetWorkspace() alongside onClearHistory
  const clearHistoryMatch = translatorSource.match(/const handleConfirmClearHistory = \(\) => \{([\s\S]*?)\n  \};/);
  assert.ok(clearHistoryMatch, 'Expected handleConfirmClearHistory in components/Translator.tsx');
  assert.match(clearHistoryMatch[1], /onClearHistory\(\);/);
  assert.match(clearHistoryMatch[1], /resetWorkspace\(\);/);

  // Clear History confirmation copy informs user that both saved translations and current workspace clear
  assert.match(
    translatorSource,
    /This will permanently delete your saved translations and clear your current workspace\./
  );

  // handleTranslate guards against resetWorkspace() racing with pre-flight AI Demand Radar analysis
  assert.match(
    translatorSource,
    /const resolvedAiSignals = await waitForAiDemandSignals\(aiAnalysisPromise\);\s*if \(activeTranslateRequestRef\.current\.requestId !== translateRequestId\) \{\s*return;\s*\}/
  );
  const waitIndex = translatorSource.indexOf('await waitForAiDemandSignals(aiAnalysisPromise);');
  const guardIndex = translatorSource.indexOf('if (activeTranslateRequestRef.current.requestId !== translateRequestId)', waitIndex);
  const setPrevIndex = translatorSource.indexOf('setPreviousSubmission(currentSubmission);', waitIndex);
  const translateCallIndex = translatorSource.indexOf('getDeclarativeTranslations({', waitIndex);
  assert.ok(waitIndex !== -1 && guardIndex > waitIndex, 'Expected staleness guard after waitForAiDemandSignals');
  assert.ok(guardIndex < setPrevIndex && guardIndex < translateCallIndex, 'Expected staleness guard before setPreviousSubmission and getDeclarativeTranslations');
});

test('translatorSessionStorage normalizes and deduplicates legacy curly-quote ignoredKeys on load and save', async () => {
  await withViteSsr(async (vite) => {
    const storageMod = await vite.ssrLoadModule('/services/translatorSessionStorage.ts');
    const { scanDemand } = await vite.ssrLoadModule('/services/demandRadar.ts');
    const mockStorage = createMemoryStorage();

    await withMockSessionStorage(mockStorage, async () => {
      // Simulate a legacy session saved with unnormalized curly-quote, mixed-case, and duplicate keys
      mockStorage.setItem(
        storageMod.TRANSLATOR_SESSION_STORAGE_KEY,
        JSON.stringify({
          version: storageMod.TRANSLATOR_SESSION_STORAGE_VERSION,
          state: {
            inputValue: 'Don\u2019t touch the stove right now',
            submittedRadarText: 'Don\u2019t touch the stove right now',
            ignoredKeys: [
              'negative:don\u2019t touch the stove',
              "negative:don't touch the stove",
              '  URGENCY : Right Now  ',
              'urgency:right now',
              '   ',
            ],
          },
        })
      );

      const restored = storageMod.loadTranslatorSessionState();
      assert.ok(restored, 'Expected legacy session payload to load');
      assert.deepEqual(restored.ignoredKeys, [
        "negative:don't touch the stove",
        'urgency:right now',
      ]);

      // Restored ignoredKeys suppress both curly-apostrophe and multi-word overlap signals
      const scanAfterRestore = scanDemand(restored.inputValue, new Set(restored.ignoredKeys));
      assert.equal(scanAfterRestore.signals.length, 0);

      // Re-saving persists the normalized, deduplicated keys
      storageMod.saveTranslatorSessionState(restored);
      const savedRaw = mockStorage.getItem(storageMod.TRANSLATOR_SESSION_STORAGE_KEY);
      assert.ok(savedRaw);
      const savedParsed = JSON.parse(savedRaw);
      assert.deepEqual(savedParsed.state.ignoredKeys, [
        "negative:don't touch the stove",
        'urgency:right now',
      ]);
    });
  });
});

