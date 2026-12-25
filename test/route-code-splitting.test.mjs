import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLazyComponent } from '../routes/clientRoutes.ts';
import { ROUTES_BY_ID } from '../constants/routeManifest.js';
import {
  extractReferencedAssetHrefs,
  injectRouteHtml,
  resolveRouteModulepreloads,
} from '../scripts/prerender.mjs';
import {
  DEFAULT_FLIP_CARDS,
  createFlipDeckState,
  getDefaultFlipCards,
} from '../services/flipCards.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EXPECTED_LAZY_CHUNK_PREFIXES = [
  'HomepageGuide-',
  'LearningHub-',
  'OtherTools-',
  'CoffeePage-',
  'PrivacyPolicy-',
  'TermsOfService-',
  'NotFound-',
  'DemandRadarPanel-',
];

// Unique content markers that belong exclusively to non-home routes, DemandRadarPanel,
// SSR-only JSON-LD schemas, or the static-slot/lazy HomepageGuide
const FORBIDDEN_HOMEPAGE_ENTRY_MARKERS = [
  { name: 'LearningHub', marker: 'Practice spotting hidden demands, explore all four tones' },
  { name: 'BeforeAfterFlipCards', marker: 'Before & After Flip Cards' },
  { name: 'flipCards.json (non-curated deck)', marker: 'The car leaves in five minutes.' },
  { name: 'OtherTools', marker: "Upload your child's IEP or 504 Plan" },
  { name: 'CoffeePage', marker: 'Make a donation' },
  { name: 'PrivacyPolicy', marker: 'Analytics & Session Recording Controls' },
  { name: 'privacyPolicy content', marker: 'Your Data Protection Rights (GDPR and CCPA)' },
  { name: 'TermsOfService', marker: 'Nature of the Service (Disclaimer)' },
  { name: 'NotFound', marker: "We couldn't find that page" },
  { name: 'DemandRadarPanel', marker: 'demand-radar-details-drawer' },
  { name: 'SSR JSON-LD FAQPage', marker: 'FAQPage' },
  { name: 'SSR JSON-LD BreadcrumbList', marker: 'BreadcrumbList' },
  { name: 'HomepageGuide (overview)', marker: 'homepage-guide-overview-heading' },
  { name: 'HOMEPAGE_EXAMPLES', marker: 'Shoes are waiting by the door.' },
  { name: 'NAMED_TONE_GUIDES (HomepageGuide)', marker: 'homepage-guide-tones-heading' },
  {
    name: 'HOMEPAGE_FAQ_ITEMS',
    marker: 'What makes a statement declarative instead of a hidden demand?',
  },
];

test('flipCards, privacyPolicy, and termsOfService avoid eager module-load work and preserve Array Proxy invariants', async () => {
  // DEFAULT_FLIP_CARDS is a lazy Proxy delegating to getDefaultFlipCards()
  const flipCardsSource = await fs.readFile(path.join(ROOT_DIR, 'services/flipCards.ts'), 'utf8');
  assert.doesNotMatch(
    flipCardsSource,
    /export const DEFAULT_FLIP_CARDS[^=]*=\s*validateFlipCards\(/,
    'DEFAULT_FLIP_CARDS must not eagerly run validateFlipCards() at module import time'
  );
  assert.equal(Array.isArray(DEFAULT_FLIP_CARDS), true);
  assert.equal(DEFAULT_FLIP_CARDS.length, 16);
  assert.equal(getDefaultFlipCards().length, 16);

  const lengthDescriptor = Object.getOwnPropertyDescriptor(DEFAULT_FLIP_CARDS, 'length');
  assert.equal(lengthDescriptor?.value, 16);
  assert.equal(lengthDescriptor?.configurable, false);
  assert.doesNotThrow(() => Object.getOwnPropertyDescriptors(DEFAULT_FLIP_CARDS));
  assert.equal(Object.keys(DEFAULT_FLIP_CARDS).length, 16);
  assert.equal(createFlipDeckState().allCards, getDefaultFlipCards());

  // Legal content modules export React components (functions) instead of eagerly constructed JSX
  const privacySource = await fs.readFile(
    path.join(ROOT_DIR, 'constants/privacyPolicy.tsx'),
    'utf8'
  );
  assert.match(privacySource, /export const PrivacyPolicyContent\b[^=]*=\s*\(\)\s*=>/);
  assert.doesNotMatch(privacySource, /export const PRIVACY_POLICY_CONTENT\s*=\s*\(/);

  const termsSource = await fs.readFile(
    path.join(ROOT_DIR, 'constants/termsOfService.tsx'),
    'utf8'
  );
  assert.match(termsSource, /export const TermsOfServiceContent\b[^=]*=\s*\(\)\s*=>/);
  assert.doesNotMatch(termsSource, /export const TERMS_OF_SERVICE_CONTENT\s*=\s*\(/);
});

test('createLazyComponent supports synchronous preloading, stable lazy wrapper identity, and rejection retry', async () => {
  const StubComponentA = () => null;
  let loadCallsA = 0;
  const preloadedHandle = createLazyComponent(async () => {
    loadCallsA += 1;
    return { default: StubComponentA };
  });

  const resolvedBeforeMount = await preloadedHandle.preload();
  assert.equal(resolvedBeforeMount, StubComponentA);
  assert.equal(preloadedHandle.getResolved(), StubComponentA);
  assert.equal(preloadedHandle.getComponent(), StubComponentA);
  assert.equal(preloadedHandle.getComponent(), StubComponentA);
  assert.equal(loadCallsA, 1);

  const StubComponentB = () => null;
  let loadCallsB = 0;
  const suspendedHandle = createLazyComponent(async () => {
    loadCallsB += 1;
    return { default: StubComponentB };
  });

  const lazyWrapperBefore = suspendedHandle.getComponent();
  assert.notEqual(lazyWrapperBefore, StubComponentB);
  await suspendedHandle.preload();
  const lazyWrapperAfter = suspendedHandle.getComponent();
  assert.equal(suspendedHandle.getResolved(), StubComponentB);
  assert.equal(lazyWrapperAfter, lazyWrapperBefore);
  assert.equal(loadCallsB, 1);

  const StubComponentC = () => null;
  let attempt = 0;
  const retryHandle = createLazyComponent(async () => {
    attempt += 1;
    if (attempt === 1) {
      throw new Error('Transient chunk network error');
    }
    return { default: StubComponentC };
  });

  const initialWrapper = retryHandle.getComponent();
  await assert.rejects(() => retryHandle.preload(), /Transient chunk network error/);
  assert.equal(retryHandle.getResolved(), null);

  const rotatedWrapper = retryHandle.getComponent();
  assert.notEqual(rotatedWrapper, initialWrapper);

  const recoveredComponent = await retryHandle.preload();
  assert.equal(recoveredComponent, StubComponentC);
  assert.equal(retryHandle.getResolved(), StubComponentC);
  assert.equal(retryHandle.getComponent(), rotatedWrapper);
  assert.equal(attempt, 2);
});

test('route error recovery, reduced-motion fallback, lazy hash observer, hydration fallback, and prefetch guards are wired', async () => {
  const [
    errorBoundarySource,
    appSource,
    indexSource,
    appLinkSource,
    translatorSource,
    routeManifestSource,
  ] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'components/RouteErrorBoundary.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'App.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'index.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/AppLink.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'constants/routeManifest.js'), 'utf8'),
  ]);

  assert.doesNotMatch(errorBoundarySource, /\bbg-sky-600\b/);
  assert.match(errorBoundarySource, /\bbg-sky-700\b/);
  assert.match(errorBoundarySource, /Try Again/);
  assert.match(errorBoundarySource, /Reload Page/);

  assert.match(appSource, /motion-reduce:animate-none/);
  assert.match(appSource, /new MutationObserver\(/);
  assert.doesNotMatch(
    appSource,
    /import\s*\{[^}]*HomepageGuide[^}]*\}\s*from\s*['"]\.\/components\/HomepageGuide['"]/,
    'App.tsx must not statically import HomepageGuide'
  );
  assert.match(appSource, /id="homepage-guide-slot"/);
  assert.match(appSource, /onMouseOver=\{handleHomepageGuideMouseOver\}/);
  assert.match(appSource, /onFocus=\{handleHomepageGuideFocus\}/);

  assert.doesNotMatch(
    routeManifestSource,
    /homepageFaq\.js/,
    'constants/routeManifest.js must not import homepageFaq.js'
  );
  assert.doesNotMatch(
    routeManifestSource,
    /\bjsonLd\b/,
    'constants/routeManifest.js must not embed SSR-only jsonLd schemas'
  );

  assert.match(indexSource, /if\s*\(\s*isPrerendered\s*&&\s*!preloadedRoutes\[initialRouteId\]\s*\)/);
  assert.match(indexSource, /getElementById\(['"]homepage-guide-slot['"]\)\?\.innerHTML/);

  assert.match(appLinkSource, /onMouseEnter=\{handleMouseEnter\}/);
  assert.match(appLinkSource, /onFocus=\{handleFocus\}/);
  assert.match(appLinkSource, /preloadRouteForPath\(/);

  const tryChipMatch = translatorSource.match(
    /examplePrompts\.map\(\(prompt\) => \([\s\S]*?\)\)\}/
  );
  assert.ok(tryChipMatch, 'Expected Try prompt chip button handler in Translator.tsx');
  assert.match(tryChipMatch[0], /onPointerDown=\{prefetchDemandRadar\}/);
  assert.match(tryChipMatch[0], /onFocus=\{prefetchDemandRadar\}/);

  const recentButtonMatch = translatorSource.match(
    /ref=\{recentButtonRef\}[\s\S]*?onClick=\{[\s\S]*?\}/
  );
  assert.ok(recentButtonMatch, 'Expected Recent button handler in Translator.tsx');
  assert.match(recentButtonMatch[0], /prefetchDemandRadar\(\)/);
});

test('resolveRouteModulepreloads collects transitive static imports safely and excludes legacy, entry, dynamic, and existing assets', () => {
  const syntheticManifest = {
    'index.html': {
      file: 'assets/index-entry123.js',
      name: 'index',
      src: 'index.html',
      isEntry: true,
      dynamicImports: ['components/LearningHub.tsx'],
    },
    'index-legacy.html': {
      file: 'assets/index-legacy-abc123.js',
      name: 'index-legacy',
      src: 'index-legacy.html',
      isEntry: true,
    },
    'components/LearningHub.tsx': {
      file: 'assets/LearningHub-aaa111.js',
      name: 'LearningHub',
      src: 'components/LearningHub.tsx',
      isDynamicEntry: true,
      imports: [
        'index.html',
        '_DemandRadarIcons-bbb222.js',
        '_shared-already-in-html.js',
        'components/LearningHub-legacy.tsx',
      ],
      dynamicImports: ['components/DemandRadarPanel.tsx', 'posthog.js'],
    },
    'components/LearningHub-legacy.tsx': {
      file: 'assets/LearningHub-legacy-zzz999.js',
      name: 'LearningHub-legacy',
      src: 'components/LearningHub-legacy.tsx',
      isDynamicEntry: true,
    },
    '_DemandRadarIcons-bbb222.js': {
      file: 'assets/DemandRadarIcons-bbb222.js',
      name: 'DemandRadarIcons',
      imports: ['_StatusLabel-ccc333.js', 'components/LearningHub.tsx'],
    },
    '_StatusLabel-ccc333.js': {
      file: 'assets/StatusLabel-ccc333.js',
      name: 'StatusLabel',
      // Intentional cycle back to DemandRadarIcons
      imports: ['_DemandRadarIcons-bbb222.js', 'index.html'],
      dynamicImports: ['components/DemandRadarPanel.tsx'],
    },
    '_shared-already-in-html.js': {
      file: 'assets/shared-in-html-ddd444.js',
      name: 'shared-in-html',
    },
    'components/DemandRadarPanel.tsx': {
      file: 'assets/DemandRadarPanel-eee555.js',
      name: 'DemandRadarPanel',
      isDynamicEntry: true,
    },
    'posthog.js': {
      file: 'assets/posthog-fff666.js',
      name: 'posthog',
      isDynamicEntry: true,
    },
  };

  // Homepage route ('translator') never emits extra modulepreloads
  assert.deepEqual(resolveRouteModulepreloads(syntheticManifest, 'translator'), []);

  const templateHtml = [
    '<!DOCTYPE html><html><head>',
    '<!-- ROUTE_HEAD_START --><!-- ROUTE_HEAD_END -->',
    '<script type="module" crossorigin src="/assets/index-entry123.js"></script>',
    '<link rel="modulepreload" crossorigin href="/assets/shared-in-html-ddd444.js" />',
    '<link rel="stylesheet" crossorigin href="/assets/index-style.css" />',
    '</head><body><div id="root"><!-- SSR_OUTLET --></div></body></html>',
  ].join('\n');

  const existingHrefs = extractReferencedAssetHrefs(templateHtml);
  assert.equal(existingHrefs.has('/assets/index-entry123.js'), true);
  assert.equal(existingHrefs.has('/assets/shared-in-html-ddd444.js'), true);

  const preloads = resolveRouteModulepreloads(syntheticManifest, 'learn', {
    excludeHrefs: existingHrefs,
  });

  assert.deepEqual(preloads, [
    '/assets/LearningHub-aaa111.js',
    '/assets/DemandRadarIcons-bbb222.js',
    '/assets/StatusLabel-ccc333.js',
  ]);

  // injectRouteHtml adds crossorigin modulepreload links for non-home routes and none for '/'
  const learnHtml = injectRouteHtml(templateHtml, ROUTES_BY_ID.learn, '<main>Learn</main>', {
    modulepreloads: preloads,
  });
  assert.match(
    learnHtml,
    /<link rel="modulepreload" crossorigin href="\/assets\/LearningHub-aaa111\.js" \/>/
  );
  assert.match(
    learnHtml,
    /<link rel="modulepreload" crossorigin href="\/assets\/DemandRadarIcons-bbb222\.js" \/>/
  );
  assert.match(
    learnHtml,
    /<link rel="modulepreload" crossorigin href="\/assets\/StatusLabel-ccc333\.js" \/>/
  );

  const homeHtml = injectRouteHtml(templateHtml, ROUTES_BY_ID.translator, '<main>Home</main>', {
    modulepreloads: [],
  });
  const homeHeadMatch = homeHtml.match(
    /<!--\s*ROUTE_HEAD_START\s*-->([\s\S]*?)<!--\s*ROUTE_HEAD_END\s*-->/
  );
  assert.ok(homeHeadMatch);
  assert.equal(homeHeadMatch[1].includes('rel="modulepreload"'), false);

  // Missing manifest entry fails fast with a clear error
  assert.throws(
    () => resolveRouteModulepreloads(syntheticManifest, 'support'),
    /missing entry "components\/CoffeePage\.tsx" for route "support"/
  );

  // Unknown lazy route fails fast
  assert.throws(
    () => resolveRouteModulepreloads(syntheticManifest, 'unknown-route'),
    /No manifest entry mapping configured for lazy route "unknown-route"/
  );
});

test('built dist/ splits all 6 non-home routes and DemandRadarPanel out of the homepage entry bundle', async () => {
  const distDir = path.join(ROOT_DIR, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  try {
    await fs.access(distIndexPath);
  } catch {
    return;
  }

  const assetsDir = path.join(distDir, 'assets');
  const assetFiles = await fs.readdir(assetsDir);
  const modernJsFiles = assetFiles.filter(
    (name) => name.endsWith('.js') && !name.includes('legacy')
  );

  // 1. Verify separate modern hashed chunks exist for all 6 non-home routes + DemandRadarPanel
  for (const prefix of EXPECTED_LAZY_CHUNK_PREFIXES) {
    const match = modernJsFiles.find((name) => name.startsWith(prefix));
    assert.ok(
      match,
      `Expected separate modern code-split chunk starting with "${prefix}" in dist/assets/, found: ${modernJsFiles.join(', ')}`
    );
  }

  // Verify >= 60 KB raw stays split out of index-*.js across the lazy chunks
  const splitChunkPrefixes = [...EXPECTED_LAZY_CHUNK_PREFIXES, 'DemandRadarIcons-'];
  let totalSplitBytes = 0;
  for (const prefix of splitChunkPrefixes) {
    const chunk = modernJsFiles.find((name) => name.startsWith(prefix));
    if (!chunk) continue;
    const chunkStat = await fs.stat(path.join(assetsDir, chunk));
    totalSplitBytes += chunkStat.size;
  }
  assert.ok(
    totalSplitBytes >= 60_000,
    `Expected >= 60,000 B across lazy route + DemandRadar chunks, got ${totalSplitBytes} B`
  );

  // 2. Verify homepage entry bundle excludes all non-home routes & DemandRadarPanel and stays under budget
  const modernEntry = modernJsFiles.find((name) => /^index-[^.]+\.js$/.test(name));
  assert.ok(modernEntry, `Expected modern entry chunk index-*.js in dist/assets/`);

  const entryPath = path.join(assetsDir, modernEntry);
  const entryStat = await fs.stat(entryPath);
  const entrySource = await fs.readFile(entryPath, 'utf8');

  // Accounts for PR #36 session persistence and PR #37 below-the-fold guide while staying below the 373,599 B pre-split baseline.
  const MAX_ENTRY_BYTES = 355_000;
  assert.ok(
    entryStat.size <= MAX_ENTRY_BYTES,
    `Expected homepage entry chunk <= ${MAX_ENTRY_BYTES} B, got ${entryStat.size} B`
  );

  for (const { name, marker } of FORBIDDEN_HOMEPAGE_ENTRY_MARKERS) {
    assert.equal(
      entrySource.includes(marker),
      false,
      `Homepage entry chunk ${modernEntry} must not bundle ${name} (found "${marker}")`
    );
  }

  // 3. Verify dist/sw.js precaches modern route chunks while excluding legacy and posthog chunks
  const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');
  for (const prefix of EXPECTED_LAZY_CHUNK_PREFIXES) {
    const chunk = modernJsFiles.find((name) => name.startsWith(prefix));
    assert.ok(
      swSource.includes(`/assets/${chunk}`),
      `dist/sw.js should precache modern code-split chunk /assets/${chunk} for offline navigation`
    );
  }
  assert.equal(swSource.includes('-legacy-'), false, 'dist/sw.js must exclude legacy chunks');

  // 4. Verify all 7 prerendered HTML files contain full route markup without Suspense fallbacks
  //    and inject route modulepreload hints only on the 6 non-home routes
  const prerenderChecks = [
    { file: 'index.html', expected: 'Statement to translate', expectedPreloadPrefixes: [] },
    {
      file: 'learn/index.html',
      expected: 'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication',
      expectedPreloadPrefixes: ['LearningHub-', 'DemandRadarIcons-'],
    },
    {
      file: 'other-tools/index.html',
      expected: 'Other Tools for the Community',
      expectedPreloadPrefixes: ['OtherTools-'],
    },
    {
      file: 'support/index.html',
      expected: 'Make a donation',
      expectedPreloadPrefixes: ['CoffeePage-'],
    },
    {
      file: 'privacy/index.html',
      expected: 'Analytics &amp; Session Recording Controls',
      expectedPreloadPrefixes: ['PrivacyPolicy-'],
    },
    {
      file: 'terms/index.html',
      expected: 'Nature of the Service (Disclaimer)',
      expectedPreloadPrefixes: ['TermsOfService-'],
    },
    {
      file: '404.html',
      expected: 'Page not found',
      expectedPreloadPrefixes: ['NotFound-'],
    },
  ];

  // Verify dist/.vite manifest metadata directory was cleaned up after prerendering
  await assert.rejects(
    () => fs.access(path.join(distDir, '.vite')),
    { code: 'ENOENT' },
    'dist/.vite build metadata directory should be removed after prerendering'
  );

  const modulepreloadRegex =
    /<link\s+rel="modulepreload"\s+crossorigin\s+href="(\/assets\/[^"]+)"\s*\/>/g;

  for (const { file, expected, expectedPreloadPrefixes } of prerenderChecks) {
    const html = await fs.readFile(path.join(distDir, file), 'utf8');
    assert.ok(
      html.includes(expected),
      `Expected prerendered ${file} to include "${expected}"`
    );
    assert.equal(
      html.includes('Loading page...'),
      false,
      `Prerendered ${file} must render synchronous route markup, not Suspense fallback`
    );

    const preloadHrefs = [...html.matchAll(modulepreloadRegex)].map((m) => m[1]);

    if (expectedPreloadPrefixes.length === 0) {
      assert.equal(
        html.includes('rel="modulepreload"'),
        false,
        `Homepage ${file} must not include route modulepreload links`
      );
      continue;
    }

    assert.ok(
      preloadHrefs.length >= expectedPreloadPrefixes.length,
      `Expected at least ${expectedPreloadPrefixes.length} modulepreload links in ${file}, found: ${JSON.stringify(preloadHrefs)}`
    );

    for (const prefix of expectedPreloadPrefixes) {
      const expectedChunk = modernJsFiles.find((name) => name.startsWith(prefix));
      assert.ok(expectedChunk, `Expected modern chunk starting with "${prefix}" in dist/assets/`);
      assert.ok(
        preloadHrefs.includes(`/assets/${expectedChunk}`),
        `Expected ${file} to include modulepreload for /assets/${expectedChunk}, found: ${JSON.stringify(preloadHrefs)}`
      );
    }

    for (const href of preloadHrefs) {
      assert.equal(
        href.includes(modernEntry),
        false,
        `${file} must not duplicate entry chunk ${modernEntry} as a modulepreload`
      );
      assert.equal(
        /legacy/i.test(href),
        false,
        `${file} must not preload legacy chunk ${href}`
      );
      assert.equal(
        /posthog/i.test(href),
        false,
        `${file} must not preload posthog chunk ${href}`
      );
      const assetName = href.replace(/^\/assets\//, '');
      assert.ok(
        assetFiles.includes(assetName),
        `Preloaded asset ${href} in ${file} must exist in dist/assets/`
      );
    }
  }
});
