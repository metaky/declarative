import type { PostHog, PostHogConfig } from 'posthog-js';

export const ANALYTICS_OPT_OUT_STORAGE_KEY = 'declarative_analytics_opt_out';
export const MAX_QUEUED_EVENTS = 50;
export const DEFAULT_IDLE_TIMEOUT_MS = 3000;
export const DEFAULT_FALLBACK_DELAY_MS = 1500;

export const POSTHOG_PROJECT_KEY = 'phc_pvFdBKNfNPtBnedh7BuUFSNW2hYqbjb2N6kWgRdagOg';
export const POSTHOG_INIT_OPTIONS: Partial<PostHogConfig> = {
  api_host: 'https://us.i.posthog.com',
  autocapture: true,
  respect_dnt: true,
  opt_out_capturing_by_default: false,
  disable_surveys: true,
  capture_dead_clicks: false,
  capture_exceptions: false,
  session_recording: {
    maskAllInputs: true,
    maskTextSelector: '[data-ph-mask]',
  },
};

export interface PostHogClientLike {
  init(apiKey: string, config?: Partial<PostHogConfig>): unknown;
  capture(eventName: string, properties?: Record<string, any>): unknown;
  identify(userId: string, properties?: Record<string, any>): unknown;
  opt_out_capturing(): unknown;
  opt_in_capturing(): unknown;
  has_opted_out_capturing(): boolean;
}

export interface NavigatorDntLike {
  doNotTrack?: string | null;
  msDoNotTrack?: string | null;
}

export interface WindowAnalyticsLike {
  doNotTrack?: string | null;
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener?(type: string, listener: () => void): void;
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number }
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface DocumentAnalyticsLike {
  readyState: string;
}

export interface ScheduleAnalyticsInitOptions {
  storage?: Pick<Storage, 'getItem'> | null;
  nav?: NavigatorDntLike | null;
  win?: WindowAnalyticsLike | null;
  doc?: DocumentAnalyticsLike | null;
  loader?: () => Promise<PostHogClientLike>;
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
}

export interface ScheduleAnalyticsInitHandle {
  ready: Promise<PostHogClientLike | null>;
  cancel: () => void;
}

type QueuedAnalyticsAction =
  | { type: 'capture'; eventName: string; properties?: Record<string, any> }
  | { type: 'identify'; userId: string; properties?: Record<string, any> };

let loadedPosthog: PostHogClientLike | null = null;
let loadInFlight: Promise<PostHogClientLike | null> | null = null;
let pendingCancel: (() => void) | null = null;
let eventQueue: QueuedAnalyticsAction[] = [];

const defaultPosthogLoader = async (): Promise<PostHogClientLike> => {
  const mod = await import('posthog-js');
  return ((mod as { default?: PostHog }).default ?? (mod as unknown as PostHog)) as PostHogClientLike;
};

export const isDoNotTrackEnabled = (
  nav: NavigatorDntLike | null = typeof navigator !== 'undefined' ? (navigator as NavigatorDntLike) : null,
  win: Pick<WindowAnalyticsLike, 'doNotTrack'> | null = typeof window !== 'undefined'
    ? (window as unknown as Pick<WindowAnalyticsLike, 'doNotTrack'>)
    : null
): boolean => {
  try {
    const raw = nav?.doNotTrack ?? win?.doNotTrack ?? nav?.msDoNotTrack;
    return raw === '1' || raw === 'yes';
  } catch {
    return false;
  }
};

export const isAnalyticsOptedOut = (
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): boolean => {
  try {
    if (storage?.getItem(ANALYTICS_OPT_OUT_STORAGE_KEY) === 'true') {
      return true;
    }
    if (loadedPosthog && typeof loadedPosthog.has_opted_out_capturing === 'function') {
      return Boolean(loadedPosthog.has_opted_out_capturing());
    }
  } catch {
    // Ignore storage/PostHog inspection errors
  }
  return false;
};

export const isAnalyticsSuppressed = (
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
  nav: NavigatorDntLike | null = typeof navigator !== 'undefined' ? (navigator as NavigatorDntLike) : null,
  win: Pick<WindowAnalyticsLike, 'doNotTrack'> | null = typeof window !== 'undefined'
    ? (window as unknown as Pick<WindowAnalyticsLike, 'doNotTrack'>)
    : null
): boolean => {
  return isAnalyticsOptedOut(storage) || isDoNotTrackEnabled(nav, win);
};

const enqueueAction = (action: QueuedAnalyticsAction): void => {
  if (eventQueue.length >= MAX_QUEUED_EVENTS) {
    return;
  }
  eventQueue.push(action);
};

const flushQueuedActions = (client: PostHogClientLike): void => {
  const pending = eventQueue.splice(0, eventQueue.length);
  for (const action of pending) {
    try {
      if (action.type === 'capture' && typeof client.capture === 'function') {
        client.capture(action.eventName, action.properties);
      } else if (action.type === 'identify' && typeof client.identify === 'function') {
        client.identify(action.userId, action.properties);
      }
    } catch {
      // Ignore analytics errors
    }
  }
};

export const scheduleAnalyticsInit = (
  options: ScheduleAnalyticsInitOptions = {}
): ScheduleAnalyticsInitHandle => {
  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  const nav =
    options.nav !== undefined
      ? options.nav
      : typeof navigator !== 'undefined'
        ? (navigator as NavigatorDntLike)
        : null;
  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== 'undefined'
        ? (window as unknown as WindowAnalyticsLike)
        : null;
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;
  const loader = options.loader ?? defaultPosthogLoader;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const fallbackDelayMs = options.fallbackDelayMs ?? DEFAULT_FALLBACK_DELAY_MS;

  if (!win || isAnalyticsSuppressed(storage, nav, win)) {
    eventQueue = [];
    return { ready: Promise.resolve(null), cancel: () => {} };
  }

  if (loadedPosthog) {
    return { ready: Promise.resolve(loadedPosthog), cancel: () => {} };
  }

  if (loadInFlight) {
    return {
      ready: loadInFlight,
      cancel: () => {
        pendingCancel?.();
      },
    };
  }

  let cancelled = false;
  let removeLoadListener: (() => void) | null = null;
  let cancelIdle: (() => void) | null = null;

  const cancel = () => {
    cancelled = true;
    removeLoadListener?.();
    removeLoadListener = null;
    cancelIdle?.();
    cancelIdle = null;
    if (pendingCancel === cancel) {
      pendingCancel = null;
    }
  };

  pendingCancel = cancel;

  const ready = new Promise<PostHogClientLike | null>((resolve) => {
    const finish = (client: PostHogClientLike | null) => {
      if (pendingCancel === cancel) {
        pendingCancel = null;
      }
      if (loadInFlight === ready) {
        loadInFlight = null;
      }
      resolve(client);
    };

    const runLoad = async () => {
      if (cancelled || isAnalyticsSuppressed(storage, nav, win)) {
        eventQueue = [];
        finish(null);
        return;
      }

      try {
        const client = await loader();
        if (cancelled || isAnalyticsSuppressed(storage, nav, win)) {
          eventQueue = [];
          finish(null);
          return;
        }

        client.init(POSTHOG_PROJECT_KEY, POSTHOG_INIT_OPTIONS);
        loadedPosthog = client;
        flushQueuedActions(client);
        finish(client);
      } catch (error) {
        console.warn('PostHog initialization failed or was blocked:', error);
        finish(null);
      }
    };

    const scheduleIdle = () => {
      if (cancelled || isAnalyticsSuppressed(storage, nav, win)) {
        eventQueue = [];
        finish(null);
        return;
      }

      if (typeof win.requestIdleCallback === 'function') {
        const idleHandle = win.requestIdleCallback(
          () => {
            cancelIdle = null;
            void runLoad();
          },
          { timeout: idleTimeoutMs }
        );
        cancelIdle = () => {
          win.cancelIdleCallback?.(idleHandle);
          finish(null);
        };
      } else {
        const timerHandle = win.setTimeout(() => {
          cancelIdle = null;
          void runLoad();
        }, fallbackDelayMs);
        cancelIdle = () => {
          win.clearTimeout(timerHandle);
          finish(null);
        };
      }
    };

    if (!doc || doc.readyState === 'complete') {
      scheduleIdle();
    } else {
      const onLoad = () => {
        removeLoadListener = null;
        scheduleIdle();
      };
      win.addEventListener('load', onLoad, { once: true });
      removeLoadListener = () => {
        win.removeEventListener?.('load', onLoad);
        finish(null);
      };
    }
  });

  loadInFlight = ready;
  return { ready, cancel };
};

export const setAnalyticsOptOut = (
  optOut: boolean,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void => {
  try {
    if (storage) {
      if (optOut) {
        storage.setItem(ANALYTICS_OPT_OUT_STORAGE_KEY, 'true');
      } else {
        storage.removeItem(ANALYTICS_OPT_OUT_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }

  if (optOut) {
    pendingCancel?.();
    eventQueue = [];
  }

  try {
    if (optOut && loadedPosthog && typeof loadedPosthog.opt_out_capturing === 'function') {
      loadedPosthog.opt_out_capturing();
    } else if (!optOut && loadedPosthog && typeof loadedPosthog.opt_in_capturing === 'function') {
      loadedPosthog.opt_in_capturing();
    } else if (!optOut && !loadedPosthog && !isAnalyticsSuppressed(storage)) {
      scheduleAnalyticsInit({ storage });
    }
  } catch {
    // Ignore PostHog errors if blocked by browser/extension
  }
};

/**
 * Identifies a user in PostHog. Call this function when a user logs in.
 * @param userId - A unique identifier for the user.
 * @param properties - Optional custom properties to associate with the user.
 */
export const identifyUser = (userId: string, properties?: Record<string, any>) => {
  if (typeof window === 'undefined' || isAnalyticsSuppressed()) return;
  if (!loadedPosthog) {
    enqueueAction({ type: 'identify', userId, properties });
    return;
  }
  try {
    if (typeof loadedPosthog.identify === 'function') {
      loadedPosthog.identify(userId, properties);
    }
  } catch {
    // Ignore analytics errors
  }
};

export type TranslatorActionId =
  | 'get_ideas'
  | 'tone_select'
  | 'toggle_fewer_words'
  | 'get_more_ideas'
  | 'variation_select'
  | 'copy_translation'
  | 'example_prompt_select'
  | 'starter_interest_select'
  | 'open_history'
  | 'recommend_tool';

export interface TranslatorCaptureAttributeDetails {
  tone?: string;
  variationKind?: string;
  trigger?: string;
  source?: string;
  exampleId?: string;
  starterInterest?: string;
}

/**
 * Builds stable, language-independent PostHog autocapture attributes
 * (`data-ph-capture-attribute-*`) so funnel tracking stays canonical even when
 * browser auto-translation rewrites visible button text.
 */
export const getTranslatorCaptureAttributes = (
  action: TranslatorActionId,
  details?: TranslatorCaptureAttributeDetails
): Record<string, string> => {
  const attrs: Record<string, string> = {
    'data-ph-capture-attribute-action': action,
  };
  if (details?.tone) {
    attrs['data-ph-capture-attribute-tone'] = details.tone;
  }
  if (details?.variationKind) {
    attrs['data-ph-capture-attribute-variation-kind'] = details.variationKind;
  }
  if (details?.trigger) {
    attrs['data-ph-capture-attribute-trigger'] = details.trigger;
  }
  if (details?.source) {
    attrs['data-ph-capture-attribute-source'] = details.source;
  }
  if (details?.exampleId) {
    attrs['data-ph-capture-attribute-example-id'] = details.exampleId;
  }
  if (details?.starterInterest) {
    attrs['data-ph-capture-attribute-starter-interest'] = details.starterInterest;
  }
  return attrs;
};

/**
 * Tracks a custom event in PostHog.
 * @param eventName - The name of the event to track.
 * @param properties - Optional properties to send with the event.
 */
export const trackEvent = (eventName: string, properties?: Record<string, any>) => {
  if (typeof window === 'undefined' || isAnalyticsSuppressed()) return;
  if (!loadedPosthog) {
    enqueueAction({ type: 'capture', eventName, properties });
    return;
  }
  try {
    if (typeof loadedPosthog.capture === 'function') {
      loadedPosthog.capture(eventName, properties);
    }
  } catch {
    // Ignore analytics errors
  }
};

/**
 * Tracks a pageview in PostHog during client-side route transitions.
 * @param url - Optional full URL to record as $current_url.
 */
export const trackPageview = (url?: string) => {
  trackEvent('$pageview', url ? { $current_url: url } : undefined);
};

export const getQueuedEventCount = (): number => eventQueue.length;

export const __resetAnalyticsForTests = (): void => {
  pendingCancel?.();
  pendingCancel = null;
  loadInFlight = null;
  loadedPosthog = null;
  eventQueue = [];
};
