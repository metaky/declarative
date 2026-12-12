import React, { useEffect, useRef, useState } from 'react';
import { getRouteById, type RouteId } from '../constants/routeManifest.js';

export interface RouteAnnouncerProps {
  currentRoute: RouteId;
  navigationCount: number;
}

/**
 * Persistent visually hidden live region that announces client-side SPA route
 * transitions using canonical route titles from routeManifest.js.
 */
export const RouteAnnouncer: React.FC<RouteAnnouncerProps> = ({
  currentRoute,
  navigationCount,
}) => {
  const [announcement, setAnnouncement] = useState('');
  const previousRouteRef = useRef<RouteId>(currentRoute);

  useEffect(() => {
    if (typeof window === 'undefined' || navigationCount === 0) {
      previousRouteRef.current = currentRoute;
      return;
    }

    if (previousRouteRef.current === currentRoute) {
      return;
    }

    previousRouteRef.current = currentRoute;
    const routeTitle = getRouteById(currentRoute).title;
    setAnnouncement('');

    const timerId = window.setTimeout(() => {
      setAnnouncement(routeTitle);
    }, 60);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [currentRoute, navigationCount]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
    >
      {announcement}
    </div>
  );
};
