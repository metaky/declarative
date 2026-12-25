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
  assert.match(switchHtml, /\baria-checked="false"/);
  assert.match(switchHtml, /\baria-labelledby="fewer-words-label"/);
  assert.match(switchHtml, /\baria-describedby="fewer-words-description"/);
  assert.match(
    switchHtml,
    /<span[^>]*aria-hidden="true"[^>]*><\/span>/,
    'Expected decorative switch knob span to have aria-hidden="true"'
  );
});

test('Translator renders Choose a Tone group with aria-labelledby and aria-pressed on all five tone buttons', async () => {
  const html = await renderTranslatorMarkup();

  assert.match(
    html,
    /<span[^>]*id="tone-selector-label"[^>]*>Choose a Tone<\/span>/,
    'Expected Choose a Tone label with id="tone-selector-label"'
  );

  const groupMatch = html.match(
    /<div\b[^>]*role="group"[^>]*aria-labelledby="tone-selector-label"[^>]*>[\s\S]*?<\/div>\s*<div class="flex items-center justify-between/
  );
  assert.ok(groupMatch, 'Expected tone selector container with role="group" and aria-labelledby="tone-selector-label"');

  const toneButtonTags = [...html.matchAll(/<button\b[^>]*data-ph-capture-attribute-action="tone_select"[^>]*>/g)].map(
    (match) => match[0]
  );
  assert.equal(toneButtonTags.length, 5, 'Expected five tone selector buttons');

  for (const buttonTag of toneButtonTags) {
    assert.match(buttonTag, /\btype="button"/, 'Every tone button must set type="button"');
    assert.match(
      buttonTag,
      /\baria-pressed="(true|false)"/,
      'Every tone button must expose aria-pressed'
    );
  }

  const pressedButtons = toneButtonTags.filter((tag) => /\baria-pressed="true"/.test(tag));
  const unpressedButtons = toneButtonTags.filter((tag) => /\baria-pressed="false"/.test(tag));
  assert.equal(pressedButtons.length, 1, 'Expected exactly one tone button pressed by default');
  assert.match(pressedButtons[0], /data-ph-capture-attribute-tone="Default"/);
  assert.equal(unpressedButtons.length, 4, 'Expected the other four tone buttons to have aria-pressed="false"');
});

test('Translator tone help buttons omit aria-controls when closed and toggle unconditionally on click', async () => {
  const html = await renderTranslatorMarkup();

  const helpButtonTags = [...html.matchAll(/<button\b[^>]*aria-label="Learn more about the [^"]+ tone"[^>]*>/g)].map(
    (match) => match[0]
  );
  assert.equal(helpButtonTags.length, 4, 'Expected four tone help buttons for tones with descriptions');

  for (const buttonTag of helpButtonTags) {
    assert.match(buttonTag, /\btype="button"/);
    assert.match(buttonTag, /\baria-expanded="false"/);
    assert.doesNotMatch(
      buttonTag,
      /\baria-controls=/,
      'Closed tone help buttons must not reference an unmounted tooltip via aria-controls'
    );
  }

  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');
  assert.match(source, /aria-controls=\{isHelpOpen \? toneHelpId : undefined\}/);
  assert.match(
    source,
    /onClick=\{\(event\) => \{\s*event\.stopPropagation\(\);\s*handleToneHelpToggle\(name\);/,
    'Tone help onClick must always call handleToneHelpToggle(name) on desktop and touch devices'
  );
  assert.doesNotMatch(
    source,
    /if \(!supportsHover && toneHelpPointerIntentRef\.current\) \{\s*handleToneHelpToggle\(name\);/,
    'Tone help onClick must not block desktop or keyboard clicks behind !supportsHover'
  );
  assert.match(source, /onMouseEnter=\{\(\) => \{\s*if \(supportsHover\) \{\s*setOpenToneHelp\(name\);/);
  assert.match(source, /onMouseLeave=\{\(\) => \{\s*if \(supportsHover\) \{\s*setOpenToneHelp\(/);
  assert.match(source, /event\.currentTarget\.matches\(':focus-visible'\)/);
  assert.match(source, /if \(event\.key === 'Escape'\) \{\s*setOpenToneHelp\(null\);/);
});

function extractHeadingLevels(html) {
  return [...html.matchAll(/<h([1-6])\b[^>]*>/gi)].map((match) => Number(match[1]));
}

function assertSequentialHeadings(levels, routeLabel) {
  assert.ok(levels.length >= 2, `${routeLabel}: expected at least h1 and h2 headings, got [${levels.join(', ')}]`);
  assert.equal(levels[0], 1, `${routeLabel}: first heading should be h1, got [${levels.join(', ')}]`);
  assert.ok(levels.includes(2), `${routeLabel}: expected at least one h2 heading, got [${levels.join(', ')}]`);

  for (let i = 1; i < levels.length; i += 1) {
    assert.ok(
      levels[i] <= levels[i - 1] + 1,
      `${routeLabel}: skipped heading level from h${levels[i - 1]} to h${levels[i]} in [${levels.join(', ')}]`
    );
  }
}

test('All four main routes and BeforeAfterFlipCards expose sequential heading levels without skipping h2', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const [{ renderRoute }, { BeforeAfterFlipCards }] = await Promise.all([
      vite.ssrLoadModule('/entry-server.tsx'),
      vite.ssrLoadModule('/components/BeforeAfterFlipCards.tsx'),
    ]);

    for (const route of ['/', '/support', '/learn', '/other-tools']) {
      const html = renderRoute(route);
      assertSequentialHeadings(extractHeadingLevels(html), `Route ${route}`);
    }

    const flipCardsHtml = renderToStaticMarkup(React.createElement(BeforeAfterFlipCards));
    assert.match(
      flipCardsHtml,
      /<h3\b[^>]*>See the Shift in Everyday Moments<\/h3>/,
      'BeforeAfterFlipCards should render its heading as h3 rather than h4'
    );
    assert.doesNotMatch(flipCardsHtml, /<h4\b/, 'BeforeAfterFlipCards should not render an h4 heading');
  } finally {
    await vite.close();
  }

  const [translatorSource, supporterCardSource] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/InFeedSupporterCard.tsx'), 'utf8'),
  ]);

  assert.match(translatorSource, /<h2 id=\{historyTitleId\}[^>]*>Recent Translations<\/h2>/);
  assert.match(translatorSource, /<h2 id=\{clearConfirmTitleId\}[^>]*>Are you sure\?<\/h2>/);
  assert.match(translatorSource, /<h2[^>]*>Here are a few ideas:<\/h2>/);
  assert.match(supporterCardSource, /<h3[^>]*>\s*<span>💛<\/span> Kept free by sustaining families\s*<\/h3>/);
});
