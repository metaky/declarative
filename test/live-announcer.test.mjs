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

async function renderAppMarkup(initialPath = '/') {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const [{ default: App }, { SSR_ROUTE_COMPONENTS }] = await Promise.all([
      vite.ssrLoadModule('/App.tsx'),
      vite.ssrLoadModule('/entry-server.tsx'),
    ]);
    return renderToStaticMarkup(
      React.createElement(App, { initialPath, routeComponents: SSR_ROUTE_COMPONENTS })
    );
  } finally {
    await vite.close();
  }
}

test('App SSR mounts persistent empty polite and assertive sr-only LiveAnnouncer regions', async () => {
  const html = await renderAppMarkup('/');

  const politeMatch = html.match(
    /<div\b[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*data-testid="live-announcer-polite"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(politeMatch, 'Expected persistent polite LiveAnnouncer region in SSR markup');
  assert.equal(politeMatch[1], '', 'Polite LiveAnnouncer region must be empty during SSR');
  assert.match(politeMatch[0], /\bclass="[^"]*\bsr-only\b[^"]*"/);

  const assertiveMatch = html.match(
    /<div\b[^>]*role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"[^>]*data-testid="live-announcer-assertive"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(assertiveMatch, 'Expected persistent assertive LiveAnnouncer region in SSR markup');
  assert.equal(assertiveMatch[1], '', 'Assertive LiveAnnouncer region must be empty during SSR');
  assert.match(assertiveMatch[0], /\bclass="[^"]*\bsr-only\b[^"]*"/);

  const mainCloseIndex = html.indexOf('</main>');
  assert.ok(mainCloseIndex > 0, 'Expected </main> in SSR markup');
  assert.ok(
    html.indexOf(politeMatch[0]) > mainCloseIndex,
    'Polite LiveAnnouncer region should be mounted outside <main>'
  );
  assert.ok(
    html.indexOf(assertiveMatch[0]) > mainCloseIndex,
    'Assertive LiveAnnouncer region should be mounted outside <main>'
  );
});

test('Translator SSR renders an always-mounted empty role="alert" container for primary errors', async () => {
  const html = await renderAppMarkup('/');

  const errorRegionMatch = html.match(
    /<div\b[^>]*role="alert"[^>]*aria-atomic="true"[^>]*data-testid="translator-error-region"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(errorRegionMatch, 'Expected always-mounted translator error alert region');
  assert.equal(
    errorRegionMatch[1],
    '',
    'Translator error alert region must be empty when no error is present'
  );
});

test('LiveAnnouncer supports repeated announcements via clear/re-apply and 1000ms auto-clear with timer cleanup', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/LiveAnnouncer.tsx'), 'utf8');

  assert.match(source, /const CLEAR_DELAY_MS = 1000;/);
  assert.match(source, /setMessage\(''\);/);
  assert.match(source, /window\.setTimeout\(/);
  assert.match(source, /window\.clearTimeout\(/);
  assert.match(source, /useEffect\(\(\) => \{[\s\S]*clearChannelTimers\(politeTimers\);[\s\S]*clearChannelTimers\(assertiveTimers\);/);
});

test('Translator wires live announcements for all primary feedback states without regressing variation regions', async () => {
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8');

  // CopyButton uses try/catch with announcePolite and announceAssertive
  assert.match(source, /announcePolite\('Copied to clipboard\.'\);/);
  assert.match(source, /announceAssertive\('Could not copy to clipboard\.'\);/);

  // Primary loading and result counts
  assert.match(source, /announcePolite\(nextLoadingMessage\);/);
  assert.match(source, /Generated \$\{results\.length\} declarative ideas\./);

  // Get more ideas loading and appended count
  assert.match(source, /announcePolite\('Generating more ideas\.\.\.'\);/);
  assert.match(source, /Added \$\{results\.length\} more ideas\. \$\{combinedTranslations\.length\} ideas total\./);

  // Share link copy confirmation
  assert.match(source, /announcePolite\('Link copied to clipboard\.'\);/);

  // New statement, reset settings, and clear history confirmations
  assert.match(source, /announcePolite\('Statement and ideas cleared\. Preferences kept\.'\);/);
  assert.match(source, /announcePolite\('Tone and word settings reset to defaults\.'\);/);
  assert.match(source, /announcePolite\('Cleared saved history and current workspace\.'\);/);

  // Character limit milestones at 800, 900, 950, 1000
  assert.match(source, /const CHAR_LIMIT_MILESTONES = \[800, 900, 950, 1000\] as const;/);

  // Existing variation status and alert regions remain intact
  assert.match(source, /role="status"\s+aria-live="polite"/);
  assert.match(source, /role="alert"\s*>\s*\{variationState\.error\}/);
});
