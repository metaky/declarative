import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ROUTES } from '../constants/routeManifest.js';
import { SEO_METADATA } from '../constants/seo.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXPECTED_TITLE = 'Declarative Language Translator | PDA Communication Tool';
const EXPECTED_DESCRIPTION =
  'Turn everyday demands into calm, declarative language for PDA and neurodivergent communication. Built by the neurodiverse community, for the community.';

function parsePngInfo(buffer) {
  assert.ok(buffer.length >= 24, `PNG buffer too small: ${buffer.length} bytes`);
  assert.ok(buffer.subarray(0, 8).equals(PNG_SIGNATURE), 'Missing valid PNG signature');
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'IHDR', 'First PNG chunk must be IHDR');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length,
  };
}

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
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
  return port;
}

function requestHttp(port, pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            buffer,
            body: buffer.toString('utf8'),
          });
        });
      }
    );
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

  const started = new Promise((resolve, reject) => {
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

  await started;
  return { child, port };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  await stopped;
}

test('raster share and icon PNG assets exist with exact dimensions and size limits', async () => {
  const expectedAssets = [
    { file: 'og-image.png', width: 1200, height: 630, maxBytes: 300 * 1024 },
    { file: 'apple-touch-icon.png', width: 180, height: 180 },
    { file: 'icon-192.png', width: 192, height: 192 },
    { file: 'icon-512.png', width: 512, height: 512 },
  ];

  for (const asset of expectedAssets) {
    const assetPath = path.join(ROOT_DIR, 'public', asset.file);
    const buf = await fs.readFile(assetPath);
    const info = parsePngInfo(buf);
    assert.equal(info.width, asset.width, `${asset.file} width mismatch`);
    assert.equal(info.height, asset.height, `${asset.file} height mismatch`);
    if (asset.maxBytes) {
      assert.ok(info.bytes < asset.maxBytes, `${asset.file} is ${info.bytes} bytes (must be < ${asset.maxBytes})`);
    }
  }
});

test('public/robots.txt and public/manifest.json cleanups are in place', async () => {
  assert.equal(await fileExists(path.join(ROOT_DIR, 'robots.txt')), false, 'root robots.txt should be moved to public/robots.txt');
  const robotsTxt = await fs.readFile(path.join(ROOT_DIR, 'public', 'robots.txt'), 'utf8');
  assert.match(robotsTxt, /User-agent:\s*\*/i);
  assert.match(robotsTxt, /Allow:\s*\//i);
  assert.match(robotsTxt, /Sitemap:\s*https:\/\/declarativeapp\.org\/sitemap\.xml/i);

  const manifest = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'public', 'manifest.json'), 'utf8'));
  const iconSources = new Set((manifest.icons || []).map((icon) => icon.src));
  assert.ok(iconSources.has('/icon-192.png'), 'manifest.json missing /icon-192.png');
  assert.ok(iconSources.has('/icon-512.png'), 'manifest.json missing /icon-512.png');
});

test('index.html Open Graph, Twitter Card, icons, canonical redirect, and SEO manifest align', async () => {
  const indexHtml = await fs.readFile(path.join(ROOT_DIR, 'index.html'), 'utf8');

  assert.match(indexHtml, new RegExp(`<title>${EXPECTED_TITLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`));
  assert.ok(indexHtml.includes(`content="${EXPECTED_DESCRIPTION}"`), 'index.html description mismatch');

  const requiredMetaSnippets = [
    '<meta property="og:type" content="website" />',
    '<meta property="og:locale" content="en_US" />',
    '<meta property="og:site_name" content="Declarative" />',
    '<meta property="og:url" content="https://declarativeapp.org/" />',
    `<meta property="og:title" content="${EXPECTED_TITLE}" />`,
    `<meta property="og:description" content="${EXPECTED_DESCRIPTION}" />`,
    '<meta property="og:image" content="https://declarativeapp.org/og-image.png" />',
    '<meta property="og:image:type" content="image/png" />',
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="Declarative — turn everyday demands into calm, declarative language for PDA and neurodivergent communication" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${EXPECTED_TITLE}" />`,
    `<meta name="twitter:description" content="${EXPECTED_DESCRIPTION}" />`,
    '<meta name="twitter:image" content="https://declarativeapp.org/og-image.png" />',
    '<meta name="twitter:image:alt" content="Declarative — turn everyday demands into calm, declarative language for PDA and neurodivergent communication" />',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />',
    '<link rel="canonical" href="https://declarativeapp.org/" />',
    "var canonicalHost = 'declarativeapp.org';",
  ];

  for (const snippet of requiredMetaSnippets) {
    assert.ok(indexHtml.includes(snippet), `index.html missing expected snippet: ${snippet}`);
  }

  for (const route of ROUTES) {
    assert.ok(SEO_METADATA[route.id], `constants/seo.ts missing route ${route.id}`);
    assert.equal(SEO_METADATA[route.id].title, route.title);
    assert.equal(SEO_METADATA[route.id].description, route.description);
    assert.equal(SEO_METADATA[route.id].canonicalUrl, route.canonicalUrl);
  }

  const translatorTsx = await fs.readFile(path.join(ROOT_DIR, 'components', 'Translator.tsx'), 'utf8');
  assert.ok(translatorTsx.includes("url: 'https://declarativeapp.org/',"), 'Translator share URL missing trailing slash');
});

test('server.js handles www redirects, CORP overrides on share/icon PNGs, and built dist parity', async () => {
  const { child, port } = await startMockServer();
  try {
    const wwwRoot = await requestHttp(port, '/', { Host: 'www.declarativeapp.org' });
    assert.equal(wwwRoot.statusCode, 301);
    assert.equal(wwwRoot.headers.location, 'https://declarativeapp.org/');

    const wwwPath = await requestHttp(port, '/some/path?x=1', { Host: 'www.declarativeapp.org' });
    assert.equal(wwwPath.statusCode, 301);
    assert.equal(wwwPath.headers.location, 'https://declarativeapp.org/some/path?x=1');

    const healthz = await requestHttp(port, '/api/healthz');
    assert.equal(healthz.statusCode, 200);
    assert.equal(healthz.headers['cross-origin-resource-policy'], 'same-origin');

    const missingPng = await requestHttp(port, '/does-not-exist.png');
    assert.equal(missingPng.statusCode, 404);

    const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.html');
    if (await fileExists(distIndexPath)) {
      const ogImg = await requestHttp(port, '/og-image.png');
      assert.equal(ogImg.statusCode, 200);
      assert.match(String(ogImg.headers['content-type']), /image\/png/i);
      assert.equal(ogImg.headers['cross-origin-resource-policy'], 'cross-origin');
      assert.equal(ogImg.headers['cache-control'], 'public, max-age=86400');
      const ogInfo = parsePngInfo(ogImg.buffer);
      assert.equal(ogInfo.width, 1200);
      assert.equal(ogInfo.height, 630);

      const touchIcon = await requestHttp(port, '/apple-touch-icon.png');
      assert.equal(touchIcon.statusCode, 200);
      assert.match(String(touchIcon.headers['content-type']), /image\/png/i);
      assert.equal(touchIcon.headers['cross-origin-resource-policy'], 'cross-origin');
      assert.equal(touchIcon.headers['cache-control'], 'public, max-age=86400');

      const robotsRes = await requestHttp(port, '/robots.txt');
      assert.equal(robotsRes.statusCode, 200);
      assert.match(robotsRes.body, /Allow:\s*\//i);

      const escapeHtml = (v) =>
        String(v)
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');

      for (const route of ROUTES) {
        const routeRes = await requestHttp(port, route.path);
        const expectedHtmlTitle = escapeHtml(route.title);
        const expectedHtmlDescription = escapeHtml(route.description);
        assert.equal(routeRes.statusCode, 200, `Expected 200 for ${route.path}`);
        assert.equal(routeRes.headers['cross-origin-resource-policy'], 'same-origin');
        assert.equal(routeRes.headers['cache-control'], 'no-cache, no-store, must-revalidate');
        assert.ok(routeRes.body.includes(`<title>${expectedHtmlTitle}</title>`), `Missing title for ${route.path}`);
        assert.ok(
          routeRes.body.includes(`<meta name="description" content="${expectedHtmlDescription}" />`),
          `Missing description for ${route.path}`
        );
        assert.ok(
          routeRes.body.includes(`<link rel="canonical" href="${route.canonicalUrl}" />`),
          `Missing canonical for ${route.path}`
        );
        assert.ok(
          routeRes.body.includes(`<meta property="og:url" content="${route.canonicalUrl}" />`),
          `Missing og:url for ${route.path}`
        );
        assert.ok(
          routeRes.body.includes(`<meta property="og:title" content="${expectedHtmlTitle}" />`),
          `Missing og:title for ${route.path}`
        );
        assert.ok(
          routeRes.body.includes('https://declarativeapp.org/og-image.png'),
          `Missing og:image for ${route.path}`
        );
        assert.ok(
          routeRes.body.includes('<script type="application/ld+json">'),
          `Missing JSON-LD for ${route.path}`
        );
      }
    }
  } finally {
    await stopServer(child);
  }
});
