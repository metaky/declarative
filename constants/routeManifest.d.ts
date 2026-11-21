export type RouteId =
  | 'translator'
  | 'learn'
  | 'other-tools'
  | 'support'
  | 'privacy'
  | 'terms'
  | 'not-found';

export type IndexableRouteId = Exclude<RouteId, 'not-found'>;

export interface RouteConfig {
  id: RouteId;
  path: string;
  htmlOutputPath: string;
  canonicalUrl: string | null;
  robots: string;
  ogType: 'website' | 'article';
  ogImage: string;
  ogImageAlt: string;
  title: string;
  description: string;
  includeInSitemap: boolean;
  jsonLd: Record<string, unknown> | null;
}

export const CANONICAL_ORIGIN: string;
export const SITE_NAME: string;
export const DEFAULT_OG_IMAGE: string;
export const DEFAULT_OG_IMAGE_ALT: string;
export const ROUTES: RouteConfig[];
export const NOT_FOUND_ROUTE: RouteConfig;
export const ROUTE_PATHS: string[];
export const ROUTES_BY_ID: Record<IndexableRouteId, RouteConfig>;
export const ROUTES_BY_PATH: Record<string, RouteConfig>;
export const LEGACY_HASH_REDIRECTS: Record<string, string>;
export const LEGACY_PATH_REDIRECTS: Record<string, string>;

export function normalizePathname(rawPath?: string): string;
export function matchRouteByPath(pathname: string): RouteConfig | null;
export function getRouteById(id: RouteId | string): RouteConfig;
export function buildRouteHeadMarkup(route: RouteConfig): string;
