import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

export const PRECOMPRESSED_CONTENT_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_MIME_REGEX =
  /^(?:text\/[^;\s]+|application\/(?:javascript|x-javascript|json|xml|manifest\+json|[a-z0-9.+-]+\+(?:json|xml))|image\/svg\+xml)(?:\s*;|$)/i;

const ENCODING_PRIORITY = ['br', 'gzip'];
const MAX_DYNAMIC_BUFFER_BYTES = 5 * 1024 * 1024; // 5 MiB safety cap

/**
 * Parses an HTTP Accept-Encoding header per RFC 9110 and chooses the best
 * supported encoding from availableEncodings (preferring br over gzip on ties).
 * Returns null if no supported encoding is acceptable or identity has strictly higher q.
 */
export function negotiateEncoding(acceptEncodingHeader, availableEncodings = ENCODING_PRIORITY) {
  if (!acceptEncodingHeader || typeof acceptEncodingHeader !== 'string') {
    return null;
  }

  const available = availableEncodings.filter((enc) => enc === 'br' || enc === 'gzip');
  if (available.length === 0) {
    return null;
  }

  const parsed = new Map();
  let wildcardQ = null;

  for (const rawPart of acceptEncodingHeader.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;

    const segments = part.split(';').map((s) => s.trim());
    let coding = segments[0].toLowerCase();
    if (!coding) continue;
    if (coding === 'x-gzip') {
      coding = 'gzip';
    }

    let q = 1;
    let invalidQ = false;
    for (let i = 1; i < segments.length; i += 1) {
      if (!/^q\s*=/i.test(segments[i])) continue;
      const match = /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?|\.\d{1,3})$/i.exec(segments[i]);
      if (!match) {
        invalidQ = true;
        break;
      }
      q = Number.parseFloat(match[1]);
      if (Number.isNaN(q) || q < 0 || q > 1) {
        invalidQ = true;
        break;
      }
      break;
    }

    if (invalidQ) continue;

    if (coding === '*') {
      wildcardQ = q;
    } else {
      parsed.set(coding, q);
    }
  }

  let bestEncoding = null;
  let bestQ = 0;

  for (const encoding of ENCODING_PRIORITY) {
    if (!available.includes(encoding)) continue;

    let q = 0;
    if (parsed.has(encoding)) {
      q = parsed.get(encoding);
    } else if (wildcardQ !== null) {
      q = wildcardQ;
    }

    if (q > bestQ) {
      bestQ = q;
      bestEncoding = encoding;
    }
  }

  if (parsed.has('identity') && parsed.get('identity') > bestQ) {
    return null;
  }

  return bestEncoding;
}

/**
 * Returns true when a Content-Type header represents compressible text/JSON/SVG/XML data.
 * Returns false for already-compressed binary formats (png, jpg, webp, woff2, etc.).
 */
export function isCompressibleContentType(contentType) {
  if (!contentType || typeof contentType !== 'string') {
    return false;
  }
  return COMPRESSIBLE_MIME_REGEX.test(contentType.trim());
}

async function isRegularFile(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function appendEncodingToEtag(etag, encoding) {
  if (!etag || typeof etag !== 'string') return etag;
  const trimmed = etag.trim();
  if (!trimmed.endsWith('"')) return etag;
  const withoutClosing = trimmed.slice(0, -1);
  if (withoutClosing.startsWith('W/')) {
    return `${withoutClosing}-${encoding}"`;
  }
  return `W/${withoutClosing}-${encoding}"`;
}

function normalizeWeakEtag(etag) {
  const trimmed = String(etag || '').trim();
  return trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed;
}

function ifNoneMatchMatches(ifNoneMatchHeader, targetEtag) {
  if (!ifNoneMatchHeader || !targetEtag) return false;
  const trimmedHeader = String(ifNoneMatchHeader).trim();
  if (trimmedHeader === '*') return true;

  const normalizedTarget = normalizeWeakEtag(targetEtag);
  const candidates = trimmedHeader.match(/(?:W\/)?"[^"]*"/g);
  if (!candidates) return false;

  return candidates.some((candidate) => normalizeWeakEtag(candidate) === normalizedTarget);
}

/**
 * Applies Content-Encoding and original Content-Type headers prepared by
 * createPrecompressedStaticMiddleware once express.static confirms a file response.
 */
export function applyPrecompressedStaticHeaders(res) {
  const precompressed = res?.locals?.precompressed;
  if (!precompressed) return;
  res.setHeader('Content-Encoding', precompressed.encoding);
  res.setHeader('Content-Type', precompressed.contentType);
}

/**
 * Serves build-time pre-compressed .br or .gz sidecar files from distDir
 * before falling back to express.static uncompressed files.
 * Scoped to `prefix` (default `/assets/`) so root routes like /sw.js or /manifest.json
 * never incur stat calls or risk bypassing Cache-Control rules.
 * Always adds Vary: Accept-Encoding for compressible static files.
 */
export function createPrecompressedStaticMiddleware(distDir, { prefix = '/assets/' } = {}) {
  const resolvedDistDir = path.resolve(distDir);
  const distPrefix = resolvedDistDir.endsWith(path.sep)
    ? resolvedDistDir
    : `${resolvedDistDir}${path.sep}`;
  const availabilityCache = new Map();

  async function getFileAvailability(rawFilePath) {
    if (availabilityCache.has(rawFilePath)) {
      return availabilityCache.get(rawFilePath);
    }

    const [hasRaw, hasBr, hasGz] = await Promise.all([
      isRegularFile(rawFilePath),
      isRegularFile(`${rawFilePath}.br`),
      isRegularFile(`${rawFilePath}.gz`),
    ]);
    const entry = { hasRaw, hasBr, hasGz };

    // Cache positive lookups (content-hashed dist/assets/ files are immutable per process)
    if (hasRaw || hasBr || hasGz) {
      availabilityCache.set(rawFilePath, entry);
    }

    return entry;
  }

  return async function precompressedStaticMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return next();
    }

    if (prefix && !decodedPath.startsWith(prefix)) {
      return next();
    }

    const ext = path.extname(decodedPath).toLowerCase();
    const contentType = PRECOMPRESSED_CONTENT_TYPES[ext];
    if (!contentType) {
      return next();
    }

    const relativePath = decodedPath.replace(/^\/+/, '');
    const rawFilePath = path.resolve(resolvedDistDir, relativePath);
    if (!rawFilePath.startsWith(distPrefix)) {
      return next();
    }

    const { hasRaw, hasBr, hasGz } = await getFileAvailability(rawFilePath);
    if (!hasRaw && !hasBr && !hasGz) {
      return next();
    }

    res.vary('Accept-Encoding');

    const available = [];
    if (hasBr) available.push('br');
    if (hasGz) available.push('gzip');

    if (available.length === 0) {
      return next();
    }

    const chosen = negotiateEncoding(req.headers['accept-encoding'], available);
    if (!chosen) {
      return next();
    }

    const sidecarExt = chosen === 'br' ? '.br' : '.gz';
    const qIdx = req.url.indexOf('?');
    const pathnamePart = qIdx === -1 ? req.url : req.url.slice(0, qIdx);
    const queryPart = qIdx === -1 ? '' : req.url.slice(qIdx);

    req.url = `${pathnamePart}${sidecarExt}${queryPart}`;
    res.locals.precompressed = {
      encoding: chosen,
      contentType,
    };
    return next();
  };
}

/**
 * Dynamic HTTP compression middleware for Express 5.
 * Compresses non-precompressed compressible responses strictly above `threshold` bytes
 * using Brotli (preferred) or Gzip, sets accurate Content-Length and variant ETag,
 * supports conditional If-None-Match (304) against variant ETags, bypasses 206/Content-Range,
 * skips buffering for HEAD/identity clients, and always sets Vary: Accept-Encoding on
 * compressible responses.
 */
export function createDynamicCompressionMiddleware({ threshold = 1024 } = {}) {
  return function dynamicCompressionMiddleware(req, res, next) {
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);
    const origFlushHeaders = typeof res.flushHeaders === 'function' ? res.flushHeaders.bind(res) : null;

    function ensureVaryBeforeHeaders() {
      if (res.headersSent) return;
      const cacheControl = res.getHeader('Cache-Control');
      if (cacheControl && /\bno-transform\b/i.test(String(cacheControl))) {
        return;
      }
      const contentType = res.getHeader('Content-Type');
      if (contentType && isCompressibleContentType(String(contentType))) {
        res.vary('Accept-Encoding');
      }
    }

    const preNegotiated =
      req.method === 'HEAD'
        ? null
        : negotiateEncoding(req.headers['accept-encoding'], ENCODING_PRIORITY);

    // Zero-buffering path for HEAD or clients that do not accept br/gzip (e.g. identity):
    // still add Vary: Accept-Encoding on compressible responses before headers are flushed.
    if (!preNegotiated) {
      function restoreNoBufferMethods() {
        res.writeHead = origWriteHead;
        res.write = origWrite;
        res.end = origEnd;
        if (origFlushHeaders) {
          res.flushHeaders = origFlushHeaders;
        }
      }

      if (origFlushHeaders) {
        res.flushHeaders = function varyOnlyFlushHeaders() {
          ensureVaryBeforeHeaders();
          restoreNoBufferMethods();
          return origFlushHeaders();
        };
      }

      res.writeHead = function varyOnlyWriteHead(statusCode, statusMessageOrHeaders, maybeHeaders) {
        let statusMessage;
        let headers;
        if (typeof statusMessageOrHeaders === 'string') {
          statusMessage = statusMessageOrHeaders;
          headers = maybeHeaders;
        } else {
          headers = statusMessageOrHeaders;
        }
        if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
          for (const [key, value] of Object.entries(headers)) {
            if (value !== undefined) {
              res.setHeader(key, value);
            }
          }
        }
        if (statusCode >= 400 && res.locals?.precompressed && !res.headersSent) {
          res.removeHeader('Content-Encoding');
        }
        ensureVaryBeforeHeaders();
        restoreNoBufferMethods();
        if (statusMessage !== undefined) {
          return origWriteHead(statusCode, statusMessage);
        }
        return origWriteHead(statusCode);
      };

      res.write = function varyOnlyWrite(chunk, encodingOrCb, maybeCb) {
        ensureVaryBeforeHeaders();
        restoreNoBufferMethods();
        return origWrite(chunk, encodingOrCb, maybeCb);
      };

      res.end = function varyOnlyEnd(chunkOrCb, encodingOrCb, maybeCb) {
        ensureVaryBeforeHeaders();
        restoreNoBufferMethods();
        return origEnd(chunkOrCb, encodingOrCb, maybeCb);
      };

      return next();
    }

    let passThrough = false;
    let bufferedBytes = 0;
    const chunks = [];
    let pendingWriteHead = null;

    function restoreResponseMethods() {
      passThrough = true;
      res.writeHead = origWriteHead;
      res.write = origWrite;
      res.end = origEnd;
      if (origFlushHeaders) {
        res.flushHeaders = origFlushHeaders;
      }
    }

    function flushPendingWriteHead() {
      restoreResponseMethods();
      if (!pendingWriteHead) return;
      const { statusCode, statusMessage } = pendingWriteHead;
      pendingWriteHead = null;
      if (statusMessage !== undefined) {
        origWriteHead(statusCode, statusMessage);
      } else {
        origWriteHead(statusCode);
      }
    }

    if (origFlushHeaders) {
      res.flushHeaders = function patchedFlushHeaders() {
        if (!passThrough) {
          ensureVaryBeforeHeaders();
          flushPendingWriteHead();
        }
        return origFlushHeaders();
      };
    }

    function isNonCompressibleStatus(statusCode) {
      return statusCode < 200 || statusCode === 204 || statusCode === 206 || statusCode === 304;
    }

    function shouldBypassImmediately(statusCode = res.statusCode) {
      if (res.headersSent) {
        return true;
      }

      if (isNonCompressibleStatus(statusCode)) {
        return true;
      }

      if (res.getHeader('Content-Range')) {
        return true;
      }

      const existingEncoding = res.getHeader('Content-Encoding');
      if (existingEncoding && String(existingEncoding).toLowerCase() !== 'identity') {
        return true;
      }

      const cacheControl = res.getHeader('Cache-Control');
      if (cacheControl && /\bno-transform\b/i.test(String(cacheControl))) {
        return true;
      }

      const contentType = res.getHeader('Content-Type');
      if (contentType && !isCompressibleContentType(String(contentType))) {
        return true;
      }

      return false;
    }

    function switchToPassThrough() {
      ensureVaryBeforeHeaders();
      passThrough = true;
      flushPendingWriteHead();
      for (const buf of chunks) {
        origWrite(buf);
      }
      chunks.length = 0;
      bufferedBytes = 0;
    }

    res.writeHead = function patchedWriteHead(statusCode, statusMessageOrHeaders, maybeHeaders) {
      let statusMessage;
      let headers;

      if (typeof statusMessageOrHeaders === 'string') {
        statusMessage = statusMessageOrHeaders;
        headers = maybeHeaders;
      } else {
        headers = statusMessageOrHeaders;
      }

      if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
        for (const [key, value] of Object.entries(headers)) {
          if (value !== undefined) {
            res.setHeader(key, value);
          }
        }
      }

      // If an error response (e.g. 416) fires after precompressed headers were staged,
      // clear Content-Encoding so error bodies are never mislabeled as compressed.
      if (statusCode >= 400 && res.locals?.precompressed && !res.headersSent) {
        res.removeHeader('Content-Encoding');
      }

      if (passThrough || shouldBypassImmediately(statusCode)) {
        if (!res.headersSent) {
          ensureVaryBeforeHeaders();
        }
        restoreResponseMethods();
        if (statusMessage !== undefined) {
          return origWriteHead(statusCode, statusMessage);
        }
        return origWriteHead(statusCode);
      }

      res.statusCode = statusCode;
      pendingWriteHead = { statusCode, statusMessage };
      return res;
    };

    res.write = function patchedWrite(chunk, encodingOrCb, maybeCb) {
      let encoding;
      let cb;
      if (typeof encodingOrCb === 'function') {
        cb = encodingOrCb;
      } else {
        encoding = encodingOrCb;
        cb = maybeCb;
      }

      if (!passThrough && shouldBypassImmediately()) {
        switchToPassThrough();
      }

      if (!passThrough) {
        const rawLengthHeader = res.getHeader('Content-Length');
        if (rawLengthHeader !== undefined && rawLengthHeader !== '') {
          const declaredLength = Number(rawLengthHeader);
          if (Number.isFinite(declaredLength) && (declaredLength <= threshold || declaredLength > MAX_DYNAMIC_BUFFER_BYTES)) {
            switchToPassThrough();
          }
        }
      }

      if (passThrough) {
        return origWrite(chunk, encodingOrCb, maybeCb);
      }

      if (chunk !== undefined && chunk !== null) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8');
        if (bufferedBytes + buf.length > MAX_DYNAMIC_BUFFER_BYTES) {
          switchToPassThrough();
          return origWrite(buf, cb);
        }
        chunks.push(buf);
        bufferedBytes += buf.length;
      }

      if (typeof cb === 'function') {
        cb();
      }
      return true;
    };

    res.end = function patchedEnd(chunkOrCb, encodingOrCb, maybeCb) {
      let chunk;
      let encoding;
      let cb;

      if (typeof chunkOrCb === 'function') {
        cb = chunkOrCb;
      } else {
        chunk = chunkOrCb;
        if (typeof encodingOrCb === 'function') {
          cb = encodingOrCb;
        } else {
          encoding = encodingOrCb;
          cb = maybeCb;
        }
      }

      if (passThrough || res.headersSent) {
        return origEnd(chunkOrCb, encodingOrCb, maybeCb);
      }

      if (chunk !== undefined && chunk !== null) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8');
        chunks.push(buf);
        bufferedBytes += buf.length;
      }

      const rawBuffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      chunks.length = 0;

      const existingEncoding = res.getHeader('Content-Encoding');
      const alreadyEncoded =
        Boolean(existingEncoding) && String(existingEncoding).toLowerCase() !== 'identity';
      const contentType = res.getHeader('Content-Type');
      const compressible = isCompressibleContentType(contentType ? String(contentType) : '');
      const cacheControl = res.getHeader('Cache-Control');
      const noTransform = Boolean(cacheControl && /\bno-transform\b/i.test(String(cacheControl)));
      const hasContentRange = Boolean(res.getHeader('Content-Range'));
      const nonCompressibleStatus = isNonCompressibleStatus(res.statusCode);

      if (alreadyEncoded || !compressible || noTransform) {
        flushPendingWriteHead();
        return rawBuffer.length > 0 ? origEnd(rawBuffer, cb) : origEnd(cb);
      }

      // Every compressible response (including uncompressed/identity fallbacks) must include Vary: Accept-Encoding.
      res.vary('Accept-Encoding');

      if (
        nonCompressibleStatus ||
        hasContentRange ||
        rawBuffer.length <= threshold ||
        rawBuffer.length > MAX_DYNAMIC_BUFFER_BYTES
      ) {
        flushPendingWriteHead();
        return rawBuffer.length > 0 ? origEnd(rawBuffer, cb) : origEnd(cb);
      }

      const currentEtag = res.getHeader('ETag');
      const variantEtag = currentEtag ? appendEncodingToEtag(String(currentEtag), preNegotiated) : null;
      const ifNoneMatch = req.headers['if-none-match'];

      if (
        variantEtag &&
        ifNoneMatch &&
        req.method === 'GET' &&
        res.statusCode === 200 &&
        ifNoneMatchMatches(String(ifNoneMatch), variantEtag)
      ) {
        res.statusCode = 304;
        if (pendingWriteHead) {
          pendingWriteHead.statusCode = 304;
        }
        res.setHeader('ETag', variantEtag);
        res.removeHeader('Content-Length');
        res.removeHeader('Content-Type');
        res.removeHeader('Content-Encoding');
        res.removeHeader('Accept-Ranges');
        flushPendingWriteHead();
        return origEnd(cb);
      }

      const compressPromise =
        preNegotiated === 'br'
          ? brotliCompressAsync(rawBuffer, {
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
                [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: rawBuffer.length,
              },
            })
          : gzipAsync(rawBuffer, { level: 6 });

      compressPromise
        .then((compressed) => {
          if (res.destroyed || res.writableEnded) return;
          if (compressed.length >= rawBuffer.length) {
            flushPendingWriteHead();
            origEnd(rawBuffer, cb);
            return;
          }
          res.setHeader('Content-Encoding', preNegotiated);
          res.setHeader('Content-Length', compressed.length);
          res.removeHeader('Accept-Ranges');
          if (variantEtag) {
            res.setHeader('ETag', variantEtag);
          }
          flushPendingWriteHead();
          origEnd(compressed, cb);
        })
        .catch(() => {
          if (res.destroyed || res.writableEnded) return;
          flushPendingWriteHead();
          origEnd(rawBuffer, cb);
        });

      return res;
    };

    return next();
  };
}
