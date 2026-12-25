import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import flipCards from '../constants/flipCards.json' with { type: 'json' };
import { HOMEPAGE_EXAMPLES } from '../constants/homepageExamples.ts';
import { HOMEPAGE_FAQ_ITEMS } from '../constants/homepageFaq.js';
import { ROUTES_BY_ID } from '../constants/routeManifest.js';
import { NAMED_TONE_GUIDES } from '../constants/tones.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function extractVisibleBodyWords(html) {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const target = bodyMatch ? bodyMatch[1] : html;
  const text = target
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&rsquo;|&#x27;|&#39;/gi, "'")
    .replace(/&mdash;|&ndash;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return text ? text.split(/\s+/).filter(Boolean) : [];
}

function decodeHtmlEntities(value) {
  return value
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&rsquo;|&#x27;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function extractHeadings(html) {
  const headings = [];
  for (const match of html.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const level = Number(match[1][1]);
    const text = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    headings.push({ level, text });
  }
  return headings;
}

test('Homepage routeManifest includes FAQPage JSON-LD matching HOMEPAGE_FAQ_ITEMS verbatim', () => {
  const translatorRoute = ROUTES_BY_ID.translator;
  assert.ok(translatorRoute?.jsonLd?.['@graph'], 'Expected @graph in translator route JSON-LD');

  const faqNode = translatorRoute.jsonLd['@graph'].find((node) => node['@type'] === 'FAQPage');
  assert.ok(faqNode, 'Expected FAQPage node in homepage JSON-LD @graph');
  assert.ok(Array.isArray(faqNode.mainEntity), 'Expected FAQPage.mainEntity array');
  assert.equal(faqNode.mainEntity.length, HOMEPAGE_FAQ_ITEMS.length);

  HOMEPAGE_FAQ_ITEMS.forEach((item, index) => {
    const entity = faqNode.mainEntity[index];
    assert.equal(entity['@type'], 'Question');
    assert.equal(entity.name, item.question);
    assert.equal(entity.acceptedAnswer?.['@type'], 'Answer');
    assert.equal(entity.acceptedAnswer?.text, item.answer);
  });
});

test('Homepage SSR renders structured guide below Translator with valid headings, shared data, and AppLinks', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const { default: App } = await vite.ssrLoadModule('/App.tsx');
    const html = renderToStaticMarkup(React.createElement(App, { initialPath: '/' }));

    // Guide appears strictly after Translator submit button
    const getIdeasIndex = html.indexOf('Get Ideas');
    const guideIndex = html.indexOf('What is declarative language?');
    assert.ok(getIdeasIndex !== -1, 'Expected Get Ideas button in homepage SSR');
    assert.ok(guideIndex !== -1, 'Expected guide overview heading in homepage SSR');
    assert.ok(
      guideIndex > getIdeasIndex,
      'Homepage guide must render strictly below the Translator form'
    );

    // Heading hierarchy: single h1, h2 sections, h3 subsections, no skipped levels
    const headings = extractHeadings(html);
    assert.equal(
      headings.filter((h) => h.level === 1).length,
      1,
      'Expected exactly one h1 on homepage'
    );
    assert.ok(
      headings.filter((h) => h.level === 2).length >= 4,
      'Expected at least four h2 sections in homepage guide'
    );
    assert.ok(
      headings.filter((h) => h.level === 3).length >= 8,
      'Expected h3 headings for all four tones and FAQ questions'
    );
    for (let i = 1; i < headings.length; i += 1) {
      assert.ok(
        headings[i].level <= headings[i - 1].level + 1,
        `Heading level skipped from h${headings[i - 1].level} (${headings[i - 1].text}) to h${headings[i].level} (${headings[i].text})`
      );
    }

    // All four named tone descriptions are visible in SSR HTML without opening tooltips
    for (const tone of NAMED_TONE_GUIDES) {
      assert.ok(html.includes(tone.name), `Missing tone heading ${tone.name} in homepage SSR`);
      assert.ok(
        decodeHtmlEntities(html).includes(tone.description),
        `Missing visible tone description for ${tone.name} in homepage SSR`
      );
    }

    // Curated flipCards.json examples are rendered and stay in sync with constants/homepageExamples.ts
    const expectedIds = ['shoes-by-door', 'stop-yelling', 'clean-your-room', 'eat-your-dinner'];
    assert.deepEqual(
      HOMEPAGE_EXAMPLES.map((example) => example.id),
      expectedIds,
      'Expected HOMEPAGE_EXAMPLES to contain the exact curated flip card IDs'
    );
    const decodedHtml = decodeHtmlEntities(html);
    for (const example of HOMEPAGE_EXAMPLES) {
      const card = flipCards.find((entry) => entry.id === example.id);
      assert.ok(card, `Expected flip card ${example.id} in constants/flipCards.json`);
      assert.equal(example.before, card.before, `Homepage example before mismatch for ${example.id}`);
      assert.equal(example.after, card.after, `Homepage example after mismatch for ${example.id}`);
      assert.equal(
        example.whyItWorks,
        card.whyItWorks,
        `Homepage example whyItWorks mismatch for ${example.id}`
      );
      assert.ok(decodedHtml.includes(card.before), `Missing example before text for ${example.id}`);
      assert.ok(decodedHtml.includes(card.after), `Missing example after text for ${example.id}`);
      assert.ok(
        decodedHtml.includes(card.whyItWorks),
        `Missing example explanation for ${example.id}`
      );
    }

    // FAQ questions and answers appear verbatim in SSR HTML
    for (const item of HOMEPAGE_FAQ_ITEMS) {
      assert.ok(decodedHtml.includes(item.question), `Missing FAQ question: ${item.question}`);
      assert.ok(decodedHtml.includes(item.answer), `Missing FAQ answer: ${item.answer}`);
    }

    // Internal links in the guide use /learn and /other-tools (exclude <Footer> links)
    const footerIndex = html.indexOf('<footer');
    const guideHtml =
      footerIndex === -1 ? html.slice(guideIndex) : html.slice(guideIndex, footerIndex);
    assert.ok(guideHtml.includes('href="/learn"'), 'Expected internal link to /learn in guide');
    assert.ok(
      guideHtml.includes('href="/other-tools"'),
      'Expected internal link to /other-tools in guide'
    );
    assert.equal(
      guideHtml.includes('href="/privacy"'),
      false,
      'FAQ guide should not link users to /privacy'
    );

    // Interactive handoff buttons for each example and selectable tone buttons
    const tryButtonMatches = guideHtml.match(/<span>Try in Translator<\/span>/g) ?? [];
    assert.equal(
      tryButtonMatches.length,
      HOMEPAGE_EXAMPLES.length,
      'Expected a Try in Translator button on every homepage example card'
    );
    const copyButtonMatches = guideHtml.match(/Copy declarative phrase:/g) ?? [];
    assert.equal(
      copyButtonMatches.length,
      HOMEPAGE_EXAMPLES.length,
      'Expected a Copy button on every homepage example card'
    );
    const toneButtonMatches = guideHtml.match(/<button\b[^>]*aria-pressed="false"[^>]*>/g) ?? [];
    assert.equal(
      toneButtonMatches.length,
      NAMED_TONE_GUIDES.length,
      'Expected selectable button with aria-pressed for every named tone guide card'
    );
    assert.doesNotMatch(
      guideHtml,
      /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<h[1-6]\b/i,
      'Guide buttons must not nest heading elements'
    );

    // Privacy FAQ accurately discloses Gemini API processing and analytics without directing to /privacy
    const privacyFaq = HOMEPAGE_FAQ_ITEMS.find((item) =>
      item.question.toLowerCase().includes('private')
    );
    assert.ok(privacyFaq, 'Expected privacy FAQ item in HOMEPAGE_FAQ_ITEMS');
    assert.match(privacyFaq.answer, /Google's Gemini API/);
    assert.doesNotMatch(privacyFaq.answer, /Privacy Policy/i);
  } finally {
    await vite.close();
  }
});

test('Prerendered dist/index.html meets 350-750 visible body word target and verbatim FAQPage JSON-LD', async () => {
  const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.html');
  let html;
  try {
    html = await fs.readFile(distIndexPath, 'utf8');
  } catch {
    return;
  }

  const words = extractVisibleBodyWords(html);
  assert.ok(
    words.length >= 350 && words.length <= 750,
    `Expected prerendered / body word count between 350 and 750, got ${words.length}`
  );

  // Verify JSON-LD script in <head> contains valid FAQPage matching visible FAQ DOM text
  const jsonLdMatch = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i
  );
  assert.ok(jsonLdMatch, 'Expected JSON-LD script in dist/index.html');
  const parsedJsonLd = JSON.parse(jsonLdMatch[1]);
  const faqNode = parsedJsonLd['@graph']?.find((node) => node['@type'] === 'FAQPage');
  assert.ok(faqNode, 'Expected FAQPage entry in dist/index.html JSON-LD @graph');

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  assert.ok(bodyMatch, 'Expected <body> in dist/index.html');
  const decodedBody = decodeHtmlEntities(bodyMatch[1]);

  for (const entity of faqNode.mainEntity) {
    assert.ok(
      decodedBody.includes(entity.name),
      `Visible DOM missing FAQPage question: ${entity.name}`
    );
    assert.ok(
      decodedBody.includes(entity.acceptedAnswer.text),
      `Visible DOM missing FAQPage answer: ${entity.acceptedAnswer.text}`
    );
  }

  // Ensure the default prerendered card on /learn does not duplicate any homepage example
  const distLearnPath = path.join(ROOT_DIR, 'dist', 'learn', 'index.html');
  const learnHtml = await fs.readFile(distLearnPath, 'utf8');
  const decodedLearnHtml = decodeHtmlEntities(learnHtml);
  for (const example of HOMEPAGE_EXAMPLES) {
    assert.equal(
      decodedLearnHtml.includes(example.after),
      false,
      `Prerendered /learn should not duplicate homepage example "${example.id}" (${example.after})`
    );
  }
});
