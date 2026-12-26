import type { RouteConfig, RouteId } from './routeManifest.js';

export const ROUTE_JSON_LD_BY_ID: Record<RouteId, Record<string, unknown> | null>;

export function getRouteJsonLd(routeId: RouteId | string): Record<string, unknown> | null;
export function serializeJsonLd(jsonLd: Record<string, unknown>): string;
export function buildRouteHeadMarkup(route: RouteConfig): string;
