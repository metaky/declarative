import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  NOT_FOUND_ROUTE,
  ROUTES,
  buildRouteHeadMarkup,
} from '../constants/routeManifest.js';

const HEAD_MARKER_REGEX = /<!--\s*ROUTE_HEAD_START\s*-->[\s\S]*?<!--\s*ROUTE_HEAD_END\s*-->/;
const ROOT_OUTLET_REGEX = /<div id="root">(?:<!--\s*SSR_OUTLET\s*-->)?<\/div>/;

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function injectRouteHtml(templateHtml, route, renderedAppHtml) {
  if (!renderedAppHtml || !String(renderedAppHtml).trim()) {
    throw new Error(`Rendered HTML for route ${route.path} is empty`);
  }

  if (!HEAD_MARKER_REGEX.test(templateHtml)) {
    throw new Error('Built index.html template is missing ROUTE_HEAD_START / ROUTE_HEAD_END markers');
  }

  if (!ROOT_OUTLET_REGEX.test(templateHtml)) {
    throw new Error('Built index.html template is missing <div id="root"> outlet');
  }

  const headBlock = `<!-- ROUTE_HEAD_START -->\n${buildRouteHeadMarkup(route)}\n  <!-- ROUTE_HEAD_END -->`;
  const withHead = templateHtml.replace(HEAD_MARKER_REGEX, () => headBlock);
  return withHead.replace(ROOT_OUTLET_REGEX, () => `<div id="root">${renderedAppHtml}</div>`);
}

export function generateSitemapXml(routes = ROUTES) {
  const urls = routes
    .filter((route) => route.includeInSitemap && route.canonicalUrl)
    .map(
      (route) =>
        `  <url>\n    <loc>${escapeXml(route.canonicalUrl)}</loc>\n  </url>`
    );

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

  const ssrModuleUrl = pathToFileURL(path.resolve(ssrEntryPath)).href;
  const ssrModule = await import(ssrModuleUrl);
  if (typeof ssrModule.renderRoute !== 'function') {
    throw new Error(`SSR entry at ${ssrEntryPath} does not export renderRoute(pathname)`);
  }

  const routesToRender = [...ROUTES, NOT_FOUND_ROUTE];
  const writtenFiles = [];

  for (const route of routesToRender) {
    const renderedAppHtml = ssrModule.renderRoute(route.path);
    const fullHtml = injectRouteHtml(templateHtml, route, renderedAppHtml);
    const outputPath = path.join(distDir, route.htmlOutputPath);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, fullHtml, 'utf8');
    writtenFiles.push(route.htmlOutputPath);
  }

  const sitemapXml = generateSitemapXml(ROUTES);
  const sitemapPath = path.join(distDir, 'sitemap.xml');
  await fs.writeFile(sitemapPath, sitemapXml, 'utf8');

  return {
    writtenFiles,
    sitemapPath,
  };
}
