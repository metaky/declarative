import React, { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (navigationCount === 0 || typeof window === 'undefined') {
      return;
    }

    const routeTitle = getRouteById(currentRoute).title;
    setAnnouncement('');

    const frameId = window.requestAnimationFrame(() => {
      setAnnouncement(routeTitle);
    });

    return () => {
      window.cancelAnimationFrame(frameId);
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
