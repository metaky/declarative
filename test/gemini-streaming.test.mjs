import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer } from 'vite';
import {
  createIncrementalTranslationParser,
  createStreamingTranslationValidator,
} from '../services/geminiResponse.js';
import { createGeminiTranslationHandler } from '../services/geminiTranslationHandler.js';
import { buildGeminiCompletionEvent } from '../services/geminiObservability.js';
import { createDynamicCompressionMiddleware } from '../services/httpCompression.js';
import { getTranslationErrorType } from '../services/networkErrors.ts';
import { findAvailablePort } from '../test-helpers/serverHarness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};

async function withStreamingServer(options, run) {
  const events = [];
  const app = express();
  app.use(express.json());
  app.use(createDynamicCompressionMiddleware({ threshold: 1024 }));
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
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

function postNdjson(port, body, forwardedFor, { accept = 'application/x-ndjson, application/json', onLine } = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const lines = [];
    let buffer = '';
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/translate',
      method: 'POST',
      headers: {
        accept,
        'accept-encoding': 'br, gzip',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'x-forwarded-for': forwardedFor,
      },
    }, (response) => {
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        buffer += chunk;
        let idx = buffer.indexOf('\n');
        while (idx !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) {
            const parsed = JSON.parse(line);
            lines.push(parsed);
            onLine?.(parsed, lines.length - 1);
          }
          idx = buffer.indexOf('\n');
        }
      });
      response.on('end', () => {
        if (buffer.trim()) {
          const parsed = JSON.parse(buffer.trim());
          lines.push(parsed);
          onLine?.(parsed, lines.length - 1);
        }
        resolve({
          statusCode: response.statusCode,
          headers: response.headers,
          frames: lines,
        });
      });
    });
    request.on('error', reject);
    request.end(payload);
  });
}

async function* chunksFromArray(chunks) {
  for (const chunk of chunks) {
    yield chunk;
  }
}

function makeChunk(text, overrides = {}) {
  return {
    text,
    candidates: [{ finishReason: undefined }],
    ...overrides,
  };
}

function makeFinalChunk(text = '', overrides = {}) {
  return {
    text,
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: 42,
      candidatesTokenCount: 38,
      thoughtsTokenCount: 0,
      totalTokenCount: 80,
      cachedContentTokenCount: 0,
    },
    ...overrides,
  };
}

test('createIncrementalTranslationParser extracts objects across 1-char chunks, escapes, braces in strings, and fenced JSON', () => {
  const payload = '```json\n[{"translation":"He said \\"hello {world}\\" and smiled."},{"translation":"Next step: [hands], then dinner."},{"translation":"Dinner is ready downstairs."}]\n```';
  const parser = createIncrementalTranslationParser();
  const collected = [];

  for (const ch of payload) {
    const res = parser.feed(ch);
    assert.equal(res.ok, true);
    collected.push(...res.items);
  }
  const finalized = parser.finalize();
  assert.equal(finalized.ok, true);
  assert.deepEqual(collected, [
    { translation: 'He said "hello {world}" and smiled.' },
    { translation: 'Next step: [hands], then dinner.' },
    { translation: 'Dinner is ready downstairs.' },
  ]);
});

test('createStreamingTranslationValidator deduplicates and enforces per-mode count rules', () => {
  const translateValidator = createStreamingTranslationValidator({
    mode: 'translate',
    existingTranslations: [{ translation: 'Existing idea.' }],
  });
  const feed1 = translateValidator.feed('[{"translation":" existing idea. "},{"translation":"Fresh one."},{"translation":"fresh one."},{"translation":"Fresh two."},{"translation":"Fresh three."}]');
  assert.equal(feed1.ok, true);
  assert.deepEqual(feed1.suggestions, [
    { index: 0, translation: 'Fresh one.' },
    { index: 1, translation: 'Fresh two.' },
    { index: 2, translation: 'Fresh three.' },
  ]);
  const done1 = translateValidator.finalize();
  assert.equal(done1.ok, true);
  assert.equal(done1.code, 'success');

  // More Ideas salvages 1-2 as partial_success and trims 5+ to 4
  const moreIdeasValidator = createStreamingTranslationValidator({
    mode: 'moreIdeas',
    existingTranslations: [{ translation: 'One.' }],
  });
  const feedMore = moreIdeasValidator.feed('[{"translation":"One."},{"translation":"Two."},{"translation":"Three."},{"translation":"Four."},{"translation":"Five."},{"translation":"Six."}]');
  assert.equal(feedMore.ok, true);
  assert.equal(feedMore.suggestions.length, 4);
  const doneMore = moreIdeasValidator.finalize();
  assert.equal(doneMore.ok, true);
  assert.equal(doneMore.code, 'success');
  assert.equal(doneMore.suggestions.length, 4);

  // Variation rejects 3rd unique item immediately
  const variationValidator = createStreamingTranslationValidator({
    mode: 'variation',
    sourceTranslation: { translation: 'Original.' },
  });
  const feedVar = variationValidator.feed('[{"translation":"Original."},{"translation":"Var 1."},{"translation":"Var 2."},{"translation":"Var 3."}]');
  assert.equal(feedVar.ok, false);
  assert.equal(feedVar.code, 'output_count_failure');
});

test('streaming POST /api/translate flushes suggestion 0 before chunk 2 is generated and sets no-buffering headers', async () => {
  let releaseChunk2;
  const chunk2Gate = new Promise((resolve) => { releaseChunk2 = resolve; });
  let capturedParams = null;

  await withStreamingServer({
    createGeminiClient: () => ({
      models: {
        generateContentStream: async (params) => {
          capturedParams = params;
          return (async function* () {
            yield makeChunk('[{"translation":"Dinner is downstairs, and hands come before the table."},');
            await chunk2Gate;
            yield makeChunk('{"translation":"The next part is coming down, washing hands, then dinner."},');
            yield makeFinalChunk('{"translation":"Downstairs is the dinner spot, with handwashing first."}]');
          })();
        },
      },
    }),
  }, async ({ events, port }) => {
    let sawFirstSuggestionBeforeRelease = false;
    const response = await postNdjson(
      port,
      { mode: 'translate', text: "Please come down and wash your hands. It's dinner time." },
      '198.51.100.1',
      {
        onLine: (frame) => {
          if (frame.type === 'suggestion' && frame.index === 0) {
            sawFirstSuggestionBeforeRelease = true;
            releaseChunk2();
          }
        },
      }
    );

    assert.equal(sawFirstSuggestionBeforeRelease, true, 'first suggestion must flush before chunk 2 is produced');
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /^application\/x-ndjson/i);
    assert.equal(response.headers['cache-control'], 'no-cache, no-transform');
    assert.equal(response.headers['x-accel-buffering'], 'no');
    assert.equal(response.headers['content-encoding'], undefined, 'streaming NDJSON must bypass compression buffering');

    assert.deepEqual(response.frames, [
      { type: 'suggestion', index: 0, translation: 'Dinner is downstairs, and hands come before the table.' },
      { type: 'suggestion', index: 1, translation: 'The next part is coming down, washing hands, then dinner.' },
      { type: 'suggestion', index: 2, translation: 'Downstairs is the dinner spot, with handwashing first.' },
      { type: 'done', count: 3 },
    ]);

    assert.equal(capturedParams.config.maxOutputTokens, 1200);
    assert.equal(capturedParams.config.responseMimeType, 'application/json');
    assert.deepEqual(capturedParams.config.thinkingConfig, { thinkingLevel: 'minimal' });

    assert.equal(events.length, 1);
    const built = buildGeminiCompletionEvent(events[0]);
    assert.equal(built.outcome, 'success');
    assert.equal(built.suggestion_count, 3);
    assert.equal(built.finish_reason, 'STOP');
    assert.equal(built.total_token_count, 80);
    assert.equal(typeof built.first_suggestion_ms, 'number');
    assert.ok(built.first_suggestion_ms >= 0 && built.first_suggestion_ms <= built.duration_ms);
    assert.doesNotMatch(JSON.stringify(built), /dinner|downstairs|hands/i);
  });
});

const STREAM_FAILURE_CASES = [
  {
    name: 'blocked_response mid-stream after first suggestion',
    wantOutcome: 'blocked_response',
    stream: () => chunksFromArray([
      makeChunk('[{"translation":"First safe idea."},'),
      { text: '', candidates: [{ finishReason: 'SAFETY' }] },
    ]),
  },
  {
    name: 'empty_response',
    wantOutcome: 'empty_response',
    stream: () => chunksFromArray([makeFinalChunk('   ')]),
  },
  {
    name: 'json_parse_failure (unclosed array)',
    wantOutcome: 'json_parse_failure',
    stream: () => chunksFromArray([makeFinalChunk('[{"translation":"Only one"}')]),
  },
  {
    name: 'schema_failure (blank translation)',
    wantOutcome: 'schema_failure',
    stream: () => chunksFromArray([makeFinalChunk('[{"translation":"Valid one."},{"translation":"   "},{"translation":"Valid three."}]')]),
  },
  {
    name: 'schema_failure (non-array root)',
    wantOutcome: 'schema_failure',
    stream: () => chunksFromArray([makeFinalChunk('{"translation":"Not an array."}')]),
  },
  {
    name: 'output_count_failure (too few suggestions)',
    wantOutcome: 'output_count_failure',
    stream: () => chunksFromArray([makeFinalChunk('[{"translation":"One."},{"translation":"Two."}]')]),
  },
  {
    name: 'output_count_failure (too many suggestions for translate)',
    wantOutcome: 'output_count_failure',
    stream: () => chunksFromArray([makeFinalChunk('[{"translation":"One."},{"translation":"Two."},{"translation":"Three."},{"translation":"Four."},{"translation":"Five."}]')]),
  },
  {
    name: 'api_error mid-stream',
    wantOutcome: 'api_error',
    stream: () => (async function* () {
      yield makeChunk('[{"translation":"One."},');
      throw new Error('upstream 503 with secret prompt detail');
    })(),
  },
  {
    name: 'timeout error thrown by provider',
    wantOutcome: 'timeout',
    stream: () => Promise.reject(new Error('Request timed out.')),
  },
];

for (const [index, scenario] of STREAM_FAILURE_CASES.entries()) {
  test(`streaming emits terminal error event and exactly one telemetry event for ${scenario.name}`, async () => {
    await withStreamingServer({
      createGeminiClient: () => ({
        models: {
          generateContentStream: () => scenario.stream(),
        },
      }),
    }, async ({ events, port }) => {
      const response = await postNdjson(
        port,
        { mode: 'translate', text: 'Please put your shoes on.' },
        `198.51.100.${index + 10}`
      );

      assert.equal(response.statusCode, 200);
      const lastFrame = response.frames[response.frames.length - 1];
      assert.deepEqual(lastFrame, { type: 'error', error: 'AI translation unavailable.' });
      assert.equal(response.frames.some((f) => f.type === 'done'), false);

      assert.equal(events.length, 1);
      const built = buildGeminiCompletionEvent(events[0]);
      assert.equal(built.outcome, scenario.wantOutcome);
      assert.equal(built.suggestion_count, 0);
      assert.doesNotMatch(JSON.stringify(built), /secret prompt detail|shoes/i);
    });
  });
}

test('streaming enforces timeoutMs across mid-stream stalls and stops upstream iteration', async () => {
  let iteratorReturned = false;
  let capturedSignal = null;
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    await withStreamingServer({
      timeoutMs: 30,
      createGeminiClient: () => ({
        models: {
          generateContentStream: async (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            return {
              [Symbol.asyncIterator]() {
                let step = 0;
                return {
                  async next() {
                    step += 1;
                    if (step === 1) {
                      return { value: makeChunk('[{"translation":"First idea."},'), done: false };
                    }
                    return new Promise((_, reject) => {
                      capturedSignal?.addEventListener('abort', () => {
                        const err = new Error('Stream aborted');
                        err.name = 'AbortError';
                        reject(err);
                      }, { once: true });
                    });
                  },
                  async return() {
                    iteratorReturned = true;
                    return { value: undefined, done: true };
                  },
                };
              },
            };
          },
        },
      }),
    }, async ({ events, port }) => {
      const response = await postNdjson(
        port,
        { mode: 'translate', text: 'Please put your shoes on.' },
        '198.51.100.50'
      );

      assert.equal(response.frames[0].type, 'suggestion');
      assert.deepEqual(response.frames[response.frames.length - 1], {
        type: 'error',
        error: 'AI translation unavailable.',
      });
      assert.ok(capturedSignal instanceof AbortSignal, 'config.abortSignal must be passed to generateContentStream');
      assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on mid-stream timeout');
      assert.equal(iteratorReturned, true, 'upstream iterator.return() must be called on timeout');
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'timeout');
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('streaming aborts config.abortSignal when timeout fires before generateContentStream resolves', async () => {
  let capturedSignal = null;
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    await withStreamingServer({
      timeoutMs: 25,
      createGeminiClient: () => ({
        models: {
          generateContentStream: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                setTimeout(() => {
                  const err = new Error('Aborted before headers');
                  err.name = 'AbortError';
                  reject(err);
                }, 5);
              }, { once: true });
            });
          },
        },
      }),
    }, async ({ events, port }) => {
      const response = await postNdjson(
        port,
        { mode: 'translate', text: 'Please put your shoes on.' },
        '198.51.100.52'
      );

      assert.deepEqual(response.frames, [{ type: 'error', error: 'AI translation unavailable.' }]);
      assert.ok(capturedSignal instanceof AbortSignal);
      assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted when generateContentStream times out');
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'timeout');
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('streaming aborts config.abortSignal on client disconnect before generateContentStream resolves', async () => {
  let capturedSignal = null;
  let resolveStreamStarted;
  const streamStarted = new Promise((resolve) => { resolveStreamStarted = resolve; });
  let resolveSignalAborted;
  const signalAborted = new Promise((resolve) => { resolveSignalAborted = resolve; });
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    await withStreamingServer({
      createGeminiClient: () => ({
        models: {
          generateContentStream: (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            resolveStreamStarted();
            return new Promise((_, reject) => {
              capturedSignal?.addEventListener('abort', () => {
                resolveSignalAborted();
                const err = new Error('Aborted by client disconnect');
                err.name = 'AbortError';
                reject(err);
              }, { once: true });
            });
          },
        },
      }),
    }, async ({ events, port }) => {
      const payload = JSON.stringify({ mode: 'translate', text: 'Please put your shoes on.' });
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/api/translate',
        method: 'POST',
        headers: {
          accept: 'application/x-ndjson',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          'x-forwarded-for': '198.51.100.53',
        },
      });
      req.on('error', () => {});
      req.end(payload);

      await streamStarted;
      req.destroy();

      await Promise.race([
        signalAborted,
        new Promise((_, reject) => setTimeout(() => reject(new Error('abortSignal was not aborted after disconnect before stream resolved')), 500)),
      ]);
      assert.ok(capturedSignal instanceof AbortSignal);
      assert.equal(capturedSignal.aborted, true);

      // Give handler a tick to emit completion telemetry
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'client_aborted');
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('streaming skips flushHeaders and generateContentStream when res is already destroyed or closed', async () => {
  for (const state of [{ destroyed: true, writableEnded: false }, { closed: true, writableEnded: false }]) {
    let clientCalled = false;
    let streamCalled = false;
    let flushCalled = false;
    const handler = createGeminiTranslationHandler({
      geminiApiKey: 'test-key',
      geminiModelConfig: MODEL_CONFIG,
      geminiThinkingConfig: { thinkingLevel: 'minimal' },
      isDevChallengeBypassEnabled: true,
      createGeminiClient: () => {
        clientCalled = true;
        return {
          models: {
            generateContentStream: () => {
              streamCalled = true;
              throw new Error('should not be called');
            },
          },
        };
      },
    });

    const req = {
      body: { mode: 'translate', text: 'Please put your shoes on.' },
      headers: { accept: 'application/x-ndjson' },
      ip: '198.51.100.54',
      get(name) {
        return name.toLowerCase() === 'accept' ? 'application/x-ndjson' : undefined;
      },
    };
    const res = {
      ...state,
      status() { return this; },
      setHeader() {},
      flushHeaders() { flushCalled = true; },
      json() { return this; },
      write() { return true; },
      end() { this.writableEnded = true; },
      on() {},
      off() {},
    };

    await handler(req, res);
    assert.equal(clientCalled, false);
    assert.equal(flushCalled, false);
    assert.equal(streamCalled, false);
  }
});

test('streaming aborts config.abortSignal and calls iterator.return() on early blocked-chunk exit', async () => {
  let capturedSignal = null;
  let iteratorReturned = false;

  await withStreamingServer({
    createGeminiClient: () => ({
      models: {
        generateContentStream: async (params) => {
          capturedSignal = params?.config?.abortSignal ?? null;
          return {
            [Symbol.asyncIterator]() {
              let step = 0;
              return {
                async next() {
                  step += 1;
                  if (step === 1) {
                    return {
                      value: {
                        text: '',
                        candidates: [{ finishReason: 'SAFETY' }],
                      },
                      done: false,
                    };
                  }
                  return { value: undefined, done: true };
                },
                async return() {
                  iteratorReturned = true;
                  return { value: undefined, done: true };
                },
              };
            },
          };
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postNdjson(
      port,
      { mode: 'translate', text: 'Please put your shoes on.' },
      '198.51.100.55'
    );

    assert.deepEqual(response.frames, [{ type: 'error', error: 'AI translation unavailable.' }]);
    assert.ok(capturedSignal instanceof AbortSignal);
    assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on early blocked exit');
    assert.equal(iteratorReturned, true, 'iterator.return() must be called on early blocked exit');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'blocked_response');
  });
});

test('streaming stops upstream iteration and aborts config.abortSignal when the client aborts mid-stream', async () => {
  let iteratorReturned = false;
  let capturedSignal = null;
  let resolveReturned;
  const returnedPromise = new Promise((resolve) => { resolveReturned = resolve; });
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  try {
    await withStreamingServer({
      createGeminiClient: () => ({
        models: {
          generateContentStream: async (params) => {
            capturedSignal = params?.config?.abortSignal ?? null;
            return {
              [Symbol.asyncIterator]() {
                let step = 0;
                return {
                  async next() {
                    step += 1;
                    if (step === 1) {
                      return { value: makeChunk('[{"translation":"First idea."},'), done: false };
                    }
                    return new Promise((_, reject) => {
                      capturedSignal?.addEventListener('abort', () => {
                        const err = new Error('Mid-stream abort');
                        err.name = 'AbortError';
                        reject(err);
                      }, { once: true });
                    });
                  },
                  async return() {
                    iteratorReturned = true;
                    resolveReturned();
                    return { value: undefined, done: true };
                  },
                };
              },
            };
          },
        },
      }),
    }, async ({ events, port }) => {
      await new Promise((resolve, reject) => {
        const payload = JSON.stringify({ mode: 'translate', text: 'Please put your shoes on.' });
        const req = http.request({
          host: '127.0.0.1',
          port,
          path: '/api/translate',
          method: 'POST',
          headers: {
            accept: 'application/x-ndjson',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
            'x-forwarded-for': '198.51.100.51',
          },
        }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.on('error', (err) => {
          if (err.code === 'ECONNRESET') resolve();
          else reject(err);
        });
        req.end(payload);
      });

      await Promise.race([
        returnedPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('iterator.return() was not called after client abort')), 500)),
      ]);
      assert.ok(capturedSignal instanceof AbortSignal);
      assert.equal(capturedSignal.aborted, true, 'config.abortSignal must be aborted on mid-stream disconnect');
      assert.equal(iteratorReturned, true);
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'client_aborted');
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('getDeclarativeTranslations sends Accept: application/x-ndjson, invokes onSuggestion incrementally, handles mid-stream error, and falls back to JSON', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const originalConsoleError = console.error;
  console.error = () => {};

  const makeMemoryStorage = () => {
    const store = new Map();
    return {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  };

  try {
    const { getDeclarativeTranslations } = await vite.ssrLoadModule('/services/geminiService.ts');
    const encoder = new TextEncoder();

    // 1. Incremental NDJSON stream
    globalThis.localStorage = makeMemoryStorage();
    let capturedAccept = null;
    const incrementalArrivals = [];
    globalThis.fetch = async (url, init = {}) => {
      if (url === '/api/challenge') {
        return { ok: true, status: 200, json: async () => ({ challengeId: 'c-1' }) };
      }
      capturedAccept = init.headers?.Accept || init.headers?.accept;
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"type":"suggestion","index":0,"translation":"Card one."}\n{"type":"sug'));
          controller.enqueue(encoder.encode('gestion","index":1,"translation":"Card two."}\n{"type":"suggestion","index":2,"translation":"Card three."}\n{"type":"done","count":3}\n'));
          controller.close();
        },
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/x-ndjson; charset=utf-8' }),
        body,
      };
    };

    const results = await getDeclarativeTranslations({
      imperativeText: 'Brush your teeth',
      mode: 'translate',
      onSuggestion: (item, index) => incrementalArrivals.push({ index, translation: item.translation }),
    });

    assert.equal(capturedAccept, 'application/x-ndjson, application/json');
    assert.deepEqual(incrementalArrivals, [
      { index: 0, translation: 'Card one.' },
      { index: 1, translation: 'Card two.' },
      { index: 2, translation: 'Card three.' },
    ]);
    assert.equal(results.length, 3);
    assert.equal(results[0].translation, 'Card one.');

    // 2. Mid-stream error frame throws service_unavailable
    globalThis.localStorage = makeMemoryStorage();
    const partialArrivals = [];
    globalThis.fetch = async (url) => {
      if (url === '/api/challenge') {
        return { ok: true, status: 200, json: async () => ({ challengeId: 'c-2' }) };
      }
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"type":"suggestion","index":0,"translation":"Partial card."}\n'));
          controller.enqueue(encoder.encode('{"type":"error","error":"AI translation unavailable."}\n'));
          controller.close();
        },
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/x-ndjson; charset=utf-8' }),
        body,
      };
    };

    await assert.rejects(
      () => getDeclarativeTranslations({
        imperativeText: 'Brush your teeth',
        mode: 'translate',
        onSuggestion: (item) => partialArrivals.push(item.translation),
      }),
      (err) => {
        assert.equal(getTranslationErrorType(err), 'service_unavailable');
        assert.equal(err.message, 'AI translation unavailable.');
        return true;
      }
    );
    assert.deepEqual(partialArrivals, ['Partial card.']);

    // 3. JSON fallback (mock mode)
    globalThis.localStorage = makeMemoryStorage();
    globalThis.fetch = async (url) => {
      if (url === '/api/challenge') {
        return { ok: true, status: 200, json: async () => ({ challengeId: 'c-3' }) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
        json: async () => [{ translation: 'Mock JSON fallback.' }],
      };
    };

    const fallbackResults = await getDeclarativeTranslations({
      imperativeText: 'Brush your teeth',
      mode: 'translate',
    });
    assert.equal(fallbackResults.length, 1);
    assert.equal(fallbackResults[0].translation, 'Mock JSON fallback.');
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
    await vite.close();
  }
});

test('Translator tags streamed suggestions immediately, attributes mid-stream variation copies to pendingKind, and disables Shift it while initial stream loads', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // Streamed suggestions in onSuggestion callbacks carry immediate batchOrigin tags
  assert.match(source, /tagTranslationsWithBatchOrigin\(\[suggestion\],\s*'translate'\)/);
  assert.match(source, /tagTranslationsWithBatchOrigin\(\[suggestion\],\s*'more_ideas'\)/);

  // Mid-stream variation copies attribute telemetry to pendingKind instead of stale displayKind
  assert.match(
    source,
    /const activeVariationKind = streamingResults\.length > 0\s*\?\s*variationState\?\.pendingKind\s*:\s*variationState\?\.displayKind;/
  );
  assert.match(source, /onCopyTranslation\('variation',\s*activeVariationKind,\s*item\.batchOrigin\)/);
  assert.match(source, /variationKind:\s*activeVariationKind/);

  // Initial streaming cards keep Shift it disabled until activeRunSnapshot is finalized
  assert.match(source, /disableVariationControls=\{isLoading \|\| isActiveRunInterestMissing\}/);
});

test('createStreamingTranslationValidator rejects mismatched language on item 0 before emitting and on later items', () => {
  const inputText = 'Get your backpack and get your shoes on so we can get ready for school';

  const firstItemBad = createStreamingTranslationValidator({
    mode: 'translate',
    expectedLanguage: 'english',
    inputText,
    interest: 'Dinosaurs',
  });
  const badRes = firstItemBad.feed('[{"translation":"La mochila y los zapatos están listos para la escuela."},');
  assert.equal(badRes.ok, false);
  assert.equal(badRes.code, 'language_mismatch');
  assert.equal(firstItemBad.getAcceptedSuggestions().length, 0);

  const secondItemBad = createStreamingTranslationValidator({
    mode: 'translate',
    expectedLanguage: 'english',
    inputText,
    interest: 'Dinosaurs',
  });
  const goodFirst = secondItemBad.feed('[{"translation":"The backpack and shoes are waiting by the door like dinosaurs on standby."},');
  assert.equal(goodFirst.ok, true);
  assert.equal(goodFirst.suggestions.length, 1);
  const badSecond = secondItemBad.feed('{"translation":"Los zapatos están esperando cerca de la puerta."},');
  assert.equal(badSecond.ok, false);
  assert.equal(badSecond.code, 'language_mismatch');
});

test('streaming POST /api/translate retries once with corrective English prompt without leaking Spanish frames', async () => {
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);

  const capturedPrompts = [];
  const capturedSignals = [];
  const retryLogs = [];
  let attempt0Returned = false;

  try {
    await withStreamingServer({
      logLanguageMismatchRetry: (details) => retryLogs.push(details),
      createGeminiClient: () => ({
        models: {
          generateContentStream: async (params) => {
            const callIndex = capturedPrompts.length;
            capturedPrompts.push(params.contents);
            capturedSignals.push(params.config.abortSignal);
            if (callIndex === 0) {
              return {
                [Symbol.asyncIterator]() {
                  let step = 0;
                  return {
                    async next() {
                      step += 1;
                      if (step === 1) {
                        return {
                          value: makeChunk(
                            '[{"translation":"La mochila y los zapatos están listos para la escuela."},',
                            {
                              usageMetadata: {
                                promptTokenCount: 100,
                                candidatesTokenCount: 25,
                                thoughtsTokenCount: 0,
                                totalTokenCount: 125,
                              },
                            }
                          ),
                          done: false,
                        };
                      }
                      return { value: undefined, done: true };
                    },
                    async return() {
                      attempt0Returned = true;
                      return { value: undefined, done: true };
                    },
                  };
                },
              };
            }
            return chunksFromArray([
              makeChunk('[{"translation":"The backpack and shoes are waiting by the door like a dinosaur expedition prep."},'),
              makeChunk('{"translation":"I wonder if shoes or backpack come first before heading out like dinosaurs."},'),
              makeFinalChunk('{"translation":"Both backpack and shoes are ready for school when the dinosaur crew heads out."}]'),
            ]);
          },
        },
      }),
    }, async ({ events, port }) => {
      const response = await postNdjson(
        port,
        {
          mode: 'translate',
          text: 'Get your backpack and get your shoes on so we can get ready for school',
          tone: 'Interest Based',
          interest: 'Dinosaurs',
          demandSignals: ['imperative'],
        },
        '198.51.100.70'
      );

      assert.equal(response.statusCode, 200);
      assert.equal(capturedPrompts.length, 2);
      assert.match(capturedPrompts[0], /Write every suggestion in natural, everyday English\./);
      assert.match(capturedPrompts[1], /previous draft was not in English/i);
      assert.equal(capturedSignals[0].aborted, true, 'attempt 0 signal must be aborted on language mismatch retry');
      assert.equal(attempt0Returned, true, 'attempt 0 iterator.return() must be called on retry');
      assert.equal(capturedSignals[1].aborted, false, 'attempt 1 signal must remain active');

      // Zero Spanish frames leaked
      assert.doesNotMatch(JSON.stringify(response.frames), /mochila|zapatos|escuela/i);
      assert.equal(response.frames.length, 4);
      assert.equal(response.frames[3].type, 'done');
      assert.equal(response.frames[3].count, 3);

      // Exactly 1 completion event with merged usage metadata
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'success');
      assert.equal(events[0].suggestionCount, 3);
      assert.equal(events[0].usageMetadata.promptTokenCount, 142);
      assert.equal(events[0].usageMetadata.candidatesTokenCount, 63);
      assert.equal(events[0].usageMetadata.totalTokenCount, 205);

      // Privacy-safe retry warning logged once
      assert.equal(retryLogs.length, 1);
      assert.equal(retryLogs[0].expected_language, 'english');
      assert.doesNotMatch(JSON.stringify(retryLogs[0]), /backpack|mochila|Dinosaurs/i);
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});

test('streaming POST /api/translate fails cleanly after two mismatched attempts and does not retry after streaming starts', async () => {
  const retryLogs = [];
  await withStreamingServer({
    logLanguageMismatchRetry: (details) => retryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContentStream: () => chunksFromArray([
          makeFinalChunk('[{"translation":"La mochila y los zapatos están listos para la escuela."},{"translation":"Los dinosaurios esperan la mochila."},{"translation":"Vamos con los zapatos."}]'),
        ]),
      },
    }),
  }, async ({ events, port }) => {
    const response = await postNdjson(
      port,
      {
        mode: 'translate',
        text: 'Get your backpack and get your shoes on so we can get ready for school',
        tone: 'Interest Based',
        interest: 'Dinosaurs',
      },
      '198.51.100.71'
    );

    assert.deepEqual(response.frames, [{ type: 'error', error: 'AI translation unavailable.' }]);
    assert.equal(retryLogs.length, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'language_mismatch');
    assert.equal(events[0].suggestionCount, 0);
  });

  // Mid-stream drift after item 0 was already flushed must NOT retry
  const midStreamRetryLogs = [];
  let streamCalls = 0;
  await withStreamingServer({
    logLanguageMismatchRetry: (details) => midStreamRetryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContentStream: () => {
          streamCalls += 1;
          return chunksFromArray([
            makeChunk('[{"translation":"The backpack and shoes are waiting by the door like dinosaurs."},'),
            makeFinalChunk('{"translation":"La mochila y los zapatos están listos para la escuela."}]'),
          ]);
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postNdjson(
      port,
      {
        mode: 'translate',
        text: 'Get your backpack and get your shoes on so we can get ready for school',
        tone: 'Interest Based',
        interest: 'Dinosaurs',
      },
      '198.51.100.72'
    );

    assert.equal(streamCalls, 1);
    assert.equal(midStreamRetryLogs.length, 0);
    assert.equal(response.frames[0].type, 'suggestion');
    assert.deepEqual(response.frames[response.frames.length - 1], {
      type: 'error',
      error: 'AI translation unavailable.',
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'language_mismatch');
    assert.equal(events[0].suggestionCount, 0);
  });
});

test('streaming POST /api/translate preserves valid Dutch without retry and retries Dutch requests that drift to English', async () => {
  let dutchCalls = 0;
  const dutchRetryLogs = [];
  await withStreamingServer({
    logLanguageMismatchRetry: (details) => dutchRetryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContentStream: () => {
          dutchCalls += 1;
          return chunksFromArray([
            makeChunk('[{"translation":"Je schoenen staan al bij de deur klaar."},'),
            makeChunk('{"translation":"Ik vraag me af welke schoenen fijn voelen vandaag."},'),
            makeFinalChunk('{"translation":"De schoenen wachten bij de voordeur."}]'),
          ]);
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postNdjson(
      port,
      { mode: 'translate', text: 'Doe je schoenen aan' },
      '198.51.100.73'
    );
    assert.equal(dutchCalls, 1);
    assert.equal(dutchRetryLogs.length, 0);
    assert.equal(response.frames[response.frames.length - 1].type, 'done');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
  });

  const driftPrompts = [];
  const driftRetryLogs = [];
  await withStreamingServer({
    logLanguageMismatchRetry: (details) => driftRetryLogs.push(details),
    createGeminiClient: () => ({
      models: {
        generateContentStream: (params) => {
          const callIndex = driftPrompts.length;
          driftPrompts.push(params.contents);
          if (callIndex === 0) {
            return chunksFromArray([
              makeFinalChunk('[{"translation":"Your shoes are waiting right by the front door."},{"translation":"The shoes are ready when you are."},{"translation":"Shoes sit near the door."}]'),
            ]);
          }
          return chunksFromArray([
            makeChunk('[{"translation":"Je schoenen staan al bij de deur klaar."},'),
            makeChunk('{"translation":"De schoenen wachten bij de voordeur."},'),
            makeFinalChunk('{"translation":"Ik zet de schoenen klaar bij de deur."}]'),
          ]);
        },
      },
    }),
  }, async ({ events, port }) => {
    const response = await postNdjson(
      port,
      { mode: 'translate', text: 'Doe je schoenen aan' },
      '198.51.100.74'
    );
    assert.equal(driftPrompts.length, 2);
    assert.equal(driftRetryLogs.length, 1);
    assert.equal(driftRetryLogs[0].expected_language, 'non-english');
    assert.match(driftPrompts[1], /drifted out of the caregiver's input language/i);
    assert.equal(response.frames[response.frames.length - 1].type, 'done');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'success');
  });
});

test('streaming POST /api/translate enforces overall timeoutMs across language mismatch retry without unhandledRejection', async () => {
  const unhandled = [];
  const captureUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', captureUnhandled);
  let calls = 0;

  try {
    await withStreamingServer({
      timeoutMs: 40,
      logLanguageMismatchRetry: () => {},
      createGeminiClient: () => ({
        models: {
          generateContentStream: (params) => {
            calls += 1;
            if (calls === 1) {
              return chunksFromArray([
                makeChunk('[{"translation":"La mochila y los zapatos están listos para la escuela."},'),
              ]);
            }
            const signal = params?.config?.abortSignal;
            return new Promise((_, reject) => {
              signal?.addEventListener('abort', () => {
                const err = new Error('Retry timed out');
                err.name = 'AbortError';
                reject(err);
              }, { once: true });
            });
          },
        },
      }),
    }, async ({ events, port }) => {
      const response = await postNdjson(
        port,
        {
          mode: 'translate',
          text: 'Get your backpack and get your shoes on so we can get ready for school',
          tone: 'Interest Based',
          interest: 'Dinosaurs',
        },
        '198.51.100.75'
      );

      assert.equal(calls, 2);
      assert.deepEqual(response.frames, [{ type: 'error', error: 'AI translation unavailable.' }]);
      assert.equal(events.length, 1);
      assert.equal(events[0].outcome, 'timeout');
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`);
  } finally {
    process.off('unhandledRejection', captureUnhandled);
  }
});
