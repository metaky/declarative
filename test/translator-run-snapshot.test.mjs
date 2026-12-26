import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { MAX_EXISTING_TRANSLATIONS } from '../services/geminiResponse.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadViteModule(modulePath) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await vite.ssrLoadModule(modulePath);
  } finally {
    await vite.close();
  }
}

async function loadGeminiServiceModule() {
  return loadViteModule('/services/geminiService.ts');
}

test('getDeclarativeTranslations caps outbound existingTranslations to the latest MAX_EXISTING_TRANSLATIONS items', async () => {
  const { getDeclarativeTranslations } = await loadGeminiServiceModule();
  const capturedBodies = [];
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const memoryStorage = new Map();

  globalThis.localStorage = {
    getItem: (key) => (memoryStorage.has(key) ? memoryStorage.get(key) : null),
    setItem: (key, value) => {
      memoryStorage.set(key, String(value));
    },
    removeItem: (key) => {
      memoryStorage.delete(key);
    },
  };

  globalThis.fetch = async (url, init = {}) => {
    if (url === '/api/challenge') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ challengeId: 'test-challenge-id' }),
      };
    }

    if (url === '/api/translate') {
      capturedBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => [{ translation: 'Fresh declarative idea.' }],
      };
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const oversizedHistory = Array.from({ length: MAX_EXISTING_TRANSLATIONS + 15 }, (_, index) => ({
      id: `t-${index + 1}`,
      translation: `Idea ${index + 1}.`,
    }));

    const results = await getDeclarativeTranslations({
      imperativeText: 'Please put the blocks away.',
      mode: 'moreIdeas',
      existingTranslations: oversizedHistory,
      tone: 'Default',
      useFewerWords: false,
    });

    assert.equal(results.length, 1);
    assert.equal(capturedBodies.length, 1);
    assert.equal(capturedBodies[0].existingTranslations.length, MAX_EXISTING_TRANSLATIONS);
    assert.equal(capturedBodies[0].existingTranslations[0].translation, 'Idea 16.');
    assert.equal(
      capturedBodies[0].existingTranslations[MAX_EXISTING_TRANSLATIONS - 1].translation,
      `Idea ${MAX_EXISTING_TRANSLATIONS + 15}.`
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
  }
});

test('getDeclarativeTranslations forwards demandSignals in variation mode requests', async () => {
  const { getDeclarativeTranslations } = await loadGeminiServiceModule();
  const capturedBodies = [];
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const memoryStorage = new Map();

  globalThis.localStorage = {
    getItem: (key) => (memoryStorage.has(key) ? memoryStorage.get(key) : null),
    setItem: (key, value) => {
      memoryStorage.set(key, String(value));
    },
    removeItem: (key) => {
      memoryStorage.delete(key);
    },
  };

  globalThis.fetch = async (url, init = {}) => {
    if (url === '/api/challenge') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ challengeId: 'test-challenge-id' }),
      };
    }

    if (url === '/api/translate') {
      capturedBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => [
          { translation: 'The blocks have a spot on the shelf.' },
          { translation: 'The shelf is ready for the blocks.' },
        ],
      };
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const results = await getDeclarativeTranslations({
      imperativeText: 'Please put the blocks away right now.',
      mode: 'variation',
      tone: 'Equalizing',
      useFewerWords: true,
      sourceTranslation: { id: 't-1', translation: 'The blocks can head to the shelf.' },
      variationKind: 'shorter',
      demandSignals: ['imperative', 'urgency'],
    });

    assert.equal(results.length, 2);
    assert.equal(capturedBodies.length, 1);
    assert.equal(capturedBodies[0].mode, 'variation');
    assert.deepEqual(capturedBodies[0].demandSignals, ['imperative', 'urgency']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
  }
});

test('Translator binds follow-ups, variations, copy telemetry, and variation controls consistently to activeRunSnapshot', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // Redundant activeRunTelemetry should be removed in favor of activeRunSnapshot
  assert.doesNotMatch(source, /\bactiveRunTelemetry\b/);

  // handleGenerateMore must bind to activeRunSnapshot, abort on run switches, and cap existingTranslations
  const generateMoreBlock = source.match(/const handleGenerateMore = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(generateMoreBlock, 'Expected handleGenerateMore callback');
  assert.match(generateMoreBlock[0], /const runSnapshot = resolveLatestRunSnapshot\(activeRunSnapshot\);/);
  assert.match(generateMoreBlock[0], /new AbortController\(\)/);
  assert.match(generateMoreBlock[0], /existingTranslations:\s*translations\.slice\(-MAX_EXISTING_TRANSLATIONS\)/);
  assert.match(generateMoreBlock[0], /activeRunIdRef\.current !== runSnapshot\.runId/);
  assert.match(generateMoreBlock[0], /signal:\s*controller\.signal/);

  // handleVariationSelect must bind requests, telemetry, and persistence to activeRunSnapshot (never live form state)
  const variationBlock = source.match(/const handleVariationSelect = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(variationBlock, 'Expected handleVariationSelect callback');
  assert.match(variationBlock[0], /const runSnapshot = resolveLatestRunSnapshot\(activeRunSnapshot\);/);
  assert.match(variationBlock[0], /imperativeText:\s*runSnapshot\.imperativeText/);
  assert.match(variationBlock[0], /tone:\s*runSnapshot\.tone/);
  assert.match(variationBlock[0], /interest:\s*runSnapshot\.interest/);
  assert.match(variationBlock[0], /useFewerWords:\s*runSnapshot\.useFewerWords/);
  assert.match(variationBlock[0], /demandSignals:\s*\[\.\.\.runSnapshot\.demandSignals\]/);
  assert.match(variationBlock[0], /activeRunIdRef\.current !== runSnapshot\.runId/);
  assert.match(variationBlock[0], /saveRunState\(runSnapshot,\s*translationsRef\.current,/);
  assert.doesNotMatch(variationBlock[0], /getCurrentRequestText\(/);
  assert.doesNotMatch(variationBlock[0], /getCurrentInterest\(/);
  assert.doesNotMatch(variationBlock[0], /isInterestBasedMissingInterest/);

  // Card variation chips and disabled controls must derive from activeRunSnapshot
  assert.match(source, /const variationKinds = getVariationKinds\(activeRunSnapshot\?\.useFewerWords \?\? useFewerWords\);/);
  assert.match(source, /disableVariationControls=\{isLoading \|\| isActiveRunInterestMissing\}/);

  // Live form edits must not reset active-run variation UI
  assert.doesNotMatch(source, /resetVariationUi\(false\)/);

  // Late AI Demand Radar results and dismissed Demand Radar flags refresh activeRunSnapshot.demandSignals
  // for both syntactic and AI signals whenever submittedRadarText matches the active run text
  const snapshotSyncBlock = source.match(
    /useEffect\(\(\) => \{\s*setActiveRunSnapshot\(\(current\) => \{[\s\S]*?\}\);\s*\}, \[aiSignalsByText, ignoredKeys, submittedRadarText\]\);/
  );
  assert.ok(snapshotSyncBlock, 'Expected activeRunSnapshot demandSignals sync effect with [aiSignalsByText, ignoredKeys, submittedRadarText]');
  assert.doesNotMatch(snapshotSyncBlock[0], /Object\.hasOwn\(aiSignalsByText, activeText\)/);
  assert.match(
    snapshotSyncBlock[0],
    /const effectiveIgnoredKeys =\s*submittedRadarText\.trim\(\) === activeText \? ignoredKeys : new Set<string>\(\);/
  );
  assert.match(
    snapshotSyncBlock[0],
    /computeMergedDemandSignalCategories\(\s*activeText,\s*aiSignalsByText,\s*effectiveIgnoredKeys\s*\)/
  );

  // Restoring history must merge cached AI signals with scanDemand without leaking prior-draft ignoredKeysRef
  const selectHistoryBlock = source.match(/const handleSelectHistory = \(item: HistoryItem\) => \{[\s\S]*?\n  \};/);
  assert.ok(selectHistoryBlock, 'Expected handleSelectHistory handler');
  assert.match(
    selectHistoryBlock[0],
    /mergeWithAiSignals\(\s*scanDemand\(trimmedText\),\s*trimmedText,\s*aiSignalsByTextRef\.current,\s*new Set\(\)\s*\)\.signals/
  );
  assert.doesNotMatch(selectHistoryBlock[0], /scanDemand\(trimmedText,\s*ignoredKeysRef\.current\)/);
  assert.match(selectHistoryBlock[0], /cancelActiveMoreIdeasRequest\(\)/);
});

test('computeMergedDemandSignalCategories removes dismissed syntactic and AI demand signal categories', async () => {
  const { computeMergedDemandSignalCategories } = await loadViteModule('/hooks/useDemandRadar.ts');

  // Syntactic signals only (aiSignalsByText does not have an entry for this prompt)
  const syntacticText = 'Put your shoes on immediately.';
  assert.deepEqual(
    computeMergedDemandSignalCategories(syntacticText, {}, new Set()),
    ['imperative', 'urgency']
  );
  assert.deepEqual(
    computeMergedDemandSignalCategories(syntacticText, {}, new Set(['imperative:put your shoes on'])),
    ['urgency']
  );
  assert.deepEqual(
    computeMergedDemandSignalCategories(
      syntacticText,
      {},
      new Set(['imperative:put your shoes on', 'urgency:immediately'])
    ),
    []
  );

  // AI signals merged with empty syntactic baseline
  const aiText = 'Everyone else already cleaned up their table.';
  const aiSignalsByText = {
    [aiText]: [
      {
        phrase: 'Everyone else already cleaned up',
        start: 0,
        end: 32,
        category: 'guilt_comparison',
        note: 'Compares against others.',
      },
    ],
  };

  assert.deepEqual(computeMergedDemandSignalCategories(aiText, aiSignalsByText, new Set()), ['guilt_comparison']);
  assert.deepEqual(
    computeMergedDemandSignalCategories(
      aiText,
      aiSignalsByText,
      new Set(['guilt_comparison:everyone else already cleaned up'])
    ),
    []
  );
});

test('Translator uses late-arriving AI signals from aiSignalsByTextRef on subsequent variation and moreIdeas calls', async () => {
  const { resolveSnapshotWithLatestAiSignals } = await loadViteModule('/hooks/useDemandRadar.ts');
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // Verify Translator wires resolveLatestRunSnapshot with aiSignalsByTextRef.current and records late AI arrivals
  assert.match(
    source,
    /const resolveLatestRunSnapshot = useCallback\(\(snapshot: ActiveRunSnapshot\): ActiveRunSnapshot => \(\s*resolveSnapshotWithLatestAiSignals\(\s*snapshot,\s*aiSignalsByTextRef\.current,\s*submittedRadarText,\s*ignoredKeysRef\.current\s*\)\s*\)/
  );
  assert.match(source, /aiAnalysisPromise\.then\(\(lateSignals\) => \{/);

  const prompt = 'It would be nice if the dishes were done before dinner';
  const initialEmptySnapshot = Object.freeze({
    runId: 'run-1',
    imperativeText: prompt,
    tone: 'Default',
    interest: undefined,
    useFewerWords: false,
    demandSignals: Object.freeze([]),
  });

  // Before late AI signals arrive, snapshot remains unchanged
  assert.equal(
    resolveSnapshotWithLatestAiSignals(initialEmptySnapshot, {}, prompt, new Set()),
    initialEmptySnapshot
  );

  // Once late AI signals populate aiSignalsByTextRef for the same prompt,
  // downstream variation and moreIdeas calls receive the resolved categories
  const lateAiSignalsByText = {
    [prompt]: [
      {
        id: 'ai:imperative:the dishes were done:20',
        start: 20,
        end: 40,
        phrase: 'the dishes were done',
        category: 'imperative',
        severity: 'mild',
        note: 'Indirect expectation.',
      },
      {
        id: 'ai:urgency:before dinner:41',
        start: 41,
        end: 54,
        phrase: 'before dinner',
        category: 'urgency',
        severity: 'mild',
        note: 'Implies time pressure.',
      },
    ],
  };

  const refreshed = resolveSnapshotWithLatestAiSignals(
    initialEmptySnapshot,
    lateAiSignalsByText,
    prompt,
    new Set()
  );
  assert.deepEqual([...refreshed.demandSignals], ['imperative', 'urgency']);
  assert.equal(refreshed.imperativeText, prompt);
  assert.equal(refreshed.runId, 'run-1');

  // Dismissing one late AI signal for the active prompt removes it from downstream calls
  const afterIgnore = resolveSnapshotWithLatestAiSignals(
    initialEmptySnapshot,
    lateAiSignalsByText,
    prompt,
    new Set(['urgency:before dinner'])
  );
  assert.deepEqual([...afterIgnore.demandSignals], ['imperative']);
});
