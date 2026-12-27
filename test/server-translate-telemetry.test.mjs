import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import express from 'express';
import { createGeminiTranslationHandler } from '../services/geminiTranslationHandler.js';
import { buildGeminiCompletionEvent } from '../services/geminiObservability.js';

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};
const VALID_TEXT = '[{"translation":"The blocks have a spot on the shelf."},{"translation":"The shelf is ready for the blocks."},{"translation":"The blocks can head to their shelf."}]';

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

function postJson(port, body, forwardedFor) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    let responseCount = 0;
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/translate',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'x-forwarded-for': forwardedFor,
      },
    }, (response) => {
      responseCount += 1;
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { responseBody += chunk; });
      response.on('end', () => resolve({ statusCode: response.statusCode, body: responseBody, responseCount }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

async function withTranslationServer(options, run) {
  const events = [];
  const app = express();
  app.use(express.json());
  app.set('trust proxy', true);
  app.post('/api/translate', createGeminiTranslationHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: MODEL_CONFIG,
    geminiThinkingConfig: { thinkingLevel: 'minimal' },
    isDevChallengeBypassEnabled: true,
    completionLogger: (details) => events.push(details),
    ...options,
  }));
  const server = app.listen(await findAvailablePort(), '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    await run({ events, port });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function successfulSdkResponse(overrides = {}) {
  return {
    text: VALID_TEXT,
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: 31,
      candidatesTokenCount: 23,
      thoughtsTokenCount: 0,
      totalTokenCount: 54,
      cachedContentTokenCount: 0,
    },
    ...overrides,
  };
}

const COMPLETION_CASES = [
  {
    name: 'success',
    provider: () => Promise.resolve(successfulSdkResponse()),
    wantStatus: 200,
    wantOutcome: 'success',
  },
  {
    name: 'timeout',
    provider: () => Promise.reject(new Error('Request timed out.')),
    wantStatus: 500,
    wantOutcome: 'timeout',
  },
  {
    name: 'api error',
    provider: () => Promise.reject(new Error('provider unavailable')),
    wantStatus: 500,
    wantOutcome: 'api_error',
  },
  {
    name: 'synchronous api error',
    provider: () => { throw new Error('provider setup failed'); },
    wantStatus: 500,
    wantOutcome: 'api_error',
  },
  {
    name: 'blocked response',
    provider: () => Promise.resolve(successfulSdkResponse({ text: '', candidates: [{ finishReason: 'SAFETY' }] })),
    wantStatus: 500,
    wantOutcome: 'blocked_response',
  },
  {
    name: 'empty response',
    provider: () => Promise.resolve(successfulSdkResponse({ text: '' })),
    wantStatus: 500,
    wantOutcome: 'empty_response',
  },
  {
    name: 'JSON parse failure',
    provider: () => Promise.resolve(successfulSdkResponse({ text: '[{"translation":"unfinished"}' })),
    wantStatus: 500,
    wantOutcome: 'json_parse_failure',
  },
  {
    name: 'schema failure',
    provider: () => Promise.resolve(successfulSdkResponse({ text: '[{"translation":12},{"translation":"Two"},{"translation":"Three"}]' })),
    wantStatus: 500,
    wantOutcome: 'schema_failure',
  },
  {
    name: 'output count failure',
    provider: () => Promise.resolve(successfulSdkResponse({ text: '[{"translation":"Only one"},{"translation":"Only two"}]' })),
    wantStatus: 500,
    wantOutcome: 'output_count_failure',
  },
];

for (const [index, scenario] of COMPLETION_CASES.entries()) {
  test(`emits exactly one ${scenario.wantOutcome} completion event for a ${scenario.name} model attempt`, async () => {
    await withTranslationServer({
      createGeminiClient: () => ({ models: { generateContent: scenario.provider } }),
    }, async ({ events, port }) => {
      const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, `203.0.113.${index + 1}`);

      assert.equal(response.statusCode, scenario.wantStatus);
      if (scenario.wantStatus === 200) {
        assert.equal(JSON.parse(response.body).length, 3);
      } else {
        assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
      }
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, scenario.wantOutcome);
      assert.equal(events[0].config.id, 'gemini-3.5-flash-lite-minimal');
      assert.equal(events[0].mode, 'translate');
    });
  });
}

test('does not emit a model completion event when mock mode returns local translations', async () => {
  await withTranslationServer({
    isMockTranslationMode: true,
    createGeminiClient: () => { throw new Error('mock mode must not create a Gemini client'); },
    buildMockTranslations: () => JSON.parse(VALID_TEXT),
  }, async ({ events, port }) => {
    const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.20');

    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).length, 3);
    assert.equal(events.length, 0);
  });
});

test('accepts the Similar variation direction introduced by the current feature release', async () => {
  const variationText = '[{"translation":"The blocks can go on the shelf."},{"translation":"The shelf is a place for the blocks."}]';
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.resolve(successfulSdkResponse({ text: variationText })) } }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'variation',
      text: 'Please put the blocks away.',
      sourceTranslation: { translation: 'The blocks have a spot on the shelf.' },
      variationKind: 'similar',
    }, '203.0.113.26');

    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).length, 2);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
    assert.equal(events[0].variationKind, 'similar');
  });
});

test('keeps a successful model response successful when telemetry logging throws once', async () => {
  let attempts = 0;
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.resolve(successfulSdkResponse()) } }),
    completionLogger: () => {
      attempts += 1;
      throw new Error('telemetry sink unavailable');
    },
  }, async ({ port }) => {
    const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.21');

    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).length, 3);
  });
  assert.equal(attempts, 1);
});

test('keeps the safe failure fallback when telemetry logging throws once', async () => {
  let attempts = 0;
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.reject(new Error('provider unavailable')) } }),
    completionLogger: () => {
      attempts += 1;
      throw new Error('telemetry sink unavailable');
    },
  }, async ({ port }) => {
    const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.22');

    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
  });
  assert.equal(attempts, 1);
});

async function assertNoUnhandledRejection(run) {
  const unhandled = [];
  const capture = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', capture);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(unhandled.length, 0, `telemetry rejection escaped: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', capture);
  }
}

test('keeps a successful model response successful when a rejecting telemetry thenable is returned once', async () => {
  let attempts = 0;
  await assertNoUnhandledRejection(async () => {
    await withTranslationServer({
      createGeminiClient: () => ({ models: { generateContent: () => Promise.resolve(successfulSdkResponse()) } }),
      completionLogger: () => {
        attempts += 1;
        return {
          then(resolve, reject) {
            reject(new Error('asynchronous telemetry sink unavailable'));
          },
        };
      },
    }, async ({ port }) => {
      const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.23');

      assert.equal(response.statusCode, 200);
      assert.equal(JSON.parse(response.body).length, 3);
    });
  });
  assert.equal(attempts, 1);
});

test('keeps the safe failure fallback when an asynchronous telemetry logger rejects once', async () => {
  let attempts = 0;
  await assertNoUnhandledRejection(async () => {
    await withTranslationServer({
      createGeminiClient: () => ({ models: { generateContent: () => Promise.reject(new Error('provider unavailable')) } }),
      completionLogger: () => {
        attempts += 1;
        return Promise.reject(new Error('asynchronous telemetry sink unavailable'));
      },
    }, async ({ port }) => {
      const response = await postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.24');

      assert.equal(response.statusCode, 500);
      assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
    });
  });
  assert.equal(attempts, 1);
});

test('uses the real timeout race when a pending provider request outlives an injected short timeout', async () => {
  let resolveProvider;
  const pendingProvider = new Promise((resolve) => { resolveProvider = resolve; });
  await withTranslationServer({
    timeoutMs: 10,
    createGeminiClient: () => ({ models: { generateContent: () => pendingProvider } }),
  }, async ({ events, port }) => {
    const request = postJson(port, { mode: 'translate', text: 'Please put the blocks away.' }, '203.0.113.25');
    const firstResult = await Promise.race([
      request.then((response) => ({ type: 'response', response })),
      new Promise((resolve) => setTimeout(() => resolve({ type: 'guard' }), 100)),
    ]);
    if (firstResult.type === 'guard') {
      resolveProvider(successfulSdkResponse());
      await request;
      assert.fail('the injected short timeout did not win the real request race');
    }
    const { response } = firstResult;

    assert.equal(response.statusCode, 500);
    assert.equal(response.responseCount, 1);
    assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'timeout');

    resolveProvider(successfulSdkResponse());
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(events.length, 1, 'a late provider resolution must not create a second completion event');
    assert.equal(response.responseCount, 1, 'a late provider resolution must not create a second HTTP response');
  });
});

test('rejects oversized secondary input fields before calling Gemini', async () => {
  await withTranslationServer({
    createGeminiClient: () => { throw new Error('oversized secondary fields must not reach Gemini'); },
  }, async ({ port }) => {
    const oversizedInterest = await postJson(port, {
      mode: 'translate',
      text: 'Please put the blocks away.',
      interest: 'x'.repeat(121),
    }, '203.0.113.40');
    assert.equal(oversizedInterest.statusCode, 400);

    const oversizedSourceTranslation = await postJson(port, {
      mode: 'variation',
      text: 'Please put the blocks away.',
      sourceTranslation: { translation: 'x'.repeat(1501) },
    }, '203.0.113.41');
    assert.equal(oversizedSourceTranslation.statusCode, 400);
  });
});

test('enforces rate limits before consuming Redis challenge tokens', async () => {
  let redisDelCalls = 0;
  await withTranslationServer({
    isDevChallengeBypassEnabled: false,
    checkRateLimitFn: () => ({ limited: true, wait: 10 }),
    redis: {
      del: async () => {
        redisDelCalls += 1;
        return 1;
      },
    },
    createGeminiClient: () => { throw new Error('rate-limited requests must not reach Gemini'); },
  }, async ({ port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Please put the blocks away.',
      challengeId: 'valid-token',
    }, '203.0.113.42');
    assert.equal(response.statusCode, 429);
    assert.equal(redisDelCalls, 0);
  });
});

test('passes allowlisted tone, brevity, interest, demand signals, and word count metadata to completion telemetry without leaking raw text', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.resolve(successfulSdkResponse()) } }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Please put the LEGO blocks away right now before bedtime.',
      tone: 'Interest Based',
      interest: 'Minecraft Redstone',
      useFewerWords: true,
      demandSignals: ['imperative', 'urgency', 'injected_secret_signal'],
    }, '203.0.113.43');

    assert.equal(response.statusCode, 200);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.tone, 'Interest Based');
    assert.equal(built.use_fewer_words, true);
    assert.equal(built.has_interest, true);
    assert.deepEqual(built.demand_signals, ['imperative', 'urgency']);
    assert.equal(built.input_word_count_bucket, '6_15');
    assert.equal(built.avg_output_word_count, 7.3);
    assert.doesNotMatch(JSON.stringify(built), /LEGO|bedtime|Minecraft|Redstone|injected_secret|shelf/i);
  });
});

test('includes allowlisted request metadata with null avg_output_word_count on failed model attempts', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.reject(new Error('provider unavailable')) } }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Brush your teeth',
      tone: 'Humorous',
      useFewerWords: false,
      demandSignals: ['imperative'],
    }, '203.0.113.44');

    assert.equal(response.statusCode, 500);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'api_error');
    assert.equal(built.tone, 'Humorous');
    assert.equal(built.use_fewer_words, false);
    assert.equal(built.has_interest, false);
    assert.deepEqual(built.demand_signals, ['imperative']);
    assert.equal(built.input_word_count_bucket, '1_5');
    assert.equal(built.avg_output_word_count, null);
    assert.doesNotMatch(JSON.stringify(built), /Brush|teeth/i);
  });
});

test('passes allowlisted demand_signals to variation prompts and telemetry while logging [] when omitted', async () => {
  const variationText = '[{"translation":"The blocks have a spot on the shelf."},{"translation":"The shelf is waiting."}]';
  const capturedPrompts = [];
  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: (params) => {
          capturedPrompts.push(params.contents);
          return Promise.resolve(successfulSdkResponse({ text: variationText }));
        },
      },
    }),
  }, async ({ events, port }) => {
    const withSignalsResponse = await postJson(port, {
      mode: 'variation',
      text: 'Please put the blocks away right now.',
      tone: 'Equalizing',
      useFewerWords: true,
      sourceTranslation: { translation: 'The blocks can head to the shelf.' },
      variationKind: 'shorter',
      demandSignals: ['imperative', 'urgency', 'injected_secret_signal', 'imperative'],
    }, '203.0.113.45');

    assert.equal(withSignalsResponse.statusCode, 200);
    assert.equal(events.length, 1);
    const builtWithSignals = buildGeminiCompletionEvent(events[0]);
    assert.equal(builtWithSignals.mode, 'variation');
    assert.equal(builtWithSignals.variation_kind, 'shorter');
    assert.equal(builtWithSignals.tone, 'Equalizing');
    assert.equal(builtWithSignals.use_fewer_words, true);
    assert.equal(builtWithSignals.has_interest, false);
    assert.deepEqual(builtWithSignals.demand_signals, ['imperative', 'urgency']);
    assert.equal(builtWithSignals.input_word_count_bucket, '6_15');
    assert.equal(builtWithSignals.avg_output_word_count, 6);
    assert.doesNotMatch(JSON.stringify(builtWithSignals), /blocks|shelf|waiting|injected_secret/i);
    assert.match(capturedPrompts[0], /Detected demand patterns: imperative, urgency\./);
    assert.doesNotMatch(capturedPrompts[0], /injected_secret_signal/);

    const withoutSignalsResponse = await postJson(port, {
      mode: 'variation',
      text: 'Please put the blocks away right now.',
      tone: 'Equalizing',
      useFewerWords: true,
      sourceTranslation: { translation: 'The blocks can head to the shelf.' },
      variationKind: 'warmer',
    }, '203.0.113.45');

    assert.equal(withoutSignalsResponse.statusCode, 200);
    assert.equal(events.length, 2);
    const builtWithoutSignals = buildGeminiCompletionEvent(events[1]);
    assert.equal(builtWithoutSignals.mode, 'variation');
    assert.equal(builtWithoutSignals.variation_kind, 'warmer');
    assert.deepEqual(builtWithoutSignals.demand_signals, []);
    assert.doesNotMatch(capturedPrompts[1], /Detected demand patterns:/);
  });
});

test('sets has_interest to false when tone is not Interest Based even if interest is present', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({ models: { generateContent: () => Promise.resolve(successfulSdkResponse()) } }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Brush your teeth',
      tone: 'Default',
      interest: 'Minecraft',
      useFewerWords: false,
      demandSignals: ['imperative'],
    }, '203.0.113.46');

    assert.equal(response.statusCode, 200);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.tone, 'Default');
    assert.equal(built.has_interest, false);
    assert.deepEqual(built.demand_signals, ['imperative']);
    assert.doesNotMatch(JSON.stringify(built), /Minecraft|Brush|teeth/i);
  });
});

test('salvages 1 to 2 unique More Ideas suggestions with HTTP 200 and partial_success telemetry', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: () => Promise.resolve(successfulSdkResponse({
          text: JSON.stringify([
            { translation: 'The blocks have a spot on the shelf.' },
            { translation: 'The shelf is ready for the blocks.' },
            { translation: 'The basket can hold the extra blocks.' },
          ]),
        })),
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'moreIdeas',
      text: 'Please put the blocks away.',
      tone: 'Default',
      existingTranslations: [
        { translation: 'The blocks have a spot on the shelf.' },
        { translation: 'The shelf is ready for the blocks.' },
      ],
    }, '203.0.113.47');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), [
      { translation: 'The basket can hold the extra blocks.' },
    ]);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.mode, 'moreIdeas');
    assert.equal(built.outcome, 'partial_success');
    assert.equal(built.suggestion_count, 1);
    assert.equal(built.avg_output_word_count, 7);
  });
});

test('trims 5 unique More Ideas suggestions to 4 with HTTP 200 and success telemetry', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: () => Promise.resolve(successfulSdkResponse({
          text: JSON.stringify([
            { translation: 'Idea one.' },
            { translation: 'Idea two.' },
            { translation: 'Idea three.' },
            { translation: 'Idea four.' },
            { translation: 'Idea five.' },
          ]),
        })),
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'moreIdeas',
      text: 'Please put the blocks away.',
      existingTranslations: [{ translation: 'Earlier idea.' }],
    }, '203.0.113.48');

    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).length, 4);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'success');
    assert.equal(built.suggestion_count, 4);
  });
});

test('deduplicates More Ideas against all 60 validated existingTranslations while keeping prompt verbatim history bounded to 16', async () => {
  const capturedPrompts = [];
  const existingTranslations = Array.from({ length: 60 }, (_, index) => ({
    translation: `Prior suggestion ${index + 1}.`,
  }));

  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: (params) => {
          capturedPrompts.push(params.contents);
          return Promise.resolve(successfulSdkResponse({
            text: JSON.stringify([
              { translation: 'Prior suggestion 1.' },
              { translation: 'Prior suggestion 25.' },
              { translation: 'Fresh idea alpha.' },
              { translation: 'Fresh idea beta.' },
            ]),
          }));
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'moreIdeas',
      text: 'Please put the blocks away.',
      tone: 'Interest Based',
      interest: 'Dinosaurs',
      existingTranslations,
    }, '203.0.113.49');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), [
      { translation: 'Fresh idea alpha.' },
      { translation: 'Fresh idea beta.' },
    ]);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'partial_success');
    assert.equal(built.suggestion_count, 2);

    assert.equal(capturedPrompts.length, 1);
    assert.equal(capturedPrompts[0].includes('"Prior suggestion 45."'), true);
    assert.equal(capturedPrompts[0].includes('"Prior suggestion 60."'), true);
    assert.equal(capturedPrompts[0].includes('"Prior suggestion 44."'), false);
    assert.equal(capturedPrompts[0].includes('"Prior suggestion 1."'), false);
    assert.match(capturedPrompts[0], /Write 4 genuinely new alternatives/);
  });
});

test('returns HTTP 500 output_count_failure when More Ideas deduplication leaves zero unique suggestions', async () => {
  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: () => Promise.resolve(successfulSdkResponse({
          text: JSON.stringify([
            { translation: 'The blocks have a spot on the shelf.' },
            { translation: 'The shelf is ready for the blocks.' },
          ]),
        })),
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'moreIdeas',
      text: 'Please put the blocks away.',
      existingTranslations: [
        { translation: 'The blocks have a spot on the shelf.' },
        { translation: 'The shelf is ready for the blocks.' },
      ],
    }, '203.0.113.50');

    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'output_count_failure');
    assert.equal(built.suggestion_count, 0);
  });
});

test('non-streaming handler retries once with English correction when English input returns German or French', async () => {
  const germanResponse = JSON.stringify([
    { translation: 'Das Essen steht auf dem Tisch, und der Nachtisch wartet danach im Kühlschrank.' },
    { translation: 'Erst einmal ist das warme Essen dran, und nachher schauen wir nach dem Nachtisch.' },
    { translation: 'Wir können überlegen, wie viel von dem Essen für dich heute passt.' },
  ]);
  const englishResponse = JSON.stringify([
    { translation: 'Dinner is on the table, and dessert is waiting in the fridge for after.' },
    { translation: 'We can figure out how much dinner feels good first, with dessert waiting.' },
    { translation: 'The warm meal is ready now, and we can check on dessert afterward.' },
  ]);
  const capturedPrompts = [];

  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          capturedPrompts.push(params.contents);
          return successfulSdkResponse({
            text: capturedPrompts.length === 1 ? germanResponse : englishResponse,
          });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'No dessert until you eat',
      tone: 'Default',
      useFewerWords: false,
      demandSignals: ['threat', 'negative'],
    }, '203.0.113.51');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), JSON.parse(englishResponse));
    assert.equal(capturedPrompts.length, 2);
    assert.doesNotMatch(capturedPrompts[0], /MUST be written strictly in natural everyday English only/);
    assert.match(capturedPrompts[1], /CRITICAL: The caregiver's statement is in English\./);
    assert.doesNotMatch(capturedPrompts[1], /\b(french|german)\b/i);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'success');
    assert.equal(built.suggestion_count, 3);
  });
});

test('non-streaming handler returns HTTP 500 and emits one language_mismatch event if retry also drifts', async () => {
  const frenchResponse = JSON.stringify([
    { translation: "Le manteau va sur le corps un peu comme les grosses briques qui s'emboîtent." },
    { translation: "Sortir demande de s'habiller avant de lancer une construction." },
    { translation: 'Les bras passent dans les manches tout doucement.' },
  ]);
  let callCount = 0;

  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          callCount += 1;
          return successfulSdkResponse({ text: frenchResponse });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Put on your coat',
      tone: 'Interest Based',
      interest: 'Lego',
      useFewerWords: false,
    }, '203.0.113.52');

    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
    assert.equal(callCount, 2);
    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'language_mismatch');
    assert.equal(built.suggestion_count, 0);
  });
});

test('non-streaming handler does not retry when genuine German input returns German', async () => {
  const germanResponse = JSON.stringify([
    { translation: 'Drinnen gehen wir langsam, und draußen gibt es Platz zum Rennen.' },
    { translation: 'Im Flur passen ruhige Schritte besser als schnelles Laufen.' },
    { translation: 'Die schnellen Füße können draußen im Garten loslegen.' },
  ]);
  let callCount = 0;

  await withTranslationServer({
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          callCount += 1;
          return successfulSdkResponse({ text: germanResponse });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Hör sofort auf zu rennen im Haus',
      tone: 'Default',
      useFewerWords: false,
    }, '203.0.113.53');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), JSON.parse(germanResponse));
    assert.equal(callCount, 1);
    assert.equal(events.length, 1);
    assert.equal(buildGeminiCompletionEvent(events[0]).outcome, 'success');
  });
});

