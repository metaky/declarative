import { ROUTES, type RouteConfig } from './routeManifest.js';

export interface PageSEO {
  title: string;
  description: string;
  canonicalUrl: string | null;
  robots: string;
  ogType: RouteConfig['ogType'];
}

export type SEOConfig = Record<string, PageSEO>;

export const SEO_METADATA: SEOConfig = Object.fromEntries(
  ROUTES.map((route) => [
    route.id,
    {
      title: route.title,
      description: route.description,
      canonicalUrl: route.canonicalUrl,
      robots: route.robots,
      ogType: route.ogType,
    },
  ])
);
