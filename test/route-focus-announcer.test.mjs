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
    const { default: App } = await vite.ssrLoadModule('/App.tsx');
    return renderToStaticMarkup(React.createElement(App, { initialPath }));
  } finally {
    await vite.close();
  }
}

test('App SSR renders focusable main landmark and empty persistent RouteAnnouncer outside main', async () => {
  const html = await renderAppMarkup('/');

  const announcerMatch = html.match(
    /<div\b[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(announcerMatch, 'Expected persistent RouteAnnouncer live region');
  assert.equal(
    announcerMatch[1],
    '',
    'RouteAnnouncer must stay empty during SSR and initial render'
  );
  assert.match(announcerMatch[0], /\bclass="[^"]*\bsr-only\b[^"]*"/);

  const mainMatch = html.match(/<main\b[^>]*>/);
  assert.ok(mainMatch, 'Expected <main> landmark');
  const mainTag = mainMatch[0];
  assert.match(mainTag, /\bid="main-content"/);
  assert.match(mainTag, /\btabindex="-1"/);
  assert.match(mainTag, /\bfocus:outline-none\b/);
  assert.doesNotMatch(
    mainTag,
    /\baria-label=/,
    '<main> should omit aria-label to avoid redundant landmark speech'
  );

  // RouteAnnouncer must be mounted outside <main>
  const announcerIndex = html.indexOf(announcerMatch[0]);
  const mainIndex = html.indexOf(mainTag);
  assert.ok(announcerIndex < mainIndex, 'RouteAnnouncer should be mounted outside <main>');
});

test('Support page SSR renders focusable #donate-section without duplicate CoffeePage scroll effect', async () => {
  const html = await renderAppMarkup('/support');

  const donateSectionMatch = html.match(/<div\b[^>]*id="donate-section"[^>]*>/);
  assert.ok(donateSectionMatch, 'Expected #donate-section on /support');
  assert.match(donateSectionMatch[0], /\btabindex="-1"/);
  assert.match(donateSectionMatch[0], /\bfocus:outline-none\b/);

  const coffeeSource = await fs.readFile(path.join(ROOT_DIR, 'components/CoffeePage.tsx'), 'utf8');
  assert.doesNotMatch(
    coffeeSource,
    /scrollIntoView/,
    'CoffeePage should not contain a duplicate hash scroll effect'
  );
});

test('useRouter exposes monotonic navigationCount and consolidates hash scroll + focus', async () => {
  const routerSource = await fs.readFile(path.join(ROOT_DIR, 'hooks/useRouter.ts'), 'utf8');

  assert.match(routerSource, /navigationCount:\s*number/);
  assert.match(routerSource, /const \[navigationCount,\s*setNavigationCount\] = useState\(0\)/);
  assert.match(routerSource, /element\.scrollIntoView\(\{ behavior: 'smooth', block: 'start' \}\)/);
  assert.match(routerSource, /element\.focus\(\{ preventScroll: true \}\)/);
});
