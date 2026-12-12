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

async function withViteServer(fn) {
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

test('Homepage SSR keeps hero and Translator anchored at top of main without prerendered banners', async () => {
  const html = await withViteServer(async (vite) => {
    const { default: App } = await vite.ssrLoadModule('/App.tsx');
    return renderToStaticMarkup(React.createElement(App, { initialPath: '/' }));
  });

  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/);
  assert.ok(mainMatch, 'Expected <main> landmark in homepage SSR markup');
  const mainContent = mainMatch[1];

  assert.match(mainContent, /<h1\b[^>]*>Turn Demands into Connections<\/h1>/);
  assert.doesNotMatch(mainContent, /aria-label="Welcome"/, 'Onboarding banner must not prerender');
  assert.doesNotMatch(
    mainContent,
    /aria-label="Community support note"/,
    'DonationBanner must not prerender'
  );
});

test('App.tsx renders Onboarding and DonationBanner below Translator and gates donation mount on eligibility', async () => {
  const appSource = await fs.readFile(path.join(ROOT_DIR, 'App.tsx'), 'utf8');

  const routeBlockMatch = appSource.match(
    /\{currentRoute === 'translator' && \(([\s\S]*?)\)\}\s*\{currentRoute === 'learn'/
  );
  assert.ok(routeBlockMatch, 'Expected translator route container in App.tsx');
  const routeBlock = routeBlockMatch[1];

  const translatorIndex = routeBlock.indexOf('<Translator');
  const onboardingIndex = routeBlock.indexOf('<Onboarding');
  const donationIndex = routeBlock.indexOf('<DonationBanner');

  assert.ok(translatorIndex !== -1, 'Expected <Translator> in translator route');
  assert.ok(onboardingIndex !== -1, 'Expected <Onboarding> in translator route');
  assert.ok(donationIndex !== -1, 'Expected <DonationBanner> in translator route');

  assert.ok(
    translatorIndex < onboardingIndex,
    'Onboarding must render below Translator so hydration does not shift the hero'
  );
  assert.ok(
    translatorIndex < donationIndex,
    'DonationBanner must render below Translator so hydration does not shift the hero'
  );

  assert.match(
    appSource,
    /import\s*\{\s*shouldShowDonationBanner\s*\}\s*from\s*'\.\/services\/supporterCardStorage';/,
    'App.tsx must import shouldShowDonationBanner to gate wrapper mount'
  );
  assert.match(
    appSource,
    /const canShowDonation = !needsOnboarding && shouldShowDonationBanner\(\);/,
    'App.tsx must check shouldShowDonationBanner() before setting donation banner ready'
  );
  assert.match(
    appSource,
    /if \(!shouldShowDonationBanner\(\)\) return;/,
    'App.tsx must check shouldShowDonationBanner() before onboarding-to-donation handoff'
  );
});

test('Onboarding copy refers to the translator above', async () => {
  const html = await withViteServer(async (vite) => {
    const { Onboarding } = await vite.ssrLoadModule('/components/Onboarding.tsx');
    return renderToStaticMarkup(React.createElement(Onboarding, { onComplete: () => {} }));
  });

  assert.match(
    html,
    /New to Declarative\? Type a demand above for gentle alternatives, pick a tone, or explore the Learning Hub\./
  );
  assert.doesNotMatch(html, /Type a demand below/i);
});

test('DonationBanner renders active content on initial mount without a two-stage hidden-to-active pass', async () => {
  const html = await withViteServer(async (vite) => {
    const { DonationBanner } = await vite.ssrLoadModule('/components/DonationBanner.tsx');
    return renderToStaticMarkup(React.createElement(DonationBanner));
  });

  assert.match(
    html,
    /<aside\b[^>]*aria-label="Community support note"/,
    'DonationBanner must render its <aside> on initial render when eligible instead of returning null first'
  );
  assert.match(html, /Declarative is free/);

  const source = await fs.readFile(path.join(ROOT_DIR, 'components/DonationBanner.tsx'), 'utf8');
  assert.doesNotMatch(
    source,
    /useState<BannerDisplayState>\('hidden'\)/,
    'DonationBanner must not initialize displayState to hidden before flipping in useEffect'
  );
});
