import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { getTranslatorCaptureAttributes } from '../services/analytics.ts';
import { scanDemand } from '../services/demandRadar.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function withViteSsr(fn) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await fn(vite);
  } finally {
    await vite.close();
  }
}

test('getTranslatorCaptureAttributes returns canonical PostHog attributes without free-text', () => {
  assert.deepEqual(getTranslatorCaptureAttributes('get_ideas', { trigger: 'button' }), {
    'data-ph-capture-attribute-action': 'get_ideas',
    'data-ph-capture-attribute-trigger': 'button',
  });

  assert.deepEqual(getTranslatorCaptureAttributes('tone_select', { tone: 'Humorous' }), {
    'data-ph-capture-attribute-action': 'tone_select',
    'data-ph-capture-attribute-tone': 'Humorous',
  });

  assert.deepEqual(getTranslatorCaptureAttributes('variation_select', { variationKind: 'warmer' }), {
    'data-ph-capture-attribute-action': 'variation_select',
    'data-ph-capture-attribute-variation-kind': 'warmer',
  });
});

test('DemandRadarPanel renders English-only notice instead of Subtle / Unscored for Dutch and other Latin-script non-English inputs', async () => {
  await withViteSsr(async (vite) => {
    const { DemandRadarPanel } = await vite.ssrLoadModule('/components/DemandRadarPanel.tsx');

    const nonEnglishInputs = [
      'Doe je schoenen aan',
      'Ruim je speelgoed op in je kamer',
      'Zieh deine Schuhe an',
      'Mets tes chaussures',
      'Ponte los zapatos',
      'Tag dine sko på',
    ];

    for (const inputText of nonEnglishInputs) {
      const result = scanDemand(inputText);
      assert.equal(result.isNonEnglish, true);

      const html = renderToStaticMarkup(
        React.createElement(DemandRadarPanel, {
          result,
          inputText,
          onIgnoreSignal: () => {},
        })
      );

      assert.match(html, /Demand Radar: English only for now/);
      assert.doesNotMatch(html, /Subtle \/ Unscored/);
    }
  });
});

test('Translator exposes canonical non-translated PostHog capture attributes and preserves privacy masking', async () => {
  await withViteSsr(async (vite) => {
    const { Translator } = await vite.ssrLoadModule('/components/Translator.tsx');
    const html = renderToStaticMarkup(
      React.createElement(Translator, {
        history: [],
        onHistorySave: () => {},
        onClearHistory: () => {},
      })
    );

    assert.match(html, /data-ph-capture-attribute-action="get_ideas"/);
    assert.match(html, /data-ph-capture-attribute-trigger="button"/);
    assert.match(html, /data-ph-capture-attribute-action="tone_select"/);
    assert.match(html, /data-ph-capture-attribute-tone="Default"/);
    assert.match(html, /data-ph-capture-attribute-tone="Straightforward"/);
    assert.match(html, /data-ph-capture-attribute-tone="Humorous"/);
    assert.match(html, /data-ph-capture-attribute-tone="Equalizing"/);
    assert.match(html, /data-ph-capture-attribute-tone="Interest Based"/);
    assert.match(html, /data-ph-capture-attribute-action="toggle_fewer_words"/);
    assert.match(html, /data-ph-capture-attribute-action="example_prompt_select"/);
    assert.match(html, /data-ph-capture-attribute-action="open_history"/);
  });

  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');
  assert.match(source, /getTranslatorCaptureAttributes\('variation_select',\s*\{\s*variationKind:\s*kind\s*\}\)/);
  assert.match(source, /getTranslatorCaptureAttributes\('get_more_ideas'\)/);
  assert.match(source, /getTranslatorCaptureAttributes\('copy_translation',\s*\{\s*source:\s*'primary'\s*\}\)/);
  assert.match(source, /getTranslatorCaptureAttributes\('get_ideas',\s*\{\s*trigger:\s*'sticky_button'\s*\}\)/);

  // Privacy guard: capture attributes must never reference caregiver free-text fields
  assert.doesNotMatch(source, /data-ph-capture-attribute-[^=]+=\{(?:inputValue|interest|item\.translation|imperativeText)/);
  assert.doesNotMatch(source, /getTranslatorCaptureAttributes\([^)]*(?:inputValue|imperativeText|item\.translation|variation\.translation)/);
});

test('translatorTelemetry builders enforce schema parity across submitted/completed, variation requested/cache_hit, and translation_copied without leaking free text', async () => {
  await withViteSsr(async (vite) => {
    const telemetryMod = await vite.ssrLoadModule('/services/translatorTelemetry.ts');
    const rephraseMod = await vite.ssrLoadModule('/services/rephraseTelemetry.ts');

    const secretPrompt = 'Tommy please put away the secret Minecraft Lego castle before dinner';
    const secretInterest = 'Super Secret Roblox Obby';

    const segmentation = telemetryMod.buildPromptSegmentationProps({
      imperativeText: secretPrompt,
      tone: 'Interest Based',
      useFewerWords: true,
      interest: secretInterest,
      demandSignalCategories: ['imperative', 'urgency'],
      isExamplePrompt: false,
    });

    const SEGMENTATION_KEYS = [
      'tone',
      'use_fewer_words',
      'has_interest',
      'input_word_count_bucket',
      'demand_signal_categories',
      'is_example_prompt',
    ];

    assert.deepEqual(Object.keys(segmentation), SEGMENTATION_KEYS);
    assert.deepEqual(segmentation, {
      tone: 'Interest Based',
      use_fewer_words: true,
      has_interest: true,
      input_word_count_bucket: '6_15',
      demand_signal_categories: ['imperative', 'urgency'],
      is_example_prompt: false,
    });

    const rephraseTelemetry = rephraseMod.evaluateRephraseTelemetry(
      {
        text: 'Tommy put away the secret Minecraft Lego castle now',
        tone: 'Default',
        useFewerWords: false,
        submittedAt: 10_000,
      },
      {
        text: secretPrompt,
        tone: 'Interest Based',
        useFewerWords: true,
        interest: secretInterest,
        submittedAt: 22_000,
      }
    );

    const submitted = telemetryMod.buildTranslationSubmittedProps({
      trigger: 'button',
      segmentation,
      rephraseTelemetry,
    });

    const completedSuccess = telemetryMod.buildTranslationCompletedProps({
      outcome: 'success',
      trigger: 'button',
      segmentation,
      suggestionCount: 3,
      avgOutputWordCount: 8.5,
      durationMs: 1420,
      rephraseTelemetry,
    });

    const completedError = telemetryMod.buildTranslationCompletedProps({
      outcome: 'error',
      trigger: 'enter_key',
      segmentation,
      suggestionCount: 0,
      avgOutputWordCount: null,
      durationMs: -5,
      rephraseTelemetry,
      errorType: 'rate_limited',
    });

    // translation_completed must carry all RephraseTelemetry fields matching translation_submitted
    for (const key of Object.keys(rephraseTelemetry)) {
      assert.equal(completedSuccess[key], submitted[key], `Expected translation_completed success to include ${key}`);
      assert.equal(completedError[key], submitted[key], `Expected translation_completed error to include ${key}`);
    }
    assert.equal(completedSuccess.changed_tone, true);
    assert.equal(completedSuccess.changed_fewer_words, true);
    assert.equal(completedSuccess.changed_interest, true);
    assert.equal(completedSuccess.previous_tone, 'Default');
    assert.equal(completedSuccess.previous_use_fewer_words, false);
    assert.equal(completedSuccess.seconds_since_prev_bucket, '10s_30s');
    assert.equal(Object.hasOwn(completedSuccess, 'error_type'), false);
    assert.equal(completedError.error_type, 'rate_limited');
    assert.equal(completedError.duration_ms, 0);

    // variation_cache_hit must carry the exact same six segmentation fields as variation_requested
    const variationRequested = telemetryMod.buildVariationRequestedProps({
      variationKind: 'warmer',
      segmentation,
    });
    const variationCacheHit = telemetryMod.buildVariationCacheHitProps({
      variationKind: 'warmer',
      sourceTranslationId: 't-1',
      segmentation,
    });
    for (const key of SEGMENTATION_KEYS) {
      assert.deepEqual(
        variationCacheHit[key],
        variationRequested[key],
        `Expected variation_cache_hit to match variation_requested for ${key}`
      );
    }
    assert.equal(variationCacheHit.cache_hit, true);
    assert.equal(variationCacheHit.mode, 'variation');
    assert.equal(variationCacheHit.source_translation_id, 't-1');
    assert.equal(variationCacheHit.variation_kind, 'warmer');

    // translation_copied must carry all six segmentation fields, source, optional variation_kind, and batch_origin
    const copiedInitial = telemetryMod.buildTranslationCopiedProps({
      source: 'primary',
      batchOrigin: 'translate',
      segmentation,
    });
    const copiedMoreIdeasVariation = telemetryMod.buildTranslationCopiedProps({
      source: 'variation',
      variationKind: 'shorter',
      batchOrigin: 'more_ideas',
      segmentation,
    });
    const copiedLegacyDefault = telemetryMod.buildTranslationCopiedProps({
      source: 'primary',
      segmentation,
    });

    for (const key of SEGMENTATION_KEYS) {
      assert.deepEqual(copiedInitial[key], segmentation[key], `Expected translation_copied (initial) to include ${key}`);
      assert.deepEqual(copiedMoreIdeasVariation[key], segmentation[key], `Expected translation_copied (more_ideas) to include ${key}`);
    }
    assert.equal(copiedInitial.batch_origin, 'translate');
    assert.equal(Object.hasOwn(copiedInitial, 'variation_kind'), false);
    assert.equal(copiedMoreIdeasVariation.batch_origin, 'more_ideas');
    assert.equal(copiedMoreIdeasVariation.source, 'variation');
    assert.equal(copiedMoreIdeasVariation.variation_kind, 'shorter');
    assert.equal(copiedLegacyDefault.batch_origin, 'translate');

    const moreIdeasRequested = telemetryMod.buildMoreIdeasRequestedProps({
      segmentation,
      existingCount: 3,
    });
    const moreIdeasCompleted = telemetryMod.buildMoreIdeasCompletedProps({
      outcome: 'success',
      segmentation,
      suggestionCount: 3,
      avgOutputWordCount: 7.3,
      durationMs: 900,
    });
    const variationCompleted = telemetryMod.buildVariationCompletedProps({
      outcome: 'success',
      variationKind: 'warmer',
      segmentation,
      suggestionCount: 2,
      avgOutputWordCount: 6.5,
      durationMs: 750,
    });

    // Strict privacy check: zero raw free-text keys or values in any built payload
    const allPayloads = [
      submitted,
      completedSuccess,
      completedError,
      moreIdeasRequested,
      moreIdeasCompleted,
      variationRequested,
      variationCacheHit,
      variationCompleted,
      copiedInitial,
      copiedMoreIdeasVariation,
      copiedLegacyDefault,
    ];
    const forbiddenKeys = new Set([
      'text',
      'inputValue',
      'imperativeText',
      'interest',
      'translation',
      'previousSubmission',
    ]);
    for (const payload of allPayloads) {
      for (const key of Object.keys(payload)) {
        assert.equal(forbiddenKeys.has(key), false, `Forbidden free-text key "${key}" found in telemetry payload`);
      }
      assert.doesNotMatch(
        JSON.stringify(payload),
        /Tommy|Minecraft|Lego|castle|Roblox|Obby|dinner/i,
        'Telemetry payload must never leak raw user free text'
      );
    }
  });
});
