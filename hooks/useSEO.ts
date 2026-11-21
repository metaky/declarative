import { useEffect, useRef } from 'react';
import { getRouteById, type RouteId } from '../constants/routeManifest.js';
import { trackPageview } from '../services/analytics';

interface UseSEOProps {
  currentRoute: RouteId;
}

function upsertMetaTag(
  selector: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
) {
  let tag = document.querySelector(selector);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attrName, attrValue);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

function syncCanonicalTag(canonicalUrl: string | null) {
  const existing = document.querySelector('link[rel="canonical"]');
  if (!canonicalUrl) {
    existing?.remove();
    return;
  }

  if (existing) {
    existing.setAttribute('href', canonicalUrl);
  } else {
    const link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    link.setAttribute('href', canonicalUrl);
    document.head.appendChild(link);
  }
}

/**
 * Synchronizes document head metadata on client-side SPA route transitions and
 * reports subsequent pageviews to PostHog without double-counting initial load.
 */
export function useSEO({ currentRoute }: UseSEOProps) {
  const hasTrackedInitialRef = useRef(false);

  useEffect(() => {
    const route = getRouteById(currentRoute);

    document.title = route.title;

    upsertMetaTag('meta[name="description"]', 'name', 'description', route.description);
    upsertMetaTag('meta[name="robots"]', 'name', 'robots', route.robots);
    upsertMetaTag('meta[property="og:type"]', 'property', 'og:type', route.ogType);
    upsertMetaTag('meta[property="og:title"]', 'property', 'og:title', route.title);
    upsertMetaTag('meta[property="og:description"]', 'property', 'og:description', route.description);

    if (route.canonicalUrl) {
      upsertMetaTag('meta[property="og:url"]', 'property', 'og:url', route.canonicalUrl);
    } else {
      document.querySelector('meta[property="og:url"]')?.remove();
    }

    upsertMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', route.title);
    upsertMetaTag(
      'meta[name="twitter:description"]',
      'name',
      'twitter:description',
      route.description
    );

    syncCanonicalTag(route.canonicalUrl);

    if (hasTrackedInitialRef.current) {
      trackPageview(window.location.href);
    } else {
      hasTrackedInitialRef.current = true;
    }
  }, [currentRoute]);
}
