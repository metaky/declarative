import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import test from 'node:test';
import {
  findAvailablePort,
  requestHttp,
  startMockServer,
  stopServer,
} from '../test-helpers/serverHarness.mjs';

function requestJson(port, pathname, headers = {}) {
  return requestHttp(port, { method: 'GET', pathname, headers });
}

test('serves the exact non-model readiness response on the public API path before static serving', async () => {
  const { child, port } = await startMockServer();
  try {
    const response = await requestJson(port, '/api/healthz');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { status: 'ok', configuration: 'ready' });
    assert.equal(response.body, '{"status":"ok","configuration":"ready"}');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(response.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(response.headers['x-powered-by'], undefined);
  } finally {
    await stopServer(child);
  }
});

test('rejects missing production model configuration before serving traffic', async () => {
  const port = await findAvailablePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, GEMINI_MODEL_CONFIG: '', PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  const [exitCode] = await once(child, 'exit');

  assert.notEqual(exitCode, 0);
  assert.doesNotMatch(output, /Server listening on port/);
  assert.match(output, /GEMINI_MODEL_CONFIG.*required.*production/i);
});

test('blocks mixed-case cross-site API requests before handlers or rate limiters execute', async () => {
  const { child, port } = await startMockServer();
  try {
    const crossSiteCases = [
      { method: 'GET', pathname: '/API/challenge', headers: { 'Sec-Fetch-Site': 'cross-site' }, body: null },
      { method: 'POST', pathname: '/API/demand-radar', headers: { 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{"text":""}' },
      { method: 'POST', pathname: '/API/translate', headers: { 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' }, body: '{}' },
      { method: 'GET', pathname: '/Api/Challenge', headers: { 'Sec-Fetch-Site': 'cross-site' }, body: null },
    ];

    for (const testCase of crossSiteCases) {
      const response = await requestHttp(port, testCase);
      assert.equal(response.statusCode, 403, `Expected 403 for ${testCase.method} ${testCase.pathname}`);
      assert.deepEqual(JSON.parse(response.body), { error: 'Cross-site API requests are not permitted.' });
      assert.equal(response.headers.vary, 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');
      assert.equal(response.headers['x-content-type-options'], 'nosniff');
      assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
    }

    // Blocked cross-site requests must not consume the /api/challenge rate limit (30/min)
    for (let i = 0; i < 31; i += 1) {
      const blocked = await requestHttp(port, {
        method: 'GET',
        pathname: '/API/challenge',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(blocked.statusCode, 403);
    }

    const sameOriginChallenge = await requestHttp(port, {
      method: 'GET',
      pathname: '/api/challenge',
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(sameOriginChallenge.statusCode, 200);
    assert.match(String(sameOriginChallenge.headers.vary), /Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site/);
    assert.deepEqual(JSON.parse(sameOriginChallenge.body), { challengeBypassed: true });
  } finally {
    await stopServer(child);
  }
});

test('preserves case-insensitive /api/healthz exemption and returns JSON 404 for unknown mixed-case API routes', async () => {
  const { child, port } = await startMockServer();
  try {
    for (const pathname of ['/api/healthz', '/API/healthz', '/Api/Healthz']) {
      const response = await requestJson(port, pathname, { 'Sec-Fetch-Site': 'cross-site' });
      assert.equal(response.statusCode, 200, `Expected 200 for ${pathname}`);
      assert.deepEqual(JSON.parse(response.body), { status: 'ok', configuration: 'ready' });
    }

    for (const pathname of ['/API/unknown', '/API/unknown/']) {
      const response = await requestJson(port, pathname, { 'Sec-Fetch-Site': 'same-origin' });
      assert.equal(response.statusCode, 404, `Expected 404 JSON for ${pathname}`);
      assert.match(String(response.headers['content-type']), /application\/json/i);
      assert.deepEqual(JSON.parse(response.body), { error: 'Not Found' });
      assert.equal(response.headers.location, undefined);
      assert.match(String(response.headers.vary), /Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site/);
    }
  } finally {
    await stopServer(child);
  }
});
