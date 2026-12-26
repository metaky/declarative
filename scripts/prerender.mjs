import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  NOT_FOUND_ROUTE,
  ROUTES,
} from '../constants/routeManifest.js';
import { buildRouteHeadMarkup } from '../constants/routeSeoSchemas.js';
import { generateLlmsFullTxt, generateLlmsTxt } from './llms.mjs';

export { generateLlmsFullTxt, generateLlmsTxt };

const HEAD_MARKER_REGEX = /<!--\s*ROUTE_HEAD_START\s*-->[\s\S]*?<!--\s*ROUTE_HEAD_END\s*-->/;
const ROOT_OUTLET_REGEX = /<div id="root">(?:<!--\s*SSR_OUTLET\s*-->)?<\/div>/;

export const LAZY_ROUTE_MANIFEST_ENTRIES = Object.freeze({
  learn: 'components/LearningHub.tsx',
  'other-tools': 'components/OtherTools.tsx',
  support: 'components/CoffeePage.tsx',
  privacy: 'components/PrivacyPolicy.tsx',
  terms: 'components/TermsOfService.tsx',
  'not-found': 'components/NotFound.tsx',
});

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeAssetHref(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  let normalized = filePath.trim();
  if (normalized.startsWith('./')) {
    normalized = normalized.slice(1);
  }
  if (!normalized.startsWith('/')) {
    normalized = `/${normalized}`;
  }
  return normalized;
}

function isLegacyManifestItem(key, entry) {
  if (typeof key === 'string' && /legacy/i.test(key)) {
    return true;
  }
  if (entry && typeof entry.file === 'string' && /legacy/i.test(entry.file)) {
    return true;
  }
  if (entry && typeof entry.name === 'string' && /legacy/i.test(entry.name)) {
    return true;
  }
  return false;
}

export function extractReferencedAssetHrefs(html) {
  const hrefs = new Set();
  if (typeof html !== 'string' || !html) {
    return hrefs;
  }

  const attrRegex = /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    const raw = match[1] ?? match[2] ?? '';
    const normalized = normalizeAssetHref(raw);
    if (normalized.startsWith('/assets/')) {
      hrefs.add(normalized);
    }
  }
  return hrefs;
}

export function resolveRouteModulepreloads(manifest, routeId, { excludeHrefs = new Set() } = {}) {
  if (routeId === 'translator') {
    return [];
  }

  const manifestEntryKey = LAZY_ROUTE_MANIFEST_ENTRIES[routeId];
  if (!manifestEntryKey) {
    throw new Error(`No manifest entry mapping configured for lazy route "${routeId}"`);
  }

  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Vite client manifest is required to resolve route modulepreload hints');
  }

  const rootEntry = manifest[manifestEntryKey];
  if (!rootEntry || typeof rootEntry.file !== 'string' || !rootEntry.file) {
    throw new Error(
      `Vite client manifest is missing entry "${manifestEntryKey}" for route "${routeId}"`
    );
  }

  const excluded =
    excludeHrefs instanceof Set
      ? new Set([...excludeHrefs].map(normalizeAssetHref))
      : new Set(Array.from(excludeHrefs || [], normalizeAssetHref));

  const visited = new Set();
  const collected = [];
  const seenHrefs = new Set();

  function visit(key) {
    if (visited.has(key)) {
      return;
    }
    visited.add(key);

    const entry = manifest[key];
    if (!entry || typeof entry !== 'object') {
      return;
    }

    if (isLegacyManifestItem(key, entry)) {
      return;
    }

    // Skip Vite root entry chunks (e.g., index.html -> index-*.js) already loaded by the page
    if (entry.isEntry) {
      return;
    }

    const href = normalizeAssetHref(entry.file);
    if (href && /\.(?:m?js)$/.test(href) && !excluded.has(href) && !seenHrefs.has(href)) {
      seenHrefs.add(href);
      collected.push(href);
    }

    // Traverse only static imports; intentionally ignore dynamicImports
    if (Array.isArray(entry.imports)) {
      for (const importKey of entry.imports) {
        visit(importKey);
      }
    }
  }

  visit(manifestEntryKey);
  return collected;
}

export function injectRouteHtml(
  templateHtml,
  route,
  renderedAppHtml,
  { modulepreloads = [] } = {}
) {
  if (!renderedAppHtml || !String(renderedAppHtml).trim()) {
    throw new Error(`Rendered HTML for route ${route.path} is empty`);
  }

  if (!HEAD_MARKER_REGEX.test(templateHtml)) {
    throw new Error('Built index.html template is missing ROUTE_HEAD_START / ROUTE_HEAD_END markers');
  }

  if (!ROOT_OUTLET_REGEX.test(templateHtml)) {
    throw new Error('Built index.html template is missing <div id="root"> outlet');
  }

  const headParts = [buildRouteHeadMarkup(route)];
  if (Array.isArray(modulepreloads) && modulepreloads.length > 0) {
    const preloadLines = modulepreloads.map(
      (href) => `  <link rel="modulepreload" crossorigin href="${escapeHtmlAttr(href)}" />`
    );
    headParts.push('', ...preloadLines);
  }

  const headBlock = `<!-- ROUTE_HEAD_START -->\n${headParts.join('\n')}\n  <!-- ROUTE_HEAD_END -->`;
  const withHead = templateHtml.replace(HEAD_MARKER_REGEX, () => headBlock);
  return withHead.replace(ROOT_OUTLET_REGEX, () => `<div id="root">${renderedAppHtml}</div>`);
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_SITEMAP_LASTMOD = '2026-12-26';

export function generateSitemapXml(
  routes = ROUTES,
  { fallbackLastModified = DEFAULT_SITEMAP_LASTMOD } = {}
) {
  const safeFallback =
    typeof fallbackLastModified === 'string' && ISO_DATE_REGEX.test(fallbackLastModified)
      ? fallbackLastModified
      : DEFAULT_SITEMAP_LASTMOD;

  const urls = routes
    .filter((route) => route.includeInSitemap && route.canonicalUrl)
    .map((route) => {
      const lastmod =
        typeof route.lastModified === 'string' && ISO_DATE_REGEX.test(route.lastModified)
          ? route.lastModified
          : safeFallback;
      return `  <url>\n    <loc>${escapeXml(route.canonicalUrl)}</loc>\n    <lastmod>${escapeXml(lastmod)}</lastmod>\n  </url>`;
    });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

export async function prerenderSite({ distDir, ssrEntryPath }) {
  const templatePath = path.join(distDir, 'index.html');
  const templateHtml = await fs.readFile(templatePath, 'utf8');

  const manifestPath = path.join(distDir, '.vite', 'manifest.json');
  let manifestRaw;
  try {
    manifestRaw = await fs.readFile(manifestPath, 'utf8');
  } catch (error) {
    throw new Error(
      `Vite client manifest not found at ${manifestPath}. Ensure build.manifest is enabled in vite.config.ts.`,
      { cause: error }
    );
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestRaw);
  } catch (error) {
    throw new Error(`Failed to parse Vite client manifest at ${manifestPath}: ${error.message}`, {
      cause: error,
    });
  }

  const templateAssetHrefs = extractReferencedAssetHrefs(templateHtml);

  const ssrModuleUrl = pathToFileURL(path.resolve(ssrEntryPath)).href;
  const ssrModule = await import(ssrModuleUrl);
  if (typeof ssrModule.renderRoute !== 'function') {
    throw new Error(`SSR entry at ${ssrEntryPath} does not export renderRoute(pathname)`);
  }

  const routesToRender = [...ROUTES, NOT_FOUND_ROUTE];
  const writtenFiles = [];

  for (const route of routesToRender) {
    const renderedAppHtml = ssrModule.renderRoute(route.path);
    const modulepreloads = resolveRouteModulepreloads(manifest, route.id, {
      excludeHrefs: templateAssetHrefs,
    });
    const fullHtml = injectRouteHtml(templateHtml, route, renderedAppHtml, { modulepreloads });
    const outputPath = path.join(distDir, route.htmlOutputPath);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, fullHtml, 'utf8');
    writtenFiles.push(route.htmlOutputPath);
  }

  const sitemapXml = generateSitemapXml(ROUTES);
  const sitemapPath = path.join(distDir, 'sitemap.xml');
  await fs.writeFile(sitemapPath, sitemapXml, 'utf8');

  const llmsTxt = generateLlmsTxt({ routes: ROUTES });
  const llmsPath = path.join(distDir, 'llms.txt');
  await fs.writeFile(llmsPath, llmsTxt, 'utf8');

  const llmsFullTxt = generateLlmsFullTxt({ routes: ROUTES });
  const llmsFullPath = path.join(distDir, 'llms-full.txt');
  await fs.writeFile(llmsFullPath, llmsFullTxt, 'utf8');

  return {
    writtenFiles,
    sitemapPath,
    llmsPath,
    llmsFullPath,
  };
}
