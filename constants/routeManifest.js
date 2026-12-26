export const CANONICAL_ORIGIN = 'https://declarativeapp.org';
export const SITE_NAME = 'Declarative';
export const DEFAULT_OG_IMAGE = `${CANONICAL_ORIGIN}/og-image.png`;
export const DEFAULT_OG_IMAGE_ALT =
  'Declarative — turn everyday demands into calm, declarative language for PDA and neurodivergent communication';

export const ROUTES = [
  {
    id: 'translator',
    path: '/',
    htmlOutputPath: 'index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/`,
    robots: 'index, follow',
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'Declarative Language Translator | PDA Communication Tool',
    description:
      'Turn everyday demands into calm, declarative language for PDA and neurodivergent communication. Built by the neurodiverse community, for the community.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
  {
    id: 'learn',
    path: '/learn',
    htmlOutputPath: 'learn/index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/learn`,
    robots: 'index, follow',
    ogType: 'article',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'Practice Declarative Language | PDA Support & Education',
    description:
      'Practice spotting hidden demands, compare declarative tones, and use the Capacity Ladder and 6 Demand Patterns to support PDA and neurodivergent communication.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
  {
    id: 'other-tools',
    path: '/other-tools',
    htmlOutputPath: 'other-tools/index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/other-tools`,
    robots: 'index, follow',
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'PDA School Advocacy Tools | IEP, 504 & Behavior Reports',
    description:
      'Free PDA school advocacy tools for IEPs, 504 plans, and behavior incident reports, plus guides connecting low-demand phrasing from home to school.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
  {
    id: 'support',
    path: '/support',
    htmlOutputPath: 'support/index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/support`,
    robots: 'index, follow',
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'Support Our Mission | PDA Autism Tools & Resources',
    description:
      'Support the ongoing development of declarative language tools and resources for the PDA and neurodiverse community.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
  {
    id: 'privacy',
    path: '/privacy',
    htmlOutputPath: 'privacy/index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/privacy`,
    robots: 'index, follow',
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'Privacy Policy | Declarative Language Tool',
    description: 'Privacy policy for the Declarative Language Tool.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
  {
    id: 'terms',
    path: '/terms',
    htmlOutputPath: 'terms/index.html',
    canonicalUrl: `${CANONICAL_ORIGIN}/terms`,
    robots: 'index, follow',
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    ogImageAlt: DEFAULT_OG_IMAGE_ALT,
    title: 'Terms of Service | Declarative Language Tool',
    description: 'Terms of service for the Declarative Language Tool.',
    includeInSitemap: true,
    lastModified: '2026-12-26',
  },
];

export const NOT_FOUND_ROUTE = {
  id: 'not-found',
  path: '/404',
  htmlOutputPath: '404.html',
  canonicalUrl: null,
  robots: 'noindex, follow',
  ogType: 'website',
  ogImage: DEFAULT_OG_IMAGE,
  ogImageAlt: DEFAULT_OG_IMAGE_ALT,
  title: 'Page Not Found | Declarative',
  description:
    'The page you were looking for could not be found. Return to the Declarative Language Translator or Practice page.',
  includeInSitemap: false,
};

export const ROUTE_PATHS = ROUTES.map((route) => route.path);

export const ROUTES_BY_ID = Object.fromEntries(ROUTES.map((route) => [route.id, route]));

export const ROUTES_BY_PATH = Object.fromEntries(ROUTES.map((route) => [route.path, route]));

export const LEGACY_HASH_REDIRECTS = {
  '#/': '/',
  '#/learn': '/learn',
  '#/other-tools': '/other-tools',
  '#/coffee': '/support',
  '#/coffee/donate': '/support#donate-section',
};

export const LEGACY_PATH_REDIRECTS = {
  '/coffee': '/support',
  '/coffee/donate': '/support#donate-section',
};

/**
 * Normalizes a URL pathname by removing query/hash fragments, converting backslashes
 * to forward slashes, collapsing repeated slashes, ensuring a leading slash, and
 * stripping any trailing slash (except '/').
 */
export function normalizePathname(rawPath = '/') {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return '/';
  }

  let pathname = rawPath.split('#')[0].split('?')[0].trim().replace(/\\/g, '/');
  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }
  pathname = pathname.replace(/\/{2,}/g, '/');

  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  return pathname || '/';
}

export function matchRouteByPath(pathname) {
  const normalized = normalizePathname(pathname);
  return ROUTES_BY_PATH[normalized] || null;
}

export function getRouteById(id) {
  if (id === 'not-found') {
    return NOT_FOUND_ROUTE;
  }
  return ROUTES_BY_ID[id] || NOT_FOUND_ROUTE;
}
