import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import {
  scanDemand,
  isNonEnglishText,
  hasAllPositiveDeclarativeClauses,
  buildDemandIgnoreKey,
  normalizeDemandIgnoreKey,
} from '../services/demandRadar.ts';
import {
  AUTONOMY_CLAUSE_REGEX,
  POSITIVE_DECLARATIVE_REGEX,
} from '../services/demandRadarDeclarativeGuard.js';
import {
  buildDemandRadarCacheKey,
  createGeminiDemandRadarHandler,
  extractValidatedPhraseItems,
  mapPhraseItemsToSignals,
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

test('Demand Radar - Conditional commands with "if you want" or "when you\'re ready" are flagged', () => {
  const conditionalCommands = [
    'Put your shoes on if you want to go to the park.',
    'Put your shoes on if you want.',
    "Put your shoes on when you're ready.",
    'Brush your teeth if you want to hear a story.',
  ];

  for (const statement of conditionalCommands) {
    const result = scanDemand(statement);
    const imperative = result.signals.find((s) => s.category === 'imperative');
    assert.ok(imperative, `Expected imperative flag for "${statement}"`);
    assert.ok(result.score >= 50, `Expected score >= 50 for "${statement}", got ${result.score}`);
    assert.equal(
      result.hasPositiveDeclarativeMarkers,
      false,
      `Expected hasPositiveDeclarativeMarkers=false when signals exist for "${statement}"`
    );
  }
});

test('Demand Radar - Disguised questions with conditional tails are flagged while polite modals with standalone autonomy stay gentle', () => {
  const disguisedQuestions = [
    "Can you put your shoes on when you're ready?",
    'Are you ready to turn off the TV if you want?',
    'Could you please put your shoes on if you want to go to the park?',
    'Would you brush your teeth if you want dessert?',
    "Could you please put your shoes on if you'd like to go to the park?",
    "Would you brush your teeth if you'd like dessert?",
    'Would you brush your teeth if you would like dessert?',
  ];

  for (const statement of disguisedQuestions) {
    const result = scanDemand(statement);
    const rhetorical = result.signals.find((s) => s.category === 'rhetorical');
    assert.ok(rhetorical, `Expected disguised question flag for "${statement}"`);
    assert.ok(result.score >= 30, `Expected score >= 30 for "${statement}", got ${result.score}`);
    assert.equal(result.hasPositiveDeclarativeMarkers, false);
  }

  const politeAutonomyControls = [
    "Could you please put your shoes on when you're ready?",
    'Could you please put your shoes on if you want?',
    "Would you like to grab your coat if you'd like?",
    "Could you please put your shoes on, when you're ready?",
    "When you're ready, could you please put your shoes on?",
    'Could you please put your shoes on, if you want?',
    "Would you like to grab your coat, if you'd like?",
    'Could you please put your shoes on (if you want)?',
  ];

  for (const statement of politeAutonomyControls) {
    const result = scanDemand(statement);
    assert.equal(result.signals.length, 0, `Expected 0 signals for polite modal "${statement}"`);
    assert.equal(result.score, 0);
    assert.equal(result.hasPositiveDeclarativeMarkers, true);
  }
});

test('Demand Radar - Mixed declarative-plus-subtle statements do not set hasPositiveDeclarativeMarkers', () => {
  const mixedStatements = [
    'Dinner is ready. Your plate is getting cold.',
    'Dinner is ready, your plate is getting cold.',
    'Dinner is ready, and your plate is getting cold.',
    'Dinner is ready — your plate is getting cold.',
    'Dinner is ready: your plate is getting cold.',
    'Dinner is ready but your plate is getting cold.',
    'Toothbrushes are waiting on the sink; bedtime is in two minutes.',
    'If you want to go to the park, we might miss the bus.',
    "If you'd like to go to the park, your plate is getting cold.",
    "Your plate is getting cold, when you're ready.",
    'Dinner is ready, shoes on.',
  ];

  for (const statement of mixedStatements) {
    assert.equal(
      hasAllPositiveDeclarativeClauses(statement),
      false,
      `Expected hasAllPositiveDeclarativeClauses=false for "${statement}"`
    );
    const result = scanDemand(statement);
    assert.equal(
      result.hasPositiveDeclarativeMarkers,
      false,
      `Expected hasPositiveDeclarativeMarkers=false for mixed statement "${statement}"`
    );
  }

  const allDeclarativeMultiClause = [
    "Toothbrushes are waiting on the sink. Dinner's ready.",
    "Dinner's ready, and toothbrushes are waiting on the sink.",
    'The blue cup is on the counter if you want.',
    'The blue cup is on the counter (if you want).',
    'Socks, shoes, and coats are waiting by the door.',
    'Socks, shoes and coats are waiting by the door.',
    "Mom's coat, Dad's shoes, and your backpack are waiting by the door.",
    'Toothbrushes are waiting on the sink, the counter, and the shelf.',
    'I wonder if you want nothing but water.',
    'I wonder, are the blue shoes softer?',
  ];

  for (const statement of allDeclarativeMultiClause) {
    assert.equal(
      hasAllPositiveDeclarativeClauses(statement),
      true,
      `Expected hasAllPositiveDeclarativeClauses=true for "${statement}"`
    );
    const result = scanDemand(statement);
    assert.equal(result.signals.length, 0);
    assert.equal(result.hasPositiveDeclarativeMarkers, true);
  }
});

test('Demand Radar - /api/demand-radar handler gates POSITIVE_DECLARATIVE_REGEX per clause', async () => {
  let geminiCallCount = 0;
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-api-key',
    geminiModelConfig: { model: 'gemini-test' },
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCallCount += 1;
          return {
            text: JSON.stringify([
              {
                phrase: 'Your plate is getting cold',
                category: 'urgency',
                severity: 'mild',
                note: 'Implies time pressure to come eat right away.',
              },
            ]),
          };
        },
      },
    }),
  });

  const runRequest = async (text) => {
    let statusCode = 200;
    let payload = null;
    const req = { body: { text }, ip: '127.0.0.1' };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
        return this;
      },
    };
    await handler(req, res);
    return { statusCode, payload };
  };

  // Pure single-clause declarative short-circuits without calling Gemini
  const gentleRes = await runRequest('Toothbrushes are waiting on the sink.');
  assert.equal(gentleRes.statusCode, 200);
  assert.deepEqual(gentleRes.payload, { signals: [] });
  assert.equal(geminiCallCount, 0);

  // Polite modal with standalone "if you want?" short-circuits without calling Gemini
  const politeRes = await runRequest('Could you please put your shoes on if you want?');
  assert.equal(politeRes.statusCode, 200);
  assert.deepEqual(politeRes.payload, { signals: [] });
  assert.equal(geminiCallCount, 0);

  // Comma-separated polite modal with standalone autonomy short-circuits without calling Gemini
  const politeCommaRes = await runRequest("Could you please put your shoes on, when you're ready?");
  assert.equal(politeCommaRes.statusCode, 200);
  assert.deepEqual(politeCommaRes.payload, { signals: [] });
  assert.equal(geminiCallCount, 0);

  // Declarative noun-list with commas short-circuits without calling Gemini
  const listCommaRes = await runRequest('Socks, shoes, and coats are waiting by the door.');
  assert.equal(listCommaRes.statusCode, 200);
  assert.deepEqual(listCommaRes.payload, { signals: [] });
  assert.equal(geminiCallCount, 0);

  // Mixed declarative + subtle statement invokes Gemini
  const mixedSentenceRes = await runRequest('Dinner is ready. Your plate is getting cold.');
  assert.equal(mixedSentenceRes.statusCode, 200);
  assert.equal(geminiCallCount, 1);
  assert.equal(mixedSentenceRes.payload.signals.length, 1);
  assert.equal(mixedSentenceRes.payload.signals[0].phrase, 'Your plate is getting cold');

  // Comma-separated mixed statement invokes Gemini
  const mixedCommaRes = await runRequest('Dinner is ready, your plate is getting cold.');
  assert.equal(mixedCommaRes.statusCode, 200);
  assert.equal(geminiCallCount, 2);

  // Non-standalone "if you want to ..." invokes Gemini
  const conditionalRes = await runRequest('If you want to go to the park, your plate is getting cold.');
  assert.equal(conditionalRes.statusCode, 200);
  assert.equal(geminiCallCount, 3);

  // Dash-separated mixed statement invokes Gemini
  const mixedDashRes = await runRequest('Dinner is ready — your plate is getting cold.');
  assert.equal(mixedDashRes.statusCode, 200);
  assert.equal(geminiCallCount, 4);

  // Non-standalone "if you'd like to ..." invokes Gemini
  const conditionalLikeRes = await runRequest("If you'd like to go to the park, your plate is getting cold.");
  assert.equal(conditionalLikeRes.statusCode, 200);
  assert.equal(geminiCallCount, 5);
});

test('Demand Radar - Translator resets ignored flags on prompt changes and DemandRadarPanel reflects per-statement scope', async () => {
  const translatorSource = await fs.readFile(
    path.resolve(process.cwd(), 'components/Translator.tsx'),
    'utf8'
  );
  const panelSource = await fs.readFile(
    path.resolve(process.cwd(), 'components/DemandRadarPanel.tsx'),
    'utf8'
  );

  // Translator destructures clearIgnored and aiSignalsByText from useDemandRadar
  assert.match(translatorSource, /\bclearIgnored\b[\s\S]*?=\s*useDemandRadar\(/);
  assert.match(translatorSource, /\baiSignalsByText\b[\s\S]*?=\s*useDemandRadar\(/);

  // handleTranslate only clears ignored flags when requestText differs from submittedRadarText
  // and passes isPromptChange && hadIgnoredFlags to preserve cached AI telemetry when nothing was ignored
  assert.match(
    translatorSource,
    /const isPromptChange = requestText !== submittedRadarText\.trim\(\);\s*const hadIgnoredFlags = ignoredKeysRef\.current\.size > 0;\s*if \(isPromptChange\) \{\s*clearIgnored\(\);\s*ignoredKeysRef\.current = new Set\(\);/
  );
  assert.match(
    translatorSource,
    /const baseTelemetry = buildBaseTelemetry\(requestText, isPromptChange && hadIgnoredFlags\);/
  );
  assert.match(
    translatorSource,
    /mergeWithAiSignals\(\s*scanDemand\(requestText, effectiveIgnoredKeys\),\s*requestText,\s*aiSignalsByTextRef\.current,\s*effectiveIgnoredKeys\s*\)/
  );

  // handleSelectHistory clears ignored flags only when switching to a different statement
  const selectHistoryBlock = translatorSource.match(/const handleSelectHistory = \(item: HistoryItem\) => \{[\s\S]*?\n  \};/);
  assert.ok(selectHistoryBlock, 'Expected handleSelectHistory handler');
  assert.match(
    selectHistoryBlock[0],
    /if \(trimmedText !== submittedRadarText\.trim\(\)\) \{\s*clearIgnored\(\);\s*ignoredKeysRef\.current = new Set\(\);\s*\}/
  );

  // Selecting an example prompt updates draft input only without clearing ignored flags on the active statement
  const examplePromptsBlock = translatorSource.match(/examplePrompts\.map\(\(prompt\) => \([\s\S]*?\)\)\}/);
  assert.ok(examplePromptsBlock, 'Expected examplePrompts.map block');
  assert.match(examplePromptsBlock[0], /onClick=\{\(\) => \{\s*setInputValue\(prompt\.inputText\);/);
  assert.doesNotMatch(examplePromptsBlock[0], /clearIgnored\(/);

  // DemandRadarPanel ignore button label reflects per-statement scope
  assert.match(panelSource, /aria-label="Ignore this flag for this statement"/);
  assert.doesNotMatch(panelSource, /aria-label="Ignore this flag for this session"/);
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

test('Demand Radar handler - Redis cache encrypts values, uses HMAC keys, aligns offsets, and fails open on tamper or key rotation', async () => {
  const redis = createFakeRedis();
  let geminiCalls = 0;

  const makeHandler = (apiKey = 'test-key') =>
    createGeminiDemandRadarHandler({
      geminiApiKey: apiKey,
      geminiModelConfig: DEFAULT_MODEL_CONFIG,
      redis,
      isDevChallengeBypassEnabled: true,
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

  const handler = makeHandler('test-key');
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

  // Verify privacy-safe HMAC-SHA256 Redis key, encrypted Redis value, and 24-hour TTL
  assert.equal(redis.calls.set.length, 1);
  const storedKey = redis.calls.set[0].key;
  const expectedKey = buildDemandRadarCacheKey(phrase1, DEFAULT_MODEL_CONFIG, 'test-key');
  const plainShaKey = buildDemandRadarCacheKey(phrase1, DEFAULT_MODEL_CONFIG, '');
  const otherSecretKey = buildDemandRadarCacheKey(phrase1, DEFAULT_MODEL_CONFIG, 'other-key');
  const expectedHmac = createHmac('sha256', 'test-key')
    .update(`demand-radar-key:v1:${phrase1.trim().toLowerCase()}`)
    .digest('hex');

  assert.equal(storedKey, expectedKey);
  assert.ok(storedKey.endsWith(`:${expectedHmac}`));
  assert.notEqual(storedKey, plainShaKey, 'Keyed HMAC must differ from unkeyed SHA-256');
  assert.notEqual(storedKey, otherSecretKey, 'Keyed HMAC must vary by secret');
  assert.equal(storedKey.includes('dishes'), false, 'Redis key must never contain raw caregiver text');
  assert.deepEqual(redis.calls.set[0].options, { ex: 86400 });

  const storedValue = redis.calls.set[0].value;
  assert.equal(typeof storedValue, 'string');
  assert.ok(storedValue.startsWith('enc:v1:'), 'Redis value must use encrypted envelope');
  assert.equal(storedValue.includes('dishes'), false, 'Redis value must never contain caregiver phrase');
  assert.equal(
    storedValue.includes('Indirect expectation'),
    false,
    'Redis value must never contain plaintext AI coaching note'
  );

  // Second request with leading/trailing spaces and uppercase letters hits Redis and decrypts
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

  // Tampered Redis entry must fail open cleanly, call Gemini, and overwrite with valid ciphertext
  const parts = storedValue.slice('enc:v1:'.length).split(':');
  const tamperedTag = Buffer.from(parts[1], 'base64');
  tamperedTag[0] ^= 0xff;
  redis.store.set(storedKey, `enc:v1:${parts[0]}:${tamperedTag.toString('base64')}:${parts[2]}`);

  const resTampered = createMockRes();
  await handler({ body: { text: phrase1 }, ip: '127.0.0.1' }, resTampered);
  assert.equal(resTampered.statusCode, 200);
  assert.equal(geminiCalls, 2, 'Expected tampered cache value to fail open and invoke Gemini');
  assert.equal(resTampered.body.signals.length, 1);
  assert.ok(redis.store.get(storedKey).startsWith('enc:v1:'));

  // Rotated API key misses old cache key / cannot decrypt old entries and populates its own entry
  const rotatedHandler = makeHandler('rotated-test-key');
  const resRotated = createMockRes();
  await rotatedHandler({ body: { text: phrase1 }, ip: '127.0.0.1' }, resRotated);
  assert.equal(resRotated.statusCode, 200);
  assert.equal(geminiCalls, 3, 'Expected rotated secret to miss previous cache and call Gemini');
  assert.equal(resRotated.body.signals.length, 1);
  assert.equal(redis.store.size, 2);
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
    isDevChallengeBypassEnabled: true,
    createGeminiClient: makeClient,
  });

  const handlerB = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: { id: 'gemini-3.6-flash-minimal', model: 'gemini-3.6-flash' },
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: makeClient,
  });

  const phrase = 'Your coat on the hook would be helpful';
  await handlerA({ body: { text: phrase }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 1);

  await handlerB({ body: { text: phrase }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 2, 'Expected different model config ID to miss cache and invoke Gemini');
  assert.equal(redis.store.size, 2);
});

test('Demand Radar handler - Caches valid empty signal arrays from Gemini as encrypted entries', async () => {
  const redis = createFakeRedis();
  let geminiCalls = 0;

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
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
  assert.equal(typeof redis.calls.set[0].value, 'string');
  assert.ok(redis.calls.set[0].value.startsWith('enc:v1:'));

  const res2 = createMockRes();
  await handler({ body: { text: phrase }, ip: '127.0.0.1' }, res2);
  assert.deepEqual(res2.body, { signals: [] });
  assert.equal(geminiCalls, 1, 'Expected cached empty result to avoid calling Gemini again');
});

test('Demand Radar handler - Fails open to Gemini when Redis get or set throws', async () => {
  let geminiCalls = 0;
  const loggedErrors = [];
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
    isDevChallengeBypassEnabled: true,
    logCacheError: (op, err) => loggedErrors.push({ op, err }),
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
  assert.deepEqual(
    loggedErrors.map((entry) => entry.op),
    ['get', 'set']
  );
});

test('Demand Radar handler - Bounds Redis get/set latency with cacheTimeoutMs and emits sanitized cache error logs', async () => {
  let geminiCalls = 0;
  const logged = [];
  const hangingRedis = {
    get() {
      return new Promise(() => {});
    },
    set() {
      return new Promise(() => {});
    },
  };

  // Spy on default console.warn logger to ensure no caregiver text or secrets leak
  const originalWarn = console.warn;
  console.warn = (line) => logged.push(line);

  try {
    const handler = createGeminiDemandRadarHandler({
      geminiApiKey: 'super-secret-gemini-key',
      geminiModelConfig: DEFAULT_MODEL_CONFIG,
      redis: hangingRedis,
      isDevChallengeBypassEnabled: true,
      cacheTimeoutMs: 20,
      createGeminiClient: () => ({
        models: {
          generateContent: async () => {
            geminiCalls += 1;
            return {
              text: JSON.stringify([
                {
                  phrase: 'before dinner',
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

    const phrase = 'Shoes in the closet before dinner';
    const res = createMockRes();
    const startedAt = Date.now();
    await handler({ body: { text: phrase }, ip: '127.0.0.1' }, res);
    const elapsedMs = Date.now() - startedAt;

    assert.equal(res.statusCode, 200);
    assert.equal(geminiCalls, 1);
    assert.equal(res.body.signals.length, 1);
    assert.equal(res.body.signals[0].phrase, 'before dinner');
    assert.ok(elapsedMs < 500, `Expected bounded Redis timeout, took ${elapsedMs}ms`);

    assert.equal(logged.length, 2);
    const parsedGet = JSON.parse(logged[0]);
    const parsedSet = JSON.parse(logged[1]);
    assert.equal(parsedGet.event, 'demand_radar_cache_error');
    assert.equal(parsedGet.op, 'get');
    assert.equal(parsedGet.reason, 'timeout');
    assert.equal(parsedSet.event, 'demand_radar_cache_error');
    assert.equal(parsedSet.op, 'set');
    assert.equal(parsedSet.reason, 'timeout');

    const serializedLogs = logged.join('\n');
    assert.equal(serializedLogs.includes('super-secret-gemini-key'), false);
    assert.equal(serializedLogs.includes('closet'), false);
  } finally {
    console.warn = originalWarn;
  }
});

test('Demand Radar handler - Never caches timeouts, errors, invalid JSON, blocked/hallucinated outputs, missing API key, or 429', async () => {
  const redis = createFakeRedis();

  // 1. Timeout
  const timeoutHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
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
    isDevChallengeBypassEnabled: true,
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
    isDevChallengeBypassEnabled: true,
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

  // 4. Safety-blocked candidate response
  const blockedCandidateHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => ({
          text: '[]',
          candidates: [{ finishReason: 'SAFETY' }],
        }),
      },
    }),
  });
  const blockedCandidateRes = createMockRes();
  await blockedCandidateHandler(
    { body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' },
    blockedCandidateRes
  );
  assert.equal(blockedCandidateRes.statusCode, 200);
  assert.deepEqual(blockedCandidateRes.body, { signals: [] });
  assert.equal(blockedCandidateRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 5. Safety-blocked promptFeedback response
  const blockedPromptHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => ({
          text: '[]',
          promptFeedback: { blockReason: 'SAFETY' },
        }),
      },
    }),
  });
  const blockedPromptRes = createMockRes();
  await blockedPromptHandler(
    { body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' },
    blockedPromptRes
  );
  assert.equal(blockedPromptRes.statusCode, 200);
  assert.deepEqual(blockedPromptRes.body, { signals: [] });
  assert.equal(blockedPromptRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 6. Hallucinated / non-verbatim items (parsed non-empty, validatedItems empty)
  const hallucinatedHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => ({
          text: JSON.stringify([
            {
              phrase: 'paraphrased phrase not in input',
              category: 'imperative',
              severity: 'mild',
              note: 'Hallucinated substring.',
            },
          ]),
        }),
      },
    }),
  });
  const hallucinatedRes = createMockRes();
  await hallucinatedHandler(
    { body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' },
    hallucinatedRes
  );
  assert.equal(hallucinatedRes.statusCode, 200);
  assert.deepEqual(hallucinatedRes.body, { signals: [] });
  assert.equal(hallucinatedRes.headers.get('x-demand-radar-cache'), 'bypass');
  assert.equal(redis.calls.set.length, 0);

  // 7. Missing / placeholder Gemini API key marks bypass
  for (const apiKey of ['', 'PLACEHOLDER_API_KEY']) {
    const noKeyHandler = createGeminiDemandRadarHandler({
      geminiApiKey: apiKey,
      geminiModelConfig: DEFAULT_MODEL_CONFIG,
      redis,
      isDevChallengeBypassEnabled: true,
    });
    const noKeyRes = createMockRes();
    await noKeyHandler({ body: { text: 'Shoes by the front door' }, ip: '127.0.0.1' }, noKeyRes);
    assert.equal(noKeyRes.statusCode, 200);
    assert.deepEqual(noKeyRes.body, { signals: [] });
    assert.equal(noKeyRes.headers.get('x-demand-radar-cache'), 'bypass');
  }

  // 8. Rate-limited (429) must run before Redis get/set and Gemini
  const redisGetsBeforeRateLimit = redis.calls.get.length;
  let rateLimitedGeminiCalls = 0;
  const rateLimitedHandler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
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

test('Demand Radar handler - Bounded in-memory fallback supports true LRU eviction and TTL expiration', async () => {
  let geminiCalls = 0;
  let currentTime = 1_000_000;
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis: null,
    isDevChallengeBypassEnabled: true,
    cacheTtlSeconds: 60,
    maxMemoryCacheEntries: 2,
    now: () => currentTime,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: '[]' };
        },
      },
    }),
  });

  // Insert A, read A (normalized), insert B
  await handler({ body: { text: 'First indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  await handler({ body: { text: '  FIRST INDIRECT PHRASE ' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 1, 'Expected in-memory cache hit for normalized duplicate');

  await handler({ body: { text: 'Second indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 2);

  // Access A again to refresh A's LRU recency so B becomes least recently used
  await handler({ body: { text: 'First indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 2, 'Expected A to still be cached');

  // Inserting C evicts B (least recently used), keeping A warm
  await handler({ body: { text: 'Third indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 3);

  await handler({ body: { text: 'First indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 3, 'Expected A to remain cached after LRU refresh');

  await handler({ body: { text: 'Second indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 4, 'Expected evicted LRU entry B to call Gemini again');

  // Verify TTL expiration: still cached at t + 59s, expired at t + 60s
  currentTime += 59_000;
  await handler({ body: { text: 'Second indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 4, 'Expected entry to remain valid before TTL');

  currentTime += 1_000;
  await handler({ body: { text: 'Second indirect phrase' }, ip: '127.0.0.1' }, createMockRes());
  assert.equal(geminiCalls, 5, 'Expected expired entry to re-invoke Gemini');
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

test('useDemandRadar session analyzer - Caches signals, deduplicates, isolates interleaved loading, caps cache, and guards prototypes', async () => {
  const { createDemandRadarSessionAnalyzer, mergeWithAiSignals } = await loadUseDemandRadarModule();

  // Verify test phrases pass the deterministic syntactic engine with 0 flags
  const indirectPhrase = 'It would be nice if the dishes were done before dinner';
  const cleanPhrase = 'The hallway feels pretty quiet this evening';
  const retryPhrase = 'Socks by the front door before school';
  const secondPhrase = 'Backpacks belong near the hallway bench';
  for (const phrase of [indirectPhrase, cleanPhrase, retryPhrase, secondPhrase]) {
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

  // 4. Interleaved two-phrase loading via onInFlightChange
  const resolvers = new Map();
  let latestInFlight = new Set();
  const interleavedAnalyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async (_url, init) => {
      const { text } = JSON.parse(init.body);
      await new Promise((resolve) => {
        resolvers.set(text, resolve);
      });
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({ signals: [] }),
      };
    },
    onInFlightChange: (set) => {
      latestInFlight = set;
    },
  });

  // Pre-warm cleanPhrase so it is cached
  const warmPromise = interleavedAnalyzer.analyzeSubmittedText(cleanPhrase);
  resolvers.get(cleanPhrase)();
  await warmPromise;
  assert.equal(latestInFlight.has(cleanPhrase), false);

  // Start slow Phrase A (indirectPhrase), then submit cached cleanPhrase and fast Phrase B (secondPhrase)
  const slowA = interleavedAnalyzer.analyzeSubmittedText(indirectPhrase);
  assert.equal(latestInFlight.has(indirectPhrase), true);
  assert.equal(latestInFlight.has(cleanPhrase), false);

  await interleavedAnalyzer.analyzeSubmittedText(cleanPhrase);
  assert.equal(latestInFlight.has(indirectPhrase), true);
  assert.equal(latestInFlight.has(cleanPhrase), false, 'Cached phrase must not show loading while Phrase A is pending');

  const fastB = interleavedAnalyzer.analyzeSubmittedText(secondPhrase);
  assert.equal(latestInFlight.has(indirectPhrase), true);
  assert.equal(latestInFlight.has(secondPhrase), true);

  resolvers.get(secondPhrase)();
  await fastB;
  assert.equal(latestInFlight.has(secondPhrase), false, 'Finished Phrase B must stop loading even while Phrase A is still pending');
  assert.equal(latestInFlight.has(indirectPhrase), true);

  resolvers.get(indirectPhrase)();
  await slowA;
  assert.equal(latestInFlight.size, 0);

  // 5. Bounded maxSessionCacheEntries eviction
  let capFetchCount = 0;
  const cappedAnalyzer = createDemandRadarSessionAnalyzer({
    maxSessionCacheEntries: 2,
    fetchFn: async () => {
      capFetchCount += 1;
      return { ok: true, headers: new Headers(), json: async () => ({ signals: [] }) };
    },
  });

  await cappedAnalyzer.analyzeSubmittedText(indirectPhrase);
  await cappedAnalyzer.analyzeSubmittedText(cleanPhrase);
  await cappedAnalyzer.analyzeSubmittedText(secondPhrase);
  assert.equal(capFetchCount, 3);
  assert.equal(cappedAnalyzer.sessionCache.size, 2);
  assert.equal(cappedAnalyzer.sessionCache.has(indirectPhrase), false, 'Oldest session cache entry should be evicted');

  await cappedAnalyzer.analyzeSubmittedText(indirectPhrase);
  assert.equal(capFetchCount, 4, 'Evicted phrase should fetch again');

  // 6. Prototype-safe mergeWithAiSignals lookup
  const protoBaseline = scanDemand('constructor');
  const mergedProto = mergeWithAiSignals(protoBaseline, 'constructor', {}, new Set());
  assert.equal(mergedProto.signals.length, 0);
  assert.deepEqual(mergedProto, protoBaseline);
});

test('useDemandRadar - analyzeSubmittedText return values, bounded wait fallback, and merged category refresh', async () => {
  const {
    createDemandRadarSessionAnalyzer,
    isEligibleForAiDemandRadar,
    waitForAiDemandSignals,
    computeMergedDemandSignalCategories,
  } = await loadUseDemandRadarModule();

  const indirectPhrase = 'It would be nice if the dishes were done before dinner';
  const deterministicPhrase = 'Put your shoes on now';
  const declarativePhrase = 'Toothbrushes are waiting on the sink.';
  const nonEnglishPhrase = 'Por favor pon tus zapatos ahora';

  // Eligibility helper skips deterministic, pure declarative, non-English, and empty inputs
  assert.equal(isEligibleForAiDemandRadar(scanDemand(indirectPhrase)), true);
  assert.equal(isEligibleForAiDemandRadar(scanDemand(deterministicPhrase)), false);
  assert.equal(isEligibleForAiDemandRadar(scanDemand(declarativePhrase)), false);
  assert.equal(isEligibleForAiDemandRadar(scanDemand(nonEnglishPhrase)), false);
  assert.equal(isEligibleForAiDemandRadar(scanDemand('   ')), false);

  const aiSignal = {
    id: 'ai:imperative:the dishes were done:20',
    start: 20,
    end: 40,
    phrase: 'the dishes were done',
    category: 'imperative',
    severity: 'mild',
    note: 'Indirect expectation.',
  };

  let fetchCalls = 0;
  let releaseSlowFetch;
  const analyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => {
      fetchCalls += 1;
      await new Promise((resolve) => {
        releaseSlowFetch = resolve;
      });
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({ signals: [aiSignal] }),
      };
    },
  });

  // Ineligible inputs immediately return [] with zero fetches
  assert.deepEqual(await analyzer.analyzeSubmittedText(deterministicPhrase), []);
  assert.deepEqual(await analyzer.analyzeSubmittedText(declarativePhrase), []);
  assert.deepEqual(await analyzer.analyzeSubmittedText(nonEnglishPhrase), []);
  assert.deepEqual(await analyzer.analyzeSubmittedText(''), []);
  assert.equal(fetchCalls, 0);

  // Slow AI fetch hits bounded timeout fallback without blocking, while underlying request still completes
  const inFlightPromise = analyzer.analyzeSubmittedText(indirectPhrase);
  const concurrentPromise = analyzer.analyzeSubmittedText(`  ${indirectPhrase}  `);
  const timedOutSignals = await waitForAiDemandSignals(inFlightPromise, 15);
  assert.deepEqual(timedOutSignals, []);

  // Once the underlying fetch resolves, both callers receive the AI signals and cache hits return them immediately
  releaseSlowFetch();
  const [resolvedFirst, resolvedSecond] = await Promise.all([inFlightPromise, concurrentPromise]);
  assert.deepEqual(resolvedFirst, [aiSignal]);
  assert.deepEqual(resolvedSecond, [aiSignal]);
  assert.equal(fetchCalls, 1);

  const cachedReturn = await analyzer.analyzeSubmittedText(indirectPhrase);
  assert.deepEqual(cachedReturn, [aiSignal]);
  assert.equal(fetchCalls, 1);

  // Fast resolve within timeout returns signals immediately; rejected promises fall back to []
  const fastSignals = await waitForAiDemandSignals(Promise.resolve([aiSignal]), 500);
  assert.deepEqual(fastSignals, [aiSignal]);
  const rejectedSignals = await waitForAiDemandSignals(Promise.reject(new Error('boom')), 500);
  assert.deepEqual(rejectedSignals, []);

  // Bypass/error responses return []
  const bypassAnalyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => ({
      ok: true,
      headers: new Headers({ 'x-demand-radar-cache': 'bypass' }),
      json: async () => ({ signals: [aiSignal] }),
    }),
  });
  assert.deepEqual(await bypassAnalyzer.analyzeSubmittedText(indirectPhrase), []);

  // computeMergedDemandSignalCategories reflects late AI signals and respects ignoredKeys and active prompt
  const aiSignalsByText = { [indirectPhrase]: [aiSignal] };
  assert.deepEqual(
    computeMergedDemandSignalCategories(indirectPhrase, aiSignalsByText, new Set()),
    ['imperative']
  );
  assert.deepEqual(
    computeMergedDemandSignalCategories(
      indirectPhrase,
      aiSignalsByText,
      new Set(['imperative:the dishes were done'])
    ),
    []
  );
  assert.deepEqual(
    computeMergedDemandSignalCategories('A different prompt with no cached signals', aiSignalsByText, new Set()),
    []
  );
});

test('buildVariationPrompt injects demand-softening instruction when demandSignals are provided', async () => {
  const { buildVariationPrompt } = await import('../services/translationPrompt.js');

  const promptWithSignals = buildVariationPrompt({
    text: 'Please put the blocks away right now.',
    sourceTranslation: 'The blocks can head to the shelf.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
    demandSignals: ['imperative', 'urgency'],
  });
  assert.match(
    promptWithSignals,
    /Detected demand patterns: imperative, urgency\. Specifically soften and dismantle these demand triggers/
  );

  const promptWithoutSignals = buildVariationPrompt({
    text: 'Please put the blocks away right now.',
    sourceTranslation: 'The blocks can head to the shelf.',
    variationKind: 'warmer',
    tone: 'Default',
    useFewerWords: false,
    demandSignals: [],
  });
  assert.doesNotMatch(promptWithoutSignals, /Detected demand patterns:/);
});

test('useDemandRadar session analyzer - fetches and attaches X-Challenge-Id, handles bypass null, and fails cleanly', async () => {
  const { createDemandRadarSessionAnalyzer } = await loadUseDemandRadarModule();
  const phrase = 'It would be nice if the dishes were done before dinner';
  assert.equal(scanDemand(phrase).signals.length, 0);

  // 1. Async token attached as X-Challenge-Id
  let capturedHeaders = null;
  let challengeCalls = 0;
  const asyncAnalyzer = createDemandRadarSessionAnalyzer({
    fetchChallengeTokenFn: async () => {
      challengeCalls += 1;
      return 'async-token-123';
    },
    fetchFn: async (_url, init) => {
      capturedHeaders = init.headers;
      return { ok: true, headers: new Headers(), json: async () => ({ signals: [] }) };
    },
  });
  await asyncAnalyzer.analyzeSubmittedText(phrase);
  assert.equal(challengeCalls, 1);
  assert.equal(capturedHeaders?.['X-Challenge-Id'], 'async-token-123');
  assert.equal(asyncAnalyzer.sessionCache.has(phrase), true);

  // 2. Sync token attached as X-Challenge-Id
  capturedHeaders = null;
  const syncAnalyzer = createDemandRadarSessionAnalyzer({
    fetchChallengeTokenFn: () => 'sync-token-456',
    fetchFn: async (_url, init) => {
      capturedHeaders = init.headers;
      return { ok: true, headers: new Headers(), json: async () => ({ signals: [] }) };
    },
  });
  await syncAnalyzer.analyzeSubmittedText(phrase);
  assert.equal(capturedHeaders?.['X-Challenge-Id'], 'sync-token-456');

  // 3. null token (DEV_BYPASS_CHALLENGE=true) sends empty X-Challenge-Id
  capturedHeaders = null;
  const bypassAnalyzer = createDemandRadarSessionAnalyzer({
    fetchChallengeTokenFn: async () => null,
    fetchFn: async (_url, init) => {
      capturedHeaders = init.headers;
      return { ok: true, headers: new Headers(), json: async () => ({ signals: [] }) };
    },
  });
  await bypassAnalyzer.analyzeSubmittedText(phrase);
  assert.equal(capturedHeaders?.['X-Challenge-Id'], '');

  // 4. Rejected challenge fetch skips /api/demand-radar, does not cache, and clears loading/in-flight state
  let demandRadarFetchCalls = 0;
  const loadingStates = [];
  let inFlightAtEnd = null;
  const failingAnalyzer = createDemandRadarSessionAnalyzer({
    fetchChallengeTokenFn: async () => {
      throw new Error('Challenge rate limit reached');
    },
    fetchFn: async () => {
      demandRadarFetchCalls += 1;
      return { ok: true, headers: new Headers(), json: async () => ({ signals: [] }) };
    },
    onLoadingChange: (isLoading) => {
      loadingStates.push(isLoading);
    },
    onInFlightChange: (texts) => {
      inFlightAtEnd = new Set(texts);
    },
  });
  await failingAnalyzer.analyzeSubmittedText(phrase);
  assert.equal(demandRadarFetchCalls, 0);
  assert.equal(failingAnalyzer.sessionCache.has(phrase), false);
  assert.equal(failingAnalyzer.inFlightRequests.size, 0);
  assert.deepEqual(loadingStates, [true, false]);
  assert.equal(inFlightAtEnd?.size, 0);
});

test('Demand Radar handler - Returns empty signals without calling Gemini for Latin-script and non-Latin non-English payloads', async () => {
  let geminiCalls = 0;
  const redis = createFakeRedis();
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: '[]' };
        },
      },
    }),
  });

  const nonEnglishPayloads = [
    'Doe je schoenen aan',
    'Ruim je speelgoed op in je kamer',
    'Zieh deine Schuhe an',
    'Mets tes chaussures',
    'Ponte los zapatos',
    'Tag dine sko på',
    'תנעל את הנעליים עכשיו',
    '快去刷牙睡觉',
  ];

  for (const text of nonEnglishPayloads) {
    const res = createMockRes();
    await handler({ body: { text }, ip: '127.0.0.1' }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { signals: [] });
  }

  assert.equal(geminiCalls, 0, 'Expected zero Gemini calls for non-English payloads');
  assert.equal(redis.calls.get.length, 0, 'Expected zero Redis reads for non-English payloads');
  assert.equal(redis.calls.set.length, 0, 'Expected zero Redis writes for non-English payloads');
});

test('useDemandRadar session analyzer - Skips /api/demand-radar fetch for Latin-script and non-Latin non-English inputs', async () => {
  const { createDemandRadarSessionAnalyzer } = await loadUseDemandRadarModule();
  let fetchCount = 0;

  const analyzer = createDemandRadarSessionAnalyzer({
    fetchFn: async () => {
      fetchCount += 1;
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({ signals: [] }),
      };
    },
  });

  const nonEnglishInputs = [
    'Doe je schoenen aan',
    'Stop met rennen in huis',
    'Räum dein Zimmer auf',
    'Range ta chambre',
    'Recoge tus juguetes',
    'Ryd op på dit værelse',
    'תנעל את הנעליים עכשיו',
    '把玩具收起来',
  ];

  for (const input of nonEnglishInputs) {
    const scan = scanDemand(input);
    assert.equal(scan.isNonEnglish, true, `Expected scanDemand("${input}") to flag isNonEnglish: true`);
    assert.equal(scan.signals.length, 0);
    await analyzer.analyzeSubmittedText(input);
  }

  assert.equal(fetchCount, 0, 'Expected zero /api/demand-radar requests for non-English inputs');
});

test('Demand Radar - standalone autonomy tail resists ReDoS and preserves edge-case matching', () => {
  const triggerInputs = [
    `if you want${' '.repeat(988)}a`,
    `if you'd like${' '.repeat(986)}a`,
    `if you want${' '.repeat(494)})${' '.repeat(493)}a`,
  ];

  for (const input of triggerInputs) {
    const startGuard = performance.now();
    assert.equal(hasAllPositiveDeclarativeClauses(input), false);
    const guardElapsedMs = performance.now() - startGuard;
    assert.ok(
      guardElapsedMs < 50,
      `Expected hasAllPositiveDeclarativeClauses to complete in < 50 ms, took ${guardElapsedMs.toFixed(2)} ms`
    );

    const startPositive = performance.now();
    assert.equal(POSITIVE_DECLARATIVE_REGEX.test(input), false);
    const positiveElapsedMs = performance.now() - startPositive;
    assert.ok(
      positiveElapsedMs < 50,
      `Expected POSITIVE_DECLARATIVE_REGEX.test to complete in < 50 ms, took ${positiveElapsedMs.toFixed(2)} ms`
    );

    const startAutonomy = performance.now();
    assert.equal(AUTONOMY_CLAUSE_REGEX.test(input), false);
    const autonomyElapsedMs = performance.now() - startAutonomy;
    assert.ok(
      autonomyElapsedMs < 50,
      `Expected AUTONOMY_CLAUSE_REGEX.test to complete in < 50 ms, took ${autonomyElapsedMs.toFixed(2)} ms`
    );
  }

  const standaloneMatches = [
    'if you want.',
    "if you'd like)",
    "if you would like \u2014 that's fine",
    'if you want -- we can wait',
    'if you want',
  ];

  for (const phrase of standaloneMatches) {
    assert.equal(
      POSITIVE_DECLARATIVE_REGEX.test(phrase),
      true,
      `Expected POSITIVE_DECLARATIVE_REGEX to match "${phrase}"`
    );
    assert.equal(
      AUTONOMY_CLAUSE_REGEX.test(phrase),
      true,
      `Expected AUTONOMY_CLAUSE_REGEX to match "${phrase}"`
    );
  }

  assert.equal(POSITIVE_DECLARATIVE_REGEX.test('if you want to go now'), false);
  assert.equal(AUTONOMY_CLAUSE_REGEX.test('if you want to go now'), false);
});

test('DemandRadarPanel omits aria-describedby when closed and clamps tooltips inside 320px viewports', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const [{ default: React }, { renderToStaticMarkup }, panelMod] = await Promise.all([
      import('react'),
      import('react-dom/server'),
      vite.ssrLoadModule('/components/DemandRadarPanel.tsx'),
    ]);

    const { DemandRadarPanel, computeClampedTooltipPosition } = panelMod;
    const inputText = 'Put your shoes on now';
    const result = scanDemand(inputText);
    const html = renderToStaticMarkup(
      React.createElement(DemandRadarPanel, {
        result,
        inputText,
        onIgnoreSignal: () => {},
      })
    );

    const signalButtons = [...html.matchAll(/<button\b[^>]*aria-expanded="false"[^>]*>/g)].map(
      (match) => match[0]
    );
    assert.ok(signalButtons.length >= 2, 'Expected signal highlight buttons to render');

    for (const buttonTag of signalButtons) {
      assert.doesNotMatch(
        buttonTag,
        /\baria-describedby=/,
        'Closed Demand Radar signal buttons must not set dangling aria-describedby IDs'
      );
    }

    // Verify 320px mobile viewport clamping near left edge, center, and right edge
    const viewportWidth = 320;
    const tooltipWidth = 256;
    const padding = 12;

    const leftEdge = computeClampedTooltipPosition({
      triggerLeft: 16,
      triggerWidth: 48,
      tooltipWidth,
      viewportWidth,
      viewportPadding: padding,
    });
    const leftEdgeTooltipLeft = 16 + leftEdge.offsetLeft;
    assert.ok(leftEdgeTooltipLeft >= padding, `Left-edge tooltip clipped left: ${leftEdgeTooltipLeft}`);
    assert.ok(
      leftEdgeTooltipLeft + tooltipWidth <= viewportWidth - padding,
      `Left-edge tooltip clipped right: ${leftEdgeTooltipLeft + tooltipWidth}`
    );
    assert.ok(leftEdge.arrowLeft >= 16 && leftEdge.arrowLeft <= tooltipWidth - 16);

    const rightEdge = computeClampedTooltipPosition({
      triggerLeft: 262,
      triggerWidth: 42,
      tooltipWidth,
      viewportWidth,
      viewportPadding: padding,
    });
    const rightEdgeTooltipLeft = 262 + rightEdge.offsetLeft;
    assert.ok(rightEdgeTooltipLeft >= padding, `Right-edge tooltip clipped left: ${rightEdgeTooltipLeft}`);
    assert.ok(
      rightEdgeTooltipLeft + tooltipWidth <= viewportWidth - padding,
      `Right-edge tooltip clipped right: ${rightEdgeTooltipLeft + tooltipWidth}`
    );
    assert.ok(rightEdge.arrowLeft >= 16 && rightEdge.arrowLeft <= tooltipWidth - 16);

    const centered = computeClampedTooltipPosition({
      triggerLeft: 140,
      triggerWidth: 40,
      tooltipWidth,
      viewportWidth,
      viewportPadding: padding,
    });
    const centeredTooltipLeft = 140 + centered.offsetLeft;
    assert.equal(centeredTooltipLeft, 32);
    assert.equal(centered.arrowLeft, 128);
  } finally {
    await vite.close();
  }

  const panelSource = await fs.readFile(path.join(ROOT_DIR, 'components/DemandRadarPanel.tsx'), 'utf8');
  assert.match(panelSource, /aria-describedby=\{isTooltipOpen \? tooltipId : undefined\}/);
  assert.doesNotMatch(panelSource, /isNearSentenceStart/);
});

test('Demand Radar - hasAllPositiveDeclarativeClauses splits predicate-bearing clauses on and, so, because, or, while, when, and if', () => {
  const mixedConjunctionPrompts = [
    'Dinner is ready and your plate is getting cold.',
    'I notice you are still playing so put your shoes on.',
    'Toothbrushes are waiting on the sink because we are leaving soon.',
    'Dinner is ready or your food will get cold.',
    'I notice you are still playing while your food is getting cold.',
    'Dinner is ready when you finish your homework.',
    'Dinner is ready if you finish your homework.',
    "I notice you're still playing, so put your shoes on or no screen time until you finish",
  ];

  for (const prompt of mixedConjunctionPrompts) {
    assert.equal(
      hasAllPositiveDeclarativeClauses(prompt),
      false,
      `Expected hasAllPositiveDeclarativeClauses=false for mixed prompt "${prompt}"`
    );
  }

  const pureDeclarativePrompts = [
    "Dinner's ready and toothbrushes are waiting on the sink.",
    'Toothbrushes are waiting on the sink.',
    "Could you please put your shoes on when you're ready?",
    'Could you please put your shoes on if you want?',
    'The blue cup is on the counter if you want.',
    'I wonder if the blue shoes or the red shoes feel better today.',
    'I am wondering if we need to bring jackets.',
    'Socks, shoes and coats are waiting by the door.',
    'A brush and a comb are waiting on the sink.',
  ];

  for (const prompt of pureDeclarativePrompts) {
    assert.equal(
      hasAllPositiveDeclarativeClauses(prompt),
      true,
      `Expected hasAllPositiveDeclarativeClauses=true for declarative prompt "${prompt}"`
    );
  }
});

test('Demand Radar - scanDemand detects unpunctuated question-demands, multi-word contingencies, countdown deadlines, and post-polite imperatives', () => {
  // 1. Unpunctuated question-demands
  const unpunctuatedQuestions = [
    'Can you put your shoes on',
    'Are you ready to turn off the TV',
    'Will you brush your teeth now',
    'Did you clean up your room',
  ];
  for (const statement of unpunctuatedQuestions) {
    const res = scanDemand(statement);
    assert.ok(
      res.signals.some((s) => s.category === 'rhetorical'),
      `Expected rhetorical signal for unpunctuated question "${statement}"`
    );
  }

  // 2. Multi-word contingencies and unpunctuated first/then sequences
  const contingencies = [
    'No screen time until you finish your homework',
    'Put your shoes on or no video games until you clean up',
    'First put your shoes on then we can go',
    'First brush your teeth and then you can read',
    'As soon as you finish your math you can play',
  ];
  for (const statement of contingencies) {
    const res = scanDemand(statement);
    assert.ok(
      res.signals.some((s) => s.category === 'threat'),
      `Expected threat signal for contingency "${statement}"`
    );
  }

  // 3. Countdown deadlines
  const deadlines = [
    'We are leaving in 5 minutes',
    'You have two minutes left',
    'Only 30 seconds until we leave',
    'There are five minutes left for cleanup',
  ];
  for (const statement of deadlines) {
    const res = scanDemand(statement);
    assert.ok(
      res.signals.some((s) => s.category === 'urgency'),
      `Expected urgency signal for countdown deadline "${statement}"`
    );
  }

  // 4. Imperative, obligation, and stop clauses following polite openers
  const postPoliteScenario =
    "I notice you\u2019re still playing, so put your shoes on or no screen time until you finish";
  const postPoliteRes = scanDemand(postPoliteScenario);
  assert.ok(
    postPoliteRes.signals.some((s) => s.category === 'imperative' && /put your shoes on/i.test(s.phrase)),
    `Expected imperative signal after polite opener, got ${JSON.stringify(postPoliteRes.signals)}`
  );
  assert.ok(
    postPoliteRes.signals.some((s) => s.category === 'threat' && /no screen time until you finish/i.test(s.phrase)),
    `Expected threat signal for multi-word contingency, got ${JSON.stringify(postPoliteRes.signals)}`
  );

  const politeThenStop = "Could you please put your shoes on when you're ready, and stop yelling?";
  const politeThenStopRes = scanDemand(politeThenStop);
  assert.ok(
    politeThenStopRes.signals.some((s) => s.category === 'negative' && s.phrase.toLowerCase() === 'stop'),
    'Expected stop after polite clause to flag negative'
  );
  assert.ok(
    politeThenStopRes.signals.some((s) => s.category === 'imperative' && s.phrase.toLowerCase() === 'stop'),
    'Expected stop after polite clause to flag imperative'
  );

  const noticeThenObligation = "I notice you're tired, so you need to brush your teeth";
  const noticeThenObligationRes = scanDemand(noticeThenObligation);
  assert.ok(
    noticeThenObligationRes.signals.some((s) => s.category === 'imperative' && /you need to brush/i.test(s.phrase)),
    'Expected obligation clause after polite notice opener to register'
  );
});

test('Demand Radar handler - Curly apostrophes match Gemini ASCII apostrophes without cache bypass and preserve exact offsets', async () => {
  const curlyInput = 'I\u2019d really appreciate it if you\u2019d finish your plate before dessert';
  const geminiParsed = [
    {
      phrase: "you'd finish your plate",
      category: 'imperative',
      severity: 'mild',
      note: 'Indirect expectation framed politely can still feel like a demand.',
    },
  ];

  // Direct helper checks
  const validated = extractValidatedPhraseItems(geminiParsed, curlyInput);
  assert.equal(validated.length, 1);
  assert.equal(validated[0].phrase, 'you\u2019d finish your plate');

  const mapped = mapPhraseItemsToSignals(validated, curlyInput);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].phrase, 'you\u2019d finish your plate');
  assert.equal(curlyInput.slice(mapped[0].start, mapped[0].end), 'you\u2019d finish your plate');

  // Cache key equivalence between curly and straight apostrophes
  const straightInput = "I'd really appreciate it if you'd finish your plate before dessert";
  assert.equal(
    buildDemandRadarCacheKey(curlyInput, DEFAULT_MODEL_CONFIG, 'test-key'),
    buildDemandRadarCacheKey(straightInput, DEFAULT_MODEL_CONFIG, 'test-key')
  );

  // Full handler check: no X-Demand-Radar-Cache: bypass, and straight-quote follow-up hits cache
  const redis = createFakeRedis();
  let geminiCalls = 0;
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: JSON.stringify(geminiParsed) };
        },
      },
    }),
  });

  const resCurly = createMockRes();
  await handler({ body: { text: curlyInput }, ip: '127.0.0.1' }, resCurly);
  assert.equal(resCurly.statusCode, 200);
  assert.equal(resCurly.headers.get('x-demand-radar-cache'), undefined);
  assert.equal(resCurly.body.signals.length, 1);
  assert.equal(resCurly.body.signals[0].phrase, 'you\u2019d finish your plate');
  assert.equal(
    curlyInput.slice(resCurly.body.signals[0].start, resCurly.body.signals[0].end),
    resCurly.body.signals[0].phrase
  );

  // Straight-quote duplicate hits Redis cache and preserves straight quote slice
  const resStraight = createMockRes();
  await handler({ body: { text: straightInput }, ip: '127.0.0.1' }, resStraight);
  assert.equal(geminiCalls, 1);
  assert.equal(resStraight.body.signals.length, 1);
  assert.equal(resStraight.body.signals[0].phrase, "you'd finish your plate");
  assert.equal(
    straightInput.slice(resStraight.body.signals[0].start, resStraight.body.signals[0].end),
    resStraight.body.signals[0].phrase
  );
});

test('Demand Radar handler - Awaits bounded writeCache before sending res.json and fails open on slow Redis', async () => {
  let resolveRedisSet;
  let redisSetCompleted = false;
  let resJsonCalledAt = null;
  let redisResolvedAt = null;

  const slowWriteRedis = {
    async get() {
      return null;
    },
    set() {
      return new Promise((resolve) => {
        resolveRedisSet = () => {
          redisSetCompleted = true;
          redisResolvedAt = Date.now();
          resolve('OK');
        };
      });
    },
  };

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis: slowWriteRedis,
    isDevChallengeBypassEnabled: true,
    cacheTimeoutMs: 5_000,
    createGeminiClient: () => ({
      models: {
        generateContent: async () => ({
          text: JSON.stringify([
            {
              phrase: 'the dishes were done',
              category: 'imperative',
              severity: 'mild',
              note: 'Indirect expectation.',
            },
          ]),
        }),
      },
    }),
  });

  const res = createMockRes();
  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    resJsonCalledAt = Date.now();
    return originalJson(payload);
  };

  const requestPromise = handler(
    { body: { text: 'It would be nice if the dishes were done before dinner' }, ip: '127.0.0.1' },
    res
  );

  // Give the async handler a tick to reach await writeCache(...)
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(resJsonCalledAt, null, 'Expected handler to await writeCache before calling res.json');
  assert.equal(redisSetCompleted, false);

  resolveRedisSet();
  await requestPromise;

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.signals.length, 1);
  assert.equal(redisSetCompleted, true);
  assert.ok(resJsonCalledAt >= redisResolvedAt, 'Expected res.json to fire only after writeCache resolves');
});

test('useDemandRadar keeps AI Demand Radar submit-only without typing-time pre-warming', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'hooks/useDemandRadar.ts'), 'utf8');
  assert.doesNotMatch(source, /prewarmChallengeToken|isEligibleForAiPrewarm|PREWARM_AI_RADAR_/);
  assert.doesNotMatch(source, /useEffect\(\(\) => \{[\s\S]*?analyzeSubmittedText\(trimmed\)[\s\S]*?\}, \[debouncedText/);
});

test('Demand Radar - buildDemandIgnoreKey and normalizeDemandIgnoreKey normalize curly quotes, casing, and whitespace', () => {
  assert.equal(
    buildDemandIgnoreKey('negative', '  Don\u2019t touch the stove  '),
    "negative:don't touch the stove"
  );
  assert.equal(
    buildDemandIgnoreKey('urgency', 'We\u2018re going to be late'),
    "urgency:we're going to be late"
  );
  assert.equal(
    buildDemandIgnoreKey('imperative', 'Let\u02BCs put the toys away'),
    "imperative:let's put the toys away"
  );
  assert.equal(
    normalizeDemandIgnoreKey('  NEGATIVE :  Don\u2019t touch the stove  '),
    "negative:don't touch the stove"
  );
  assert.equal(normalizeDemandIgnoreKey('   '), '');
});

test('Demand Radar - Ignoring curly-apostrophe phrases suppresses them with both normalized and raw keys', () => {
  const curlyPhrases = [
    'Don\u2019t touch the stove',
    'It\u2019s bedtime',
    'We\u2019re going to be late',
    'Let\u2019s put the toys away',
    'You\u2019re supposed to be getting dressed',
    'Why can\u2019t you just listen?',
    'If you don\u2019t get out of the bath',
  ];

  for (const statement of curlyPhrases) {
    const initial = scanDemand(statement);
    assert.ok(initial.signals.length > 0, `Expected initial signal(s) for "${statement}"`);

    const normalizedIgnored = new Set(
      initial.signals.map((sig) => buildDemandIgnoreKey(sig.category, sig.phrase))
    );
    const afterNormalizedIgnore = scanDemand(statement, normalizedIgnored);
    assert.equal(
      afterNormalizedIgnore.signals.length,
      0,
      `Expected normalized ignore keys to suppress all signals for "${statement}", got ${JSON.stringify(afterNormalizedIgnore.signals)}`
    );

    // Raw unnormalized curly-quote keys passed directly to scanDemand must also suppress cleanly
    const rawCurlyIgnored = new Set(
      initial.signals.map((sig) => `${sig.category}:${sig.phrase.toLowerCase().trim()}`)
    );
    const afterRawIgnore = scanDemand(statement, rawCurlyIgnored);
    assert.equal(
      afterRawIgnore.signals.length,
      0,
      `Expected raw curly-quote ignore keys to suppress all signals for "${statement}", got ${JSON.stringify(afterRawIgnore.signals)}`
    );
  }
});

test('Demand Radar - Ignoring multi-word spans suppresses overlapping sub-phrases and cross-category re-matches', () => {
  // 1. "right now" -> ignoring urgency:right now must not re-flag urgency:now
  const rightNowInput = 'Put your shoes on right now';
  const rightNowInitial = scanDemand(rightNowInput);
  const rightNowUrgency = rightNowInitial.signals.find((s) => s.category === 'urgency');
  assert.ok(rightNowUrgency, 'Expected urgency signal for "right now"');
  assert.equal(rightNowUrgency.phrase.toLowerCase(), 'right now');

  const afterRightNowIgnore = scanDemand(
    rightNowInput,
    new Set([buildDemandIgnoreKey(rightNowUrgency.category, rightNowUrgency.phrase)])
  );
  assert.equal(
    afterRightNowIgnore.signals.some((s) => s.category === 'urgency'),
    false,
    `Expected no overlapping urgency signal after ignoring "right now", got ${JSON.stringify(afterRightNowIgnore.signals)}`
  );
  assert.equal(afterRightNowIgnore.signals.length, 1);
  assert.equal(afterRightNowIgnore.signals[0].category, 'imperative');

  // 2. "Hurry up" -> ignoring urgency:hurry up must not re-flag urgency:hurry or imperative:Hurry up
  const hurryUpInitial = scanDemand('Hurry up');
  assert.equal(hurryUpInitial.signals.length, 1);
  assert.equal(hurryUpInitial.signals[0].category, 'urgency');
  const afterHurryUpIgnore = scanDemand(
    'Hurry up',
    new Set([buildDemandIgnoreKey(hurryUpInitial.signals[0].category, hurryUpInitial.signals[0].phrase)])
  );
  assert.equal(
    afterHurryUpIgnore.signals.length,
    0,
    `Expected 0 signals after ignoring "Hurry up", got ${JSON.stringify(afterHurryUpIgnore.signals)}`
  );

  // 3. "Come on" -> ignoring urgency:come on must not re-flag imperative:Come on
  const comeOnInitial = scanDemand('Come on');
  assert.equal(comeOnInitial.signals.length, 1);
  assert.equal(comeOnInitial.signals[0].category, 'urgency');
  const afterComeOnIgnore = scanDemand(
    'Come on',
    new Set([buildDemandIgnoreKey(comeOnInitial.signals[0].category, comeOnInitial.signals[0].phrase)])
  );
  assert.equal(
    afterComeOnIgnore.signals.length,
    0,
    `Expected 0 signals after ignoring "Come on", got ${JSON.stringify(afterComeOnIgnore.signals)}`
  );
});

test('Demand Radar - Dual-category "Stop" remains independently dismissible per category', () => {
  const input = 'Stop yelling';
  const initial = scanDemand(input);
  assert.equal(initial.signals.length, 2);

  // Ignore only negative -> imperative remains
  const afterIgnoreNegative = scanDemand(input, new Set([buildDemandIgnoreKey('negative', 'Stop')]));
  assert.deepEqual(
    afterIgnoreNegative.signals.map((s) => s.category),
    ['imperative']
  );

  // Ignore only imperative -> negative remains
  const afterIgnoreImperative = scanDemand(input, new Set([buildDemandIgnoreKey('imperative', 'Stop')]));
  assert.deepEqual(
    afterIgnoreImperative.signals.map((s) => s.category),
    ['negative']
  );

  // Ignore both -> zero signals
  const afterIgnoreBoth = scanDemand(
    input,
    new Set([
      buildDemandIgnoreKey('negative', 'Stop'),
      buildDemandIgnoreKey('imperative', 'Stop'),
    ])
  );
  assert.equal(afterIgnoreBoth.signals.length, 0);
  assert.equal(afterIgnoreBoth.score, 0);
  assert.equal(afterIgnoreBoth.label, 'Gentle');
});

test('useDemandRadar - mergeWithAiSignals and computeMergedDemandSignalCategories normalize curly-quote ignore keys', async () => {
  const { mergeWithAiSignals, computeMergedDemandSignalCategories } = await loadUseDemandRadarModule();
  const text = 'I\u2019d really appreciate it if you\u2019d finish your plate before dessert';
  const phrase = 'you\u2019d finish your plate';
  const start = text.indexOf(phrase);
  const aiSignal = {
    id: `ai:imperative:${phrase}:${start}`,
    start,
    end: start + phrase.length,
    phrase,
    category: 'imperative',
    severity: 'mild',
    note: 'Indirect expectation framed politely can still feel like a demand.',
  };
  const aiSignalsByText = { [text]: [aiSignal] };
  const baseResult = scanDemand(text);

  // Unignored: AI signal merges and category is emitted
  assert.equal(mergeWithAiSignals(baseResult, text, aiSignalsByText, new Set()).signals.length, 1);
  assert.deepEqual(computeMergedDemandSignalCategories(text, aiSignalsByText, new Set()), ['imperative']);

  // Ignored with normalized straight-quote key
  const straightKeySet = new Set(["imperative:you'd finish your plate"]);
  assert.equal(mergeWithAiSignals(baseResult, text, aiSignalsByText, straightKeySet).signals.length, 0);
  assert.deepEqual(computeMergedDemandSignalCategories(text, aiSignalsByText, straightKeySet), []);

  // Ignored with raw curly-quote key
  const curlyKeySet = new Set(['imperative:you\u2019d finish your plate']);
  assert.equal(mergeWithAiSignals(baseResult, text, aiSignalsByText, curlyKeySet).signals.length, 0);
  assert.deepEqual(computeMergedDemandSignalCategories(text, aiSignalsByText, curlyKeySet), []);
});

test('Demand Radar handler - Passes config.abortSignal on cache misses and aborts it on timeout while keeping bypass fallback', async () => {
  const redis = createFakeRedis();
  let capturedSignal = null;
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    const handler = createGeminiDemandRadarHandler({
      geminiApiKey: 'test-key',
      geminiModelConfig: DEFAULT_MODEL_CONFIG,
      redis,
      isDevChallengeBypassEnabled: true,
      timeoutMs: 15,
      createGeminiClient: () => ({
        models: {
          generateContent: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                setTimeout(() => {
                  const err = new Error('Demand Radar timed out');
                  err.name = 'AbortError';
                  reject(err);
                }, 5);
              }, { once: true });
            });
          },
        },
      }),
    });

    const res = createMockRes();
    await handler({ body: { text: 'Shoes by the front door before we leave' }, ip: '127.0.0.1' }, res);

    assert.ok(capturedSignal instanceof AbortSignal, 'config.abortSignal must be passed to generateContent');
    assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on timeout');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { signals: [] });
    assert.equal(res.headers.get('x-demand-radar-cache'), 'bypass');
    assert.equal(redis.calls.set.length, 0);

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('Demand Radar handler - Aborts config.abortSignal, skips cache and response writes, and cleans up listener on client disconnect', async () => {
  const redis = createFakeRedis();
  let capturedSignal = null;
  let resolveStarted;
  const started = new Promise((resolve) => { resolveStarted = resolve; });
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    const handler = createGeminiDemandRadarHandler({
      geminiApiKey: 'test-key',
      geminiModelConfig: DEFAULT_MODEL_CONFIG,
      redis,
      isDevChallengeBypassEnabled: true,
      timeoutMs: 5_000,
      createGeminiClient: () => ({
        models: {
          generateContent: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            resolveStarted();
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                const err = new Error('Client disconnected');
                err.name = 'AbortError';
                reject(err);
              }, { once: true });
            });
          },
        },
      }),
    });

    const closeListeners = new Set();
    let jsonCalled = false;
    const res = {
      ...createMockRes(),
      writableEnded: false,
      destroyed: false,
      on(event, fn) {
        if (event === 'close') closeListeners.add(fn);
      },
      off(event, fn) {
        if (event === 'close') closeListeners.delete(fn);
      },
      json(payload) {
        jsonCalled = true;
        this.body = payload;
        this.writableEnded = true;
        return this;
      },
    };

    const handlerPromise = handler(
      { body: { text: 'Shoes by the front door before we leave' }, ip: '127.0.0.1' },
      res
    );

    await started;
    assert.equal(closeListeners.size, 1, 'Expected disconnect listener to be registered');
    for (const listener of [...closeListeners]) {
      listener();
    }

    await handlerPromise;

    assert.ok(capturedSignal instanceof AbortSignal);
    assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on client disconnect');
    assert.equal(jsonCalled, false, 'Expected response writes to be skipped after client disconnect');
    assert.equal(res.headers.has('x-demand-radar-cache'), false);
    assert.equal(redis.calls.set.length, 0, 'Expected writeCache to be skipped after client disconnect');
    assert.equal(closeListeners.size, 0, 'Expected disconnect listener to be removed in finally');

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('Demand Radar handler - Skips generateContent, writeCache, and response writes when client disconnects during readCache', async () => {
  const redis = createFakeRedis();
  let clientCalled = false;
  let generateCalled = false;
  let jsonCalled = false;
  let res;

  const originalGet = redis.get.bind(redis);
  redis.get = async (...args) => {
    res.destroyed = true;
    return originalGet(...args);
  };

  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    redis,
    isDevChallengeBypassEnabled: true,
    timeoutMs: 5_000,
    createGeminiClient: () => {
      clientCalled = true;
      return {
        models: {
          generateContent: () => {
            generateCalled = true;
            throw new Error('should not be called');
          },
        },
      };
    },
  });

  const closeListeners = new Set();
  res = {
    ...createMockRes(),
    writableEnded: false,
    destroyed: false,
    on(event, fn) {
      if (event === 'close') closeListeners.add(fn);
    },
    off(event, fn) {
      if (event === 'close') closeListeners.delete(fn);
    },
    json(payload) {
      jsonCalled = true;
      this.body = payload;
      this.writableEnded = true;
      return this;
    },
  };

  await handler(
    { body: { text: 'Shoes by the front door before we leave' }, ip: '127.0.0.1' },
    res
  );

  assert.equal(clientCalled, false);
  assert.equal(generateCalled, false);
  assert.equal(jsonCalled, false);
  assert.equal(redis.calls.set.length, 0);
  assert.equal(closeListeners.size, 0);
});

test('Demand Radar system instruction requires coaching notes to be written in English', async () => {
  let capturedSystemInstruction = '';
  const handler = createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: DEFAULT_MODEL_CONFIG,
    isDevChallengeBypassEnabled: true,
    timeoutMs: 5_000,
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          capturedSystemInstruction = params?.config?.systemInstruction ?? '';
          return { text: '[]' };
        },
      },
    }),
  });

  const res = createMockRes();
  await handler(
    { body: { text: 'It would be nice if the dishes were done before dinner' }, ip: '127.0.0.1' },
    res
  );

  assert.match(capturedSystemInstruction, /Write every "note" in English\./);
});

test('Demand Radar - Calm declarative statements and server.js mock outputs with time to, stop, and routine nouns score 0', () => {
  const calmDeclarativeStatements = [
    // Mock declarative outputs from server.js:L620, L637, L638
    'There is plenty of time to head downstairs, stop by the sink for hands, and join the table for dinner.',
    'Hands get a quick VIP stop at the sink downstairs before dinner takes center stage.',
    'First stop: downstairs sink. Next stop: dinner table.',
    // Calm statements containing mid-sentence "time to"
    'We have plenty of time to get ready before the bus arrives.',
    'There is time to finish your drawing before we head out.',
    'You have plenty of time to put your shoes on whenever you are ready.',
    // Calm statements containing non-imperative "stop" (nouns, modals, locative phrasals)
    'The bus stop is waiting right around the corner.',
    'We can stop by the library after school if you want.',
    'We can stop at the park on the way home.',
    'You can stop over at Grandma’s house whenever you feel ready.',
    'We can stop in for a quick snack after soccer.',
    // Calm statements containing routine nouns mid-sentence
    'Pajamas are waiting on the bed for bedtime whenever you are ready.',
    'Warm water is ready for bath time if you would like to bring the boats.',
    'Your desk is open for homework time whenever you feel ready.',
    'The table is set for dinner time when everyone feels hungry.',
    'We can read two extra stories before bedtime tonight.',
  ];

  for (const statement of calmDeclarativeStatements) {
    const result = scanDemand(statement);
    assert.equal(
      result.signals.length,
      0,
      `Expected 0 signals for calm declarative "${statement}", got ${JSON.stringify(result.signals)}`
    );
    assert.equal(result.score, 0, `Expected score 0 for "${statement}", got ${result.score}`);
    assert.equal(result.label, 'Gentle');
  }

  // Verify positive declarative markers are preserved when false signals are no longer emitted
  const positiveMarkerStatements = [
    'Pajamas are waiting on the bed for bedtime whenever you are ready.',
    'Warm water is ready for bath time if you would like.',
    'Your desk is open for homework time whenever you feel ready.',
    'The bus stop is waiting right around the corner.',
  ];
  for (const statement of positiveMarkerStatements) {
    const result = scanDemand(statement);
    assert.equal(result.score, 0);
    assert.equal(
      result.hasPositiveDeclarativeMarkers,
      true,
      `Expected hasPositiveDeclarativeMarkers=true for "${statement}"`
    );
  }
});

test('Demand Radar - Anchored bare time to, clause-initial stop, and standalone routine nouns preserve true positives and exact offsets', () => {
  // 1. Clause-initial bare "time to" and explicit "it's time to"
  const timeToCases = [
    { input: 'Time to brush your teeth', expectedPhrase: 'Time to brush your teeth' },
    { input: 'Okay, time to brush your teeth', expectedPhrase: 'time to brush your teeth' },
    { input: 'Alright, time to get dressed', expectedPhrase: 'time to get dressed' },
    { input: "It's time to brush your teeth", expectedPhrase: "It's time to brush your teeth" },
    { input: 'It is time to put the toys away', expectedPhrase: 'It is time to put the toys away' },
    {
      input: 'I notice you\u2019re done playing, so time to put your sister\u2019s blocks away',
      expectedPhrase: 'time to put your sister\u2019s blocks away',
    },
  ];

  for (const { input, expectedPhrase } of timeToCases) {
    const res = scanDemand(input);
    const sig = res.signals.find((s) => s.category === 'imperative');
    assert.ok(sig, `Expected imperative signal for "${input}", got ${JSON.stringify(res.signals)}`);
    assert.equal(sig.severity, 'strong');
    assert.equal(sig.phrase, expectedPhrase);
    assert.equal(input.slice(sig.start, sig.end), expectedPhrase);
  }

  // "Time to go" keeps the (?!go\b) guard so it remains mild urgency rather than strong imperative
  const timeToGoRes = scanDemand('Time to go');
  assert.equal(timeToGoRes.signals.length, 1);
  assert.equal(timeToGoRes.signals[0].category, 'urgency');
  assert.equal(timeToGoRes.signals[0].severity, 'mild');

  // 2. Clause-initial "stop" preserves dual negative + imperative on exact token span
  const stopCases = [
    { input: 'Stop yelling', expectedToken: 'Stop' },
    { input: 'Please stop.', expectedToken: 'stop' },
    { input: 'Just stop', expectedToken: 'stop' },
    { input: "Could you please put your shoes on when you're ready, and stop yelling?", expectedToken: 'stop' },
    { input: 'I\u2019m right here, please stop throwing the blocks', expectedToken: 'stop' },
  ];

  for (const { input, expectedToken } of stopCases) {
    const res = scanDemand(input);
    const negSig = res.signals.find((s) => s.category === 'negative' && s.phrase === expectedToken);
    const impSig = res.signals.find((s) => s.category === 'imperative' && s.phrase === expectedToken);
    assert.ok(negSig, `Expected strong negative "${expectedToken}" for "${input}", got ${JSON.stringify(res.signals)}`);
    assert.ok(impSig, `Expected strong imperative "${expectedToken}" for "${input}", got ${JSON.stringify(res.signals)}`);
    assert.equal(negSig.severity, 'strong');
    assert.equal(impSig.severity, 'strong');
    assert.equal(negSig.start, impSig.start);
    assert.equal(negSig.end, impSig.end);
    assert.equal(input.slice(negSig.start, negSig.end), expectedToken);
  }

  // 3. Standalone clipped routine announcements and explicit "it's ..." frames remain mild urgency
  const urgencyCases = [
    { input: 'Bedtime', expectedPhrase: 'Bedtime' },
    { input: 'Bedtime!', expectedPhrase: 'Bedtime' },
    { input: 'Homework time', expectedPhrase: 'Homework time' },
    { input: 'Bath time.', expectedPhrase: 'Bath time' },
    { input: 'Dinner time', expectedPhrase: 'Dinner time' },
    { input: "It's bedtime", expectedPhrase: "It's bedtime" },
    { input: 'It\u2019s bedtime', expectedPhrase: 'It\u2019s bedtime' },
    { input: "It's homework time", expectedPhrase: "It's homework time" },
    { input: 'It is homework time', expectedPhrase: 'It is homework time' },
  ];

  for (const { input, expectedPhrase } of urgencyCases) {
    const res = scanDemand(input);
    const sig = res.signals.find((s) => s.category === 'urgency');
    assert.ok(sig, `Expected mild urgency signal for "${input}", got ${JSON.stringify(res.signals)}`);
    assert.equal(sig.severity, 'mild');
    assert.equal(sig.phrase, expectedPhrase);
    assert.equal(input.slice(sig.start, sig.end), expectedPhrase);
  }
});
