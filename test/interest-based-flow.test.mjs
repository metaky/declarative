import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer } from 'vite';

import { createGeminiTranslationHandler } from '../services/geminiTranslationHandler.js';
import { buildTranslationPrompt, buildVariationPrompt, getToneInstruction } from '../services/translationPrompt.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const POKEMON_TERMS = ['pokemon', 'trainer', 'poke-stop', 'gym', 'squirtle', 'pikachu'];

const MODEL_CONFIG = {
  id: 'gemini-3.5-flash-lite-minimal',
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'minimal',
};

const FOUR_SUGGESTIONS_TEXT = JSON.stringify([
  { translation: 'Dinner is ready downstairs whenever you want to wash hands.' },
  { translation: 'The sink is open before we head to the table.' },
  { translation: 'Downstairs has dinner warming up, with hands first.' },
  { translation: 'I am heading down to the table once hands are washed.' },
]);

const TWO_VARIATIONS_TEXT = JSON.stringify([
  { translation: 'Dinner is warming up downstairs whenever hands are ready.' },
  { translation: 'Hands first at the sink, then dinner downstairs.' },
]);

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

async function loadRecentInterestsModule() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await vite.ssrLoadModule('/services/recentInterestsStorage.ts');
  } finally {
    await vite.close();
  }
}

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
  return port;
}

function postJson(port, body, forwardedFor) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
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
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { responseBody += chunk; });
      response.on('end', () => resolve({ statusCode: response.statusCode, body: responseBody }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

test('recentInterestsStorage caps at 3 items, deduplicates case-insensitively, and ignores empty submissions', async () => {
  const { readRecentInterests, recordRecentInterest, RECENT_INTERESTS_KEY } = await loadRecentInterestsModule();
  const storage = createMemoryStorage();

  assert.deepEqual(readRecentInterests(storage), []);

  let list = recordRecentInterest('Minecraft', [], storage);
  assert.deepEqual(list, ['Minecraft']);

  list = recordRecentInterest('  Lego  ', list, storage);
  assert.deepEqual(list, ['Lego', 'Minecraft']);

  list = recordRecentInterest('Dinosaurs', list, storage);
  assert.deepEqual(list, ['Dinosaurs', 'Lego', 'Minecraft']);

  // Adding a 4th caps at 3 and drops the oldest
  list = recordRecentInterest('Trains', list, storage);
  assert.deepEqual(list, ['Trains', 'Dinosaurs', 'Lego']);

  // Case-insensitive dedupe moves the item to front with updated casing
  list = recordRecentInterest('lego', list, storage);
  assert.deepEqual(list, ['lego', 'Trains', 'Dinosaurs']);

  // Empty or whitespace-only submission does not overwrite stored list
  const unchanged = recordRecentInterest('   ', list, storage);
  assert.deepEqual(unchanged, ['lego', 'Trains', 'Dinosaurs']);
  assert.deepEqual(JSON.parse(storage.getItem(RECENT_INTERESTS_KEY)), ['lego', 'Trains', 'Dinosaurs']);
});

test('recentInterestsStorage surfaces legacy savedInterest as a recent chip when recentInterests is absent', async () => {
  const { readRecentInterests } = await loadRecentInterestsModule();
  const storage = createMemoryStorage({ savedInterest: 'Pokemon' });

  assert.deepEqual(readRecentInterests(storage), ['Pokemon']);
});

test('non-Pokemon Interest Based prompts contain zero Pokemon vocabulary and request 4 distinct suggestions', () => {
  const scenarios = [
    { text: 'Stop running in the house', interest: 'Minecraft' },
    { text: "Please come down and wash your hands. It's dinner time.", interest: 'Lego' },
    { text: 'Pick up your toys and put them away upstairs in your room', interest: 'Dinosaurs' },
    { text: 'Get your backpack and shoes on for school', interest: 'Trains' },
    { text: 'Brush your teeth before bed', interest: 'Art' },
    { text: 'Turn off the tablet now', interest: 'Animals' },
  ];

  for (const useFewerWords of [false, true]) {
    for (const { text, interest } of scenarios) {
      const prompt = buildTranslationPrompt({
        text,
        tone: 'Interest Based',
        interest,
        useFewerWords,
      });
      const lowerPrompt = prompt.toLowerCase();

      for (const term of POKEMON_TERMS) {
        assert.equal(
          lowerPrompt.includes(term),
          false,
          `Expected non-Pokemon prompt for "${interest}" (fewerWords=${useFewerWords}) not to contain "${term}"`
        );
      }

      assert.match(
        prompt,
        /Return 4 strong, distinct suggestions\./,
        `Expected Interest Based prompt for "${interest}" to request 4 strong, distinct suggestions`
      );
      assert.doesNotMatch(
        prompt,
        /Prefer returning exactly 3 strong suggestions/,
        'Prompt should no longer ask for exactly 3 suggestions'
      );
    }
  }
});

test('Pokemon Interest Based prompts retain Pokemon-specific guidance behind isPokemonInterest', () => {
  const prompt = buildTranslationPrompt({
    text: "Please come down and wash your hands. It's dinner time.",
    tone: 'Interest Based',
    interest: 'Pokemon',
    useFewerWords: false,
  });

  assert.match(prompt, /Squirtle/);
  assert.match(prompt, /Poke-stop/);
  assert.match(prompt, /Return 4 strong, distinct suggestions\./);
});

test('empty Interest Based prompt uses Default-style fallback without Pokemon terms', () => {
  const toneInstruction = getToneInstruction('Interest Based', '');
  assert.match(toneInstruction, /Fall back to natural, warm, low-pressure Default wording/i);

  const prompt = buildTranslationPrompt({
    text: "Please come down and wash your hands. It's dinner time.",
    tone: 'Interest Based',
    interest: '',
    useFewerWords: true,
  });
  const lowerPrompt = prompt.toLowerCase();
  for (const term of POKEMON_TERMS) {
    assert.equal(lowerPrompt.includes(term), false, `Empty-interest prompt must not contain "${term}"`);
  }
  assert.match(prompt, /No interest was entered, so do not force an Interest Based frame/);

  const variationPrompt = buildVariationPrompt({
    text: "Please come down and wash your hands. It's dinner time.",
    sourceTranslation: 'Dinner is ready downstairs once hands are washed.',
    variationKind: 'warmer',
    tone: 'Interest Based',
    interest: '',
    useFewerWords: false,
  });
  assert.match(variationPrompt, /Fall back to natural, warm, low-pressure Default wording/i);
});

test('POST /api/translate accepts empty interest for Interest Based tone and returns HTTP 200 with 3-4 suggestions', async () => {
  const capturedPrompts = [];
  const app = express();
  app.use(express.json());
  app.set('trust proxy', true);
  app.post('/api/translate', createGeminiTranslationHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: MODEL_CONFIG,
    geminiThinkingConfig: { thinkingBudget: 0 },
    isDevChallengeBypassEnabled: true,
    completionLogger: () => {},
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          capturedPrompts.push(params.contents);
          const isVariation = typeof params.contents === 'string' && params.contents.includes('Refine one existing declarative suggestion');
          return {
            text: isVariation ? TWO_VARIATIONS_TEXT : FOUR_SUGGESTIONS_TEXT,
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 20, totalTokenCount: 40 },
          };
        },
      },
    }),
  }));

  const server = app.listen(await findAvailablePort(), '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const translateRes = await postJson(port, {
      mode: 'translate',
      text: "Please come down and wash your hands. It's dinner time.",
      tone: 'Interest Based',
      interest: '',
    }, '203.0.113.80');
    assert.equal(translateRes.statusCode, 200);
    const translateBody = JSON.parse(translateRes.body);
    assert.ok(translateBody.length >= 3 && translateBody.length <= 4);
    assert.match(capturedPrompts[0], /Fall back to natural, warm, low-pressure Default wording/i);

    const variationRes = await postJson(port, {
      mode: 'variation',
      text: "Please come down and wash your hands. It's dinner time.",
      tone: 'Interest Based',
      interest: '   ',
      sourceTranslation: { translation: 'Dinner is ready downstairs whenever you want to wash hands.' },
      variationKind: 'warmer',
    }, '203.0.113.81');
    assert.equal(variationRes.statusCode, 200);
    assert.equal(JSON.parse(variationRes.body).length, 2);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('Translator removes empty-interest lock and preserves PostHog masking on interest input and recent chips', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  assert.doesNotMatch(source, /isInterestBasedMissingInterest/);
  assert.doesNotMatch(source, /localStorage\.setItem\(['"]savedInterest['"]/);
  assert.match(source, /readRecentInterests/);
  assert.match(source, /recordRecentInterest/);
  assert.match(source, /aria-label="Clear interest"/);
  assert.match(source, /Optional: pick or type an interest, or leave it blank for general declarative ideas\./);

  // Verify PostHog privacy attributes exist on both interest input and recent interest chips
  const interestInputBlock = source.match(/id="interest-based-input"[\s\S]*?\/>/);
  assert.ok(interestInputBlock, 'Expected interest input element');
  assert.match(interestInputBlock[0], /data-ph-mask="true"/);
  assert.match(interestInputBlock[0], /ph-no-capture/);

  const recentChipsBlock = source.match(/aria-label="Recent interests"[\s\S]*?<\/div>/);
  assert.ok(recentChipsBlock, 'Expected recent interests chip container');
  assert.match(recentChipsBlock[0], /data-ph-mask="true"/);
  assert.match(recentChipsBlock[0], /ph-no-capture/);
});
