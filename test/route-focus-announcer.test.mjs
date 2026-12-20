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

test('Support page SSR renders labeled focusable #donate-section without duplicate CoffeePage scroll effect', async () => {
  const html = await renderAppMarkup('/support');

  const donateSectionMatch = html.match(/<section\b[^>]*id="donate-section"[^>]*>/);
  assert.ok(donateSectionMatch, 'Expected <section id="donate-section"> on /support');
  assert.match(donateSectionMatch[0], /\baria-labelledby="donate-section-heading"/);
  assert.match(donateSectionMatch[0], /\btabindex="-1"/);
  assert.match(donateSectionMatch[0], /\bfocus-visible:ring-2\b/);
  assert.match(
    html,
    /<h3\b[^>]*id="donate-section-heading"[^>]*>Make a donation<\/h3>/,
    'Expected #donate-section heading with id="donate-section-heading"'
  );

  const coffeeSource = await fs.readFile(path.join(ROOT_DIR, 'components/CoffeePage.tsx'), 'utf8');
  assert.doesNotMatch(
    coffeeSource,
    /scrollIntoView/,
    'CoffeePage should not contain a duplicate hash scroll effect'
  );
});

test('useRouter exposes monotonic navigationCount without duplicating hash scroll or focus', async () => {
  const routerSource = await fs.readFile(path.join(ROOT_DIR, 'hooks/useRouter.ts'), 'utf8');

  assert.match(routerSource, /navigationCount:\s*number/);
  assert.match(routerSource, /const \[navigationCount,\s*setNavigationCount\] = useState\(0\)/);
  assert.doesNotMatch(
    routerSource,
    /scrollIntoView/,
    'useRouter should leave hash scrolling to the post-commit effect in App.tsx'
  );
  assert.doesNotMatch(
    routerSource,
    /\.focus\(/,
    'useRouter should leave element focusing to the post-commit effect in App.tsx'
  );
});

test('App.tsx coordinates hash scroll + focus in one post-commit effect without showOnboarding dependency', async () => {
  const appSource = await fs.readFile(path.join(ROOT_DIR, 'App.tsx'), 'utf8');

  const focusEffectMatch = appSource.match(
    /\/\/ Coordinate keyboard focus and hash-anchor scrolling[\s\S]*?useEffect\(\(\) => \{([\s\S]*?)\}, \[([^\]]*)\]\);/
  );
  assert.ok(focusEffectMatch, 'Expected route focus coordination useEffect in App.tsx');

  const [, effectBody, effectDeps] = focusEffectMatch;
  assert.doesNotMatch(
    effectBody,
    /showOnboarding/,
    'Route focus effect must not skip or re-fire based on showOnboarding state'
  );
  assert.doesNotMatch(
    effectDeps,
    /showOnboarding/,
    'Route focus effect dependency array must not include showOnboarding'
  );
  assert.equal(effectDeps.trim(), 'currentRoute, hash, navigationCount');
  assert.match(effectBody, /\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(effectBody, /hashTarget\.scrollIntoView\?\.\(/);
  assert.match(effectBody, /hashTarget\.focus\(\{ preventScroll: true \}\)/);
  assert.match(effectBody, /document\.activeElement !== hashTarget/);
  assert.match(effectBody, /mainRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
});

test('RouteAnnouncer only announces actual route changes using timeout cleanup', async () => {
  const announcerSource = await fs.readFile(
    path.join(ROOT_DIR, 'components/RouteAnnouncer.tsx'),
    'utf8'
  );

  assert.match(announcerSource, /const previousRouteRef = useRef<RouteId>\(currentRoute\)/);
  assert.match(announcerSource, /if \(previousRouteRef\.current === currentRoute\)/);
  assert.match(announcerSource, /window\.setTimeout\(/);
  assert.match(announcerSource, /window\.clearTimeout\(/);
});
