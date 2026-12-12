import React from 'react';
import {
  LEGACY_PATH_REDIRECTS,
  matchRouteByPath,
  normalizePathname,
  type RouteId,
} from '../constants/routeManifest.js';

export type LazyRouteId = Exclude<RouteId, 'translator'>;

export type RouteComponentMap = Record<LazyRouteId, React.ComponentType>;

type RouteLoader = () => Promise<{ default: React.ComponentType }>;

export const ROUTE_LOADERS: Record<LazyRouteId, RouteLoader> = {
  learn: () => import('../components/LearningHub').then((mod) => ({ default: mod.LearningHub })),
  'other-tools': () =>
    import('../components/OtherTools').then((mod) => ({ default: mod.OtherTools })),
  support: () => import('../components/CoffeePage').then((mod) => ({ default: mod.CoffeePage })),
  privacy: () =>
    import('../components/PrivacyPolicy').then((mod) => ({ default: mod.PrivacyPolicy })),
  terms: () =>
    import('../components/TermsOfService').then((mod) => ({ default: mod.TermsOfService })),
  'not-found': () => import('../components/NotFound').then((mod) => ({ default: mod.NotFound })),
};

export const CLIENT_LAZY_ROUTES: RouteComponentMap = {
  learn: React.lazy(ROUTE_LOADERS.learn),
  'other-tools': React.lazy(ROUTE_LOADERS['other-tools']),
  support: React.lazy(ROUTE_LOADERS.support),
  privacy: React.lazy(ROUTE_LOADERS.privacy),
  terms: React.lazy(ROUTE_LOADERS.terms),
  'not-found': React.lazy(ROUTE_LOADERS['not-found']),
};

export function resolveInitialRouteId(pathname: string): RouteId {
  let normalized = normalizePathname(pathname);
  const legacyTarget = LEGACY_PATH_REDIRECTS[normalized];
  if (legacyTarget) {
    const hashIdx = legacyTarget.indexOf('#');
    normalized = normalizePathname(hashIdx === -1 ? legacyTarget : legacyTarget.slice(0, hashIdx));
  }
  const matched = matchRouteByPath(normalized);
  return matched ? matched.id : 'not-found';
}

/**
 * Preloads the matching lazy route module before client hydration when landing
 * directly on a prerendered non-home route, returning a synchronous component
 * map so ReactDOM.hydrateRoot completes without a Suspense flash or mismatch.
 */
export async function preloadRouteForPath(
  pathname: string
): Promise<Partial<RouteComponentMap>> {
  const routeId = resolveInitialRouteId(pathname);
  if (routeId === 'translator') {
    return {};
  }

  try {
    const mod = await ROUTE_LOADERS[routeId]();
    return { [routeId]: mod.default };
  } catch (error) {
    console.error(`Failed to preload route chunk for "${routeId}":`, error);
    return {};
  }
}
