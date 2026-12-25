import { buildHomepageFaqJsonLd } from './homepageFaq.js';

export const CANONICAL_ORIGIN = 'https://declarativeapp.org';
export const SITE_NAME = 'Declarative';
export const DEFAULT_OG_IMAGE = `${CANONICAL_ORIGIN}/og-image.png`;
export const DEFAULT_OG_IMAGE_ALT =
  'Declarative — turn everyday demands into calm, declarative language for PDA and neurodivergent communication';

const PUBLISHER_PERSON = {
  '@type': 'Person',
  name: 'Kyle Wegner',
  url: 'https://www.kylewegner.com/',
};

function buildBreadcrumbList(items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebSite',
          name: SITE_NAME,
          url: `${CANONICAL_ORIGIN}/`,
          description:
            'AI-assisted declarative language translator, practice hub, and directory of PDA-affirming communication resources.',
          publisher: PUBLISHER_PERSON,
        },
        {
          '@type': 'WebApplication',
          name: 'Declarative Language Translator',
          url: `${CANONICAL_ORIGIN}/`,
          applicationCategory: 'EducationalApplication',
          operatingSystem: 'Any',
          isAccessibleForFree: true,
          description:
            'Turn everyday demands into calm, declarative language for PDA and neurodivergent communication.',
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'USD',
          },
          author: PUBLISHER_PERSON,
        },
        buildHomepageFaqJsonLd(),
      ],
    },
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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          headline:
            'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication',
          description:
            'Practice spotting hidden demands, compare declarative tones, and use the Capacity Ladder and 6 Demand Patterns to support PDA and neurodivergent communication.',
          url: `${CANONICAL_ORIGIN}/learn`,
          mainEntityOfPage: `${CANONICAL_ORIGIN}/learn`,
          author: PUBLISHER_PERSON,
          publisher: PUBLISHER_PERSON,
        },
        buildBreadcrumbList([
          { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Practice', url: `${CANONICAL_ORIGIN}/learn` },
        ]),
      ],
    },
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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          name: 'PDA School Advocacy Tools',
          description:
            'Free PDA school advocacy tools for IEPs, 504 plans, and behavior incident reports, plus guides connecting low-demand phrasing from home to school.',
          url: `${CANONICAL_ORIGIN}/other-tools`,
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: [
              {
                '@type': 'ListItem',
                position: 1,
                name: 'PDA Your IEP Assistant',
                url: 'https://pdayouriep.org/',
                description:
                  'Upload an IEP or 504 plan for privacy-conscious, PDA-affirming feedback on goals, supports, and low-demand school accommodations.',
              },
              {
                '@type': 'ListItem',
                position: 2,
                name: 'Behavior Report Analyzer',
                url: 'https://pdayouriep.org/behavior-report',
                description:
                  'Compare a school behavior incident report against existing IEP accommodations to spot discrepancies and plan PDA-affirming next steps.',
              },
            ],
          },
        },
        buildBreadcrumbList([
          { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Other Tools', url: `${CANONICAL_ORIGIN}/other-tools` },
        ]),
      ],
    },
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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          name: 'Support the Mission',
          description:
            'Support the ongoing development of declarative language tools and resources for the PDA and neurodiverse community.',
          url: `${CANONICAL_ORIGIN}/support`,
        },
        buildBreadcrumbList([
          { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Support', url: `${CANONICAL_ORIGIN}/support` },
        ]),
      ],
    },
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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          name: 'Privacy Policy',
          description: 'Privacy policy for the Declarative Language Tool.',
          url: `${CANONICAL_ORIGIN}/privacy`,
        },
        buildBreadcrumbList([
          { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Privacy Policy', url: `${CANONICAL_ORIGIN}/privacy` },
        ]),
      ],
    },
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
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          name: 'Terms of Service',
          description: 'Terms of service for the Declarative Language Tool.',
          url: `${CANONICAL_ORIGIN}/terms`,
        },
        buildBreadcrumbList([
          { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
          { name: 'Terms of Service', url: `${CANONICAL_ORIGIN}/terms` },
        ]),
      ],
    },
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
  jsonLd: null,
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

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function serializeJsonLd(jsonLd) {
  return JSON.stringify(jsonLd).replace(/</g, '\\u003c');
}

/**
 * Generates deterministic per-route HTML <head> metadata including title,
 * description, robots, Open Graph, Twitter Card, canonical URL, and JSON-LD.
 */
export function buildRouteHeadMarkup(route) {
  const lines = [
    `  <title>${escapeHtmlText(route.title)}</title>`,
    `  <meta name="description" content="${escapeHtmlAttr(route.description)}" />`,
    `  <meta name="robots" content="${escapeHtmlAttr(route.robots || 'index, follow')}" />`,
    '',
    '  <!-- Open Graph -->',
    `  <meta property="og:type" content="${escapeHtmlAttr(route.ogType || 'website')}" />`,
    '  <meta property="og:locale" content="en_US" />',
    `  <meta property="og:site_name" content="${escapeHtmlAttr(SITE_NAME)}" />`,
  ];

  if (route.canonicalUrl) {
    lines.push(`  <meta property="og:url" content="${escapeHtmlAttr(route.canonicalUrl)}" />`);
  }

  lines.push(
    `  <meta property="og:title" content="${escapeHtmlAttr(route.title)}" />`,
    `  <meta property="og:description" content="${escapeHtmlAttr(route.description)}" />`,
    `  <meta property="og:image" content="${escapeHtmlAttr(route.ogImage || DEFAULT_OG_IMAGE)}" />`,
    '  <meta property="og:image:type" content="image/png" />',
    '  <meta property="og:image:width" content="1200" />',
    '  <meta property="og:image:height" content="630" />',
    `  <meta property="og:image:alt" content="${escapeHtmlAttr(route.ogImageAlt || DEFAULT_OG_IMAGE_ALT)}" />`,
    '',
    '  <!-- Twitter / X Card -->',
    '  <meta name="twitter:card" content="summary_large_image" />',
    `  <meta name="twitter:title" content="${escapeHtmlAttr(route.title)}" />`,
    `  <meta name="twitter:description" content="${escapeHtmlAttr(route.description)}" />`,
    `  <meta name="twitter:image" content="${escapeHtmlAttr(route.ogImage || DEFAULT_OG_IMAGE)}" />`,
    `  <meta name="twitter:image:alt" content="${escapeHtmlAttr(route.ogImageAlt || DEFAULT_OG_IMAGE_ALT)}" />`
  );

  if (route.canonicalUrl) {
    lines.push('', `  <link rel="canonical" href="${escapeHtmlAttr(route.canonicalUrl)}" />`);
  }

  lines.push(
    `  <link rel="alternate" type="text/plain" href="${escapeHtmlAttr(`${CANONICAL_ORIGIN}/llms.txt`)}" title="LLMs.txt" />`
  );

  if (route.jsonLd) {
    lines.push(
      '',
      `  <script type="application/ld+json">${serializeJsonLd(route.jsonLd)}</script>`
    );
  }

  return lines.join('\n');
}
