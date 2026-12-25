import type { RequestMode, Translation, VariationKind } from '../types';
import { MAX_EXISTING_TRANSLATIONS } from './geminiResponse.js';
import { ensureTranslations } from './translationUtils';
import {
  OFFLINE_TRANSLATION_MESSAGE,
  TranslationServiceError,
  formatTranslationErrorMessage,
  getTranslationErrorType,
  isNetworkFetchError,
  type TranslationErrorType,
} from './networkErrors';
import { trackEvent } from './analytics';

export { TranslationServiceError, getTranslationErrorType, type TranslationErrorType };

export const classifyHttpErrorType = (status: number): TranslationErrorType => {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'session_expired';
  if (status >= 400 && status < 500) return 'invalid_request';
  if (status >= 500 && status < 600) return 'service_unavailable';
  return 'unknown';
};

interface TranslateRequestOptions {
  imperativeText: string;
  mode: RequestMode;
  existingTranslations?: Translation[];
  tone?: string;
  interest?: string;
  useFewerWords?: boolean;
  sourceTranslation?: Translation;
  variationKind?: VariationKind;
  signal?: AbortSignal;
  demandSignals?: string[];
  onSuggestion?: (suggestion: Translation, index: number) => void;
}

interface ClientRateLimitState {
  translate: number[];
  moreIdeas: number[];
  variation: number[];
  variationBurst: number[];
}

const RATE_LIMIT_STORAGE_KEY = 'api_request_timestamps_v2';
const DEFAULT_RATE_LIMIT_STATE: ClientRateLimitState = {
  translate: [],
  moreIdeas: [],
  variation: [],
  variationBurst: [],
};

const RATE_LIMIT_WINDOW_MS = 60000;
const VARIATION_BURST_WINDOW_MS = 10000;
const TRANSLATE_MAX_REQUESTS_PER_WINDOW = 6;
const VARIATION_MAX_REQUESTS_PER_WINDOW = 8;
const VARIATION_MAX_REQUESTS_PER_BURST = 3;

const captureRateLimitEvent = (
  source: 'client' | 'server',
  waitSeconds: number,
  mode: RequestMode,
  variationKind?: VariationKind
) => {
  try {
    trackEvent('rate_limit_hit', {
      source,
      mode,
      variation_kind: variationKind,
      wait_seconds: waitSeconds,
      window_ms: RATE_LIMIT_WINDOW_MS,
      variation_burst_window_ms: mode === 'variation' ? VARIATION_BURST_WINDOW_MS : undefined,
    });
  } catch (error) {
    console.warn('PostHog rate limit capture failed:', error);
  }
};

const readRateLimitState = (): ClientRateLimitState => {
  try {
    const storedValue = localStorage.getItem(RATE_LIMIT_STORAGE_KEY);
    if (!storedValue) {
      return { ...DEFAULT_RATE_LIMIT_STATE };
    }

    const parsed = JSON.parse(storedValue) as Partial<ClientRateLimitState>;
    return {
      translate: Array.isArray(parsed.translate) ? parsed.translate : [],
      moreIdeas: Array.isArray(parsed.moreIdeas) ? parsed.moreIdeas : [],
      variation: Array.isArray(parsed.variation) ? parsed.variation : [],
      variationBurst: Array.isArray(parsed.variationBurst) ? parsed.variationBurst : [],
    };
  } catch (error) {
    console.warn('LocalStorage rate limit read failed:', error);
    return { ...DEFAULT_RATE_LIMIT_STATE };
  }
};

const saveRateLimitState = (state: ClientRateLimitState) => {
  try {
    localStorage.setItem(RATE_LIMIT_STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('LocalStorage rate limit save failed:', error);
  }
};

const trimTimestamps = (timestamps: number[], windowMs: number, now: number) => (
  timestamps.filter((timestamp) => now - timestamp < windowMs)
);

const checkRateLimit = (mode: RequestMode, variationKind?: VariationKind): void => {
  try {
    const now = Date.now();
    const state = readRateLimitState();
    const nextState: ClientRateLimitState = {
      translate: trimTimestamps(state.translate, RATE_LIMIT_WINDOW_MS, now),
      moreIdeas: trimTimestamps(state.moreIdeas, RATE_LIMIT_WINDOW_MS, now),
      variation: trimTimestamps(state.variation, RATE_LIMIT_WINDOW_MS, now),
      variationBurst: trimTimestamps(state.variationBurst, VARIATION_BURST_WINDOW_MS, now),
    };

    if (mode === 'variation') {
      if (nextState.variation.length >= VARIATION_MAX_REQUESTS_PER_WINDOW) {
        const waitTimeSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - nextState.variation[0])) / 1000);
        captureRateLimitEvent('client', waitTimeSeconds, mode, variationKind);
        throw new TranslationServiceError(
          `A lot of versions were tried quickly. Another try will be ready in ${waitTimeSeconds} seconds.`,
          'rate_limited'
        );
      }

      if (nextState.variationBurst.length >= VARIATION_MAX_REQUESTS_PER_BURST) {
        const waitTimeSeconds = Math.ceil((VARIATION_BURST_WINDOW_MS - (now - nextState.variationBurst[0])) / 1000);
        captureRateLimitEvent('client', waitTimeSeconds, mode, variationKind);
        throw new TranslationServiceError(
          `A lot of versions were tried quickly. Another try will be ready in ${waitTimeSeconds} seconds.`,
          'rate_limited'
        );
      }

      nextState.variation.push(now);
      nextState.variationBurst.push(now);
      saveRateLimitState(nextState);
      return;
    }

    const actionKey = mode === 'moreIdeas' ? 'moreIdeas' : 'translate';
    if (nextState[actionKey].length >= TRANSLATE_MAX_REQUESTS_PER_WINDOW) {
      const waitTimeSeconds = Math.ceil((RATE_LIMIT_WINDOW_MS - (now - nextState[actionKey][0])) / 1000);
      captureRateLimitEvent('client', waitTimeSeconds, mode, variationKind);
      throw new TranslationServiceError(
        `Rate limit reached. Please wait ${waitTimeSeconds} seconds before trying again.`,
        'rate_limited'
      );
    }

    nextState[actionKey].push(now);
    saveRateLimitState(nextState);
  } catch (error) {
    if (
      error instanceof TranslationServiceError ||
      (error instanceof Error && (
        error.message.includes('Rate limit reached') ||
        error.message.includes('Another try will be ready')
      ))
    ) {
      throw error;
    }
  }
};

export const fetchChallengeToken = async (signal?: AbortSignal) => {
  const response = await fetch('/api/challenge', { signal });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: 'Request failed.' }));
    throw new TranslationServiceError(
      errorData.error || `Server error: ${response.status}`,
      classifyHttpErrorType(response.status)
    );
  }

  const data = await response.json();
  return typeof data.challengeId === 'string' ? data.challengeId : null;
};

const buildRequestBody = (options: TranslateRequestOptions) => {
  if (options.mode === 'variation') {
    return {
      mode: options.mode,
      text: options.imperativeText,
      tone: options.tone,
      interest: options.interest,
      useFewerWords: options.useFewerWords,
      sourceTranslation: options.sourceTranslation,
      variationKind: options.variationKind,
      demandSignals: options.demandSignals,
    };
  }

  return {
    mode: options.mode,
    text: options.imperativeText,
    existingTranslations: (options.existingTranslations || []).slice(-MAX_EXISTING_TRANSLATIONS),
    tone: options.tone,
    interest: options.interest,
    useFewerWords: options.useFewerWords,
    demandSignals: options.demandSignals,
  };
};

const readNdjsonTranslationStream = async (
  body: ReadableStream<Uint8Array>,
  onSuggestion?: (suggestion: Translation, index: number) => void
): Promise<Translation[]> => {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const streamedTranslations: Translation[] = [];
  let buffer = '';
  let sawDone = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;

    let frame: { type?: unknown; index?: unknown; translation?: unknown; count?: unknown; error?: unknown };
    try {
      frame = JSON.parse(line);
    } catch {
      throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
    }

    if (frame.type === 'suggestion') {
      if (typeof frame.translation !== 'string') {
        throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
      }
      const [normalized] = ensureTranslations([{ translation: frame.translation }]);
      if (!normalized) {
        throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
      }
      const index = typeof frame.index === 'number' ? frame.index : streamedTranslations.length;
      streamedTranslations.push(normalized);
      onSuggestion?.(normalized, index);
      return;
    }

    if (frame.type === 'done') {
      sawDone = true;
      return;
    }

    if (frame.type === 'error') {
      const errorMessage =
        typeof frame.error === 'string' && frame.error.trim()
          ? frame.error
          : 'AI translation unavailable.';
      throw new TranslationServiceError(errorMessage, 'service_unavailable');
    }

    throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
        if (sawDone) {
          break;
        }
        newlineIndex = buffer.indexOf('\n');
      }
      if (sawDone) {
        break;
      }
    }

    buffer += decoder.decode();
    if (!sawDone && buffer.trim()) {
      for (const trailingLine of buffer.split('\n')) {
        processLine(trailingLine);
        if (sawDone) {
          break;
        }
      }
    }

    if (!sawDone) {
      throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
    }

    return streamedTranslations;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
};

export const getDeclarativeTranslations = async (
  options: TranslateRequestOptions
): Promise<Translation[]> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TranslationServiceError(OFFLINE_TRANSLATION_MESSAGE, 'offline');
  }

  checkRateLimit(options.mode, options.variationKind);

  try {
    const challengeId = await fetchChallengeToken(options.signal);
    const response = await fetch('/api/translate', {
      method: 'POST',
      headers: {
        'Accept': 'application/x-ndjson, application/json',
        'Content-Type': 'application/json',
        'X-Challenge-Id': challengeId || '',
      },
      body: JSON.stringify(buildRequestBody(options)),
      signal: options.signal,
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Request failed.' }));
      if (response.status === 429) {
        const waitMatch = typeof errorData.error === 'string'
          ? errorData.error.match(/(\d+)\s*seconds/i)
          : null;
        if (waitMatch) {
          captureRateLimitEvent('server', Number(waitMatch[1]), options.mode, options.variationKind);
        }
      }
      throw new TranslationServiceError(
        errorData.error || `Server error: ${response.status}`,
        classifyHttpErrorType(response.status)
      );
    }

    const contentType = response.headers?.get?.('content-type') || '';
    const isNdjson = contentType.toLowerCase().includes('application/x-ndjson');
    if (isNdjson && response.body && typeof response.body.getReader === 'function') {
      return await readNdjsonTranslationStream(response.body, options.onSuggestion);
    }

    const payload = await response.json();
    return ensureTranslations(Array.isArray(payload) ? payload : []);
  } catch (error: unknown) {
    if ((error as { name?: string } | undefined)?.name === 'AbortError') {
      throw error;
    }

    console.error('Translation Error:', error);

    const isOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;
    const errorType: TranslationErrorType =
      error instanceof TranslationServiceError
        ? error.errorType
        : !isOnline && (isNetworkFetchError(error) || !(error instanceof Error) || !error.message)
          ? 'offline'
          : isNetworkFetchError(error)
            ? 'network_unreachable'
            : 'unknown';

    throw new TranslationServiceError(
      formatTranslationErrorMessage(error, { isOnline, isDev: Boolean(import.meta.env?.DEV) }),
      errorType
    );
  }
};
