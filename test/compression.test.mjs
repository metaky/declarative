import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import express from 'express';

import { ROUTES } from '../constants/routeManifest.js';
import { precompressAssetsDir } from '../scripts/vitePrecompressPlugin.mjs';
import {
  createDynamicCompressionMiddleware,
  isCompressibleContentType,
  negotiateEncoding,
} from '../services/httpCompression.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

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

function requestHttp(port, pathname, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          buffer,
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function varyIncludes(varyHeader, token) {
  if (!varyHeader) return false;
  return String(varyHeader)
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .includes(token.toLowerCase());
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

test('negotiateEncoding prefers br over gzip and respects RFC 9110 q-values, x-gzip, and identity', () => {
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br');
  assert.equal(negotiateEncoding('br, gzip'), 'br');
  assert.equal(negotiateEncoding('gzip'), 'gzip');
  assert.equal(negotiateEncoding('x-gzip'), 'gzip');
  assert.equal(negotiateEncoding('br'), 'br');
  assert.equal(negotiateEncoding('identity'), null);
  assert.equal(negotiateEncoding(''), null);
  assert.equal(negotiateEncoding(undefined), null);
  assert.equal(negotiateEncoding('br;q=0, gzip;q=1'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0.5, gzip;q=0.9'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0.9, gzip;q=0.9'), 'br');
  assert.equal(negotiateEncoding('*'), 'br');
  assert.equal(negotiateEncoding('*;q=0'), null);
  assert.equal(negotiateEncoding('br, gzip', ['gzip']), 'gzip');
  assert.equal(negotiateEncoding('br', ['gzip']), null);

  // Strict RFC 9110 qvalue validation & explicit identity precedence
  assert.equal(negotiateEncoding('br;q=1.5, gzip;q=0.8'), 'gzip');
  assert.equal(negotiateEncoding('br;q=1.5'), null);
  assert.equal(negotiateEncoding('br;q=invalid, gzip;q=0.5'), 'gzip');
  assert.equal(negotiateEncoding('identity;q=1, gzip;q=0.5'), null);
  assert.equal(negotiateEncoding('identity;q=0.9, br;q=0.4, gzip;q=0.6'), null);
  assert.equal(negotiateEncoding('identity;q=0.5, gzip;q=0.9'), 'gzip');
  assert.equal(negotiateEncoding('identity;q=1, gzip;q=1'), 'gzip');
});

test('isCompressibleContentType matches text/JSON/SVG/XML and excludes binary formats', () => {
  assert.equal(isCompressibleContentType('text/html; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/css; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/javascript; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/javascript'), true);
  assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/manifest+json; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('image/svg+xml'), true);
  assert.equal(isCompressibleContentType('application/xml'), true);

  assert.equal(isCompressibleContentType('image/png'), false);
  assert.equal(isCompressibleContentType('image/jpeg'), false);
  assert.equal(isCompressibleContentType('image/webp'), false);
  assert.equal(isCompressibleContentType('font/woff2'), false);
  assert.equal(isCompressibleContentType('application/octet-stream'), false);
  assert.equal(isCompressibleContentType('application/gzip'), false);
  assert.equal(isCompressibleContentType(''), false);
});

test('precompressAssetsDir emits .br and .gz sidecars for compressible text > 1024 B and skips binary, tiny, or incompressible files', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'declarative-precompress-'));
  try {
    const sampleJs = 'export const msg = "Declarative language helps connection";\n'.repeat(80);
    const sampleCss = '.hero { color: #1b2a4a; background: #faf8f5; }\n'.repeat(80);
    const sampleSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8"/></svg>'.repeat(20);
    const sampleJson = JSON.stringify({
      items: Array.from({ length: 120 }, (_, i) => `declarative-item-${i}`),
    });
    const sampleTxt = 'Declarative text asset content.\n'.repeat(60);
    const tinyJs = 'export const x = 1;\n';
    const incompressibleBytes = crypto.randomBytes(2048);
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const fakeWoff2 = Buffer.from('wOF2-binary-font-data');

    await Promise.all([
      fs.writeFile(path.join(tempDir, 'app.js'), sampleJs),
      fs.writeFile(path.join(tempDir, 'app.css'), sampleCss),
      fs.writeFile(path.join(tempDir, 'icon.svg'), sampleSvg),
      fs.writeFile(path.join(tempDir, 'data.json'), sampleJson),
      fs.writeFile(path.join(tempDir, 'notes.txt'), sampleTxt),
      fs.writeFile(path.join(tempDir, 'tiny.js'), tinyJs),
      fs.writeFile(path.join(tempDir, 'random.txt'), incompressibleBytes),
      fs.writeFile(path.join(tempDir, 'logo.png'), fakePng),
      fs.writeFile(path.join(tempDir, 'font.woff2'), fakeWoff2),
    ]);

    await precompressAssetsDir(tempDir);

    for (const [name, expected] of [
      ['app.js', sampleJs],
      ['app.css', sampleCss],
      ['icon.svg', sampleSvg],
      ['data.json', sampleJson],
      ['notes.txt', sampleTxt],
    ]) {
      const brBuf = await fs.readFile(path.join(tempDir, `${name}.br`));
      const gzBuf = await fs.readFile(path.join(tempDir, `${name}.gz`));
      assert.equal(zlib.brotliDecompressSync(brBuf).toString('utf8'), expected, `${name}.br roundtrip mismatch`);
      assert.equal(zlib.gunzipSync(gzBuf).toString('utf8'), expected, `${name}.gz roundtrip mismatch`);
      assert.ok(brBuf.length < Buffer.byteLength(expected), `${name}.br should be smaller than raw`);
      assert.ok(gzBuf.length < Buffer.byteLength(expected), `${name}.gz should be smaller than raw`);
    }

    assert.equal(await fileExists(path.join(tempDir, 'tiny.js.br')), false);
    assert.equal(await fileExists(path.join(tempDir, 'tiny.js.gz')), false);
    assert.equal(await fileExists(path.join(tempDir, 'random.txt.br')), false);
    assert.equal(await fileExists(path.join(tempDir, 'random.txt.gz')), false);
    assert.equal(await fileExists(path.join(tempDir, 'logo.png.br')), false);
    assert.equal(await fileExists(path.join(tempDir, 'logo.png.gz')), false);
    assert.equal(await fileExists(path.join(tempDir, 'font.woff2.br')), false);
    assert.equal(await fileExists(path.join(tempDir, 'font.woff2.gz')), false);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('dynamic compression middleware handles JSON, Vary merging, 206 Range bypass, variant ETag 304, HEAD, and flushHeaders', async () => {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Vary', 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');
    next();
  });
  app.use(createDynamicCompressionMiddleware({ threshold: 1024 }));
  app.get('/large.json', (req, res) => {
    res.json({
      suggestions: Array.from({ length: 40 }, (_, i) => ({
        id: i,
        text: `I notice it is time to wrap up activity number ${i} whenever you feel ready.`,
      })),
    });
  });
  app.get('/small.json', (req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/partial.txt', (req, res) => {
    const slice = 'A'.repeat(1500);
    res.status(206);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Range', 'bytes 0-1499/3000');
    res.setHeader('Content-Length', String(slice.length));
    res.end(slice);
  });
  app.get('/flushed.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.flushHeaders();
    res.write('Flushed chunk '.repeat(120));
    res.end('done');
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const largeBr = await requestHttp(port, '/large.json', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(largeBr.statusCode, 200);
    assert.equal(largeBr.headers['content-encoding'], 'br');
    assert.equal(Number(largeBr.headers['content-length']), largeBr.buffer.length);
    assert.equal(varyIncludes(largeBr.headers.vary, 'Accept-Encoding'), true);
    assert.equal(varyIncludes(largeBr.headers.vary, 'Sec-Fetch-Site'), true);
    assert.ok(largeBr.headers.etag);

    // Conditional 304 with matching variant ETag
    const largeBr304 = await requestHttp(port, '/large.json', {
      'Accept-Encoding': 'br, gzip',
      'If-None-Match': largeBr.headers.etag,
    });
    assert.equal(largeBr304.statusCode, 304);
    assert.equal(largeBr304.buffer.length, 0);
    assert.equal(largeBr304.headers.etag, largeBr.headers.etag);
    assert.equal(varyIncludes(largeBr304.headers.vary, 'Accept-Encoding'), true);

    // Non-matching encoding variant ETag must return 200 with requested encoding
    const largeGzipMismatch = await requestHttp(port, '/large.json', {
      'Accept-Encoding': 'gzip',
      'If-None-Match': largeBr.headers.etag,
    });
    assert.equal(largeGzipMismatch.statusCode, 200);
    assert.equal(largeGzipMismatch.headers['content-encoding'], 'gzip');
    assert.notEqual(largeGzipMismatch.headers.etag, largeBr.headers.etag);

    const largeIdentity = await requestHttp(port, '/large.json', { 'Accept-Encoding': 'identity' });
    assert.equal(largeIdentity.headers['content-encoding'], undefined);
    assert.equal(varyIncludes(largeIdentity.headers.vary, 'Accept-Encoding'), true);
    assert.deepEqual(zlib.brotliDecompressSync(largeBr.buffer), largeIdentity.buffer);

    // HEAD request must not send a body and must still advertise Vary: Accept-Encoding
    const largeHead = await requestHttp(port, '/large.json', { 'Accept-Encoding': 'br, gzip' }, 'HEAD');
    assert.equal(largeHead.statusCode, 200);
    assert.equal(largeHead.buffer.length, 0);
    assert.equal(varyIncludes(largeHead.headers.vary, 'Accept-Encoding'), true);

    const smallBr = await requestHttp(port, '/small.json', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(smallBr.statusCode, 200);
    assert.equal(smallBr.headers['content-encoding'], undefined);
    assert.equal(varyIncludes(smallBr.headers.vary, 'Accept-Encoding'), true);

    // 206 Partial Content / Content-Range must NEVER be dynamically compressed
    const partialRes = await requestHttp(port, '/partial.txt', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(partialRes.statusCode, 206);
    assert.equal(partialRes.headers['content-encoding'], undefined);
    assert.equal(partialRes.headers['content-range'], 'bytes 0-1499/3000');
    assert.equal(partialRes.buffer.length, 1500);
    assert.equal(varyIncludes(partialRes.headers.vary, 'Accept-Encoding'), true);

    // Early res.flushHeaders() must not throw ERR_HTTP_HEADERS_SENT
    const flushedRes = await requestHttp(port, '/flushed.txt', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(flushedRes.statusCode, 200);
    assert.equal(flushedRes.headers['content-encoding'], undefined);
    assert.ok(flushedRes.buffer.toString('utf8').endsWith('done'));
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('built dist and server.js serve pre-compressed /assets/* and dynamically compressed HTML routes with exact parity', async () => {
  const distIndexPath = path.join(DIST_DIR, 'index.html');
  if (!(await fileExists(distIndexPath))) {
    return;
  }

  // Locate entry modern JS and CSS bundles from dist/assets/
  const assetEntries = await fs.readdir(path.join(DIST_DIR, 'assets'));
  const entryJs = assetEntries.find((f) => /^index-[^.]+\.js$/.test(f) && !f.includes('legacy'));
  const entryCss = assetEntries.find((f) => /^index-[^.]+\.css$/.test(f));

  assert.ok(entryJs, `Expected modern entry JS in dist/assets/, found: ${assetEntries.join(', ')}`);
  assert.ok(entryCss, `Expected entry CSS in dist/assets/, found: ${assetEntries.join(', ')}`);

  // Requirement 1: sidecar .br and .gz files exist alongside entry JS and CSS
  for (const assetName of [entryJs, entryCss]) {
    assert.equal(
      await fileExists(path.join(DIST_DIR, 'assets', `${assetName}.br`)),
      true,
      `Missing .br sidecar for ${assetName}`
    );
    assert.equal(
      await fileExists(path.join(DIST_DIR, 'assets', `${assetName}.gz`)),
      true,
      `Missing .gz sidecar for ${assetName}`
    );
  }

  const { child, port } = await startMockServer();
  try {
    const htmlPaths = ROUTES.map((route) => route.path);
    const assetPaths = [`/assets/${entryJs}`, `/assets/${entryCss}`];

    let totalRawHomepageBytes = 0;
    let totalGzipHomepageBytes = 0;
    let totalBrHomepageBytes = 0;

    for (const targetPath of [...htmlPaths, ...assetPaths]) {
      const isAsset = targetPath.startsWith('/assets/');
      const expectedCacheControl = isAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, no-store, must-revalidate';

      const [brRes, gzRes, idRes] = await Promise.all([
        requestHttp(port, targetPath, { 'Accept-Encoding': 'br, gzip' }),
        requestHttp(port, targetPath, { 'Accept-Encoding': 'gzip' }),
        requestHttp(port, targetPath, { 'Accept-Encoding': 'identity' }),
      ]);

      // Status codes & cache headers
      for (const [label, res] of [['br', brRes], ['gzip', gzRes], ['identity', idRes]]) {
        assert.equal(res.statusCode, 200, `${targetPath} (${label}) expected 200`);
        assert.equal(
          res.headers['cache-control'],
          expectedCacheControl,
          `${targetPath} (${label}) cache-control mismatch`
        );
        assert.equal(
          varyIncludes(res.headers.vary, 'Accept-Encoding'),
          true,
          `${targetPath} (${label}) missing Vary: Accept-Encoding (got: ${res.headers.vary})`
        );
        assert.equal(
          res.headers['x-content-type-options'],
          'nosniff',
          `${targetPath} (${label}) missing X-Content-Type-Options`
        );
        assert.equal(
          res.headers['x-frame-options'],
          'SAMEORIGIN',
          `${targetPath} (${label}) missing X-Frame-Options`
        );
        assert.ok(
          res.headers['content-security-policy'],
          `${targetPath} (${label}) missing Content-Security-Policy`
        );
        assert.equal(
          Number(res.headers['content-length']),
          res.buffer.length,
          `${targetPath} (${label}) Content-Length mismatch`
        );
      }

      // Content-Encoding & Content-Type checks
      assert.equal(brRes.headers['content-encoding'], 'br', `${targetPath} expected br encoding`);
      assert.equal(gzRes.headers['content-encoding'], 'gzip', `${targetPath} expected gzip encoding`);
      assert.equal(idRes.headers['content-encoding'], undefined, `${targetPath} identity should not be encoded`);

      if (targetPath.endsWith('.js')) {
        assert.match(String(brRes.headers['content-type']), /javascript/i);
        assert.match(String(gzRes.headers['content-type']), /javascript/i);
      } else if (targetPath.endsWith('.css')) {
        assert.match(String(brRes.headers['content-type']), /text\/css/i);
        assert.match(String(gzRes.headers['content-type']), /text\/css/i);
      } else {
        assert.match(String(brRes.headers['content-type']), /text\/html/i);
        assert.match(String(gzRes.headers['content-type']), /text\/html/i);
      }

      // Exact decompressed byte parity (also proves no double-compression!)
      const decompressedBr = zlib.brotliDecompressSync(brRes.buffer);
      const decompressedGz = zlib.gunzipSync(gzRes.buffer);
      assert.deepEqual(decompressedBr, idRes.buffer, `${targetPath} br decompressed bytes differ from identity`);
      assert.deepEqual(decompressedGz, idRes.buffer, `${targetPath} gzip decompressed bytes differ from identity`);

      // Compression actually shrinks payload
      assert.ok(brRes.buffer.length < idRes.buffer.length, `${targetPath} br should be smaller than raw`);
      assert.ok(gzRes.buffer.length < idRes.buffer.length, `${targetPath} gzip should be smaller than raw`);

      // Distinct variant ETags
      assert.ok(brRes.headers.etag, `${targetPath} br missing ETag`);
      assert.ok(gzRes.headers.etag, `${targetPath} gzip missing ETag`);
      assert.ok(idRes.headers.etag, `${targetPath} identity missing ETag`);
      assert.notEqual(brRes.headers.etag, idRes.headers.etag, `${targetPath} br and identity ETags must differ`);
      assert.notEqual(gzRes.headers.etag, idRes.headers.etag, `${targetPath} gzip and identity ETags must differ`);

      if (targetPath === '/' || isAsset) {
        totalRawHomepageBytes += idRes.buffer.length;
        totalGzipHomepageBytes += gzRes.buffer.length;
        totalBrHomepageBytes += brRes.buffer.length;
      }
    }

    // Verify transfer size savings on homepage bundle (/, entry JS, entry CSS)
    assert.ok(
      totalGzipHomepageBytes < totalRawHomepageBytes * 0.35,
      `Expected >65% gzip savings, got raw=${totalRawHomepageBytes}, gzip=${totalGzipHomepageBytes}`
    );
    assert.ok(
      totalBrHomepageBytes < totalGzipHomepageBytes,
      `Expected Brotli (${totalBrHomepageBytes}) < Gzip (${totalGzipHomepageBytes})`
    );

    // Conditional request (If-None-Match) works with pre-compressed asset ETag
    const jsBrFirst = await requestHttp(port, `/assets/${entryJs}`, { 'Accept-Encoding': 'br, gzip' });
    const jsBrNotModified = await requestHttp(port, `/assets/${entryJs}`, {
      'Accept-Encoding': 'br, gzip',
      'If-None-Match': jsBrFirst.headers.etag,
    });
    assert.equal(jsBrNotModified.statusCode, 304);
    assert.equal(varyIncludes(jsBrNotModified.headers.vary, 'Accept-Encoding'), true);

    // Conditional request (If-None-Match) works on dynamically compressed routes (/ and /llms.txt)
    for (const dynamicPath of ['/', '/llms.txt']) {
      const firstBr = await requestHttp(port, dynamicPath, { 'Accept-Encoding': 'br, gzip' });
      assert.equal(firstBr.statusCode, 200);
      assert.equal(firstBr.headers['content-encoding'], 'br');
      const notModified = await requestHttp(port, dynamicPath, {
        'Accept-Encoding': 'br, gzip',
        'If-None-Match': firstBr.headers.etag,
      });
      assert.equal(notModified.statusCode, 304, `${dynamicPath} expected 304 on matching br ETag`);
      assert.equal(notModified.buffer.length, 0);
      assert.equal(varyIncludes(notModified.headers.vary, 'Accept-Encoding'), true);

      const gzipAfterBrEtag = await requestHttp(port, dynamicPath, {
        'Accept-Encoding': 'gzip',
        'If-None-Match': firstBr.headers.etag,
      });
      assert.equal(gzipAfterBrEtag.statusCode, 200, `${dynamicPath} must not 304 across encodings`);
      assert.equal(gzipAfterBrEtag.headers['content-encoding'], 'gzip');
    }

    // Range request (206 Partial Content) on dynamically compressed static file must NOT be compressed
    const llmsRaw = await requestHttp(port, '/llms.txt', { 'Accept-Encoding': 'identity' });
    const llmsRange = await requestHttp(port, '/llms.txt', {
      'Accept-Encoding': 'br, gzip',
      Range: 'bytes=0-1499',
    });
    assert.equal(llmsRange.statusCode, 206);
    assert.equal(llmsRange.headers['content-encoding'], undefined);
    assert.equal(llmsRange.headers['content-range'], `bytes 0-1499/${llmsRaw.buffer.length}`);
    assert.deepEqual(llmsRange.buffer, llmsRaw.buffer.subarray(0, 1500));

    // Unsatisfiable Range (416) on pre-compressed asset must NOT be mislabeled Content-Encoding: br
    const invalidRange = await requestHttp(port, `/assets/${entryJs}`, {
      'Accept-Encoding': 'br, gzip',
      Range: 'bytes=999999999-',
    });
    assert.equal(invalidRange.statusCode, 416);
    assert.equal(invalidRange.headers['content-encoding'], undefined);

    // HEAD requests work cleanly on both pre-compressed assets and dynamically compressed routes
    const headJs = await requestHttp(port, `/assets/${entryJs}`, { 'Accept-Encoding': 'br, gzip' }, 'HEAD');
    assert.equal(headJs.statusCode, 200);
    assert.equal(headJs.buffer.length, 0);
    assert.equal(headJs.headers['content-encoding'], 'br');
    assert.match(String(headJs.headers['content-type']), /javascript/i);
    assert.equal(Number(headJs.headers['content-length']), jsBrFirst.buffer.length);

    const headRoot = await requestHttp(port, '/', { 'Accept-Encoding': 'br, gzip' }, 'HEAD');
    assert.equal(headRoot.statusCode, 200);
    assert.equal(headRoot.buffer.length, 0);
    assert.equal(varyIncludes(headRoot.headers.vary, 'Accept-Encoding'), true);

    // sw.js and 404.html are dynamically compressed with expected Cache-Control and parity
    const [swBr, swId] = await Promise.all([
      requestHttp(port, '/sw.js', { 'Accept-Encoding': 'br, gzip' }),
      requestHttp(port, '/sw.js', { 'Accept-Encoding': 'identity' }),
    ]);
    assert.equal(swBr.statusCode, 200);
    assert.equal(swBr.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    assert.equal(swBr.headers['content-encoding'], 'br');
    assert.deepEqual(zlib.brotliDecompressSync(swBr.buffer), swId.buffer);

    const [notFoundBr, notFoundId] = await Promise.all([
      requestHttp(port, '/does-not-exist-compression-check', { 'Accept-Encoding': 'br, gzip' }),
      requestHttp(port, '/does-not-exist-compression-check', { 'Accept-Encoding': 'identity' }),
    ]);
    assert.equal(notFoundBr.statusCode, 404);
    assert.equal(notFoundBr.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    assert.equal(notFoundBr.headers['content-encoding'], 'br');
    assert.deepEqual(zlib.brotliDecompressSync(notFoundBr.buffer), notFoundId.buffer);

    // Binary assets must NOT be compressed
    for (const pngPath of ['/og-image.png', '/icon-192.png']) {
      const pngRes = await requestHttp(port, pngPath, { 'Accept-Encoding': 'br, gzip' });
      assert.equal(pngRes.statusCode, 200);
      assert.equal(pngRes.headers['content-encoding'], undefined, `${pngPath} must not be compressed`);
    }

    // Small responses <= 1,024 B must NOT be compressed
    for (const smallPath of ['/api/healthz', '/robots.txt']) {
      const smallRes = await requestHttp(port, smallPath, { 'Accept-Encoding': 'br, gzip' });
      assert.equal(smallRes.statusCode, 200);
      assert.equal(smallRes.headers['content-encoding'], undefined, `${smallPath} <= 1024 B must not be compressed`);
      assert.equal(varyIncludes(smallRes.headers.vary, 'Accept-Encoding'), true);
    }
  } finally {
    await stopServer(child);
  }
});
