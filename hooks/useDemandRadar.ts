import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { DemandRadarResult, DemandSignal } from '../services/demandRadar';
import {
  scanDemand,
  calculateDemandScore,
  CATEGORY_METADATA,
  buildDemandIgnoreKey,
  normalizeDemandIgnoreKey,
} from '../services/demandRadar';
import { fetchChallengeToken } from '../services/geminiService';

export interface DemandRadarContextValue {
  ignoredKeys: Set<string>;
  aiSignalsByText: Record<string, DemandSignal[]>;
  inFlightTexts: ReadonlySet<string>;
  ignoreSignal: (signal: DemandSignal) => void;
  clearIgnored: () => void;
  analyzeSubmittedText: (targetText: string) => Promise<DemandSignal[]>;
}

export const DemandRadarContext = createContext<DemandRadarContextValue | null>(null);

const DEFAULT_MAX_SESSION_CACHE_ENTRIES = 200;
export const SUBMIT_AI_RADAR_TIMEOUT_MS = 1200;

export function isEligibleForAiDemandRadar(baseline: DemandRadarResult): boolean {
  return (
    !baseline.isEmpty &&
    baseline.signals.length === 0 &&
    !baseline.hasPositiveDeclarativeMarkers &&
    !baseline.isNonEnglish
  );
}

export function waitForAiDemandSignals(
  signalsPromise: Promise<DemandSignal[]>,
  timeoutMs: number = SUBMIT_AI_RADAR_TIMEOUT_MS
): Promise<DemandSignal[]> {
  return new Promise<DemandSignal[]>((resolve) => {
    let settled = false;
    const finish = (signals: DemandSignal[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(signals);
    };
    const timer = setTimeout(() => finish([]), timeoutMs);
    signalsPromise.then(
      (signals) => finish(Array.isArray(signals) ? signals : []),
      () => finish([])
    );
  });
}

export interface DemandRadarSessionAnalyzerOptions {
  fetchFn?: typeof fetch;
  fetchChallengeTokenFn?: () => Promise<string | null> | string | null;
  onResult?: (trimmed: string, signals: DemandSignal[]) => void;
  onLoadingChange?: (isLoading: boolean) => void;
  onInFlightChange?: (inFlightTexts: ReadonlySet<string>) => void;
  maxSessionCacheEntries?: number;
}

export function createDemandRadarSessionAnalyzer({
  fetchFn,
  fetchChallengeTokenFn,
  onResult,
  onLoadingChange,
  onInFlightChange,
  maxSessionCacheEntries = DEFAULT_MAX_SESSION_CACHE_ENTRIES,
}: DemandRadarSessionAnalyzerOptions = {}) {
  const resolvedFetch: typeof fetch = fetchFn ?? ((input, init) => fetch(input, init));
  const resolvedFetchChallengeToken =
    fetchChallengeTokenFn ?? (fetchFn ? undefined : () => fetchChallengeToken());
  const sessionCache = new Map<string, DemandSignal[]>();
  const inFlightRequests = new Map<string, Promise<DemandSignal[]>>();

  const analyzeSubmittedText = async (targetText: string): Promise<DemandSignal[]> => {
    const trimmed = targetText.trim();
    if (!trimmed) return [];

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [];
    }

    // Only invoke the AI fallback when the deterministic syntactic engine found no flags
    // and not every clause already has positive declarative markers.
    const baseline = scanDemand(trimmed);
    if (!isEligibleForAiDemandRadar(baseline)) {
      return [];
    }

    if (sessionCache.has(trimmed)) {
      return [...(sessionCache.get(trimmed) ?? [])];
    }

    const existingRequest = inFlightRequests.get(trimmed);
    if (existingRequest) {
      return existingRequest;
    }

    let resolveInFlight!: (signals: DemandSignal[]) => void;
    const inFlightPromise = new Promise<DemandSignal[]>((resolve) => {
      resolveInFlight = resolve;
    });

    inFlightRequests.set(trimmed, inFlightPromise);
    let resolvedSignals: DemandSignal[] = [];

    try {
      onInFlightChange?.(new Set(inFlightRequests.keys()));
      onLoadingChange?.(true);

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (resolvedFetchChallengeToken) {
        const tokenOrPromise = resolvedFetchChallengeToken();
        const challengeId =
          tokenOrPromise && typeof (tokenOrPromise as Promise<string | null>).then === 'function'
            ? await tokenOrPromise
            : (tokenOrPromise as string | null);
        headers['X-Challenge-Id'] = challengeId || '';
      }

      const response = await resolvedFetch('/api/demand-radar', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: trimmed }),
      });

      const shouldBypassCache =
        response?.headers?.get?.('x-demand-radar-cache')?.toLowerCase() === 'bypass';

      if (response.ok && !shouldBypassCache) {
        const data = await response.json();
        if (Array.isArray(data?.signals)) {
          resolvedSignals = data.signals;
          if (maxSessionCacheEntries > 0) {
            if (sessionCache.has(trimmed)) {
              sessionCache.delete(trimmed);
            } else if (sessionCache.size >= maxSessionCacheEntries) {
              const oldestKey = sessionCache.keys().next().value;
              if (oldestKey !== undefined) {
                sessionCache.delete(oldestKey);
              }
            }
            sessionCache.set(trimmed, data.signals);
          }
          onResult?.(trimmed, data.signals);
        }
      }
    } catch {
      // Fallback to syntactic engine silently without caching failed responses
    } finally {
      inFlightRequests.delete(trimmed);
      try {
        onInFlightChange?.(new Set(inFlightRequests.keys()));
        onLoadingChange?.(inFlightRequests.size > 0);
      } finally {
        resolveInFlight(resolvedSignals);
      }
    }

    return resolvedSignals;
  };

  return {
    analyzeSubmittedText,
    sessionCache,
    inFlightRequests,
  };
}

export function mergeWithAiSignals(
  baseResult: DemandRadarResult,
  text: string,
  aiSignalsByText: Record<string, DemandSignal[]>,
  ignoredKeys: Set<string>
): DemandRadarResult {
  const trimmed = text.trim();
  const extraAiSignals = Object.hasOwn(aiSignalsByText, trimmed) ? aiSignalsByText[trimmed] : [];

  if (extraAiSignals.length === 0 || baseResult.isEmpty || baseResult.isNonEnglish) {
    return baseResult;
  }

  const normalizedIgnoredKeys = new Set<string>();
  for (const key of ignoredKeys) {
    const normalizedKey = normalizeDemandIgnoreKey(key);
    if (normalizedKey) {
      normalizedIgnoredKeys.add(normalizedKey);
    }
  }

  const combined = [...baseResult.signals];
  for (const aiSig of extraAiSignals) {
    const ignoreKey = buildDemandIgnoreKey(aiSig.category, aiSig.phrase);
    if (normalizedIgnoredKeys.has(ignoreKey)) continue;

    const overlapsExisting = combined.some(
      (existing) => Math.max(existing.start, aiSig.start) < Math.min(existing.end, aiSig.end)
    );
    if (!overlapsExisting) {
      combined.push({
        ...aiSig,
        note: aiSig.note || CATEGORY_METADATA[aiSig.category]?.defaultNote || '',
      });
    }
  }

  combined.sort((a, b) => a.start - b.start || b.end - a.end);
  const { score, label, tier } = calculateDemandScore(combined);

  return {
    ...baseResult,
    signals: combined,
    score,
    label,
    tier,
  };
}

export function computeMergedDemandSignalCategories(
  text: string,
  aiSignalsByText: Record<string, DemandSignal[]>,
  ignoredKeys: Set<string> = new Set()
): string[] {
  const merged = mergeWithAiSignals(
    scanDemand(text, ignoredKeys),
    text,
    aiSignalsByText,
    ignoredKeys
  );
  return Array.from(new Set(merged.signals.map((signal) => signal.category)));
}

export function resolveSnapshotWithLatestAiSignals<
  T extends { imperativeText: string; demandSignals: readonly string[] }
>(
  snapshot: T,
  aiSignalsByText: Record<string, DemandSignal[]>,
  submittedRadarText: string,
  ignoredKeys: Set<string> = new Set()
): T {
  const activeText = snapshot.imperativeText.trim();
  if (!activeText) {
    return snapshot;
  }
  const effectiveIgnoredKeys =
    submittedRadarText.trim() === activeText ? ignoredKeys : new Set<string>();
  const latestCategories = computeMergedDemandSignalCategories(
    activeText,
    aiSignalsByText,
    effectiveIgnoredKeys
  );
  const unchanged =
    latestCategories.length === snapshot.demandSignals.length &&
    latestCategories.every((category, index) => snapshot.demandSignals[index] === category);
  if (unchanged) {
    return snapshot;
  }
  return Object.freeze({
    ...snapshot,
    demandSignals: Object.freeze(latestCategories),
  });
}

export function useDemandRadar(
  inputText: string,
  submittedText: string = '',
  debounceMs: number = 300
) {
  const liftedContext = useContext(DemandRadarContext);
  const [debouncedText, setDebouncedText] = useState(inputText);
  const [localIgnoredKeys, setLocalIgnoredKeys] = useState<Set<string>>(() => new Set());
  const [localAiSignalsByText, setLocalAiSignalsByText] = useState<Record<string, DemandSignal[]>>({});
  const [localInFlightTexts, setLocalInFlightTexts] = useState<ReadonlySet<string>>(() => new Set());

  const analyzerRef = useRef<ReturnType<typeof createDemandRadarSessionAnalyzer> | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedText(inputText);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [inputText, debounceMs]);

  useEffect(() => {
    if (!inputText.trim()) {
      setDebouncedText('');
    }
  }, [inputText]);

  const localAnalyzeSubmittedText = useCallback(async (targetText: string): Promise<DemandSignal[]> => {
    if (!analyzerRef.current) {
      analyzerRef.current = createDemandRadarSessionAnalyzer({
        onResult: (trimmed, signals) => {
          setLocalAiSignalsByText((prev) => ({
            ...prev,
            [trimmed]: signals,
          }));
        },
        onInFlightChange: setLocalInFlightTexts,
      });
    }
    return analyzerRef.current.analyzeSubmittedText(targetText);
  }, []);

  const localIgnoreSignal = useCallback((signal: DemandSignal) => {
    const key = buildDemandIgnoreKey(signal.category, signal.phrase);
    setLocalIgnoredKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const localClearIgnored = useCallback(() => {
    setLocalIgnoredKeys((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const ignoredKeys = liftedContext ? liftedContext.ignoredKeys : localIgnoredKeys;
  const aiSignalsByText = liftedContext ? liftedContext.aiSignalsByText : localAiSignalsByText;
  const inFlightTexts = liftedContext ? liftedContext.inFlightTexts : localInFlightTexts;
  const ignoreSignal = liftedContext ? liftedContext.ignoreSignal : localIgnoreSignal;
  const clearIgnored = liftedContext ? liftedContext.clearIgnored : localClearIgnored;
  const analyzeSubmittedText = liftedContext ? liftedContext.analyzeSubmittedText : localAnalyzeSubmittedText;

  const liveRadarResult: DemandRadarResult = useMemo(() => {
    const base = scanDemand(debouncedText, ignoredKeys);
    return mergeWithAiSignals(base, debouncedText, aiSignalsByText, ignoredKeys);
  }, [debouncedText, ignoredKeys, aiSignalsByText]);

  const submittedRadarResult: DemandRadarResult = useMemo(() => {
    const activeSubmitted = submittedText || debouncedText;
    const base = scanDemand(activeSubmitted, ignoredKeys);
    return mergeWithAiSignals(base, activeSubmitted, aiSignalsByText, ignoredKeys);
  }, [submittedText, debouncedText, ignoredKeys, aiSignalsByText]);

  const activeRadarText = (submittedText || debouncedText).trim();
  const isLoadingAI = activeRadarText.length > 0 && inFlightTexts.has(activeRadarText);

  return {
    radarResult: submittedRadarResult,
    liveRadarResult,
    submittedRadarResult,
    debouncedText,
    ignoreSignal,
    clearIgnored,
    ignoredKeys,
    aiSignalsByText,
    analyzeSubmittedText,
    isLoadingAI,
  };
}
