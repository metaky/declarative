export const DEFAULT_UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

export interface ServiceWorkerRegistrationLike {
  update(): Promise<unknown>;
  unregister(): Promise<boolean>;
}

export interface ServiceWorkerContainerLike {
  register(
    scriptURL: string,
    options?: RegistrationOptions
  ): Promise<ServiceWorkerRegistrationLike>;
  getRegistrations(): Promise<readonly ServiceWorkerRegistrationLike[]>;
}

export interface WindowLike {
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface DocumentLike {
  readyState: string;
  visibilityState: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface InitServiceWorkerOptions {
  isProd: boolean;
  isDev: boolean;
  swContainer?: ServiceWorkerContainerLike | null;
  win?: WindowLike | null;
  doc?: DocumentLike | null;
  now?: () => number;
  updateIntervalMs?: number;
}

export interface InitServiceWorkerHandle {
  ready: Promise<ServiceWorkerRegistrationLike | null>;
  cleanup: () => void;
}

export function initServiceWorker(options: InitServiceWorkerOptions): InitServiceWorkerHandle {
  const swContainer =
    options.swContainer !== undefined
      ? options.swContainer
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;
  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== 'undefined'
        ? window
        : null;
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;
  const now = options.now ?? (() => Date.now());
  const updateIntervalMs = options.updateIntervalMs ?? DEFAULT_UPDATE_CHECK_INTERVAL_MS;

  if (!swContainer) {
    return { ready: Promise.resolve(null), cleanup: () => {} };
  }

  if (options.isDev && !options.isProd) {
    const ready = Promise.resolve()
      .then(() => swContainer.getRegistrations())
      .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister())))
      .then(() => null)
      .catch(() => null);

    return { ready, cleanup: () => {} };
  }

  if (!options.isProd) {
    return { ready: Promise.resolve(null), cleanup: () => {} };
  }

  let disposed = false;
  let removeVisibilityListener: (() => void) | null = null;
  let removeLoadListener: (() => void) | null = null;

  const runRegister = async (): Promise<ServiceWorkerRegistrationLike | null> => {
    if (disposed) return null;

    try {
      const registration = await swContainer.register('/sw.js', { updateViaCache: 'none' });
      if (disposed || !registration) {
        return registration ?? null;
      }

      if (doc) {
        let lastUpdateCheckAt = now();
        const onVisibilityChange = () => {
          if (disposed || doc.visibilityState !== 'visible') return;
          const current = now();
          if (current - lastUpdateCheckAt < updateIntervalMs) return;
          lastUpdateCheckAt = current;
          Promise.resolve(registration.update()).catch(() => {});
        };
        doc.addEventListener('visibilitychange', onVisibilityChange);
        removeVisibilityListener = () => {
          doc.removeEventListener('visibilitychange', onVisibilityChange);
        };
      }

      return registration;
    } catch {
      // Registration failing must never break the app.
      return null;
    }
  };

  let ready: Promise<ServiceWorkerRegistrationLike | null>;
  if (!win || doc?.readyState === 'complete') {
    ready = runRegister();
  } else {
    ready = new Promise<ServiceWorkerRegistrationLike | null>((resolve) => {
      const onLoad = () => {
        removeLoadListener = null;
        void runRegister().then(resolve);
      };
      win.addEventListener('load', onLoad, { once: true });
      removeLoadListener = () => {
        win.removeEventListener?.('load', onLoad);
        resolve(null);
      };
    });
  }

  const cleanup = () => {
    disposed = true;
    removeLoadListener?.();
    removeLoadListener = null;
    removeVisibilityListener?.();
    removeVisibilityListener = null;
  };

  return { ready, cleanup };
}
