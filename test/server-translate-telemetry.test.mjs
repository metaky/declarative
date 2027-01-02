import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createGeminiTranslationHandler } from '../services/geminiTranslationHandler.js';
import { buildGeminiCompletionEvent } from '../services/geminiObservability.js';
import { findAvailablePort } from '../test-helpers/serverHarness.mjs';

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};
const VALID_TEXT = '[{"translation":"The blocks have a spot on the shelf."},{"translation":"The shelf is ready for the blocks."},{"translation":"The blocks can head to their shelf."}]';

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

test('JSON fallback passes config.abortSignal and aborts it on timeout without unhandled rejections', async () => {
  let capturedSignal = null;
  await assertNoUnhandledRejection(async () => {
    await withTranslationServer({
      timeoutMs: 20,
      createGeminiClient: () => ({
        models: {
          generateContent: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                setTimeout(() => {
                  const err = new Error('JSON fallback aborted');
                  err.name = 'AbortError';
                  reject(err);
                }, 5);
              }, { once: true });
            });
          },
        },
      }),
    }, async ({ events, port }) => {
      const response = await postJson(
        port,
        { mode: 'translate', text: 'Please put the blocks away.' },
        '203.0.113.51'
      );

      assert.equal(response.statusCode, 500);
      assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
      assert.ok(capturedSignal instanceof AbortSignal, 'config.abortSignal must be passed to generateContent');
      assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on timeout');
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'timeout');
    });
  });
});

test('JSON fallback aborts config.abortSignal and records client_aborted telemetry on early client disconnect', async () => {
  let capturedSignal = null;
  let resolveRequestStarted;
  const requestStarted = new Promise((resolve) => { resolveRequestStarted = resolve; });
  let resolveSignalAborted;
  const signalAborted = new Promise((resolve) => { resolveSignalAborted = resolve; });

  await assertNoUnhandledRejection(async () => {
    await withTranslationServer({
      createGeminiClient: () => ({
        models: {
          generateContent: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            resolveRequestStarted();
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                resolveSignalAborted();
                const err = new Error('Client aborted');
                err.name = 'AbortError';
                reject(err);
              }, { once: true });
            });
          },
        },
      }),
    }, async ({ events, port }) => {
      const payload = JSON.stringify({ mode: 'translate', text: 'Please put the blocks away.' });
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/api/translate',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          'x-forwarded-for': '203.0.113.52',
        },
      });
      req.on('error', () => {});
      req.end(payload);

      await requestStarted;
      req.destroy();

      await Promise.race([
        signalAborted,
        new Promise((_, reject) => setTimeout(() => reject(new Error('abortSignal was not aborted after JSON client disconnect')), 500)),
      ]);
      assert.ok(capturedSignal instanceof AbortSignal);
      assert.equal(capturedSignal.aborted, true);

      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'client_aborted');
    });
  });
});

test('JSON fallback skips generateContent and response writes when client already disconnected', async () => {
  await assertNoUnhandledRejection(async () => {
    const events = [];
    let clientCalled = false;
    let generateCalled = false;
    let jsonCalled = false;
    let statusCalled = false;

    const handler = createGeminiTranslationHandler({
      geminiApiKey: 'test-key',
      geminiModelConfig: MODEL_CONFIG,
      geminiThinkingConfig: { thinkingLevel: 'minimal' },
      isDevChallengeBypassEnabled: true,
      completionLogger: (details) => events.push(details),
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

    const req = {
      body: { mode: 'translate', text: 'Please put the blocks away.' },
      headers: {},
      ip: '203.0.113.53',
      get() { return undefined; },
    };
    const res = {
      destroyed: true,
      writableEnded: false,
      status() { statusCalled = true; return this; },
      json() { jsonCalled = true; return this; },
      on() {},
      off() {},
    };

    await handler(req, res);

    assert.equal(clientCalled, false);
    assert.equal(generateCalled, false);
    assert.equal(statusCalled, false);
    assert.equal(jsonCalled, false);
    assert.equal(events.length, 0);
  });
});

test('JSON fallback retries once on Spanish drift for English input and emits single success event with merged usage', async () => {
  const capturedPrompts = [];
  const retryLogs = [];
  await withTranslationServer({
    logLanguageMismatchRetry: (details) => retryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          const idx = capturedPrompts.length;
          capturedPrompts.push(params.contents);
          if (idx === 0) {
            return successfulSdkResponse({
              text: JSON.stringify([
                { translation: 'La mochila y los zapatos están listos para la escuela.' },
                { translation: 'Los dinosaurios tienen sus mochilas esperando.' },
                { translation: 'Pasos de dinosaurio hacia los zapatos.' },
              ]),
              usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20, thoughtsTokenCount: 0, totalTokenCount: 70 },
            });
          }
          return successfulSdkResponse({
            text: JSON.stringify([
              { translation: 'The backpack and shoes are waiting by the door like a dinosaur crew.' },
              { translation: 'Shoes and backpack are set for school when the dinosaur walk begins.' },
              { translation: 'I wonder if backpack or shoes come first for the dinosaur morning.' },
            ]),
            usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 30, thoughtsTokenCount: 0, totalTokenCount: 90 },
          });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Get your backpack and get your shoes on so we can get ready for school',
      tone: 'Interest Based',
      interest: 'Dinosaurs',
    }, '203.0.113.60');

    assert.equal(response.statusCode, 200);
    assert.equal(capturedPrompts.length, 2);
    assert.match(capturedPrompts[1], /previous draft was not in English/i);
    assert.equal(JSON.parse(response.body).length, 3);
    assert.equal(retryLogs.length, 1);
    assert.equal(retryLogs[0].expected_language, 'english');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
    assert.equal(events[0].usageMetadata.promptTokenCount, 110);
    assert.equal(events[0].usageMetadata.candidatesTokenCount, 50);
    assert.equal(events[0].usageMetadata.totalTokenCount, 160);
  });
});

test('JSON fallback returns 500 language_mismatch after two mismatched attempts', async () => {
  const retryLogs = [];
  await withTranslationServer({
    logLanguageMismatchRetry: (details) => retryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContent: async () => successfulSdkResponse({
          text: JSON.stringify([
            { translation: 'La mochila y los zapatos están listos para la escuela.' },
            { translation: 'Los dinosaurios tienen sus mochilas esperando.' },
            { translation: 'Pasos de dinosaurio hacia los zapatos.' },
          ]),
        }),
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, {
      mode: 'translate',
      text: 'Get your backpack and get your shoes on so we can get ready for school',
      tone: 'Interest Based',
      interest: 'Dinosaurs',
    }, '203.0.113.61');

    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'AI translation unavailable.' });
    assert.equal(retryLogs.length, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'language_mismatch');
    assert.equal(events[0].suggestionCount, 0);
  });
});

test('JSON fallback accepts valid Dutch without retry and retries Dutch requests that drift to English', async () => {
  let validCalls = 0;
  await withTranslationServer({
    logLanguageMismatchRetry: () => { throw new Error('must not retry valid Dutch'); },
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          validCalls += 1;
          return successfulSdkResponse({
            text: JSON.stringify([
              { translation: 'Je schoenen staan al bij de deur klaar.' },
              { translation: 'De schoenen wachten bij de voordeur.' },
              { translation: 'Ik zet de schoenen alvast klaar.' },
            ]),
          });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, { mode: 'translate', text: 'Doe je schoenen aan' }, '203.0.113.62');
    assert.equal(response.statusCode, 200);
    assert.equal(validCalls, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
  });

  let driftCalls = 0;
  const retryLogs = [];
  await withTranslationServer({
    logLanguageMismatchRetry: (details) => retryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          driftCalls += 1;
          if (driftCalls === 1) {
            return successfulSdkResponse({
              text: JSON.stringify([
                { translation: 'Your shoes are waiting right by the front door.' },
                { translation: 'The shoes are ready whenever you want.' },
                { translation: 'Shoes sit near the front door.' },
              ]),
            });
          }
          return successfulSdkResponse({
            text: JSON.stringify([
              { translation: 'Je schoenen staan al bij de deur klaar.' },
              { translation: 'De schoenen wachten bij de voordeur.' },
              { translation: 'Ik zet de schoenen alvast klaar.' },
            ]),
          });
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postJson(port, { mode: 'translate', text: 'Doe je schoenen aan' }, '203.0.113.63');
    assert.equal(response.statusCode, 200);
    assert.equal(driftCalls, 2);
    assert.equal(retryLogs.length, 1);
    assert.equal(retryLogs[0].expected_language, 'non-english');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
  });
});
