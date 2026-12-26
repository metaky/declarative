import { HOMEPAGE_FAQ_ITEMS } from './homepageFaq.js';
import {
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_ALT,
  ROUTES_BY_ID,
  SITE_NAME,
} from './routeManifest.js';

const PUBLISHER_PERSON = {
  '@type': 'Person',
  name: 'Kyle Wegner',
  url: 'https://www.kylewegner.com/',
};

function buildFaqPageNode(items) {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  };
}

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

export const ROUTE_JSON_LD_BY_ID = {
  translator: {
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
        screenshot: DEFAULT_OG_IMAGE,
        featureList: [
          'Declarative language translation for everyday demands',
          'Tone selection across Default, Straightforward, Humorous, Equalizing, and Interest Based styles',
          'Fewer Words toggle for concise, lower-demand phrasing',
        ],
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        author: PUBLISHER_PERSON,
      },
      buildFaqPageNode(HOMEPAGE_FAQ_ITEMS),
    ],
  },
  learn: {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline:
          'Building Good Declarative Language Habits: Practice & Field Guide for PDA Communication',
        description:
          'Practice spotting hidden demands, compare declarative tones, and use the Capacity Ladder and 6 Demand Patterns to support PDA and neurodivergent communication.',
        url: `${CANONICAL_ORIGIN}/learn`,
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': `${CANONICAL_ORIGIN}/learn`,
        },
        image: DEFAULT_OG_IMAGE,
        datePublished: '2026-03-05',
        dateModified: ROUTES_BY_ID.learn.lastModified,
        author: PUBLISHER_PERSON,
        publisher: PUBLISHER_PERSON,
      },
      {
        '@type': 'DefinedTerm',
        name: 'Declarative Language',
        description:
          'Communication that shares calm information and observations instead of issuing commands so the nervous system stays out of defense mode and in a state of safety and connection.',
        url: `${CANONICAL_ORIGIN}/learn#core-science`,
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Why do direct demands trigger pushback for a PDA brain?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'For a PDA brain, a direct demand (like "Put on your shoes") isn\'t just annoying - it\'s perceived as a threat to autonomy. The amygdala activates the fight, flight, or freeze response before the child even processes the request.',
            },
          },
          {
            '@type': 'Question',
            name: 'How does declarative language create safety?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Declarative language bypasses this threat detection. By stating an observation ("I see shoes by the door") instead of a command, we remove the pressure. This keeps the nervous system in a state of safety and connection.',
            },
          },
        ],
      },
      buildBreadcrumbList([
        { name: 'Translator', url: `${CANONICAL_ORIGIN}/` },
        { name: 'Practice', url: `${CANONICAL_ORIGIN}/learn` },
      ]),
    ],
  },
  'other-tools': {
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
  support: {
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
  privacy: {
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
  terms: {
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
  'not-found': null,
};

export function getRouteJsonLd(routeId) {
  return ROUTE_JSON_LD_BY_ID[routeId] ?? null;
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

export function serializeJsonLd(jsonLd) {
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

  const jsonLd = route.jsonLd !== undefined ? route.jsonLd : getRouteJsonLd(route.id);
  if (jsonLd) {
    lines.push(
      '',
      `  <script type="application/ld+json">${serializeJsonLd(jsonLd)}</script>`
    );
  }

  return lines.join('\n');
}
