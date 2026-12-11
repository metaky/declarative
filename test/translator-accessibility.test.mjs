import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function renderTranslatorMarkup() {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const { Translator } = await vite.ssrLoadModule('/components/Translator.tsx');
    return renderToStaticMarkup(
      React.createElement(Translator, {
        history: [],
        onHistorySave: () => {},
        onClearHistory: () => {},
      })
    );
  } finally {
    await vite.close();
  }
}

test('Translator renders a persistent visible label associated with the demand textarea', async () => {
  const html = await renderTranslatorMarkup();

  assert.match(
    html,
    /<label[^>]*for="demand-statement-input"[^>]*>Statement to translate<\/label>/,
    'Expected a visible <label> linked to #demand-statement-input'
  );

  const textareaMatch = html.match(/<textarea\b[^>]*>/);
  assert.ok(textareaMatch, 'Expected demand <textarea> to be rendered');
  const textareaTag = textareaMatch[0];

  assert.match(textareaTag, /\bid="demand-statement-input"/);
  assert.match(textareaTag, /\bplaceholder="e\.g\., &#x27;Brush your teeth&#x27;"/);
  assert.match(textareaTag, /\bdata-ph-mask="true"/);
  assert.match(textareaTag, /\bclass="[^"]*\bph-no-capture\b[^"]*"/);
  assert.doesNotMatch(
    textareaTag,
    /\baria-describedby=/,
    'Character counter should not be referenced in aria-describedby when hidden'
  );
});

test('Translator wires conditional character counter id and aria-describedby at 800+ characters', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  assert.match(source, /const demandCharCountId = 'demand-statement-char-count';/);
  assert.match(source, /const showDemandCharCount = inputValue\.length >= 800;/);
  assert.match(source, /aria-describedby=\{showDemandCharCount \? demandCharCountId : undefined\}/);
  assert.match(source, /<p id=\{demandCharCountId\}[^>]*>/);
});

test('Translator renders Fewer Words toggle with complete switch semantics and aria-hidden knob', async () => {
  const html = await renderTranslatorMarkup();

  assert.match(
    html,
    /<span[^>]*id="fewer-words-label"[^>]*>Fewer Words<\/span>/,
    'Expected Fewer Words label span with id="fewer-words-label"'
  );
  assert.match(
    html,
    /<span[^>]*id="fewer-words-description"[^>]*>Shorter responses can reduce demand-based anxiety\.<\/span>/,
    'Expected Fewer Words description span with id="fewer-words-description"'
  );

  const switchMatch = html.match(/<button\b[^>]*role="switch"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(switchMatch, 'Expected Fewer Words toggle <button> with role="switch"');
  const switchHtml = switchMatch[0];

  assert.match(switchHtml, /\btype="button"/);
  assert.match(switchHtml, /\brole="switch"/);
  assert.match(switchHtml, /\baria-label="Fewer Words"/);
  assert.match(switchHtml, /\baria-checked="false"/);
  assert.match(switchHtml, /\baria-labelledby="fewer-words-label"/);
  assert.match(switchHtml, /\baria-describedby="fewer-words-description"/);
  assert.match(
    switchHtml,
    /<span[^>]*aria-hidden="true"[^>]*><\/span>/,
    'Expected decorative switch knob span to have aria-hidden="true"'
  );
});
