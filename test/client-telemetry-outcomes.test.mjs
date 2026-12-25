import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import {
  ALLOWED_TRANSLATION_ERROR_TYPES,
  TranslationServiceError,
  getTranslationErrorType,
} from '../services/networkErrors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadGeminiServiceModule() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await vite.ssrLoadModule('/services/geminiService.ts');
  } finally {
    await vite.close();
  }
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function setNavigatorOnline(value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { ...(originalNavigator || {}), onLine: value },
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(globalThis, 'navigator', descriptor);
    } else {
      delete globalThis.navigator;
    }
  };
}

test('classifyHttpErrorType maps HTTP status codes to strict categorical error_type enum', async () => {
  const { classifyHttpErrorType } = await loadGeminiServiceModule();

  assert.equal(classifyHttpErrorType(429), 'rate_limited');
  assert.equal(classifyHttpErrorType(401), 'session_expired');
  assert.equal(classifyHttpErrorType(403), 'session_expired');
  assert.equal(classifyHttpErrorType(400), 'invalid_request');
  assert.equal(classifyHttpErrorType(422), 'invalid_request');
  assert.equal(classifyHttpErrorType(500), 'service_unavailable');
  assert.equal(classifyHttpErrorType(503), 'service_unavailable');
  assert.equal(classifyHttpErrorType(504), 'service_unavailable');
  assert.equal(classifyHttpErrorType(200), 'unknown');
});

test('getTranslationErrorType never leaks raw error text and falls back to unknown', () => {
  assert.equal(
    getTranslationErrorType(new TranslationServiceError('Sensitive server detail 123', 'service_unavailable')),
    'service_unavailable'
  );
  assert.equal(getTranslationErrorType(new Error('Raw exception with PII: Tommy')), 'unknown');
  assert.equal(getTranslationErrorType({ errorType: 'not_a_real_enum_value' }), 'unknown');
  assert.equal(getTranslationErrorType('arbitrary string'), 'unknown');
  assert.equal(getTranslationErrorType(null), 'unknown');
});

test('getDeclarativeTranslations classifies offline, rate_limited, network_unreachable, session_expired, invalid_request, service_unavailable, unknown, and preserves AbortError', async () => {
  const { getDeclarativeTranslations } = await loadGeminiServiceModule();
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    // 1. Offline before fetch
    globalThis.localStorage = createMemoryStorage();
    let restoreNavigator = setNavigatorOnline(false);
    try {
      await assert.rejects(
        () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'translate' }),
        (err) => {
          assert.equal(getTranslationErrorType(err), 'offline');
          assert.ok(ALLOWED_TRANSLATION_ERROR_TYPES.has(getTranslationErrorType(err)));
          return true;
        }
      );
    } finally {
      restoreNavigator();
    }

    // 2. Client-side rate limit
    globalThis.localStorage = createMemoryStorage();
    restoreNavigator = setNavigatorOnline(true);
    try {
      globalThis.localStorage.setItem(
        'api_request_timestamps_v2',
        JSON.stringify({
          translate: Array(6).fill(Date.now()),
          moreIdeas: [],
          variation: [],
          variationBurst: [],
        })
      );
      await assert.rejects(
        () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'translate' }),
        (err) => {
          assert.equal(getTranslationErrorType(err), 'rate_limited');
          return true;
        }
      );

      // 3. Network unreachable (TypeError: Failed to fetch while online)
      globalThis.localStorage = createMemoryStorage();
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
      };
      await assert.rejects(
        () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'translate' }),
        (err) => {
          assert.equal(getTranslationErrorType(err), 'network_unreachable');
          return true;
        }
      );

      // 4. HTTP error status classifications from /api/translate
      const httpCases = [
        [429, 'Rate limit reached. Please wait 30 seconds before trying again.', 'rate_limited'],
        [403, 'Invalid or expired session. Please refresh the page.', 'session_expired'],
        [401, 'Unauthorized', 'session_expired'],
        [400, 'Missing or invalid "text" field.', 'invalid_request'],
        [500, 'AI translation unavailable.', 'service_unavailable'],
        [503, 'Service unavailable', 'service_unavailable'],
      ];

      for (const [status, message, expectedType] of httpCases) {
        globalThis.localStorage = createMemoryStorage();
        globalThis.fetch = async (url) => {
          if (url === '/api/challenge') {
            return { ok: true, status: 200, json: async () => ({ challengeId: 'token-1' }) };
          }
          return { ok: false, status, json: async () => ({ error: message }) };
        };
        await assert.rejects(
          () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'translate' }),
          (err) => {
            assert.equal(getTranslationErrorType(err), expectedType, `Expected status ${status} -> ${expectedType}`);
            assert.ok(ALLOWED_TRANSLATION_ERROR_TYPES.has(getTranslationErrorType(err)));
            return true;
          }
        );
      }

      // 5. Unexpected JSON parse failure -> unknown
      globalThis.localStorage = createMemoryStorage();
      globalThis.fetch = async (url) => {
        if (url === '/api/challenge') {
          return { ok: true, status: 200, json: async () => ({ challengeId: 'token-1' }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          },
        };
      };
      await assert.rejects(
        () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'translate' }),
        (err) => {
          assert.equal(getTranslationErrorType(err), 'unknown');
          return true;
        }
      );

      // 6. AbortError passes through untouched
      globalThis.localStorage = createMemoryStorage();
      const abortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
      globalThis.fetch = async () => {
        throw abortError;
      };
      await assert.rejects(
        () => getDeclarativeTranslations({ imperativeText: 'Put shoes on', mode: 'moreIdeas' }),
        (err) => err === abortError && err.name === 'AbortError'
      );
    } finally {
      restoreNavigator();
    }
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
  }
});

test('Translator emits avg_output_word_count, error_type, history-seeded previousSubmission, immediate failed-submit attribution, and centralized telemetry builders', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // handleSelectHistory seeds previousSubmission instead of resetting to null
  const selectHistoryBlock = source.match(/const handleSelectHistory = \(item: HistoryItem\) => \{[\s\S]*?\n  \};/);
  assert.ok(selectHistoryBlock, 'Expected handleSelectHistory handler');
  assert.doesNotMatch(selectHistoryBlock[0], /setPreviousSubmission\(null\)/);
  assert.match(selectHistoryBlock[0], /setPreviousSubmission\(\{[\s\S]*text:\s*trimmedText[\s\S]*tone:\s*resolvedTone[\s\S]*useFewerWords:\s*resolvedUseFewerWords[\s\S]*interest:\s*resolvedInterest[\s\S]*submittedAt:\s*Date\.now\(\)/);

  // handleTranslate passes interest into currentSubmission, updates previousSubmission right after translation_submitted (before try/API call), and uses centralized builders
  const translateBlock = source.match(/const handleTranslate = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(translateBlock, 'Expected handleTranslate callback');
  assert.match(translateBlock[0], /interest:\s*currentInterest/);
  assert.match(translateBlock[0], /trackEvent\('translation_submitted',\s*buildTranslationSubmittedProps\(/);
  assert.match(
    translateBlock[0],
    /trackEvent\('translation_submitted'[\s\S]*?\)\);\s*setPreviousSubmission\(currentSubmission\);\s*try \{/,
    'setPreviousSubmission(currentSubmission) must run immediately after translation_submitted and before try { getDeclarativeTranslations } so failed/timed-out/rate-limited requests still record attribution'
  );
  const setPrevCalls = translateBlock[0].match(/setPreviousSubmission\(currentSubmission\)/g) || [];
  assert.equal(setPrevCalls.length, 1, 'setPreviousSubmission(currentSubmission) should not be duplicated inside try');
  assert.match(translateBlock[0], /tagTranslationsWithBatchOrigin\(rawResults,\s*'translate'\)/);
  assert.match(translateBlock[0], /errorType = getTranslationErrorType\(e\)/);
  assert.match(translateBlock[0], /trackEvent\('translation_completed',\s*buildTranslationCompletedProps\(\{[\s\S]*avgOutputWordCount,[\s\S]*rephraseTelemetry,[\s\S]*errorType,/);

  // handleGenerateMore tags more_ideas batch origin and emits more_ideas_completed on success and non-aborted error
  const generateMoreBlock = source.match(/const handleGenerateMore = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(generateMoreBlock, 'Expected handleGenerateMore callback');
  assert.match(generateMoreBlock[0], /tagTranslationsWithBatchOrigin\(rawResults,\s*'more_ideas'\)/);
  const moreIdeasCompletedCalls = generateMoreBlock[0].match(/trackEvent\('more_ideas_completed'/g) || [];
  assert.equal(moreIdeasCompletedCalls.length, 2, 'Expected success and error more_ideas_completed emissions');
  assert.match(generateMoreBlock[0], /trackEvent\('more_ideas_completed',\s*buildMoreIdeasCompletedProps\(\{\s*outcome:\s*'success'[\s\S]*avgOutputWordCount:\s*calculateAvgOutputWordCount\(results\)/);
  assert.match(generateMoreBlock[0], /trackEvent\('more_ideas_completed',\s*buildMoreIdeasCompletedProps\(\{\s*outcome:\s*'error'[\s\S]*errorType:\s*getTranslationErrorType\(e\)/);

  // handleVariationSelect emits variation_cache_hit, variation_requested, and variation_completed via centralized builders
  const variationBlock = source.match(/const handleVariationSelect = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(variationBlock, 'Expected handleVariationSelect callback');
  assert.match(variationBlock[0], /trackEvent\('variation_cache_hit',\s*buildVariationCacheHitProps\(\{[\s\S]*segmentation:\s*snapshotSegmentation/);
  assert.match(variationBlock[0], /trackEvent\('variation_requested',\s*buildVariationRequestedProps\(\{[\s\S]*segmentation:\s*snapshotSegmentation/);
  const variationCompletedCalls = variationBlock[0].match(/trackEvent\('variation_completed'/g) || [];
  assert.equal(variationCompletedCalls.length, 2, 'Expected success and error variation_completed emissions');
  assert.match(variationBlock[0], /trackEvent\('variation_completed',\s*buildVariationCompletedProps\(\{\s*outcome:\s*'success'[\s\S]*variationKind,[\s\S]*avgOutputWordCount:\s*calculateAvgOutputWordCount\(results\)/);
  assert.match(variationBlock[0], /trackEvent\('variation_completed',\s*buildVariationCompletedProps\(\{\s*outcome:\s*'error'[\s\S]*variationKind,[\s\S]*errorType:\s*getTranslationErrorType\(errorValue\)/);

  // handleCopyTranslation emits translation_copied via centralized builder with batchOrigin and segmentation
  const copyBlock = source.match(/const handleCopyTranslation = useCallback\([\s\S]*?\n  \}, \[[^\]]*\]\);/);
  assert.ok(copyBlock, 'Expected handleCopyTranslation callback');
  assert.match(copyBlock[0], /trackEvent\('translation_copied',\s*buildTranslationCopiedProps\(\{[\s\S]*source,[\s\S]*variationKind,[\s\S]*batchOrigin,[\s\S]*segmentation,/);
});
