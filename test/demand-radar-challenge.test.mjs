import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import express from 'express';
import { createGeminiDemandRadarHandler } from '../services/geminiDemandRadarHandler.js';
import { CHALLENGE_KEY_PREFIX } from '../services/challengeVerification.js';

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};

const VALID_SIGNALS_RESPONSE = JSON.stringify([
  {
    phrase: 'You must finish this',
    category: 'imperative',
    severity: 'strong',
    note: 'Direct obligation phrasing can trigger a threat response.',
  },
]);

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
  return port;
}

function postDemandRadar(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/demand-radar',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        ...headers,
      },
    }, (response) => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { responseBody += chunk; });
      response.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(responseBody);
        } catch {
          json = null;
        }
        resolve({ statusCode: response.statusCode, body: responseBody, json });
      });
    });
    request.on('error', reject);
    request.end(payload);
  });
}

function createInMemoryRedis(initialTokens = []) {
  const store = new Set(initialTokens.map((token) => `${CHALLENGE_KEY_PREFIX}${token}`));
  const deletedKeys = [];
  return {
    deletedKeys,
    async del(key) {
      deletedKeys.push(key);
      if (store.has(key)) {
        store.delete(key);
        return 1;
      }
      return 0;
    },
  };
}

async function withDemandRadarServer(options, run) {
  let geminiCalls = 0;
  const app = express();
  app.use(express.json());
  app.set('trust proxy', true);
  app.post('/api/demand-radar', createGeminiDemandRadarHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: MODEL_CONFIG,
    geminiThinkingConfig: { thinkingBudget: 0 },
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalls += 1;
          return { text: VALID_SIGNALS_RESPONSE };
        },
      },
    }),
    ...options,
  }));

  const server = app.listen(await findAvailablePort(), '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    await run({ port, getGeminiCalls: () => geminiCalls });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test('POST /api/demand-radar returns 403 when x-challenge-id is missing', async () => {
  const redis = createInMemoryRedis(['valid-token']);
  await withDemandRadarServer({ redis, isDevChallengeBypassEnabled: false }, async ({ port, getGeminiCalls }) => {
    const res = await postDemandRadar(port, { text: 'You must finish this' });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json?.error, 'Access denied. Please use the official website.');
    assert.equal(getGeminiCalls(), 0);
    assert.equal(redis.deletedKeys.length, 0);
  });
});

test('POST /api/demand-radar returns 403 when x-challenge-id is whitespace or exceeds 64 characters', async () => {
  const redis = createInMemoryRedis(['valid-token']);
  await withDemandRadarServer({ redis, isDevChallengeBypassEnabled: false }, async ({ port, getGeminiCalls }) => {
    const whitespaceRes = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': '   ' }
    );
    assert.equal(whitespaceRes.statusCode, 403);

    const longRes = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': 'a'.repeat(65) }
    );
    assert.equal(longRes.statusCode, 403);
    assert.equal(getGeminiCalls(), 0);
    assert.equal(redis.deletedKeys.length, 0);
  });
});

test('POST /api/demand-radar fails closed with 403 when Redis is not configured even in mock/placeholder mode', async () => {
  await withDemandRadarServer(
    {
      redis: null,
      isDevChallengeBypassEnabled: false,
      isMockTranslationMode: true,
      geminiApiKey: 'PLACEHOLDER_API_KEY',
    },
    async ({ port, getGeminiCalls }) => {
      const res = await postDemandRadar(
        port,
        { text: 'You must finish this' },
        { 'x-challenge-id': 'some-token' }
      );
      assert.equal(res.statusCode, 403);
      assert.equal(res.json?.error, 'Access denied. Please use the official website.');
      assert.equal(getGeminiCalls(), 0);
    }
  );
});

test('POST /api/demand-radar returns 403 when Redis throws during verification', async () => {
  const failingRedis = {
    async del() {
      throw new Error('Redis connection refused');
    },
  };

  await withDemandRadarServer(
    { redis: failingRedis, isDevChallengeBypassEnabled: false },
    async ({ port, getGeminiCalls }) => {
      const res = await postDemandRadar(
        port,
        { text: 'You must finish this' },
        { 'x-challenge-id': 'valid-token' }
      );
      assert.equal(res.statusCode, 403);
      assert.equal(res.json?.error, 'Security verification failed.');
      assert.equal(getGeminiCalls(), 0);
    }
  );
});

test('POST /api/demand-radar consumes valid one-time token once and rejects replay with 403', async () => {
  const token = 'one-time-token-123';
  const redis = createInMemoryRedis([token]);

  await withDemandRadarServer({ redis, isDevChallengeBypassEnabled: false }, async ({ port, getGeminiCalls }) => {
    const first = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': token }
    );
    assert.equal(first.statusCode, 200);
    assert.equal(Array.isArray(first.json?.signals), true);
    assert.equal(first.json.signals.length, 1);
    assert.equal(first.json.signals[0].phrase, 'You must finish this');
    assert.equal(getGeminiCalls(), 1);
    assert.deepEqual(redis.deletedKeys, [`${CHALLENGE_KEY_PREFIX}${token}`]);

    // Replay with the exact same token must fail closed
    const replay = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': token }
    );
    assert.equal(replay.statusCode, 403);
    assert.equal(replay.json?.error, 'Invalid or expired session. Please refresh the page.');
    assert.equal(getGeminiCalls(), 1);
  });
});

test('POST /api/demand-radar succeeds without token or Redis when isDevChallengeBypassEnabled is true', async () => {
  await withDemandRadarServer(
    { redis: null, isDevChallengeBypassEnabled: true },
    async ({ port, getGeminiCalls }) => {
      const res = await postDemandRadar(port, { text: 'You must finish this' });
      assert.equal(res.statusCode, 200);
      assert.equal(Array.isArray(res.json?.signals), true);
      assert.equal(res.json.signals.length, 1);
      assert.equal(getGeminiCalls(), 1);
    }
  );
});

test('POST /api/demand-radar rejects missing or invalid challenge token before reading Redis cache', async () => {
  const token = 'cache-guard-token';
  const cacheStore = new Map();
  let getCalls = 0;
  const redis = {
    async del(key) {
      if (key === `${CHALLENGE_KEY_PREFIX}${token}`) {
        return cacheStore.delete(key) ? 1 : 0;
      }
      return 0;
    },
    async get(key) {
      getCalls += 1;
      return cacheStore.has(key) ? cacheStore.get(key) : null;
    },
    async set(key, value) {
      cacheStore.set(key, value);
      return 'OK';
    },
  };
  cacheStore.set(`${CHALLENGE_KEY_PREFIX}${token}`, 'valid');

  await withDemandRadarServer({ redis, isDevChallengeBypassEnabled: false }, async ({ port, getGeminiCalls }) => {
    // Populate cache with valid token
    const first = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': token }
    );
    assert.equal(first.statusCode, 200);
    assert.equal(getGeminiCalls(), 1);
    const getsAfterFirst = getCalls;

    // Missing token must fail with 403 before touching Redis cache
    const unauth = await postDemandRadar(port, { text: 'You must finish this' });
    assert.equal(unauth.statusCode, 403);
    assert.equal(getCalls, getsAfterFirst);
    assert.equal(getGeminiCalls(), 1);

    // Replayed/invalid token must also fail with 403 before touching Redis cache
    const replayed = await postDemandRadar(
      port,
      { text: 'You must finish this' },
      { 'x-challenge-id': token }
    );
    assert.equal(replayed.statusCode, 403);
    assert.equal(getCalls, getsAfterFirst);
    assert.equal(getGeminiCalls(), 1);
  });
});

test('POST /api/demand-radar enforces rate limits before consuming Redis challenge tokens', async () => {
  const token = 'rate-limit-guard-token';
  const redis = createInMemoryRedis([token]);
  await withDemandRadarServer(
    {
      redis,
      isDevChallengeBypassEnabled: false,
      checkRateLimitFn: () => ({ limited: true, wait: 15 }),
    },
    async ({ port, getGeminiCalls }) => {
      const res = await postDemandRadar(
        port,
        { text: 'You must finish this' },
        { 'x-challenge-id': token }
      );
      assert.equal(res.statusCode, 429);
      assert.equal(redis.deletedKeys.length, 0);
      assert.equal(getGeminiCalls(), 0);
    }
  );
});
