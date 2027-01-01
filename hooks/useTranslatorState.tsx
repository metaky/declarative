import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  ActiveRunSnapshot,
  ActiveVariationRequest,
  Translation,
  VariationHistoryMap,
  VariationPanelState,
} from '../types';
import { createIdleVariationRequest } from '../services/translationUtils';
import { buildDemandIgnoreKey, type DemandSignal } from '../services/demandRadar';
import type { PreviousSubmission } from '../services/rephraseTelemetry';
import { TONE_DEFINITIONS, type ToneName } from '../constants/tones';
import {
  VALID_TONE_NAMES,
  clearTranslatorSessionState,
  loadTranslatorSessionState,
  saveTranslatorSessionState,
} from '../services/translatorSessionStorage';
import {
  createDemandRadarSessionAnalyzer,
  DemandRadarContext,
  type DemandRadarContextValue,
} from './useDemandRadar';

export const DEFAULT_LOADING_MESSAGE = 'Forming recommendations. This only takes a few seconds...';

export interface ActiveTranslateRequest {
  requestId: number;
}

export interface ActiveMoreIdeasRequest {
  controller: AbortController | null;
  requestId: number;
}

export interface TranslatorPrefillOptions {
  inputValue: string;
  tone?: ToneName;
  interest?: string;
  useFewerWords?: boolean;
}

export interface NormalizedTranslatorPrefill {
  inputValue: string;
  tone: string;
  interest: string;
  useFewerWords: boolean;
}

export function normalizeTranslatorPrefill(
  options: TranslatorPrefillOptions
): NormalizedTranslatorPrefill {
  const resolvedTone =
    typeof options.tone === 'string' && VALID_TONE_NAMES.has(options.tone)
      ? options.tone
      : TONE_DEFINITIONS[0].name;

  return {
    inputValue: options.inputValue,
    tone: resolvedTone,
    interest: resolvedTone === 'Interest Based' ? (options.interest ?? '') : '',
    useFewerWords: Boolean(options.useFewerWords),
  };
}

export type { ActiveVariationRequest };

export interface ResetWorkspaceOptions {
  preservePreferences?: boolean;
}

export interface TranslatorStateContextValue {
  inputValue: string;
  setInputValue: React.Dispatch<React.SetStateAction<string>>;
  translations: Translation[];
  setTranslations: React.Dispatch<React.SetStateAction<Translation[]>>;
  translationsRef: React.MutableRefObject<Translation[]>;
  isLoading: boolean;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  loadingMessage: string;
  setLoadingMessage: React.Dispatch<React.SetStateAction<string>>;
  isGeneratingMore: boolean;
  setIsGeneratingMore: React.Dispatch<React.SetStateAction<boolean>>;
  error: string | null;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  tone: string;
  setTone: React.Dispatch<React.SetStateAction<string>>;
  interest: string;
  setInterest: React.Dispatch<React.SetStateAction<string>>;
  useFewerWords: boolean;
  setUseFewerWords: React.Dispatch<React.SetStateAction<boolean>>;
  activeRunSnapshot: ActiveRunSnapshot | null;
  setActiveRunSnapshot: React.Dispatch<React.SetStateAction<ActiveRunSnapshot | null>>;
  activeRunIdRef: React.MutableRefObject<string | null>;
  variationCache: VariationHistoryMap;
  setVariationCache: React.Dispatch<React.SetStateAction<VariationHistoryMap>>;
  variationStates: Record<string, VariationPanelState>;
  setVariationStates: React.Dispatch<React.SetStateAction<Record<string, VariationPanelState>>>;
  submittedRadarText: string;
  setSubmittedRadarText: React.Dispatch<React.SetStateAction<string>>;
  previousSubmission: PreviousSubmission | null;
  setPreviousSubmission: React.Dispatch<React.SetStateAction<PreviousSubmission | null>>;
  activeTranslateRequestRef: React.MutableRefObject<ActiveTranslateRequest>;
  activeMoreIdeasRequestRef: React.MutableRefObject<ActiveMoreIdeasRequest>;
  activeVariationRequestRef: React.MutableRefObject<ActiveVariationRequest>;
  prefillTranslator: (options: TranslatorPrefillOptions) => void;
  resetWorkspace: (options?: ResetWorkspaceOptions) => void;
}

export const TranslatorStateContext = createContext<TranslatorStateContextValue | null>(null);

function useCreateTranslatorStore(enableSessionStorage: boolean) {
  const [inputValue, setInputValue] = useState('');
  const [translations, setTranslations] = useState<Translation[]>([]);
  const translationsRef = useRef<Translation[]>(translations);
  translationsRef.current = translations;

  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState(DEFAULT_LOADING_MESSAGE);
  const [isGeneratingMore, setIsGeneratingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tone, setTone] = useState<string>(TONE_DEFINITIONS[0].name);
  const [interest, setInterest] = useState('');
  const [useFewerWords, setUseFewerWords] = useState(false);
  const [activeRunSnapshot, setActiveRunSnapshot] = useState<ActiveRunSnapshot | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  activeRunIdRef.current = activeRunSnapshot?.runId ?? null;

  const [variationCache, setVariationCache] = useState<VariationHistoryMap>({});
  const [variationStates, setVariationStates] = useState<Record<string, VariationPanelState>>({});
  const [submittedRadarText, setSubmittedRadarText] = useState('');
  const [previousSubmission, setPreviousSubmission] = useState<PreviousSubmission | null>(null);

  const [ignoredKeys, setIgnoredKeys] = useState<Set<string>>(() => new Set());
  const [aiSignalsByText, setAiSignalsByText] = useState<Record<string, DemandSignal[]>>({});
  const [inFlightTexts, setInFlightTexts] = useState<ReadonlySet<string>>(() => new Set());

  const [hasHydratedSession, setHasHydratedSession] = useState(false);

  const activeTranslateRequestRef = useRef<ActiveTranslateRequest>({
    requestId: 0,
  });
  const activeMoreIdeasRequestRef = useRef<ActiveMoreIdeasRequest>({
    controller: null,
    requestId: 0,
  });
  const activeVariationRequestRef = useRef<ActiveVariationRequest>(createIdleVariationRequest(0));

  const analyzerRef = useRef<ReturnType<typeof createDemandRadarSessionAnalyzer> | null>(null);
  const ensureAnalyzer = useCallback(() => {
    if (!analyzerRef.current) {
      const analyzer = createDemandRadarSessionAnalyzer({
        onResult: (trimmed, signals) => {
          if (analyzerRef.current !== analyzer) return;
          setAiSignalsByText((prev) => ({
            ...prev,
            [trimmed]: signals,
          }));
        },
        onInFlightChange: (nextInFlight) => {
          if (analyzerRef.current !== analyzer) return;
          setInFlightTexts(nextInFlight);
        },
      });
      analyzerRef.current = analyzer;
    }
    return analyzerRef.current;
  }, []);

  if (enableSessionStorage && !analyzerRef.current) {
    ensureAnalyzer();
  }

  // Hydrate persisted workspace state only on the client after mount to keep SSR deterministic.
  useEffect(() => {
    if (!enableSessionStorage) return;

    const restored = loadTranslatorSessionState();
    if (restored) {
      translationsRef.current = restored.translations;
      activeRunIdRef.current = restored.activeRunSnapshot?.runId ?? null;
      setInputValue(restored.inputValue);
      setTranslations(restored.translations);
      setTone(restored.tone);
      setInterest(restored.interest);
      setUseFewerWords(restored.useFewerWords);
      setActiveRunSnapshot(restored.activeRunSnapshot);
      setPreviousSubmission(restored.previousSubmission ?? null);
      setVariationCache(restored.variationCache);
      setVariationStates(restored.variationStates);
      setSubmittedRadarText(restored.submittedRadarText);
      setIgnoredKeys(new Set(restored.ignoredKeys));
      setAiSignalsByText(restored.aiSignalsByText);

      if (analyzerRef.current) {
        for (const [textKey, signals] of Object.entries(restored.aiSignalsByText)) {
          analyzerRef.current.sessionCache.set(textKey, signals);
        }
      }
    }

    setHasHydratedSession(true);
  }, [enableSessionStorage]);

  // Persist serializable workspace fields to sessionStorage whenever they change after hydration.
  useEffect(() => {
    if (!enableSessionStorage || !hasHydratedSession) return;

    saveTranslatorSessionState({
      inputValue,
      translations,
      tone,
      interest,
      useFewerWords,
      activeRunSnapshot,
      previousSubmission,
      variationCache,
      variationStates,
      submittedRadarText,
      ignoredKeys: Array.from(ignoredKeys),
      aiSignalsByText,
    });
  }, [
    enableSessionStorage,
    hasHydratedSession,
    inputValue,
    translations,
    tone,
    interest,
    useFewerWords,
    activeRunSnapshot,
    previousSubmission,
    variationCache,
    variationStates,
    submittedRadarText,
    ignoredKeys,
    aiSignalsByText,
  ]);

  // Abort active requests only when the app-level provider itself unmounts.
  useEffect(() => {
    return () => {
      activeMoreIdeasRequestRef.current.controller?.abort();
      activeVariationRequestRef.current.controller?.abort();
    };
  }, []);

  const analyzeSubmittedText = useCallback(async (targetText: string): Promise<DemandSignal[]> => {
    return ensureAnalyzer().analyzeSubmittedText(targetText);
  }, [ensureAnalyzer]);

  const ignoreSignal = useCallback((signal: DemandSignal) => {
    const key = buildDemandIgnoreKey(signal.category, signal.phrase);
    setIgnoredKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const clearIgnored = useCallback(() => {
    setIgnoredKeys((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const prefillTranslator = useCallback((options: TranslatorPrefillOptions) => {
    activeMoreIdeasRequestRef.current.controller?.abort();
    activeMoreIdeasRequestRef.current = {
      controller: null,
      requestId: activeMoreIdeasRequestRef.current.requestId + 1,
    };

    activeVariationRequestRef.current.controller?.abort();
    activeVariationRequestRef.current = createIdleVariationRequest(
      activeVariationRequestRef.current.requestId + 1
    );

    activeTranslateRequestRef.current.requestId += 1;

    const next = normalizeTranslatorPrefill(options);
    translationsRef.current = [];
    activeRunIdRef.current = null;
    setInputValue(next.inputValue);
    setTone(next.tone);
    setInterest(next.interest);
    setUseFewerWords(next.useFewerWords);
    setTranslations([]);
    setIsLoading(false);
    setIsGeneratingMore(false);
    setError(null);
    setActiveRunSnapshot(null);
    setVariationCache({});
    setVariationStates({});
    setSubmittedRadarText('');
    setPreviousSubmission(null);
  }, []);

  const resetWorkspace = useCallback((options?: ResetWorkspaceOptions) => {
    const preservePreferences = Boolean(options?.preservePreferences);

    activeMoreIdeasRequestRef.current.controller?.abort();
    activeMoreIdeasRequestRef.current = {
      controller: null,
      requestId: activeMoreIdeasRequestRef.current.requestId + 1,
    };

    activeVariationRequestRef.current.controller?.abort();
    activeVariationRequestRef.current = createIdleVariationRequest(
      activeVariationRequestRef.current.requestId + 1
    );

    activeTranslateRequestRef.current.requestId += 1;

    translationsRef.current = [];
    activeRunIdRef.current = null;
    setInputValue('');
    setTranslations([]);
    setActiveRunSnapshot(null);
    setPreviousSubmission(null);
    setVariationCache({});
    setVariationStates({});
    setSubmittedRadarText('');
    setError(null);
    setIsLoading(false);
    setLoadingMessage(DEFAULT_LOADING_MESSAGE);
    setIsGeneratingMore(false);
    if (!preservePreferences) {
      setTone(TONE_DEFINITIONS[0].name);
      setInterest('');
      setUseFewerWords(false);
    }
    setIgnoredKeys(new Set());
    setAiSignalsByText({});
    setInFlightTexts(new Set());

    if (analyzerRef.current) {
      analyzerRef.current.sessionCache.clear();
      analyzerRef.current = null;
    }

    if (enableSessionStorage && !preservePreferences) {
      clearTranslatorSessionState();
    }
  }, [enableSessionStorage]);

  const translatorValue = useMemo<TranslatorStateContextValue>(() => ({
    inputValue,
    setInputValue,
    translations,
    setTranslations,
    translationsRef,
    isLoading,
    setIsLoading,
    loadingMessage,
    setLoadingMessage,
    isGeneratingMore,
    setIsGeneratingMore,
    error,
    setError,
    tone,
    setTone,
    interest,
    setInterest,
    useFewerWords,
    setUseFewerWords,
    activeRunSnapshot,
    setActiveRunSnapshot,
    activeRunIdRef,
    variationCache,
    setVariationCache,
    variationStates,
    setVariationStates,
    submittedRadarText,
    setSubmittedRadarText,
    previousSubmission,
    setPreviousSubmission,
    activeTranslateRequestRef,
    activeMoreIdeasRequestRef,
    activeVariationRequestRef,
    prefillTranslator,
    resetWorkspace,
  }), [
    inputValue,
    translations,
    isLoading,
    loadingMessage,
    isGeneratingMore,
    error,
    tone,
    interest,
    useFewerWords,
    activeRunSnapshot,
    variationCache,
    variationStates,
    submittedRadarText,
    previousSubmission,
    prefillTranslator,
    resetWorkspace,
  ]);

  const demandRadarValue = useMemo<DemandRadarContextValue>(() => ({
    ignoredKeys,
    aiSignalsByText,
    inFlightTexts,
    ignoreSignal,
    clearIgnored,
    analyzeSubmittedText,
  }), [
    ignoredKeys,
    aiSignalsByText,
    inFlightTexts,
    ignoreSignal,
    clearIgnored,
    analyzeSubmittedText,
  ]);

  return { translatorValue, demandRadarValue };
}

export const TranslatorStateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { translatorValue, demandRadarValue } = useCreateTranslatorStore(true);

  return (
    <TranslatorStateContext.Provider value={translatorValue}>
      <DemandRadarContext.Provider value={demandRadarValue}>
        {children}
      </DemandRadarContext.Provider>
    </TranslatorStateContext.Provider>
  );
};

export function useTranslatorState(): TranslatorStateContextValue {
  const context = useContext(TranslatorStateContext);
  const fallbackStore = useCreateTranslatorStore(false);
  return context ?? fallbackStore.translatorValue;
}
