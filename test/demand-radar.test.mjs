import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { scanDemand, isNonEnglishText } from '../services/demandRadar.ts';
import {
  buildDemandRadarCacheKey,
  createGeminiDemandRadarHandler,
} from '../services/geminiDemandRadarHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('Demand Radar - Test Case 1: "Put your shoes on now"', () => {
  const input = 'Put your shoes on now';
  const result = scanDemand(input);

  const imperativeSignal = result.signals.find((s) => s.category === 'imperative');
  assert.ok(imperativeSignal, 'Should flag imperative');
  assert.equal(imperativeSignal.phrase, 'Put your shoes on');
  assert.equal(imperativeSignal.severity, 'strong');

  const urgencySignal = result.signals.find((s) => s.category === 'urgency');
  assert.ok(urgencySignal, 'Should flag urgency');
  assert.equal(urgencySignal.phrase.toLowerCase(), 'now');
  assert.equal(urgencySignal.severity, 'mild');

  assert.ok(result.score >= 70, `Expected score >= 70, got ${result.score}`);
  assert.ok(['Demanding', 'High demand'].includes(result.label));
});

test('Demand Radar - Test Case 2: "Stop yelling"', () => {
  const input = 'Stop yelling';
  const result = scanDemand(input);

  const stopSignals = result.signals.filter((s) => s.phrase.toLowerCase() === 'stop');
  assert.ok(stopSignals.length >= 2, 'Should flag Stop for multiple categories');

  const hasImperative = stopSignals.some((s) => s.category === 'imperative' && s.severity === 'strong');
  const hasNegative = stopSignals.some((s) => s.category === 'negative' && s.severity === 'strong');

  assert.ok(hasImperative, 'Should flag Stop as imperative strong');
  assert.ok(hasNegative, 'Should flag Stop as negative framing strong');
});

test('Demand Radar - Test Case 3: "Could you please put your shoes on when you\'re ready?"', () => {
  const input = "Could you please put your shoes on when you're ready?";
  const result = scanDemand(input);

  const hasStrong = result.signals.some((s) => s.severity === 'strong');
  assert.equal(hasStrong, false, 'Should have no strong flags');
  assert.ok(result.score <= 25, `Expected score <= 25, got ${result.score}`);
  assert.equal(result.label, 'Gentle');
  assert.equal(result.hasPositiveDeclarativeMarkers, true);
});

test('Demand Radar - Test Case 4: "Toothbrushes are waiting on the sink."', () => {
  const input = 'Toothbrushes are waiting on the sink.';
  const result = scanDemand(input);

  assert.equal(result.signals.length, 0, 'Expected zero flags');
  assert.equal(result.score, 0, 'Expected score 0');
  assert.equal(result.label, 'Gentle');
  assert.equal(result.isEmpty, false);
  assert.equal(result.hasPositiveDeclarativeMarkers, true);
});

test('Demand Radar - Test Case 5: "How many times do I have to tell you to clean your room?"', () => {
  const input = 'How many times do I have to tell you to clean your room?';
  const result = scanDemand(input);

  const rhetoricalSignal = result.signals.find((s) => s.category === 'rhetorical');
  assert.ok(rhetoricalSignal, 'Should flag rhetorical pressure question');
  assert.equal(rhetoricalSignal.severity, 'strong');
  assert.ok(result.score >= 80, `Expected score >= 80, got ${result.score}`);
  assert.equal(result.label, 'High demand');
});

test('Demand Radar - Test Case 6: Typing then deleting text updates highlights and score within ~300ms simulation', async () => {
  let currentText = '';
  let radarResult = scanDemand(currentText);
  assert.equal(radarResult.isEmpty, true);
  assert.equal(radarResult.score, 0);

  currentText = 'Put your shoes on now';
  await new Promise((resolve) => setTimeout(resolve, 300));
  radarResult = scanDemand(currentText);
  assert.ok(radarResult.score >= 70);
  assert.equal(radarResult.signals.length, 2);

  currentText = '';
  await new Promise((resolve) => setTimeout(resolve, 300));
  radarResult = scanDemand(currentText);
  assert.equal(radarResult.isEmpty, true);
  assert.equal(radarResult.score, 0);
  assert.equal(radarResult.signals.length, 0);
});

test('Demand Radar - 40-statement parent validation corpus covers short, medium, long, and subtle demands', () => {
  const demandingStatements = [
    // Short / Clipped (1-3 words)
    'Shoes on',
    'Brush teeth',
    'Bedtime',
    'Clean up',
    'In the car',
    'Inside voice',
    'Quiet please',
    'No hitting',
    'Pajamas on',
    'Eat dinner',
    'Hands washed',
    'Homework time',
    // Obligation & I-Statements
    'I need you to be quiet',
    "It's bed time and I need you to put away your ipad",
    'You have to eat at least three bites before you get down',
    'We need to leave in five minutes',
    'Mommy needs you to hold my hand in the parking lot',
    "You're supposed to be getting dressed right now",
    "Let's put the toys away",
    // Direct & Chained
    'Put your shoes on now',
    'Turn off YouTube',
    'Stop throwing the blocks',
    'Go upstairs, brush your teeth, and put your pajamas on',
    'Don’t touch the stove',
    'Get out of the bath',
    // Long / Escalated
    "I've asked you three times already to put your dishes in the sink and you're still sitting there",
    "If you don't get out of the bath right now we won't have time for stories tonight",
    'We are going to be late for school because you never get your shoes on when I ask',
    'Why do we have to fight about brushing teeth every single night?',
    'Everyone else is already in the car waiting for you, come on',
    'First finish cleaning up these Legos, then you can have screen time',
    'How many times do I have to tell you to clean your room?',
    // Disguised / Subtle / Praise-pressure
    'Can you please come sit at the table?',
    'Are you ready to turn off the TV?',
    'Good listeners keep their hands to themselves',
    'Big kids use the potty before we leave',
    'You are being way too loud right now. Please stop.',
  ];

  for (const statement of demandingStatements) {
    const res = scanDemand(statement);
    assert.ok(
      res.signals.length > 0 && res.score >= 30,
      `Expected demanding statement "${statement}" to be flagged, but got score=${res.score}`
    );
  }

  const gentleControls = [
    'Toothbrushes are waiting on the sink.',
    "Could you please put your shoes on when you're ready?",
    'I wonder if the blue shoes or the red shoes feel better today.',
    'I wonder if we need to bring jackets.',
    "Dinner's ready.",
  ];

  for (const statement of gentleControls) {
    const res = scanDemand(statement);
    assert.equal(res.signals.length, 0, `Expected gentle control "${statement}" to have 0 flags`);
    assert.equal(res.score, 0);
    assert.equal(res.hasPositiveDeclarativeMarkers, true);
  }
});

test('Demand Radar - Dismissing / ignoring signals stops highlighting that span', () => {
  const input = 'Put your shoes on now';
  const initial = scanDemand(input);
  assert.equal(initial.signals.length, 2);

  const ignored = new Set(['urgency:now']);
  const afterIgnore = scanDemand(input, ignored);

  assert.equal(afterIgnore.signals.length, 1);
  assert.equal(afterIgnore.signals[0].category, 'imperative');

  ignored.add('imperative:put your shoes on');
  const allIgnored = scanDemand(input, ignored);
  assert.equal(allIgnored.signals.length, 0);
  assert.equal(allIgnored.score, 0);
  assert.equal(allIgnored.label, 'Gentle');
});

test('Demand Radar - Multi-sentence input scans each sentence independently', () => {
  const input = 'Toothbrushes are waiting on the sink. Put your shoes on now.';
  const result = scanDemand(input);

  assert.equal(result.signals.length, 2);
  const imp = result.signals.find((s) => s.category === 'imperative');
  assert.ok(imp);
  assert.equal(imp.phrase, 'Put your shoes on');
  assert.equal(input.slice(imp.start, imp.end), 'Put your shoes on');
});

test('Demand Radar - Non-English input detection', () => {
  const spanishInput = 'Por favor pon tus zapatos ahora';
  assert.equal(isNonEnglishText(spanishInput), true);

  const result = scanDemand(spanishInput);
  assert.equal(result.isNonEnglish, true);
  assert.equal(result.signals.length, 0);
});

// --- Server-side Redis & In-Memory Caching Tests ---

function createMockRes() {
  const headers = new Map();
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), value);
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createFakeRedis() {
  const store = new Map();
  const calls = { get: [], set: [] };
  return {
    store,
    calls,
    async get(key) {
      calls.get.push(key);
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value, options) {
      calls.set.push({ key, value, options });
      store.set(key, value);
      return 'OK';
    },
  };
}

const DEFAULT_MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};

test('Demand Radar handler - Redis cache hit reuses validated items and aligns offsets for casing and leading spaces', async () => {
  const redis = createFakeRedis();
  let geminiCalls = 0;

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return {
            text: JSON.stringify([
              {
                phrase: 'the dishes were done',
                category: 'imperative',
                severity: 'mild',
                note: 'Indirect expectation can still feel like a hidden demand.',
              },
            ]),
          };
        },
      },
    }),
  });

  const phrase1 = 'It would be nice if the dishes were done before dinner';
  const res1 = createMockRes();
  await handler({ body: { text: phrase1 }, ip: '127.0.0.1' }, res1);

  assert.equal(res1.statusCode, 200);
  assert.equal(geminiCalls, 1);
  assert.equal(res1.body.signals.length, 1);
  const sig1 = res1.body.signals[0];
  assert.equal(sig1.phrase, 'the dishes were done');
  assert.equal(sig1.start, phrase1.indexOf('the dishes were done'));
  assert.equal(sig1.end, sig1.start + 'the dishes were done'.length);
  assert.equal(sig1.id, `ai:imperative:the dishes were done:${sig1.start}`);

  // Verify privacy-safe SHA-256 Redis key and 24-hour TTL
  assert.equal(redis.calls.set.length, 1);
  const expectedHash = createHash('sha256').update(phrase1.trim().toLowerCase()).digest('hex');
  const expectedKey = `declarative:demand-radar:v1:${DEFAULT_MODEL_CONFIG.id}:${expectedHash}`;
  assert.equal(redis.calls.set[0].key, expectedKey);
  assert.equal(buildDemandRadarCacheKey(phrase1, DEFAULT_MODEL_CONFIG), expectedKey);
  assert.equal(redis.calls.set[0].key.includes('dishes'), false, 'Redis key must never contain raw caregiver text');
  assert.deepEqual(redis.calls.set[0].options, { ex: 86400 });

  // Second request with leading/trailing spaces and uppercase letters hits Redis
  const phrase2 = '   IT WOULD BE NICE IF THE DISHES WERE DONE BEFORE DINNER  ';
  const res2 = createMockRes();
  await handler({ body: { text: phrase2 }, ip: '127.0.0.1' }, res2);

  assert.equal(res2.statusCode, 200);
  assert.equal(geminiCalls, 1, 'Expected Redis cache hit to avoid a second Gemini call');
  assert.equal(res2.body.signals.length, 1);
  const sig2 = res2.body.signals[0];
  assert.equal(sig2.phrase, 'THE DISHES WERE DONE');
  assert.equal(sig2.start, phrase2.indexOf('THE DISHES WERE DONE'));
  assert.equal(sig2.end, sig2.start + 'THE DISHES WERE DONE'.length);
  assert.equal(phrase2.slice(sig2.start, sig2.end), sig2.phrase);
  assert.equal(sig2.id, `ai:imperative:the dishes were done:${sig2.start}`);
  assert.equal(sig2.category, sig1.category);
  assert.equal(sig2.severity, sig1.severity);
  assert.equal(sig2.note, sig1.note);
});

test('Demand Radar handler - Different geminiModelConfig.id misses old cache key and calls Gemini', async () => {
  const redis = createFakeRedis();
  let geminiCalls = 0;

  const makeClient = () => ({
    models: {
      generateContent: async () => {
        geminiCalls += 1;
        return {
          text: JSON.stringify([
            {
              phrase: 'coat on the hook',
              category: 'imperative',
              severity: 'mild',
              note: 'Subtle expectation.',
            },
          ]),
        };
      },
    },
  });

  const handlerA = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: { id: 'gemini-3.5-flash-lite-minimal', model: 'gemini-3.5-flash-lite' },
    redis,
    createGeminiClient: makeClient,
  });

  const handlerB = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: { id: 'gemini-3.6-flash-minimal', model: 'gemini-3.6-flash' },
    redis,
    createGeminiClient: makeClient,
  });

  const phrase = 'Your coat on the hook would be helpful';
  await handlerA({ body: { text: phrase }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 1);

  await handlerB({ body: { text: phrase }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 2, 'Expected different model config ID to miss cache and invoke Gemini');
  assert.equal(redis.store.size, 2);
});

test('Demand Radar handler - Caches valid empty signal arrays from Gemini', async () => {
  const redis = createFakeRedis();
  let geminiCalls = 0;

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: '[]' };
        },
      },
    }),
  });

  const phrase = 'The hallway feels pretty quiet this evening';
  const res1 = createMockRes();
  await handler({ body: { text: phrase }, ip: '127.0.0.1' }, res1);
  assert.deepEqual(res1.body, { signals: [] });
  assert.equal(geminiCalls, 1);
  assert.equal(redis.calls.set.length, 1);
  assert.deepEqual(redis.calls.set[0].value, []);

  const res2 = createMockRes();
  await handler({ body: { text: phrase }, ip: '127.0.0.1' }, res2);
  assert.deepEqual(res2.body, { signals: [] });
  assert.equal(geminiCalls, 1, 'Expected cached empty result to avoid calling Gemini again');
});

test('Demand Radar handler - Fails open to Gemini when Redis get or set throws', async () => {
  let geminiCalls = 0;
  const failingRedis = {
    async get() {
      throw new Error('Redis read failed');
    },
    async set() {
      throw new Error('Redis write failed');
    },
  };

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis: failingRedis,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return {
            text: JSON.stringify([
              {
                phrase: 'before we leave',
                category: 'urgency',
                severity: 'mild',
                note: 'Implies time pressure.',
              },
            ]),
          };
        },
      },
    }),
  });

  const res = createMockRes();
  await handler({ body: { text: 'Socks before we leave' }, ip: '127.0.0.1' }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(geminiCalls, 1);
  assert.equal(res.body.signals.length, 1);
  assert.equal(res.body.signals[0].phrase, 'before we leave');
});

test('Demand Radar handler - Never caches Gemini timeouts, errors, invalid JSON, or 429 rate-limited responses', async () => {
  const redis = createFakeRedis();

  // 1. Timeout
  const timeoutHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    timeoutMs: 15,
    createGeminiClient: () => ({
      models: {
        generateContent: () => new Promise(() => {}),
      },
    }),
  });
  const timeoutRes = createMockRes();
  await timeoutHandler({ body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' }, timeoutRes);
  assert.equal(timeoutRes.statusCode, 200);
  assert.deepEqual(timeoutRes.body, { signals: [] });
  assert.equal(timeoutRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 2. Thrown error
  const errorHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          throw new Error('Gemini unavailable');
        },
      },
    }),
  });
  const errorRes = createMockRes();
  await errorHandler({ body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' }, errorRes);
  assert.equal(errorRes.statusCode, 200);
  assert.deepEqual(errorRes.body, { signals: [] });
  assert.equal(errorRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 3. Invalid JSON
  const invalidJsonHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => ({ text: 'not valid json {' }),
      },
    }),
  });
  const invalidJsonRes = createMockRes();
  await invalidJsonHandler({ body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' }, invalidJsonRes);
  assert.equal(invalidJsonRes.statusCode, 200);
  assert.deepEqual(invalidJsonRes.body, { signals: [] });
  assert.equal(invalidJsonRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 4. Rate-limited (429) must run before Redis get/set and Gemini
  const redisGetsBeforeRateLimit = redis.calls.get.length;
  let rateLimitedGeminiCalls = 0;
  const rateLimitedHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    checkRateLimitFn: () => ({ limited: true, wait: 30 }),
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          rateLimitedGeminiCalls += 1;
          return { text: '[]' };
        },
      },
    }),
  });
  const rateLimitedRes = createMockRes();
  await rateLimitedHandler({ body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' }, rateLimitedRes);
  assert.equal(rateLimitedRes.statusCode, 429);
  assert.deepEqual(rateLimitedRes.body, { signals: [] });
  assert.equal(redis.calls.get.length, redisGetsBeforeRateLimit, 'Rate limit must run before Redis get');
  assert.equal(redis.calls.set.length, 0, 'Rate limit must not write to Redis');
  assert.equal(rateLimitedGeminiCalls, 0, 'Rate limit must run before Gemini');
});

test('Demand Radar handler - Bounded in-memory fallback caches when redis is null and evicts oldest entry', async () => {
  let geminiCalls = 0;
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis: null,
    maxMemoryCacheEntries: 2,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: '[]' };
        },
      },
    }),
  });

  await handler({ body: { text: 'First indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  await handler({ body: { text: '  FIRST INDIRECT PHRASE ' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 1, 'Expected in-memory cache hit for normalized duplicate');

  await handler({ body: { text: 'Second indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 2);

  // Inserting a 3rd distinct phrase evicts the oldest ("First indirect phrase")
  await handler({ body: { text: 'Third indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 3);

  await handler({ body: { text: 'First indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 4, 'Expected evicted oldest phrase to call Gemini again');
});

// --- Client-side Session Cache & In-Flight Deduplication Tests ---

async function loadUseDemandRadarModule() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await vite.ssrLoadModule('/hooks/useDemandRadar.ts');
  } finally {
    await vite.close();
  }
}

test('useDemandRadar session analyzer - Caches signals, deduplicates concurrent calls, caches empty results, and bypasses errors', async () => {
  const { createDemandRadarSessionAnalyzer } = await loadUseDemandRadarModule();

  // Verify test phrases pass the deterministic syntactic engine with 0 flags
  const indirectPhrase = 'It would be nice if the dishes were done before dinner';
  const cleanPhrase = 'The hallway feels pretty quiet this evening';
  const retryPhrase = 'Socks by the front door before school';
  for (const phrase of [indirectPhrase, cleanPhrase, retryPhrase]) {
    const baseline = scanDemand(phrase);
    assert.equal(baseline.signals.length, 0, `Expected "${phrase}" to bypass syntactic flags`);
    assert.equal(baseline.hasPositiveDeclarativeMarkers, false);
    assert.equal(baseline.isNonEnglish, false);
  }

  // 1. Session cache hit + concurrent deduplication
  let fetchCount = 0;
  let resolveDeferred;
  const loadingHistory = [];
  const storedByText = {};

  const analyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => {
      fetchCount += 1;
      await new Promise((resolve) => {
        resolveDeferred = resolve;
      });
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({
          signals: [
            {
              id: 'ai:imperative:the dishes were done:20',
              start: 20,
              end: 40,
              phrase: 'the dishes were done',
              category: 'imperative',
              severity: 'mild',
              note: 'Indirect expectation.',
            },
          ],
        }),
      };
    },
    onResult: (trimmed, signals) => {
      storedByText[trimmed] = signals;
    },
    onLoadingChange: (isLoading) => {
      loadingHistory.push(isLoading);
    },
  });

  // Fire two concurrent submissions for the same trimmed phrase
  const p1 = analyzer.analyzeSubmittedText(indirectPhrase);
  const p2 = analyzer.analyzeSubmittedText(`  ${indirectPhrase}  `);
  assert.equal(fetchCount, 1, 'Expected concurrent duplicate submissions to share one fetch');
  resolveDeferred();
  await Promise.all([p1, p2]);

  assert.equal(storedByText[indirectPhrase].length, 1);
  assert.deepEqual(loadingHistory, [true, false]);

  // Resubmitting after tone/interest/Fewer Words change must hit cache with zero fetches and no loading flash
  await analyzer.analyzeSubmittedText(indirectPhrase);
  await analyzer.analyzeSubmittedText(`  ${indirectPhrase}  `);
  assert.equal(fetchCount, 1, 'Expected session cache hit to send zero additional fetches');
  assert.deepEqual(loadingHistory, [true, false], 'Expected no loading indicator flash on cache hit');

  // 2. Empty result caching
  let emptyFetchCount = 0;
  const emptyStoredByText = {};
  const emptyAnalyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => {
      emptyFetchCount += 1;
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({ signals: [] }),
      };
    },
    onResult: (trimmed, signals) => {
      emptyStoredByText[trimmed] = signals;
    },
  });

  await emptyAnalyzer.analyzeSubmittedText(cleanPhrase);
  assert.equal(emptyFetchCount, 1);
  assert.deepEqual(emptyStoredByText[cleanPhrase], []);
  assert.equal(emptyAnalyzer.sessionCache.has(cleanPhrase), true);

  await emptyAnalyzer.analyzeSubmittedText(cleanPhrase);
  assert.equal(emptyFetchCount, 1, 'Expected cached empty signals array to prevent repeat fetch');

  // 3. Error, non-OK, and bypass-header responses remain uncached and can retry
  let retryFetchCount = 0;
  const retryStoredByText = {};
  const retryResponses = [
    async () => ({ ok: false, status: 429, headers: new Headers(), json: async () => ({ signals: [] }) }),
    async () => {
      throw new Error('Network error');
    },
    async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'x-demand-radar-cache': 'bypass' }),
      json: async () => ({ signals: [] }),
    }),
    async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        signals: [
          {
            id: 'ai:urgency:before school:24',
            start: 24,
            end: 37,
            phrase: 'before school',
            category: 'urgency',
            severity: 'mild',
            note: 'Time pressure.',
          },
        ],
      }),
    }),
  ];

  const retryAnalyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => {
      const responder = retryResponses[retryFetchCount];
      retryFetchCount += 1;
      return responder();
    },
    onResult: (trimmed, signals) => {
      retryStoredByText[trimmed] = signals;
    },
  });

  // Attempt 1: 429 -> not cached
  await retryAnalyzer.analyzeSubmittedText(retryPhrase);
  assert.equal(retryAnalyzer.sessionCache.has(retryPhrase), false);

  // Attempt 2: thrown error -> not cached
  await retryAnalyzer.analyzeSubmittedText(retryPhrase);
  assert.equal(retryAnalyzer.sessionCache.has(retryPhrase), false);

  // Attempt 3: server error fallback (X-Demand-Radar-Cache: bypass) -> not cached
  await retryAnalyzer.analyzeSubmittedText(retryPhrase);
  assert.equal(retryAnalyzer.sessionCache.has(retryPhrase), false);

  // Attempt 4: success -> cached
  await retryAnalyzer.analyzeSubmittedText(retryPhrase);
  assert.equal(retryFetchCount, 4);
  assert.equal(retryAnalyzer.sessionCache.has(retryPhrase), true);
  assert.equal(retryStoredByText[retryPhrase].length, 1);

  // Attempt 5: hits cache
  await retryAnalyzer.analyzeSubmittedText(retryPhrase);
  assert.equal(retryFetchCount, 4, 'Expected cached entry after successful retry');
});
