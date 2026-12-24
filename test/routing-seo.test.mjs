import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CANONICAL_ORIGIN,
  NOT_FOUND_ROUTE,
  ROUTES,
  buildRouteHeadMarkup,
  matchRouteByPath,
  normalizePathname,
} from '../constants/routeManifest.js';
import { generateSitemapXml } from '../scripts/prerender.mjs';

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

  assert.equal(matchRouteByPath('/')?.id, 'translator');
  assert.equal(matchRouteByPath('/learn/')?.id, 'learn');
  assert.equal(matchRouteByPath('/support')?.id, 'support');
  assert.equal(matchRouteByPath('/coffee'), null);
  assert.equal(matchRouteByPath('/does-not-exist'), null);

  const notFoundHead = buildRouteHeadMarkup(NOT_FOUND_ROUTE);
  assert.ok(notFoundHead.includes('<meta name="robots" content="noindex, follow" />'));
  assert.equal(notFoundHead.includes('<link rel="canonical"'), false);

  const sitemap = generateSitemapXml(ROUTES);
  for (const route of ROUTES) {
    assert.ok(sitemap.includes(`<loc>${route.canonicalUrl}</loc>`));
  }
  assert.equal(sitemap.includes('#/'), false);
  assert.equal(sitemap.includes('<lastmod>'), false);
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
      assert.equal(res.headers['cache-control'], 'no-cache, no-store, must-revalidate');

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

    // Discovery files: sitemap.xml, robots.txt, llms.txt
    const sitemapRes = await requestHttp(port, '/sitemap.xml');
    assert.equal(sitemapRes.statusCode, 200);
    assert.match(String(sitemapRes.headers['content-type']), /xml/i);
    assert.equal(sitemapRes.body.includes('#/'), false);
    for (const route of ROUTES) {
      assert.ok(sitemapRes.body.includes(`<loc>${CANONICAL_ORIGIN}${route.path}</loc>`));
    }

    const robotsRes = await requestHttp(port, '/robots.txt');
    assert.equal(robotsRes.statusCode, 200);
    assert.ok(robotsRes.body.includes(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`));

    const llmsRes = await requestHttp(port, '/llms.txt');
    assert.equal(llmsRes.statusCode, 200);
    assert.equal(llmsRes.body.includes('#/'), false, 'llms.txt must not reference legacy #/ URLs');
    assert.ok(llmsRes.body.includes(`${CANONICAL_ORIGIN}/learn`));
    assert.ok(llmsRes.body.includes(`${CANONICAL_ORIGIN}/other-tools`));
    assert.ok(llmsRes.body.includes(`${CANONICAL_ORIGIN}/support`));
  } finally {
    await stopServer(child);
  }
});
