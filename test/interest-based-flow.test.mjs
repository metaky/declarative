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

test('non-Pokemon Interest Based prompts contain zero Pokemon vocabulary and prefer 3 strong suggestions without conflicting with variations', () => {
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
        /prefer returning exactly 3 strong suggestions over adding a fourth weak filler suggestion/i,
        `Expected Interest Based prompt for "${interest}" to prefer 3 strong suggestions`
      );
      assert.doesNotMatch(
        prompt,
        /Return 4 strong, distinct suggestions\./,
        'Prompt should not force 4 suggestions'
      );

      const variationPrompt = buildVariationPrompt({
        text,
        sourceTranslation: 'Placeholder source translation.',
        variationKind: 'warmer',
        tone: 'Interest Based',
        interest,
        useFewerWords,
      });
      assert.doesNotMatch(
        variationPrompt,
        /Return 4|exactly 3/,
        'Variation prompt should not contain conflicting translation count instructions'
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
  assert.match(prompt, /prefer returning exactly 3 strong suggestions over adding a fourth weak filler suggestion/i);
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

test('POST /api/translate enforces zero-token guard for empty Interest Based requests', async () => {
  const capturedPrompts = [];
  const app = express();
  app.use(express.json());
  app.set('trust proxy', true);
  app.post('/api/translate', createGeminiTranslationHandler({
    geminiApiKey: 'test-key',
    geminiModelConfig: MODEL_CONFIG,
    geminiThinkingConfig: { thinkingLevel: 'minimal' },
    isDevChallengeBypassEnabled: true,
    completionLogger: () => {},
    createGeminiClient: () => ({
      models: {
        generateContent: async (params) => {
          capturedPrompts.push(params.contents);
          return {
            text: '[]',
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 0, candidatesTokenCount: 0, totalTokenCount: 0 },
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
    assert.equal(translateRes.statusCode, 400);
    assert.deepEqual(JSON.parse(translateRes.body), {
      error: 'Interest Based ideas need an entered interest.',
    });

    const variationRes = await postJson(port, {
      mode: 'variation',
      text: "Please come down and wash your hands. It's dinner time.",
      tone: 'Interest Based',
      interest: '   ',
      sourceTranslation: { translation: 'Dinner is ready downstairs whenever you want to wash hands.' },
      variationKind: 'warmer',
    }, '203.0.113.81');
    assert.equal(variationRes.statusCode, 400);
    assert.deepEqual(JSON.parse(variationRes.body), {
      error: 'Interest Based ideas need an entered interest.',
    });

    assert.equal(capturedPrompts.length, 0, 'Zero-token guard must reject before calling Gemini');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('Translator keeps zero-token guard, gates autofocus to fine pointers, conditionally renders clear button, and preserves PostHog masking', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  assert.match(source, /isInterestBasedMissingInterest/);
  assert.doesNotMatch(source, /localStorage\.setItem\(['"]savedInterest['"]/);
  assert.match(source, /readRecentInterests/);
  assert.match(source, /recordRecentInterest/);
  assert.match(source, /\(pointer:\s*fine\)/);
  assert.match(source, /\{interest\.length > 0 && \(\s*<button[\s\S]*?aria-label="Clear interest"/);
  assert.match(source, /Pick or type an interest to get Interest Based ideas\./);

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

test('resolveRestoredInterestOnToneSelect auto-restores recentInterests[0] only when switching to Interest Based with empty interest', async () => {
  const { resolveRestoredInterestOnToneSelect } = await loadRecentInterestsModule();

  // Switching to Interest Based with empty interest and saved recents restores recentInterests[0]
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: ['Minecraft', 'Dinosaurs'],
    }),
    { interest: 'Minecraft', wasAutoRestored: true }
  );

  // Whitespace-only interest also auto-restores
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Humorous',
      currentInterest: '   ',
      recentInterests: ['Lego'],
    }),
    { interest: 'Lego', wasAutoRestored: true }
  );

  // Preserves existing non-empty interest without marking auto-restored
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: 'Trains',
      recentInterests: ['Minecraft'],
    }),
    { interest: 'Trains', wasAutoRestored: false }
  );

  // Does not auto-restore when already on Interest Based (e.g. after explicit clear)
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Interest Based',
      currentInterest: '',
      recentInterests: ['Minecraft'],
    }),
    { interest: '', wasAutoRestored: false }
  );

  // Does not auto-restore when switching to another tone or when recents are empty
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Equalizing',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: ['Minecraft'],
    }),
    { interest: '', wasAutoRestored: false }
  );

  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: [],
    }),
    { interest: '', wasAutoRestored: false }
  );

  // Respects explicit clear across tone toggles until user sets a new interest
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: ['Minecraft'],
      hasExplicitlyClearedInterest: true,
    }),
    { interest: '', wasAutoRestored: false }
  );

  // Skips whitespace-only entries in recentInterests
  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: ['   ', 'Lego'],
    }),
    { interest: 'Lego', wasAutoRestored: true }
  );

  assert.deepEqual(
    resolveRestoredInterestOnToneSelect({
      nextTone: 'Interest Based',
      currentTone: 'Default',
      currentInterest: '',
      recentInterests: ['   '],
    }),
    { interest: '', wasAutoRestored: false }
  );
});

test('Translator auto-restores recent interest, smooth-scrolls on touch devices, guides submit CTA, and places inline hint above chips', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // Auto-restore, explicit clear tracking, and telemetry with effective interest
  assert.match(source, /resolveRestoredInterestOnToneSelect/);
  assert.match(source, /Using your last interest\. Tap another or clear to change\./);
  assert.match(source, /getCommonTelemetry\(toneName,\s*useFewerWords,\s*effectiveInterest\)/);
  assert.match(source, /hasExplicitlyClearedInterest:\s*hasExplicitlyClearedInterestRef\.current/);
  assert.match(source, /const handleClearInterest = useCallback\(\(\) => \{[\s\S]*?hasExplicitlyClearedInterestRef\.current = true;/);

  // Touch smooth scroll respecting prefers-reduced-motion with sticky-header/CTA clearance
  assert.match(source, /prefers-reduced-motion:\s*reduce/);
  assert.match(source, /interestPickerRef\.current\?\.scrollIntoView\(\{\s*behavior:\s*prefersReducedMotion\(\)\s*\?\s*'auto'\s*:\s*'smooth',\s*block:\s*'nearest'/);
  assert.match(source, /shouldScrollToInterestPickerRef\.current\s*=\s*!isFinePointer;/);
  assert.match(source, /scroll-mt-28 scroll-mb-24/);

  // Guided CTA enabled for inline, stale-results banner, and sticky PrimaryButtons when Interest Based is missing an interest
  assert.match(source, /const isGuidedInterestCta = isOnline && Boolean\(inputValue\.trim\(\)\) && !isLoading && isInterestBasedMissingInterest;/);
  assert.match(source, /const canActivatePrimarySubmit = canSubmitInitialTranslation \|\| isGuidedInterestCta;/);
  const guidedCtaLabelMatches = source.match(/Pick an interest to get ideas/g) || [];
  assert.equal(guidedCtaLabelMatches.length, 3, 'Expected inline, stale-results banner, and sticky buttons to use guided CTA label');
  const gatedCaptureMatches = source.match(/\{\.\.\.\(isGuidedInterestCta \? \{\} : getTranslatorCaptureAttributes\('get_ideas', \{ trigger: '(?:button|sticky_button)' \}\)\)\}/g) || [];
  assert.equal(gatedCaptureMatches.length, 3, 'Expected PostHog get_ideas capture attributes to be omitted when guided CTA is active');
  assert.match(source, /handleGuideToInterestPicker/);
  assert.match(source, /if \(supportsFinePointer\(\)\) \{\s*interestInputRef\.current\?\.focus\(\{\s*preventScroll:\s*true\s*\}\);/);
  assert.match(source, /announcePolite\('Pick or type an interest to get Interest Based ideas\.'\)/);
  const enterGuidedMatches = source.match(/if \(isGuidedInterestCta\) \{\s*handleGuideToInterestPicker\(\);\s*\} else \{\s*handleTranslate\('enter_key'\);\s*\}/g) || [];
  assert.equal(enterGuidedMatches.length, 2, 'Expected both Enter handlers to guide when interest is missing');

  // Higher-contrast inline hint placed directly beneath input and before Recent / Try chips
  const inputIdx = source.indexOf('id="interest-based-input"');
  const guidanceIdx = source.indexOf('id={interestGuidanceId}');
  const recentChipsIdx = source.indexOf('aria-label="Recent interests"');
  const starterChipsIdx = source.indexOf('aria-label="Starter interests"');
  assert.ok(
    inputIdx !== -1 && guidanceIdx > inputIdx && recentChipsIdx > guidanceIdx && starterChipsIdx > recentChipsIdx,
    'Expected interest guidance copy to be placed directly beneath the interest input and before Recent/Try chips'
  );
});
