import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const CACHE_PREFIX = 'declarative-shell-';

export const CORE_SHELL_URLS = [
  '/',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
];

export const STALE_WHILE_REVALIDATE_PATHS = [
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
];

function extractAttr(attrs, name) {
  const regex = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]+)"|'([^']+)'|([^\\s"'>]+))`, 'i');
  const match = regex.exec(attrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function normalizeAssetPath(rawPath) {
  if (!rawPath) return '';
  if (rawPath.startsWith('./assets/')) {
    return `/${rawPath.slice(2)}`;
  }
  return rawPath;
}

export function extractModernAssetsFromHtml(html) {
  const assets = new Set();

  const scriptRegex = /<script\b([^>]*)>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1];
    if (/(?:^|\s)nomodule(?:\s|$|=)/i.test(attrs)) continue;
    const type = extractAttr(attrs, 'type').toLowerCase();
    if (type !== 'module') continue;

    const src = normalizeAssetPath(extractAttr(attrs, 'src'));
    if (src.startsWith('/assets/') && !/legacy/i.test(src)) {
      assets.add(src);
    }
  }

  const linkRegex = /<link\b([^>]*)>/gi;
  while ((match = linkRegex.exec(html)) !== null) {
    const attrs = match[1];
    const relTokens = extractAttr(attrs, 'rel')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!relTokens.includes('stylesheet') && !relTokens.includes('modulepreload')) {
      continue;
    }

    const href = normalizeAssetPath(extractAttr(attrs, 'href'));
    if (href.startsWith('/assets/') && !/legacy/i.test(href)) {
      assets.add(href);
    }
  }

  const sorted = [...assets].sort();
  const hasJs = sorted.some((item) => item.endsWith('.js'));
  const hasCss = sorted.some((item) => item.endsWith('.css'));

  if (!hasJs || !hasCss) {
    throw new Error(
      `Expected both modern JS and CSS assets in dist/index.html, found: ${JSON.stringify(sorted)}`
    );
  }

  return sorted;
}

export function computeCacheName({ html, precacheUrls, templateFingerprint }) {
  const hash = crypto
    .createHash('sha256')
    .update(html)
    .update('\0')
    .update(JSON.stringify(precacheUrls))
    .update('\0')
    .update(templateFingerprint)
    .digest('hex')
    .slice(0, 12);

  return `${CACHE_PREFIX}${hash}`;
}

export function renderServiceWorkerSource({ cacheName, precacheUrls }) {
  return `// Auto-generated during Vite build by scripts/build-sw.mjs. Do not edit by hand.
const CACHE_PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};
const SWR_PATHS = new Set(${JSON.stringify(STALE_WHILE_REVALIDATE_PATHS, null, 2)});
const RELOAD_ON_INSTALL = new Set(['/', '/manifest.json']);

function isCacheableResponse(response) {
  return Boolean(response && response.ok && response.type === 'basic' && !response.redirected);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          const request = new Request(url, {
            cache: RELOAD_ON_INSTALL.has(url) ? 'reload' : 'default',
          });
          const response = await fetch(request);
          if (!isCacheableResponse(response)) {
            throw new Error(
              \`Failed to precache \${url}: status=\${response.status} type=\${response.type} redirected=\${response.redirected}\`
            );
          }
          await cache.put(url, response);
        })
      );
      // Safe while the app ships a single modern bundle without lazy route chunks;
      // remove skipWaiting() or retain prior /assets/* if code-splitting is introduced.
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(event.request);
          const contentType = response.headers.get('content-type') || '';
          if (isCacheableResponse(response) && contentType.includes('text/html')) {
            const copy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put('/', copy))
                .catch(() => {})
            );
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const cached = (await cache.match('/')) || (await caches.match('/'));
          return (
            cached ||
            new Response('Offline', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }
      })()
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(event.request);
        if (cached) return cached;

        const response = await fetch(event.request);
        if (isCacheableResponse(response)) {
          const copy = response.clone();
          event.waitUntil(cache.put(event.request, copy).catch(() => {}));
        }
        return response;
      })()
    );
    return;
  }

  if (SWR_PATHS.has(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(url.pathname);
        const networkPromise = fetch(event.request)
          .then(async (response) => {
            if (isCacheableResponse(response)) {
              await cache.put(url.pathname, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const networkResponse = await networkPromise;
        return networkResponse || new Response('', { status: 503 });
      })()
    );
    return;
  }
});
`;
}

export async function buildServiceWorker(distDir) {
  const indexPath = path.join(distDir, 'index.html');
  const html = await fs.readFile(indexPath, 'utf8');
  const modernAssets = extractModernAssetsFromHtml(html);
  const precacheUrls = [...CORE_SHELL_URLS, ...modernAssets];

  for (const urlPath of precacheUrls) {
    if (urlPath === '/') continue;
    const filePath = path.join(distDir, urlPath.replace(/^\//, ''));
    try {
      await fs.access(filePath);
    } catch {
      throw new Error(`Precache target missing from build output: ${filePath}`);
    }
  }

  const templateFingerprint = renderServiceWorkerSource({
    cacheName: '__CACHE_NAME__',
    precacheUrls: [],
  });

  const cacheName = computeCacheName({
    html,
    precacheUrls,
    templateFingerprint,
  });

  const source = renderServiceWorkerSource({ cacheName, precacheUrls });
  const swPath = path.join(distDir, 'sw.js');
  await fs.writeFile(swPath, source, 'utf8');

  return { swPath, cacheName, precacheUrls };
}
