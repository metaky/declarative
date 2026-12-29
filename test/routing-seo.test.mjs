import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import {
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  NOT_FOUND_ROUTE,
  ROUTES,
  ROUTES_BY_ID,
  matchRouteByPath,
  normalizePathname,
} from '../constants/routeManifest.js';
import {
  buildRouteHeadMarkup,
  getRouteJsonLd,
  serializeJsonLd,
} from '../constants/routeSeoSchemas.js';
import { generateLlmsFullTxt, generateLlmsTxt, generateSitemapXml } from '../scripts/prerender.mjs';
import { NAMED_TONE_GUIDES } from '../constants/tones.ts';
import {
  CAPACITY_LADDER_TIERS,
  FOUR_TONES_SCENARIOS,
  HIDDEN_DEMAND_PATTERNS,
  HIDDEN_DEMAND_PROMPTS,
} from '../constants/learnContent.ts';
import { CORE_SHELL_URLS } from '../scripts/build-sw.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function findAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((err) => (err ? reject(err) : resolve())));
  return port;
}

function requestHttp(port, pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: buffer.toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

function requestRawHttp(port, rawRequestTarget, host = 'declarativeapp.org') {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(
        `GET ${rawRequestTarget} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`
      );
    });
    const chunks = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      const rawResponse = Buffer.concat(chunks).toString('utf8');
      const headerEndIdx = rawResponse.indexOf('\r\n\r\n');
      const headerSection = headerEndIdx === -1 ? rawResponse : rawResponse.slice(0, headerEndIdx);
      const body = headerEndIdx === -1 ? '' : rawResponse.slice(headerEndIdx + 4);
      const [statusLine = '', ...headerLines] = headerSection.split('\r\n');
      const statusMatch = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
      const headers = {};
      for (const line of headerLines) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          headers[line.slice(0, colonIdx).trim().toLowerCase()] = line.slice(colonIdx + 1).trim();
        }
      }
      resolve({ statusCode, headers, body });
    });
  });
}

async function startMockServer() {
  const port = await findAvailablePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'development',
      DEV_USE_MOCK_TRANSLATIONS: 'true',
      DEV_BYPASS_CHALLENGE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`mock server did not start within 10s: ${output}`)),
      10_000
    );
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(`Server listening on port ${port}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once('exit', (exitCode) => {
      clearTimeout(timeout);
      reject(new Error(`mock server exited before accepting traffic (${exitCode}): ${output}`));
    });
  });

  return { child, port };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  await stopped;
}

test('routeManifest helpers normalize paths, match routes, and build head markup cleanly', () => {
  assert.equal(normalizePathname('/'), '/');
  assert.equal(normalizePathname(''), '/');
  assert.equal(normalizePathname('/learn/'), '/learn');
  assert.equal(normalizePathname('//learn///?utm=1#top'), '/learn');
  assert.equal(normalizePathname('other-tools/'), '/other-tools');
  assert.equal(normalizePathname('/\\example.com/'), '/example.com');
  assert.equal(normalizePathname('\\\\example.com/'), '/example.com');
  assert.equal(normalizePathname('/\\example.com/foo/'), '/example.com/foo');
  assert.equal(normalizePathname('/\\/example.com/'), '/example.com');
  assert.equal(normalizePathname('\\/example.com/'), '/example.com');
  assert.equal(normalizePathname('/\\example.com/?next=1'), '/example.com');
  assert.equal(normalizePathname('\\\\'), '/');

  assert.equal(matchRouteByPath('/')?.id, 'translator');
  assert.equal(matchRouteByPath('/learn/')?.id, 'learn');
  assert.equal(matchRouteByPath('/support')?.id, 'support');
  assert.equal(matchRouteByPath('/coffee'), null);
  assert.equal(matchRouteByPath('/does-not-exist'), null);

  const notFoundHead = buildRouteHeadMarkup(NOT_FOUND_ROUTE);
  assert.ok(notFoundHead.includes('<meta name="robots" content="noindex, follow" />'));
  assert.equal(notFoundHead.includes('<link rel="canonical"'), false);
  assert.equal(notFoundHead.includes('application/ld+json'), false);
  assert.ok(
    notFoundHead.includes(
      `<link rel="alternate" type="text/plain" href="${CANONICAL_ORIGIN}/llms.txt" title="LLMs.txt" />`
    )
  );

  for (const route of ROUTES) {
    assert.match(
      route.lastModified ?? '',
      /^\d{4}-\d{2}-\d{2}$/,
      `Route ${route.path} must define an ISO YYYY-MM-DD lastModified date`
    );
    const headMarkup = buildRouteHeadMarkup(route);
    assert.ok(
      headMarkup.includes(
        `<link rel="alternate" type="text/plain" href="${CANONICAL_ORIGIN}/llms.txt" title="LLMs.txt" />`
      ),
      `buildRouteHeadMarkup missing llms.txt alternate link for ${route.path}`
    );
  }

  const sitemap = generateSitemapXml(ROUTES);
  for (const route of ROUTES) {
    assert.ok(sitemap.includes(`<loc>${route.canonicalUrl}</loc>`));
    assert.ok(
      sitemap.includes(
        `<url>\n    <loc>${route.canonicalUrl}</loc>\n    <lastmod>${route.lastModified}</lastmod>\n  </url>`
      ),
      `sitemap.xml missing valid <lastmod> for ${route.canonicalUrl}`
    );
  }
  assert.equal(sitemap.includes('#/'), false);
  const lastmodMatches = [...sitemap.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)];
  assert.equal(lastmodMatches.length, ROUTES.length);

  // Fallback lastmod date applies when a route omits lastModified
  const fallbackSitemap = generateSitemapXml(
    [{ ...ROUTES_BY_ID.translator, lastModified: undefined }],
    { fallbackLastModified: '2026-06-15' }
  );
  assert.ok(
    fallbackSitemap.includes(
      `<url>\n    <loc>${ROUTES_BY_ID.translator.canonicalUrl}</loc>\n    <lastmod>2026-06-15</lastmod>\n  </url>`
    )
  );
});

test('enriched / and /learn JSON-LD schemas and client-side syncJsonLdScript behave cleanly', async () => {
  const extractJsonLd = (headMarkup) => {
    const match = headMarkup.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
    assert.ok(match, 'Expected <script type="application/ld+json"> in head markup');
    return JSON.parse(match[1]);
  };

  // Home (/) WebApplication node includes screenshot and visible featureList
  const homeGraph = extractJsonLd(buildRouteHeadMarkup(ROUTES_BY_ID.translator))['@graph'];
  const webAppNode = homeGraph.find((node) => node['@type'] === 'WebApplication');
  assert.ok(webAppNode, 'Expected WebApplication node in / JSON-LD');
  assert.equal(webAppNode.screenshot, DEFAULT_OG_IMAGE);
  assert.ok(Array.isArray(webAppNode.featureList) && webAppNode.featureList.length >= 3);
  assert.ok(
    webAppNode.featureList.some((item) => /declarative/i.test(item)),
    'WebApplication.featureList should include declarative translation'
  );
  assert.ok(
    webAppNode.featureList.some((item) => /tone/i.test(item)),
    'WebApplication.featureList should include tone selection'
  );
  assert.ok(
    webAppNode.featureList.some((item) => /fewer words/i.test(item)),
    'WebApplication.featureList should include Fewer Words toggle'
  );

  // /learn Article, DefinedTerm, and FAQPage nodes match visible LearningHub explainer copy
  const learnGraph = extractJsonLd(buildRouteHeadMarkup(ROUTES_BY_ID.learn))['@graph'];
  const articleNode = learnGraph.find((node) => node['@type'] === 'Article');
  assert.ok(articleNode, 'Expected Article node in /learn JSON-LD');
  assert.match(articleNode.datePublished, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(articleNode.dateModified, ROUTES_BY_ID.learn.lastModified);
  assert.equal(articleNode.image, DEFAULT_OG_IMAGE);
  assert.deepEqual(articleNode.mainEntityOfPage, {
    '@type': 'WebPage',
    '@id': `${CANONICAL_ORIGIN}/learn`,
  });

  const definedTermNode = learnGraph.find((node) => node['@type'] === 'DefinedTerm');
  assert.ok(definedTermNode, 'Expected DefinedTerm node in /learn JSON-LD');
  assert.equal(definedTermNode.name, 'Declarative Language');
  assert.ok(definedTermNode.description.length > 30);

  const learnFaqNode = learnGraph.find((node) => node['@type'] === 'FAQPage');
  assert.ok(learnFaqNode, 'Expected FAQPage node in /learn JSON-LD');
  assert.ok(Array.isArray(learnFaqNode.mainEntity) && learnFaqNode.mainEntity.length >= 2);
  const learningHubSource = await fs.readFile(
    path.join(ROOT_DIR, 'components', 'LearningHub.tsx'),
    'utf8'
  );
  const normalizedLearningHubText = learningHubSource
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ');
  for (const question of learnFaqNode.mainEntity) {
    assert.equal(question['@type'], 'Question');
    assert.equal(question.acceptedAnswer?.['@type'], 'Answer');
    assert.ok(
      normalizedLearningHubText.includes(question.acceptedAnswer.text),
      `Expected /learn FAQPage answer to match visible LearningHub copy: ${question.acceptedAnswer.text}`
    );
  }

  // Client-side syncJsonLdScript create, update, dedupe, and removal behavior
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const previousDocument = globalThis.document;

  try {
    const { syncJsonLdScript } = await vite.ssrLoadModule('/hooks/useSEO.ts');

    const headChildren = [];
    const makeScriptNode = (initialText = '') => {
      const node = {
        tagName: 'SCRIPT',
        type: 'application/ld+json',
        textContent: initialText,
        remove() {
          const idx = headChildren.indexOf(node);
          if (idx !== -1) headChildren.splice(idx, 1);
        },
      };
      return node;
    };

    globalThis.document = {
      head: {
        appendChild(node) {
          headChildren.push(node);
          return node;
        },
      },
      createElement(tag) {
        assert.equal(tag, 'script');
        return makeScriptNode();
      },
      querySelectorAll(selector) {
        assert.equal(selector, 'script[type="application/ld+json"]');
        return headChildren.filter((el) => el.type === 'application/ld+json');
      },
    };

    // 1. Creates a single JSON-LD script when none exists
    const homeJsonLd = getRouteJsonLd('translator');
    syncJsonLdScript(homeJsonLd, serializeJsonLd);
    assert.equal(headChildren.length, 1);
    assert.equal(headChildren[0].textContent, serializeJsonLd(homeJsonLd));

    // 2. Updates existing script in place and removes duplicate script nodes
    headChildren.push(makeScriptNode('{"stale":true}'));
    assert.equal(headChildren.length, 2);
    const learnJsonLd = getRouteJsonLd('learn');
    syncJsonLdScript(learnJsonLd, serializeJsonLd);
    assert.equal(headChildren.length, 1);
    assert.equal(headChildren[0].textContent, serializeJsonLd(learnJsonLd));

    // 3. Removes all JSON-LD script nodes when route jsonLd is null (/404)
    syncJsonLdScript(null, serializeJsonLd);
    assert.equal(headChildren.length, 0);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
    await vite.close();
  }
});

test('llms.txt and llms-full.txt generators follow llmstxt.org format, stay in sync with routes, and avoid keyword stuffing', async () => {
  assert.equal(
    await fileExists(path.join(ROOT_DIR, 'public', 'llms.txt')),
    false,
    'hand-maintained public/llms.txt must be retired so build output cannot conflict or drift'
  );
  assert.equal(CORE_SHELL_URLS.includes('/llms.txt'), false, 'llms.txt must not be precached by sw.js');
  assert.equal(CORE_SHELL_URLS.includes('/llms-full.txt'), false, 'llms-full.txt must not be precached by sw.js');

  const indexHtml = await fs.readFile(path.join(ROOT_DIR, 'index.html'), 'utf8');
  assert.ok(
    indexHtml.includes(
      `<link rel="alternate" type="text/plain" href="${CANONICAL_ORIGIN}/llms.txt" title="LLMs.txt" />`
    ),
    'index.html must include alternate text/plain link to /llms.txt'
  );

  const llmsTxt = generateLlmsTxt({ routes: ROUTES });
  const llmsFullTxt = generateLlmsFullTxt({ routes: ROUTES });

  // Deterministic output
  assert.equal(llmsTxt, generateLlmsTxt({ routes: ROUTES }));
  assert.equal(llmsFullTxt, generateLlmsFullTxt({ routes: ROUTES }));

  // llmstxt.org structure: H1 followed by blockquote summary
  assert.match(llmsTxt, /^# Declarative\n\n> .+/);
  assert.match(llmsFullTxt, /^# Declarative\n\n> .+/);

  // Markdown links with descriptions for every indexable route
  for (const route of ROUTES) {
    const escapedUrl = route.canonicalUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      llmsTxt,
      new RegExp(`^- \\[[^\\]]+\\]\\(${escapedUrl}\\): .+`, 'm'),
      `llms.txt missing Markdown link with description for ${route.canonicalUrl}`
    );
    assert.match(
      llmsFullTxt,
      new RegExp(`^- \\[[^\\]]+\\]\\(${escapedUrl}\\): .+`, 'm'),
      `llms-full.txt missing Markdown link with description for ${route.canonicalUrl}`
    );
  }

  // Link to llms-full.txt and related tools
  assert.match(
    llmsTxt,
    new RegExp(`^- \\[[^\\]]+\\]\\(${CANONICAL_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/llms-full\\.txt\\): .+`, 'm')
  );
  assert.ok(llmsTxt.includes('https://pdayouriep.org/'));
  assert.ok(llmsTxt.includes('https://pdayouriep.org/behavior-report'));

  // ## Optional section contains /support, /privacy, and /terms
  const optionalSectionIdx = llmsTxt.indexOf('## Optional');
  assert.ok(optionalSectionIdx !== -1, 'llms.txt must include an ## Optional section');
  const optionalSection = llmsTxt.slice(optionalSectionIdx);
  assert.ok(optionalSection.includes(`${CANONICAL_ORIGIN}/support`));
  assert.ok(optionalSection.includes(`${CANONICAL_ORIGIN}/privacy`));
  assert.ok(optionalSection.includes(`${CANONICAL_ORIGIN}/terms`));

  // Absence of keyword stuffing, legacy hash URLs, and retired Learning Hub naming
  for (const doc of [llmsTxt, llmsFullTxt]) {
    assert.equal(doc.includes('Search Intents And Phrases'), false);
    assert.equal(doc.includes('#/'), false);
    assert.equal(doc.includes('Learning Hub'), false);
  }

  assert.ok(llmsTxt.includes(`[Practice Declarative Language](${CANONICAL_ORIGIN}/learn):`));

  // Dynamic route sync: adding a route automatically appears in both generated files
  const syntheticRoute = {
    id: 'guides',
    path: '/guides',
    canonicalUrl: `${CANONICAL_ORIGIN}/guides`,
    robots: 'index, follow',
    includeInSitemap: true,
    title: 'Everyday Guides | Declarative',
    description: 'Practical guides for low-demand routines.',
  };
  assert.ok(
    generateLlmsTxt({ routes: [...ROUTES, syntheticRoute] }).includes(
      `- [Everyday Guides](${CANONICAL_ORIGIN}/guides): Practical guides for low-demand routines.`
    )
  );
  assert.ok(
    generateLlmsFullTxt({ routes: [...ROUTES, syntheticRoute] }).includes(
      `- [Everyday Guides](${CANONICAL_ORIGIN}/guides): Practical guides for low-demand routines.`
    )
  );

  // llms-full.txt stays in sync with canonical tones, Practice page guides, examples, and non-clinical guardrails
  assert.ok(llmsFullTxt.includes('**Default**'), 'llms-full.txt missing tone Default');
  for (const tone of NAMED_TONE_GUIDES) {
    assert.ok(llmsFullTxt.includes(`**${tone.name}**: ${tone.description}`), `llms-full.txt missing canonical tone ${tone.name}`);
  }
  assert.ok(llmsFullTxt.includes('## Practice Page & Core Concepts'));
  assert.ok(llmsFullTxt.includes('### Why Direct Demands Trigger Pushback'));
  assert.ok(llmsFullTxt.includes('**The Threat Response**'));
  assert.ok(llmsFullTxt.includes('**Creating Safety**'));
  assert.ok(llmsFullTxt.includes('### The Capacity Ladder'));
  for (const tier of CAPACITY_LADDER_TIERS) {
    assert.ok(llmsFullTxt.includes(`**${tier.badge} — ${tier.title}**`), `llms-full.txt missing Capacity Ladder tier ${tier.title}`);
  }
  assert.ok(llmsFullTxt.includes('### 6 Hidden Demand Patterns'));
  for (const pattern of HIDDEN_DEMAND_PATTERNS) {
    assert.ok(llmsFullTxt.includes(`**${pattern.title}**`), `llms-full.txt missing demand pattern ${pattern.title}`);
  }
  assert.ok(llmsFullTxt.includes('#### Spot the Hidden Demand (All 6 Prompts & Swaps)'));
  for (const prompt of HIDDEN_DEMAND_PROMPTS) {
    assert.ok(llmsFullTxt.includes(prompt.contextLabel), `llms-full.txt missing quiz contextLabel "${prompt.contextLabel}"`);
    assert.ok(llmsFullTxt.includes(prompt.fullSentence), `llms-full.txt missing quiz fullSentence for "${prompt.id}"`);
    assert.ok(llmsFullTxt.includes(prompt.swapText), `llms-full.txt missing quiz swapText for "${prompt.id}"`);
    assert.ok(llmsFullTxt.includes(prompt.whyItWorks), `llms-full.txt missing quiz whyItWorks for "${prompt.id}"`);
    for (const token of prompt.tokens.filter((t) => t.isDemand)) {
      assert.ok(llmsFullTxt.includes(token.tagLabel), `llms-full.txt missing tagLabel "${token.tagLabel}"`);
      assert.ok(llmsFullTxt.includes(token.coachingNote), `llms-full.txt missing coachingNote for "${prompt.id}:${token.id}"`);
    }
  }
  assert.ok(llmsFullTxt.includes('#### Same Moment, Four Tones (All 32 Phrases)'));
  for (const scenario of FOUR_TONES_SCENARIOS) {
    assert.ok(llmsFullTxt.includes(scenario.label), `llms-full.txt missing Four Tones scenario "${scenario.label}"`);
    assert.ok(llmsFullTxt.includes(scenario.imperativePrompt), `llms-full.txt missing imperativePrompt for "${scenario.id}"`);
    for (const tone of NAMED_TONE_GUIDES) {
      const phrase = scenario.phrases[tone.name];
      assert.ok(llmsFullTxt.includes(phrase.standard), `llms-full.txt missing standard phrase for "${scenario.id}:${tone.name}"`);
      assert.ok(llmsFullTxt.includes(phrase.fewerWords), `llms-full.txt missing fewerWords phrase for "${scenario.id}:${tone.name}"`);
      assert.ok(llmsFullTxt.includes(phrase.whyItHelps), `llms-full.txt missing whyItHelps for "${scenario.id}:${tone.name}"`);
    }
  }
  assert.ok(llmsFullTxt.includes('not medical advice, clinical diagnosis, therapy, crisis support'));

  const flipCards = JSON.parse(
    await fs.readFile(path.join(ROOT_DIR, 'constants', 'flipCards.json'), 'utf8')
  );
  assert.ok(flipCards.length > 0);
  assert.ok(llmsFullTxt.includes(flipCards[0].before));
  assert.ok(llmsFullTxt.includes(flipCards[0].after));
});

test('built dist and server.js serve standalone prerendered routes, 301 redirects, real 404, and discovery files', async () => {
  const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!(await fileExists(distIndexPath))) {
    return;
  }

  for (const route of [...ROUTES, NOT_FOUND_ROUTE]) {
    const filePath = path.join(ROOT_DIR, 'dist', route.htmlOutputPath);
    assert.equal(await fileExists(filePath), true, `Missing prerendered file: ${route.htmlOutputPath}`);
  }
  assert.equal(await fileExists(path.join(ROOT_DIR, 'dist', 'sitemap.xml')), true, 'Missing dist/sitemap.xml');
  assert.equal(await fileExists(path.join(ROOT_DIR, 'dist', 'llms.txt')), true, 'Missing dist/llms.txt');
  assert.equal(await fileExists(path.join(ROOT_DIR, 'dist', 'llms-full.txt')), true, 'Missing dist/llms-full.txt');

  const expectedBodyContentById = {
    translator: 'Turn Demands into Connections',
    learn: 'Building Good Declarative Language Habits',
    'other-tools': 'Other Tools for the Community',
    support: 'Support the Mission',
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
  };

  const { child, port } = await startMockServer();
  try {
    for (const route of ROUTES) {
      const res = await requestHttp(port, route.path);
      assert.equal(res.statusCode, 200, `Expected 200 on ${route.path}`);
      assert.equal(res.headers['cache-control'], 'public, max-age=0, must-revalidate');
      assert.ok(res.headers.etag, `Expected weak ETag on ${route.path}`);

      const revalidated = await requestHttp(port, route.path, {
        'If-None-Match': res.headers.etag,
      });
      assert.equal(revalidated.statusCode, 304, `Expected 304 on ${route.path} with matching ETag`);
      assert.equal(revalidated.headers['cache-control'], 'public, max-age=0, must-revalidate');

      const rootContentMatch = res.body.match(/<div id="root">([\s\S]*?)<\/div><script|(<div id="root">[\s\S]*?<\/footer>)/);
      assert.ok(rootContentMatch, `Missing prerendered root markup on ${route.path}`);
      assert.ok(
        res.body.includes(expectedBodyContentById[route.id]),
        `Prerendered HTML for ${route.path} missing "${expectedBodyContentById[route.id]}"`
      );

      // Single <h1> per page, real <a href="..."> navigation links
      const h1Matches = res.body.match(/<h1\b/gi) || [];
      assert.equal(h1Matches.length, 1, `Expected exactly 1 <h1> on ${route.path}, found ${h1Matches.length}`);

      for (const expectedHref of ['href="/learn"', 'href="/other-tools"', 'href="/support"', 'href="/privacy"', 'href="/terms"']) {
        assert.ok(res.body.includes(expectedHref), `Missing semantic link ${expectedHref} on ${route.path}`);
      }

      assert.ok(
        res.body.includes(
          `<link rel="alternate" type="text/plain" href="${CANONICAL_ORIGIN}/llms.txt" title="LLMs.txt" />`
        ),
        `Prerendered HTML for ${route.path} missing alternate text/plain link to /llms.txt`
      );

      // Onboarding modal and inline welcome hint must never appear in prerendered HTML (especially on subpages)
      assert.equal(res.body.includes('Welcome to Declarative!'), false, `Onboarding modal must not prerender on ${route.path}`);
      assert.equal(res.body.includes('New to Declarative?'), false, `Inline welcome hint must not prerender on ${route.path}`);
      assert.equal(res.body.includes('Dismiss welcome hint'), false, `Inline welcome hint dismiss button must not prerender on ${route.path}`);
    }

    // Trailing slash normalization 301s
    const learnSlash = await requestHttp(port, '/learn/');
    assert.equal(learnSlash.statusCode, 301);
    assert.equal(learnSlash.headers.location, '/learn');

    const learnSlashQuery = await requestHttp(port, '/learn/?utm_source=test');
    assert.equal(learnSlashQuery.statusCode, 301);
    assert.equal(learnSlashQuery.headers.location, '/learn?utm_source=test');

    // Backslash and mixed-slash paths must never produce cross-origin redirects
    for (const [rawTarget, expectedLocation] of [
      ['/\\example.com/', '/example.com'],
      ['/\\example.com/?next=1', '/example.com?next=1'],
      ['/\\/example.com/', '/example.com'],
      ['//example.com/', '/example.com'],
    ]) {
      const rawRes = await requestRawHttp(port, rawTarget);
      if (rawRes.statusCode === 301 && rawRes.headers.location) {
        const resolved = new URL(rawRes.headers.location, CANONICAL_ORIGIN);
        assert.equal(
          resolved.origin,
          CANONICAL_ORIGIN,
          `Redirect for ${rawTarget} escaped canonical origin: ${rawRes.headers.location}`
        );
        assert.equal(rawRes.headers.location, expectedLocation);
        assert.equal(rawRes.headers.location.includes('\\'), false);
      } else {
        assert.notEqual(rawRes.statusCode, 301);
      }
    }

    // Legacy /coffee redirects
    const coffee = await requestHttp(port, '/coffee');
    assert.equal(coffee.statusCode, 301);
    assert.equal(coffee.headers.location, '/support');

    const coffeeDonate = await requestHttp(port, '/coffee/donate?ref=card');
    assert.equal(coffeeDonate.statusCode, 301);
    assert.equal(coffeeDonate.headers.location, '/support?ref=card#donate-section');

    // Real HTTP 404 for unknown routes (no soft-404 200)
    const notFound = await requestHttp(port, '/this-route-does-not-exist');
    assert.equal(notFound.statusCode, 404);
    assert.equal(notFound.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    assert.ok(notFound.body.includes('<meta name="robots" content="noindex, follow" />'));
    assert.ok(notFound.body.includes('Page not found'));
    assert.equal(notFound.body.includes('<link rel="canonical"'), false);
    assert.equal(notFound.body.includes('application/ld+json'), false);

    // Discovery files: sitemap.xml, robots.txt, llms.txt
    const sitemapRes = await requestHttp(port, '/sitemap.xml');
    assert.equal(sitemapRes.statusCode, 200);
    assert.match(String(sitemapRes.headers['content-type']), /xml/i);
    assert.equal(sitemapRes.body.includes('#/'), false);
    for (const route of ROUTES) {
      assert.ok(sitemapRes.body.includes(`<loc>${CANONICAL_ORIGIN}${route.path}</loc>`));
      assert.ok(sitemapRes.body.includes(`<lastmod>${route.lastModified}</lastmod>`));
    }

    const robotsRes = await requestHttp(port, '/robots.txt');
    assert.equal(robotsRes.statusCode, 200);
    assert.match(String(robotsRes.headers['content-type']), /^text\/plain;\s*charset=utf-8$/i);
    assert.equal(robotsRes.headers['cache-control'], 'public, max-age=3600');
    assert.ok(robotsRes.body.includes(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`));
    assert.ok(robotsRes.body.includes(`# LLM documentation: ${CANONICAL_ORIGIN}/llms.txt`));
    for (const line of robotsRes.body.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      assert.match(
        trimmed,
        /^(?:User-agent|Allow|Disallow|Sitemap):/i,
        `Unexpected non-standard robots.txt directive: ${trimmed}`
      );
    }

    const llmsRes = await requestHttp(port, '/llms.txt');
    assert.equal(llmsRes.statusCode, 200);
    assert.match(String(llmsRes.headers['content-type']), /^text\/plain;\s*charset=utf-8$/i);
    assert.equal(llmsRes.headers['cache-control'], 'public, max-age=3600');
    assert.match(llmsRes.body, /^# Declarative\n\n> .+/);
    assert.equal(llmsRes.body.includes('#/'), false, 'llms.txt must not reference legacy #/ URLs');
    assert.equal(llmsRes.body.includes('Search Intents And Phrases'), false, 'llms.txt must not include keyword stuffing');
    assert.ok(llmsRes.body.includes(`](${CANONICAL_ORIGIN}/llms-full.txt):`));
    assert.ok(llmsRes.body.includes('## Optional'));
    for (const route of ROUTES) {
      assert.ok(llmsRes.body.includes(`](${route.canonicalUrl}):`), `llms.txt missing Markdown link for ${route.canonicalUrl}`);
    }

    const llmsFullRes = await requestHttp(port, '/llms-full.txt');
    assert.equal(llmsFullRes.statusCode, 200);
    assert.match(String(llmsFullRes.headers['content-type']), /^text\/plain;\s*charset=utf-8$/i);
    assert.equal(llmsFullRes.headers['cache-control'], 'public, max-age=3600');
    assert.match(llmsFullRes.body, /^# Declarative\n\n> .+/);
    assert.equal(llmsFullRes.body.includes('#/'), false, 'llms-full.txt must not reference legacy #/ URLs');
    assert.equal(llmsFullRes.body.includes('Search Intents And Phrases'), false, 'llms-full.txt must not include keyword stuffing');
    assert.ok(llmsFullRes.body.includes('## Practice Page & Core Concepts'));
    assert.ok(llmsFullRes.body.includes('### The Capacity Ladder'));
    assert.ok(llmsFullRes.body.includes('### 6 Hidden Demand Patterns'));
    assert.ok(llmsFullRes.body.includes('#### Spot the Hidden Demand (All 6 Prompts & Swaps)'));
    assert.ok(llmsFullRes.body.includes('#### Same Moment, Four Tones (All 32 Phrases)'));
    for (const prompt of HIDDEN_DEMAND_PROMPTS) {
      assert.ok(llmsFullRes.body.includes(prompt.swapText), `Served /llms-full.txt missing quiz swap for "${prompt.id}"`);
    }
    for (const scenario of FOUR_TONES_SCENARIOS) {
      for (const tone of NAMED_TONE_GUIDES) {
        const phrase = scenario.phrases[tone.name];
        assert.ok(
          llmsFullRes.body.includes(phrase.standard),
          `Served /llms-full.txt missing standard phrase for "${scenario.id}:${tone.name}"`
        );
        assert.ok(
          llmsFullRes.body.includes(phrase.fewerWords),
          `Served /llms-full.txt missing fewerWords phrase for "${scenario.id}:${tone.name}"`
        );
      }
    }
    assert.ok(llmsFullRes.body.includes('## Representative Before-and-After Examples'));
    assert.ok(llmsFullRes.body.includes('## Educational Guardrails and Privacy'));
    for (const route of ROUTES) {
      assert.ok(llmsFullRes.body.includes(`](${route.canonicalUrl}):`), `llms-full.txt missing Markdown link for ${route.canonicalUrl}`);
    }
  } finally {
    await stopServer(child);
  }
});

test('/other-tools metadata, CollectionPage JSON-LD, prerendered content, heading hierarchy, and contextual links meet school advocacy hub requirements', async () => {
  const otherToolsRoute = ROUTES.find((route) => route.id === 'other-tools');
  assert.ok(otherToolsRoute, 'Missing other-tools route in ROUTES');

  // Search-snippet length and intent-matched metadata checks
  assert.ok(
    otherToolsRoute.title.length <= 65,
    `Expected /other-tools title <= 65 chars, got ${otherToolsRoute.title.length}`
  );
  assert.ok(
    otherToolsRoute.description.length <= 160,
    `Expected /other-tools description <= 160 chars, got ${otherToolsRoute.description.length}`
  );
  assert.match(otherToolsRoute.title, /PDA/i);
  assert.match(otherToolsRoute.title, /school advocacy/i);
  assert.match(otherToolsRoute.title, /IEP/i);
  assert.match(otherToolsRoute.title, /504/i);
  assert.match(otherToolsRoute.title, /behavior/i);

  assert.match(otherToolsRoute.description, /PDA school advocacy/i);
  assert.match(otherToolsRoute.description, /IEP/i);
  assert.match(otherToolsRoute.description, /504 plan/i);
  assert.match(otherToolsRoute.description, /behavior incident report/i);

  // CollectionPage JSON-LD ItemList entries include concise descriptions
  const collectionNode = getRouteJsonLd('other-tools')?.['@graph']?.find(
    (node) => node['@type'] === 'CollectionPage'
  );
  assert.ok(collectionNode, 'Expected CollectionPage node in /other-tools JSON-LD');
  assert.match(collectionNode.description, /IEP/i);
  assert.match(collectionNode.description, /504 plan/i);
  assert.match(collectionNode.description, /behavior incident report/i);

  const itemList = collectionNode.mainEntity?.itemListElement || [];
  assert.equal(itemList.length, 2, 'Expected 2 ItemList entries in CollectionPage JSON-LD');
  for (const item of itemList) {
    assert.ok(item.name && item.name.trim().length > 0, 'ItemList entry missing name');
    assert.ok(item.url && item.url.startsWith('https://'), 'ItemList entry missing URL');
    assert.ok(
      typeof item.description === 'string' && item.description.trim().length >= 40,
      `ItemList entry "${item.name}" missing plain-language description`
    );
  }

  // Post-build prerendered HTML assertions for /other-tools and /learn
  const distOtherToolsPath = path.join(ROOT_DIR, 'dist', 'other-tools', 'index.html');
  if (!(await fileExists(distOtherToolsPath))) {
    return;
  }

  const otherToolsHtml = await fs.readFile(distOtherToolsPath, 'utf8');
  assert.equal(
    otherToolsHtml.includes('More Tools Coming Soon'),
    false,
    'Prerendered /other-tools must not contain "More Tools Coming Soon"'
  );
  assert.ok(otherToolsHtml.includes('https://pdayouriep.org/'));
  assert.ok(otherToolsHtml.includes('https://pdayouriep.org/behavior-report'));
  assert.ok(otherToolsHtml.includes('mailto:declarativeapp@gmail.com'));
  assert.match(otherToolsHtml, /educational/i);
  assert.match(otherToolsHtml, /do not provide legal advice/i);

  // Visible body word count > 500
  const bodyMatch = otherToolsHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  assert.ok(bodyMatch, 'Expected <body> in dist/other-tools/index.html');
  const visibleText = bodyMatch[1]
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const wordCount = visibleText ? visibleText.split(/\s+/).filter(Boolean).length : 0;
  assert.ok(
    wordCount > 500,
    `Expected prerendered /other-tools body word count > 500, got ${wordCount}`
  );

  // Strict heading hierarchy: single h1, h2 sections, h3 items, zero skipped levels
  const headings = [...bodyMatch[1].matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({
    level: Number(m[1]),
    text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  }));
  assert.equal(headings.filter((h) => h.level === 1).length, 1, 'Expected exactly 1 <h1> on /other-tools');
  assert.ok(headings.filter((h) => h.level === 2).length >= 4, 'Expected at least 4 <h2> headings on /other-tools');
  assert.ok(headings.filter((h) => h.level === 3).length >= 6, 'Expected at least 6 <h3> headings on /other-tools');
  for (let i = 1; i < headings.length; i += 1) {
    assert.ok(
      headings[i].level <= headings[i - 1].level + 1,
      `Heading level skipped on /other-tools from h${headings[i - 1].level} ("${headings[i - 1].text}") to h${headings[i].level} ("${headings[i].text}")`
    );
  }

  // Contextual internal links inside <main> on /other-tools (to / and /learn)
  const otherToolsMainMatch = otherToolsHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  assert.ok(otherToolsMainMatch, 'Expected <main> in dist/other-tools/index.html');
  assert.ok(
    otherToolsMainMatch[1].includes('href="/"'),
    'Expected contextual internal link to / inside /other-tools <main>'
  );
  assert.ok(
    otherToolsMainMatch[1].includes('href="/learn"'),
    'Expected contextual internal link to /learn inside /other-tools <main>'
  );

  // Reciprocal contextual internal link inside <main> on /learn (to /other-tools)
  const distLearnPath = path.join(ROOT_DIR, 'dist', 'learn', 'index.html');
  const learnHtml = await fs.readFile(distLearnPath, 'utf8');
  const learnMainMatch = learnHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  assert.ok(learnMainMatch, 'Expected <main> in dist/learn/index.html');
  assert.ok(
    learnMainMatch[1].includes('href="/other-tools"'),
    'Expected reciprocal contextual internal link to /other-tools inside /learn <main>'
  );

  // Prerendered /learn/index.html exposes all curated phrases, swaps, and coaching notes inside <details> drawers
  const decodedLearnHtml = learnHtml
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
  assert.ok(
    decodedLearnHtml.includes('Pathological Demand Avoidance (PDA)'),
    'Prerendered /learn/index.html must mention Pathological Demand Avoidance (PDA)'
  );
  assert.ok(
    decodedLearnHtml.includes('examples'),
    'Prerendered /learn/index.html must mention declarative language examples'
  );
  const learnDetailsBlocks = [...decodedLearnHtml.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)].map(
    (m) => m[0]
  );
  assert.equal(learnDetailsBlocks.length, 2, 'Expected 2 <details> drawers in prerendered /learn/index.html');
  const allDetailsText = learnDetailsBlocks.join('\n');
  for (const scenario of FOUR_TONES_SCENARIOS) {
    assert.ok(allDetailsText.includes(scenario.imperativePrompt));
    for (const tone of NAMED_TONE_GUIDES) {
      const phrase = scenario.phrases[tone.name];
      assert.ok(allDetailsText.includes(phrase.standard));
      assert.ok(allDetailsText.includes(phrase.fewerWords));
      assert.ok(allDetailsText.includes(phrase.whyItHelps));
    }
  }
  for (const prompt of HIDDEN_DEMAND_PROMPTS) {
    assert.ok(allDetailsText.includes(prompt.fullSentence));
    assert.ok(allDetailsText.includes(prompt.swapText));
    assert.ok(allDetailsText.includes(prompt.whyItWorks));
    for (const token of prompt.tokens.filter((t) => t.isDemand)) {
      assert.ok(allDetailsText.includes(token.coachingNote));
    }
  }
});
