import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  LEGACY_HASH_REDIRECTS,
  LEGACY_PATH_REDIRECTS,
  matchRouteByPath,
  normalizePathname,
  type RouteId,
} from '../constants/routeManifest.js';

export type { RouteId } from '../constants/routeManifest.js';

export interface RouterContextValue {
  currentRoute: RouteId;
  pathname: string;
  hash: string;
  navigationCount: number;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

export const RouterContext = createContext<RouterContextValue>({
  currentRoute: 'translator',
  pathname: '/',
  hash: '',
  navigationCount: 0,
  navigate: () => {},
});

export function useRouterContext(): RouterContextValue {
  return useContext(RouterContext);
}

interface UseRouterOptions {
  initialPath?: string;
}

function resolveRouteFromPath(pathname: string): RouteId {
  const matched = matchRouteByPath(pathname);
  return matched ? matched.id : 'not-found';
}

function resolveNavigationTarget(to: string): {
  pathname: string;
  search: string;
  hash: string;
  fullUrl: string;
} {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://declarativeapp.org';
  const parsed = new URL(to, origin);
  let normalizedPath = normalizePathname(parsed.pathname);
  let targetHash = parsed.hash || '';

  const legacyTarget = LEGACY_PATH_REDIRECTS[normalizedPath];
  if (legacyTarget) {
    const legacyUrl = new URL(legacyTarget, origin);
    normalizedPath = normalizePathname(legacyUrl.pathname);
    if (!targetHash && legacyUrl.hash) {
      targetHash = legacyUrl.hash;
    }
  }

  const fullUrl = `${normalizedPath}${parsed.search}${targetHash}`;
  return {
    pathname: normalizedPath,
    search: parsed.search,
    hash: targetHash,
    fullUrl,
  };
}

function scrollToHashElement(hash: string): number | null {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !hash) {
    return null;
  }

  const targetId = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!targetId) return null;

  return window.setTimeout(() => {
    const element = document.getElementById(targetId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
      element.focus({ preventScroll: true });
    }
  }, 50);
}

/**
 * Lightweight History API router supporting SSR initial paths, legacy hash
 * redirects, anchor hash scrolling, and instant same-origin navigation.
 */
export function useRouter(options: UseRouterOptions = {}): RouterContextValue {
  const { initialPath } = options;

  const [locationState, setLocationState] = useState<{ pathname: string; hash: string }>(() => {
    if (initialPath) {
      return {
        pathname: normalizePathname(initialPath),
        hash: '',
      };
    }

    if (typeof window !== 'undefined') {
      return {
        pathname: normalizePathname(window.location.pathname),
        hash: window.location.hash || '',
      };
    }

    return { pathname: '/', hash: '' };
  });

  const [navigationCount, setNavigationCount] = useState(0);
  const hashScrollTimerRef = useRef<number | null>(null);

  const clearPendingHashScroll = useCallback(() => {
    if (hashScrollTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hashScrollTimerRef.current);
      hashScrollTimerRef.current = null;
    }
  }, []);

  const scheduleHashScroll = useCallback(
    (targetHash: string) => {
      clearPendingHashScroll();
      hashScrollTimerRef.current = scrollToHashElement(targetHash);
    },
    [clearPendingHashScroll]
  );

  useEffect(() => clearPendingHashScroll, [clearPendingHashScroll]);

  const navigate = useCallback(
    (to: string, navOptions?: { replace?: boolean }) => {
      if (typeof window === 'undefined') return;

      const target = resolveNavigationTarget(to);
      const currentFullUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

      if (currentFullUrl !== target.fullUrl) {
        if (navOptions?.replace) {
          window.history.replaceState(null, '', target.fullUrl);
        } else {
          window.history.pushState(null, '', target.fullUrl);
        }
      }

      setLocationState({
        pathname: target.pathname,
        hash: target.hash,
      });
      setNavigationCount((count) => count + 1);

      if (target.hash) {
        scheduleHashScroll(target.hash);
      } else {
        clearPendingHashScroll();
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    [clearPendingHashScroll, scheduleHashScroll]
  );

  // Sync browser Back / Forward navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = () => {
      const nextPathname = normalizePathname(window.location.pathname);
      const nextHash = window.location.hash || '';
      setLocationState({ pathname: nextPathname, hash: nextHash });
      setNavigationCount((count) => count + 1);

      if (nextHash) {
        scheduleHashScroll(nextHash);
      } else {
        clearPendingHashScroll();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [clearPendingHashScroll, scheduleHashScroll]);

  // Defensive upgrade if a legacy #/... hash URL ever lands or changes on '/'
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleLegacyHash = () => {
      const currentPath = normalizePathname(window.location.pathname);
      const currentHash = window.location.hash;
      if (currentPath !== '/' || !currentHash) return;

      const mapped = LEGACY_HASH_REDIRECTS[currentHash];
      if (mapped) {
        const search = window.location.search || '';
        const hashIdx = mapped.indexOf('#');
        const targetPath = hashIdx === -1 ? mapped : mapped.slice(0, hashIdx);
        const targetHash = hashIdx === -1 ? '' : mapped.slice(hashIdx);
        navigate(`${targetPath}${search}${targetHash}`, { replace: true });
      }
    };

    handleLegacyHash();
    window.addEventListener('hashchange', handleLegacyHash);
    return () => window.removeEventListener('hashchange', handleLegacyHash);
  }, [navigate]);

  // Scroll to and focus initial hash anchor on direct mount (e.g. /support#donate-section)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (!hash || hash.startsWith('#/')) return;
    scheduleHashScroll(hash);
    return clearPendingHashScroll;
  }, [clearPendingHashScroll, scheduleHashScroll]);

  const currentRoute = resolveRouteFromPath(locationState.pathname);

  return {
    currentRoute,
    pathname: locationState.pathname,
    hash: locationState.hash,
    navigationCount,
    navigate,
  };
}
