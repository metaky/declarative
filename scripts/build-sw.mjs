import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROUTES, ROUTE_PATHS } from '../constants/routeManifest.js';

export const CACHE_PREFIX = 'declarative-shell-';

export const CORE_SHELL_URLS = [
  ...ROUTE_PATHS,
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
    if (src.startsWith('/assets/') && !/legacy/i.test(src) && !/posthog/i.test(src)) {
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
    if (href.startsWith('/assets/') && !/legacy/i.test(href) && !/posthog/i.test(href)) {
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

export async function discoverModernAssetChunks(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  let entries;
  try {
    entries = await fs.readdir(assetsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => {
      if (!name.endsWith('.js') && !name.endsWith('.css')) return false;
      if (/legacy/i.test(name)) return false;
      if (/posthog/i.test(name)) return false;
      return true;
    })
    .map((name) => `/assets/${name}`)
    .sort();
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
  return `// Auto-generated during build by scripts/build-sw.mjs. Do not edit by hand.
const CACHE_PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};
const KNOWN_ROUTE_PATHS = new Set(${JSON.stringify(ROUTE_PATHS, null, 2)});
const SWR_PATHS = new Set(${JSON.stringify(STALE_WHILE_REVALIDATE_PATHS, null, 2)});
const RELOAD_ON_INSTALL = new Set(${JSON.stringify([...ROUTE_PATHS, '/manifest.json'], null, 2)});
const MAX_RETAINED_PRIOR_ASSETS = 48;

function normalizePathname(rawPathname) {
  if (!rawPathname) return '/';
  let p = rawPathname.replace(/\\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p || '/';
}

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
      // Prior /assets/* entries are carried forward in the activate handler so active tabs
      // can still load hashed lazy chunks across a Service Worker update.
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const oldShellKeys = keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
      if (oldShellKeys.length > 0) {
        const currentCache = await caches.open(CACHE_NAME);
        let retainedCount = 0;
        for (const oldKey of oldShellKeys) {
          try {
            const oldCache = await caches.open(oldKey);
            if (typeof oldCache.keys === 'function' && retainedCount < MAX_RETAINED_PRIOR_ASSETS) {
              const requests = await oldCache.keys();
              for (const req of requests) {
                if (retainedCount >= MAX_RETAINED_PRIOR_ASSETS) break;
                const reqUrl = new URL(typeof req === 'string' ? req : req.url, self.location.origin);
                if (!reqUrl.pathname.startsWith('/assets/')) continue;
                const existing = await currentCache.match(req);
                if (existing) continue;
                const cachedResp = await oldCache.match(req);
                if (cachedResp) {
                  await currentCache.put(req, cachedResp);
                  retainedCount += 1;
                }
              }
            }
          } catch {
            // Never block activation if reading a prior cache fails
          }
          await caches.delete(oldKey);
        }
      }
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
    const normalizedPath = normalizePathname(url.pathname);
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(event.request);
          const contentType = response.headers.get('content-type') || '';
          if (
            KNOWN_ROUTE_PATHS.has(normalizedPath) &&
            isCacheableResponse(response) &&
            contentType.includes('text/html')
          ) {
            const copy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(normalizedPath, copy))
                .catch(() => {})
            );
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const cached =
            (await cache.match(normalizedPath)) ||
            (await cache.match('/')) ||
            (await caches.match('/'));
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
  const indexHtml = await fs.readFile(indexPath, 'utf8');
  const htmlModernAssets = extractModernAssetsFromHtml(indexHtml);
  const discoveredAssetChunks = await discoverModernAssetChunks(distDir);
  const modernAssets = [...new Set([...htmlModernAssets, ...discoveredAssetChunks])].sort();
  const precacheUrls = [...CORE_SHELL_URLS, ...modernAssets];

  const routeHtmlContents = [];
  for (const route of ROUTES) {
    const htmlPath = path.join(distDir, route.htmlOutputPath);
    try {
      const content = await fs.readFile(htmlPath, 'utf8');
      routeHtmlContents.push(`${route.path}\0${content}`);
    } catch {
      throw new Error(`Precache route HTML missing from build output: ${htmlPath}`);
    }
  }

  const routePathSet = new Set(ROUTE_PATHS);
  for (const urlPath of precacheUrls) {
    if (routePathSet.has(urlPath)) continue;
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
    html: routeHtmlContents.join('\0\0'),
    precacheUrls,
    templateFingerprint,
  });

  const source = renderServiceWorkerSource({ cacheName, precacheUrls });
  const swPath = path.join(distDir, 'sw.js');
  await fs.writeFile(swPath, source, 'utf8');

  return { swPath, cacheName, precacheUrls };
}
