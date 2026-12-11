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
 * Returns null if no supported encoding is acceptable (identity fallback).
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
    const coding = segments[0].toLowerCase();
    if (!coding) continue;

    let q = 1;
    for (let i = 1; i < segments.length; i += 1) {
      const match = /^q\s*=\s*([01](?:\.\d{0,3})?|\.\d{1,3})$/i.exec(segments[i]);
      if (match) {
        q = Number.parseFloat(match[1]);
        if (Number.isNaN(q)) q = 0;
        break;
      }
    }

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

/**
 * Serves build-time pre-compressed .br or .gz sidecar files from distDir
 * before falling back to express.static uncompressed files.
 * Always adds Vary: Accept-Encoding for compressible static files.
 */
export function createPrecompressedStaticMiddleware(distDir) {
  const resolvedDistDir = path.resolve(distDir);
  const distPrefix = resolvedDistDir.endsWith(path.sep)
    ? resolvedDistDir
    : `${resolvedDistDir}${path.sep}`;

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

    const [hasRaw, hasBr, hasGz] = await Promise.all([
      isRegularFile(rawFilePath),
      isRegularFile(`${rawFilePath}.br`),
      isRegularFile(`${rawFilePath}.gz`),
    ]);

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
    res.setHeader('Content-Encoding', chosen);
    res.setHeader('Content-Type', contentType);
    return next();
  };
}

/**
 * Dynamic HTTP compression middleware for Express 5.
 * Compresses non-precompressed compressible responses strictly above `threshold` bytes
 * using Brotli (preferred) or Gzip, sets accurate Content-Length and variant ETag,
 * and always sets Vary: Accept-Encoding on compressible responses.
 */
export function createDynamicCompressionMiddleware({ threshold = 1024 } = {}) {
  return function dynamicCompressionMiddleware(req, res, next) {
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);

    let passThrough = false;
    let bufferedBytes = 0;
    const chunks = [];
    let pendingWriteHead = null;

    function restoreResponseMethods() {
      passThrough = true;
      res.writeHead = origWriteHead;
      res.write = origWrite;
      res.end = origEnd;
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

    function shouldBypassImmediately() {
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

      if (headers && typeof headers === 'object') {
        for (const [key, value] of Object.entries(headers)) {
          if (value !== undefined) {
            res.setHeader(key, value);
          }
        }
      }

      if (passThrough || shouldBypassImmediately()) {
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

      if (passThrough) {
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

      if (alreadyEncoded || !compressible || noTransform) {
        flushPendingWriteHead();
        return rawBuffer.length > 0 ? origEnd(rawBuffer, cb) : origEnd(cb);
      }

      // Every compressible response (including uncompressed/identity fallbacks) must include Vary: Accept-Encoding.
      res.vary('Accept-Encoding');

      const noBodyStatus = res.statusCode === 204 || res.statusCode === 304;
      const chosen =
        req.method === 'HEAD' || noBodyStatus || rawBuffer.length <= threshold
          ? null
          : negotiateEncoding(req.headers['accept-encoding'], ENCODING_PRIORITY);

      if (!chosen) {
        flushPendingWriteHead();
        return rawBuffer.length > 0 ? origEnd(rawBuffer, cb) : origEnd(cb);
      }

      const compressPromise =
        chosen === 'br'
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
          res.setHeader('Content-Encoding', chosen);
          res.setHeader('Content-Length', compressed.length);
          res.removeHeader('Accept-Ranges');
          const currentEtag = res.getHeader('ETag');
          if (currentEtag) {
            res.setHeader('ETag', appendEncodingToEtag(String(currentEtag), chosen));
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
