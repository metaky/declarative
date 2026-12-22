export type TranslationErrorType =
  | 'offline'
  | 'rate_limited'
  | 'network_unreachable'
  | 'session_expired'
  | 'invalid_request'
  | 'service_unavailable'
  | 'unknown';

export const ALLOWED_TRANSLATION_ERROR_TYPES: ReadonlySet<TranslationErrorType> = new Set<TranslationErrorType>([
  'offline',
  'rate_limited',
  'network_unreachable',
  'session_expired',
  'invalid_request',
  'service_unavailable',
  'unknown',
]);

export class TranslationServiceError extends Error {
  readonly errorType: TranslationErrorType;

  constructor(message: string, errorType: TranslationErrorType) {
    super(message);
    this.name = 'TranslationServiceError';
    this.errorType = ALLOWED_TRANSLATION_ERROR_TYPES.has(errorType) ? errorType : 'unknown';
  }
}

export function getTranslationErrorType(error: unknown): TranslationErrorType {
  if (error instanceof TranslationServiceError) {
    return error.errorType;
  }
  const candidate = (error as { errorType?: unknown } | null | undefined)?.errorType;
  if (typeof candidate === 'string' && ALLOWED_TRANSLATION_ERROR_TYPES.has(candidate as TranslationErrorType)) {
    return candidate as TranslationErrorType;
  }
  return 'unknown';
}

export const OFFLINE_TRANSLATION_MESSAGE =
  "You're offline right now. New translations need a connection, but your Recent translations, Demand Radar, and Learn tab are still available.";

export const UNREACHABLE_TRANSLATION_MESSAGE =
  "Couldn't reach the translation service. Check your connection and try again.";

export const DEV_UNREACHABLE_TRANSLATION_MESSAGE =
  'Could not reach the translation service. If you are developing locally, make sure both the web app and API server are running.';

export function isNetworkFetchError(error: unknown): boolean {
  if (!(error instanceof TypeError)) {
    return false;
  }
  const msg = error.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('the internet connection appears to be offline')
  );
}

export function formatTranslationErrorMessage(
  error: unknown,
  options?: { isOnline?: boolean; isDev?: boolean }
): string {
  const isOnline =
    options?.isOnline ??
    (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true);

  if (!isOnline && isNetworkFetchError(error)) {
    return OFFLINE_TRANSLATION_MESSAGE;
  }

  if (isNetworkFetchError(error)) {
    return options?.isDev
      ? DEV_UNREACHABLE_TRANSLATION_MESSAGE
      : UNREACHABLE_TRANSLATION_MESSAGE;
  }

  if (!isOnline && (!(error instanceof Error) || !error.message)) {
    return OFFLINE_TRANSLATION_MESSAGE;
  }

  return error instanceof Error && error.message ? error.message : 'AI translation unavailable.';
}
