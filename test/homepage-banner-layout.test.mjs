import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  BANNER_DISMISSED_SESSION_KEY,
  BANNER_SNOOZE_KEY,
} from '../services/supporterCardStorage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

class MockStorage {
  constructor(initial = {}) {
    this.store = new Map(Object.entries(initial));
  }
  getItem(key) {
    return this.store.has(key) ? this.store.get(key) : null;
  }
  setItem(key, value) {
    this.store.set(key, String(value));
  }
  removeItem(key) {
    this.store.delete(key);
  }
}

async function withMockWindow(mockWindow, fn) {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  try {
    return await fn();
  } finally {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    } else {
      delete globalThis.window;
    }
  }
}

let viteServer;

before(async () => {
  viteServer = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });
});

after(async () => {
  if (viteServer) {
    await viteServer.close();
    viteServer = undefined;
  }
});

test('Homepage SSR keeps hero and Translator anchored at top of main without prerendered banners', async () => {
  const { default: App } = await viteServer.ssrLoadModule('/App.tsx');
  const html = renderToStaticMarkup(React.createElement(App, { initialPath: '/' }));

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

  const mainMatch = appSource.match(/<main\b[\s\S]*?<\/main>/);
  assert.ok(mainMatch, 'Expected <main> element in App.tsx');

  const routeBlockMatch = mainMatch[0].match(
    /\{currentRoute === 'translator' && \(([\s\S]*?)(?=\{currentRoute\b|<\/main>)/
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
    /import\s*\{[^}]*\bshouldShowDonationBanner\b[^}]*\}\s*from\s*'\.\/services\/supporterCardStorage';/,
    'App.tsx must import shouldShowDonationBanner to gate wrapper mount'
  );

  const onboardingCheckMatch = appSource.match(
    /try\s*\{([\s\S]*?localStorage\.getItem\('onboardingComplete'\)[\s\S]*?)\}\s*catch\s*\{([\s\S]*?)\}\s*finally/
  );
  assert.ok(onboardingCheckMatch, 'Expected onboarding storage check try/catch/finally block in App.tsx');
  const [, tryBody, catchBody] = onboardingCheckMatch;

  assert.match(
    tryBody,
    /shouldShowDonationBanner\(\)/,
    'App.tsx must call shouldShowDonationBanner() in onboarding check try block'
  );
  assert.match(
    catchBody,
    /shouldShowDonationBanner\(\)/,
    'App.tsx must call shouldShowDonationBanner() in onboarding check catch block'
  );

  const handoffMatch = appSource.match(
    /const completeOnboardingWithHandoff = useCallback\(([\s\S]*?)\n  \);/
  );
  assert.ok(handoffMatch, 'Expected completeOnboardingWithHandoff callback in App.tsx');
  const handoffBody = handoffMatch[1];
  const eligibilityGateIndex = handoffBody.indexOf('shouldShowDonationBanner()');
  const setDonationReadyIndex = handoffBody.indexOf('setIsDonationReady(true)');
  assert.ok(
    eligibilityGateIndex !== -1 && setDonationReadyIndex !== -1 && eligibilityGateIndex < setDonationReadyIndex,
    'App.tsx must check shouldShowDonationBanner() before setIsDonationReady(true) during handoff'
  );
});

test('Onboarding refers to the translator above and gates view tracking on viewport intersection', async () => {
  const { Onboarding } = await viteServer.ssrLoadModule('/components/Onboarding.tsx');
  const html = renderToStaticMarkup(React.createElement(Onboarding, { onComplete: () => {} }));

  assert.match(
    html,
    /New to Declarative\? Type a demand above for gentle alternatives, pick a tone, or explore the Learning Hub\./
  );
  assert.doesNotMatch(html, /Type a demand below/i);

  const source = await fs.readFile(path.join(ROOT_DIR, 'components/Onboarding.tsx'), 'utf8');
  assert.match(
    source,
    /const recordHintView\s*=\s*\(\)\s*=>\s*\{[\s\S]*?trackEvent\('welcome_hint_viewed'\)[\s\S]*?\};[\s\S]*?typeof IntersectionObserver === 'undefined'[\s\S]*?recordHintView\(\);[\s\S]*?new IntersectionObserver\([\s\S]*?entry\.isIntersecting\s*&&\s*entry\.intersectionRatio\s*>=\s*0\.5[\s\S]*?recordHintView\(\);[\s\S]*?\{\s*threshold:\s*0\.5\s*\}/,
    'Onboarding must gate welcome_hint_viewed on viewport intersection (threshold 0.5) with fallback'
  );
});

test('DonationBanner renders in a single pass, respects snooze/session state, survives restricted storage, and gates views on viewport intersection', async () => {
  const { DonationBanner } = await viteServer.ssrLoadModule('/components/DonationBanner.tsx');

  // 1. Default eligible render outputs active banner immediately without two-pass null
  const eligibleHtml = await withMockWindow(
    { localStorage: new MockStorage(), sessionStorage: new MockStorage() },
    () => renderToStaticMarkup(React.createElement(DonationBanner))
  );
  assert.match(
    eligibleHtml,
    /<aside\b[^>]*aria-label="Community support note"/,
    'DonationBanner must render its <aside> on initial render when eligible'
  );
  assert.match(eligibleHtml, /Declarative is free/);

  // 2. Snoozed in localStorage -> initial render returns null (empty markup)
  const snoozedHtml = await withMockWindow(
    {
      localStorage: new MockStorage({
        [BANNER_SNOOZE_KEY]: String(Date.now() + 60_000),
      }),
      sessionStorage: new MockStorage(),
    },
    () => renderToStaticMarkup(React.createElement(DonationBanner))
  );
  assert.equal(snoozedHtml, '', 'Snoozed DonationBanner must render null on initial mount');

  // 3. Dismissed for session in sessionStorage -> initial render returns null (empty markup)
  const sessionDismissedHtml = await withMockWindow(
    {
      localStorage: new MockStorage(),
      sessionStorage: new MockStorage({
        [BANNER_DISMISSED_SESSION_KEY]: 'true',
      }),
    },
    () => renderToStaticMarkup(React.createElement(DonationBanner))
  );
  assert.equal(
    sessionDismissedHtml,
    '',
    'Session-dismissed DonationBanner must render null on initial mount'
  );

  // 4. Restricted storage getters throwing SecurityError -> does not throw and falls back to rendering banner
  const restrictedWindow = {};
  Object.defineProperty(restrictedWindow, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Storage access denied', 'SecurityError');
    },
  });
  Object.defineProperty(restrictedWindow, 'sessionStorage', {
    configurable: true,
    get() {
      throw new DOMException('Storage access denied', 'SecurityError');
    },
  });

  const restrictedHtml = await withMockWindow(restrictedWindow, () =>
    renderToStaticMarkup(React.createElement(DonationBanner))
  );
  assert.match(
    restrictedHtml,
    /<aside\b[^>]*aria-label="Community support note"/,
    'DonationBanner must survive throwing storage getters during initial render'
  );

  // 5. Source structure checks: single-pass init and viewport-gated tracking
  const source = await fs.readFile(path.join(ROOT_DIR, 'components/DonationBanner.tsx'), 'utf8');
  assert.doesNotMatch(
    source,
    /useState<BannerDisplayState>\('hidden'\)/,
    'DonationBanner must not initialize displayState to hidden before flipping in useEffect'
  );
  assert.match(
    source,
    /const recordBannerView\s*=\s*\(\)\s*=>\s*\{[\s\S]*?markShownThisSession\(\);[\s\S]*?trackEvent\('donation_banner_viewed'\);[\s\S]*?\};[\s\S]*?typeof IntersectionObserver === 'undefined'[\s\S]*?recordBannerView\(\);[\s\S]*?new IntersectionObserver\([\s\S]*?entry\.isIntersecting\s*&&\s*entry\.intersectionRatio\s*>=\s*0\.5[\s\S]*?recordBannerView\(\);[\s\S]*?\{\s*threshold:\s*0\.5\s*\}/,
    'DonationBanner must gate markShownThisSession and donation_banner_viewed on viewport intersection (threshold 0.5) with fallback'
  );
});
