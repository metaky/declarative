#!/usr/bin/env node
/**
 * Repeatable before-and-after streaming latency benchmark for POST /api/translate.
 * Compares buffered application/json (generateContent) vs streamed application/x-ndjson
 * (generateContentStream) on the same prompt set with realistic per-suggestion model pacing.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import express from 'express';
import { createGeminiTranslationHandler } from '../services/geminiTranslationHandler.js';
import { createDynamicCompressionMiddleware } from '../services/httpCompression.js';

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};

const PROMPT_FIXTURES = [
  {
    id: 'dinner',
    text: "Please come down and wash your hands. It's dinner time.",
    suggestions: [
      'Dinner is downstairs, and hands come before the table.',
      'The next part is coming down, washing hands, then dinner.',
      'Downstairs is the dinner spot, with handwashing first.',
      'I wonder what makes coming down, hands, and dinner feel easier.',
    ],
    // Simulated generation timings (ms per suggestion) reflecting ~1,200 ms total
    chunkDelaysMs: [320, 290, 300, 290],
  },
  {
    id: 'school',
    text: 'Get your backpack and get your shoes on so we can get ready for school',
    suggestions: [
      'Your backpack and shoes are by the door for heading to school.',
      'The next part of the morning is shoes and backpack before leaving.',
      'Everything for school is lined up by the hallway when you are ready.',
    ],
    chunkDelaysMs: [380, 360, 340],
  },
  {
    id: 'homework',
    text: 'You have a lot of homework tonight, so we need to get started now',
    suggestions: [
      'There is a bigger pile of homework tonight, and the desk is open whenever you want a starting spot.',
      'I notice there are a few assignments on the list for tonight.',
      'We can figure out which homework piece feels easiest to look at first.',
      'The homework folders are ready on the table when it feels doable to begin.',
    ],
    chunkDelaysMs: [350, 340, 330, 320],
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((err) => (err ? reject(err) : resolve())));
  return port;
}

function runRequest({ port, text, accept, ip }) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ mode: 'translate', text });
    const startedAt = performance.now();
    let firstSuggestionMs = null;
    let buffer = '';
    let suggestionCount = 0;

    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/translate',
      method: 'POST',
      headers: {
        accept,
        'accept-encoding': 'br, gzip',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'x-forwarded-for': ip,
      },
    }, (res) => {
      const isNdjson = String(res.headers['content-type'] || '').includes('application/x-ndjson');
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        if (isNdjson) {
          let nl = buffer.indexOf('\n');
          while (nl !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line) {
              const frame = JSON.parse(line);
              if (frame.type === 'suggestion') {
                suggestionCount += 1;
                if (firstSuggestionMs === null) {
                  firstSuggestionMs = performance.now() - startedAt;
                }
              }
            }
            nl = buffer.indexOf('\n');
          }
        }
      });
      res.on('end', () => {
        const totalMs = performance.now() - startedAt;
        if (!isNdjson) {
          const parsed = JSON.parse(buffer);
          suggestionCount = parsed.length;
          firstSuggestionMs = totalMs;
        }
        resolve({
          statusCode: res.statusCode,
          firstSuggestionMs: Math.round(firstSuggestionMs),
          totalMs: Math.round(totalMs),
          suggestionCount,
        });
      });
    });

    req.on('error', reject);
    req.end(payload);
  });
}

async function main() {
  const fixtureByText = new Map(PROMPT_FIXTURES.map((f) => [f.text, f]));
  const app = express();
  app.use(express.json());
  app.use(createDynamicCompressionMiddleware({ threshold: 1024 }));
  app.set('trust proxy', true);

  app.post('/api/translate', createGeminiTranslationHandler({
    geminiApiKey: 'benchmark-key',
    geminiModelConfig: MODEL_CONFIG,
    geminiThinkingConfig: { thinkingLevel: 'minimal' },
    isDevChallengeBypassEnabled: true,
    completionLogger: () => {},
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          const fixture = [...fixtureByText.values()].find((f) => params.contents.includes(f.text));
          const totalDelay = fixture.chunkDelaysMs.reduce((sum, d) => sum + d, 0);
          await sleep(totalDelay);
          return {
            text: JSON.stringify(fixture.suggestions.map((translation) => ({ translation }))),
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 90, totalTokenCount: 240 },
          };
        },
        generateContentStream: async (params) => {
          const fixture = [...fixtureByText.values()].find((f) => params.contents.includes(f.text));
          return (async function* () {
            for (let i = 0; i < fixture.suggestions.length; i += 1) {
              await sleep(fixture.chunkDelaysMs[i]);
              const prefix = i === 0 ? '[' : ',';
              const suffix = i === fixture.suggestions.length - 1 ? ']' : '';
              const chunkText = `${prefix}${JSON.stringify({ translation: fixture.suggestions[i] })}${suffix}`;
              const isLast = i === fixture.suggestions.length - 1;
              yield {
                text: chunkText,
                candidates: [{ finishReason: isLast ? 'STOP' : undefined }],
                ...(isLast ? { usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 90, totalTokenCount: 240 } } : {}),
              };
            }
          })();
        },
      },
    }),
  }));

  const server = app.listen(await findAvailablePort(), '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const jsonRuns = [];
    const ndjsonRuns = [];

    for (let i = 0; i < PROMPT_FIXTURES.length; i += 1) {
      const fixture = PROMPT_FIXTURES[i];
      const buffered = await runRequest({
        port,
        text: fixture.text,
        accept: 'application/json',
        ip: `192.0.2.${i + 1}`,
      });
      const streamed = await runRequest({
        port,
        text: fixture.text,
        accept: 'application/x-ndjson, application/json',
        ip: `192.0.2.${i + 50}`,
      });

      assert.equal(buffered.statusCode, 200);
      assert.equal(streamed.statusCode, 200);
      assert.equal(streamed.suggestionCount, buffered.suggestionCount);

      jsonRuns.push(buffered);
      ndjsonRuns.push(streamed);
    }

    const bufferedP50Ttfs = percentile(jsonRuns.map((r) => r.firstSuggestionMs), 50);
    const bufferedP50Total = percentile(jsonRuns.map((r) => r.totalMs), 50);
    const streamedP50Ttfs = percentile(ndjsonRuns.map((r) => r.firstSuggestionMs), 50);
    const streamedP50Total = percentile(ndjsonRuns.map((r) => r.totalMs), 50);
    const speedupRatio = Number((streamedP50Ttfs / bufferedP50Total).toFixed(2));

    console.log(JSON.stringify({
      promptsTested: PROMPT_FIXTURES.length,
      beforeBufferedJson: { p50FirstSuggestionMs: bufferedP50Ttfs, p50FullCompletionMs: bufferedP50Total },
      afterStreamedNdjson: { p50FirstSuggestionMs: streamedP50Ttfs, p50FullCompletionMs: streamedP50Total },
      firstSuggestionVsFullRatio: speedupRatio,
      reductionPercent: Math.round((1 - speedupRatio) * 100),
    }, null, 2));

    assert.ok(
      streamedP50Ttfs < bufferedP50Total * 0.5,
      `Expected streamed TTFS (${streamedP50Ttfs} ms) < 50% of buffered full p50 (${bufferedP50Total} ms)`
    );
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
