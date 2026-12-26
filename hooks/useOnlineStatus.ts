import { useEffect, useState } from 'react';

export interface OnlineStatusEventTarget {
  addEventListener: (type: 'online' | 'offline', listener: () => void) => void;
  removeEventListener: (type: 'online' | 'offline', listener: () => void) => void;
}

export function readNavigatorOnlineStatus(nav: Pick<Navigator, 'onLine'> | undefined = typeof navigator !== 'undefined' ? navigator : undefined): boolean {
  if (nav && typeof nav.onLine === 'boolean') {
    return nav.onLine;
  }
  return true;
}

export function subscribeOnlineStatus(
  target: OnlineStatusEventTarget | undefined,
  onChange: (isOnline: boolean) => void,
  nav?: Pick<Navigator, 'onLine'>
): () => void {
  if (!target) {
    return () => {};
  }

  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);

  onChange(readNavigatorOnlineStatus(nav));

  target.addEventListener('online', handleOnline);
  target.addEventListener('offline', handleOffline);

  return () => {
    target.removeEventListener('online', handleOnline);
    target.removeEventListener('offline', handleOffline);
  };
}

/**
 * Tracks browser online/offline state with a deterministic `true` initial value
 * during SSR and initial hydration, then syncs from `navigator.onLine` after mount.
 */
export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(true);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    return subscribeOnlineStatus(window, setIsOnline);
  }, []);

  return isOnline;
}
