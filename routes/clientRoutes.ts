import React from 'react';
import {
  LEGACY_PATH_REDIRECTS,
  matchRouteByPath,
  normalizePathname,
  type RouteId,
} from '../constants/routeManifest.js';

export type LazyRouteId = Exclude<RouteId, 'translator'>;

export type RouteComponentMap = Record<LazyRouteId, React.ComponentType>;

export type RouteLoader<P = Record<string, never>> = () => Promise<{
  default: React.ComponentType<P>;
}>;

export interface LazyComponentHandle<P = Record<string, never>> {
  getComponent: () => React.ComponentType<P>;
  preload: () => Promise<React.ComponentType<P>>;
  getResolved: () => React.ComponentType<P> | null;
}

/**
 * Wraps a dynamic import with:
 * 1. Synchronous rendering (zero Suspense flash) if preloaded before first render.
 * 2. Stable component identity once React.lazy has rendered, avoiding Fiber remounts.
 * 3. Automatic loader & React.lazy rotation on rejection so error boundaries can retry.
 */
export function createLazyComponent<P = Record<string, never>>(
  loader: RouteLoader<P>
): LazyComponentHandle<P> {
  let resolved: React.ComponentType<P> | null = null;
  let inFlight: Promise<{ default: React.ComponentType<P> }> | null = null;
  let usedLazyWrapper = false;

  const loadModule = (): Promise<{ default: React.ComponentType<P> }> => {
    if (resolved) {
      return Promise.resolve({ default: resolved });
    }
    if (!inFlight) {
      inFlight = loader().then(
        (mod) => {
          resolved = mod.default;
          return mod;
        },
        (error) => {
          inFlight = null;
          usedLazyWrapper = false;
          lazyComp = React.lazy(loadModule);
          throw error;
        }
      );
    }
    return inFlight;
  };

  let lazyComp: React.LazyExoticComponent<React.ComponentType<P>> = React.lazy(loadModule);

  return {
    getComponent() {
      if (resolved && !usedLazyWrapper) {
        return resolved;
      }
      usedLazyWrapper = true;
      return lazyComp;
    },
    preload() {
      return loadModule().then((mod) => mod.default);
    },
    getResolved() {
      return resolved;
    },
  };
}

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

export const CLIENT_ROUTE_HANDLES: Record<LazyRouteId, LazyComponentHandle> = {
  learn: createLazyComponent(ROUTE_LOADERS.learn),
  'other-tools': createLazyComponent(ROUTE_LOADERS['other-tools']),
  support: createLazyComponent(ROUTE_LOADERS.support),
  privacy: createLazyComponent(ROUTE_LOADERS.privacy),
  terms: createLazyComponent(ROUTE_LOADERS.terms),
  'not-found': createLazyComponent(ROUTE_LOADERS['not-found']),
};

export function getClientRouteComponent(routeId: LazyRouteId): React.ComponentType {
  return CLIENT_ROUTE_HANDLES[routeId].getComponent();
}

export const HOMEPAGE_GUIDE_HANDLE: LazyComponentHandle = createLazyComponent(() =>
  import('../components/HomepageGuide').then((mod) => ({ default: mod.HomepageGuide }))
);

export function getHomepageGuideComponent(): React.ComponentType {
  return HOMEPAGE_GUIDE_HANDLE.getComponent();
}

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
    const comp = await CLIENT_ROUTE_HANDLES[routeId].preload();
    return { [routeId]: comp };
  } catch (error) {
    console.error(`Failed to preload route chunk for "${routeId}":`, error);
    return {};
  }
}
