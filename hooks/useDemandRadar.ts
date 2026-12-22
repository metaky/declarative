import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { DemandRadarResult, DemandSignal } from '../services/demandRadar';
import { scanDemand, calculateDemandScore, CATEGORY_METADATA } from '../services/demandRadar';
import { fetchChallengeToken } from '../services/geminiService';

const DEFAULT_MAX_SESSION_CACHE_ENTRIES = 200;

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
  const inFlightRequests = new Map<string, Promise<void>>();

  const analyzeSubmittedText = async (targetText: string): Promise<void> => {
    const trimmed = targetText.trim();
    if (!trimmed) return;

    // Only invoke the AI fallback when the deterministic syntactic engine found no flags
    // and not every clause already has positive declarative markers.
    const baseline = scanDemand(trimmed);
    if (baseline.signals.length > 0 || baseline.hasPositiveDeclarativeMarkers || baseline.isNonEnglish) {
      return;
    }

    if (sessionCache.has(trimmed)) {
      return;
    }

    const existingRequest = inFlightRequests.get(trimmed);
    if (existingRequest) {
      return existingRequest;
    }

    let resolveInFlight!: () => void;
    const inFlightPromise = new Promise<void>((resolve) => {
      resolveInFlight = resolve;
    });

    inFlightRequests.set(trimmed, inFlightPromise);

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
        resolveInFlight();
      }
    }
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

  const combined = [...baseResult.signals];
  for (const aiSig of extraAiSignals) {
    const ignoreKey = `${aiSig.category}:${aiSig.phrase.toLowerCase().trim()}`;
    if (ignoredKeys.has(ignoreKey)) continue;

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

export function useDemandRadar(
  inputText: string,
  submittedText: string = '',
  debounceMs: number = 300
) {
  const [debouncedText, setDebouncedText] = useState(inputText);
  const [ignoredKeys, setIgnoredKeys] = useState<Set<string>>(() => new Set());
  const [aiSignalsByText, setAiSignalsByText] = useState<Record<string, DemandSignal[]>>({});
  const [inFlightTexts, setInFlightTexts] = useState<ReadonlySet<string>>(() => new Set());

  const analyzerRef = useRef<ReturnType<typeof createDemandRadarSessionAnalyzer> | null>(null);
  if (!analyzerRef.current) {
    analyzerRef.current = createDemandRadarSessionAnalyzer({
      onResult: (trimmed, signals) => {
        setAiSignalsByText((prev) => ({
          ...prev,
          [trimmed]: signals,
        }));
      },
      onInFlightChange: setInFlightTexts,
    });
  }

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

  const analyzeSubmittedText = useCallback(async (targetText: string) => {
    await analyzerRef.current?.analyzeSubmittedText(targetText);
  }, []);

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

  const ignoreSignal = useCallback((signal: DemandSignal) => {
    const key = `${signal.category}:${signal.phrase.toLowerCase().trim()}`;
    setIgnoredKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const clearIgnored = useCallback(() => {
    setIgnoredKeys((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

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
