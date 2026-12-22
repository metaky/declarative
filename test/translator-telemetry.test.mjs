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
