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
  Translation,
  VariationHistoryMap,
  VariationKind,
  VariationPanelState,
} from '../types';
import type { DemandSignal } from '../services/demandRadar';
import type { PreviousSubmission } from '../services/rephraseTelemetry';
import {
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

export interface ActiveVariationRequest {
  controller: AbortController | null;
  requestId: number;
  sourceId: string | null;
  variationKind: VariationKind | null;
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
  const [tone, setTone] = useState('Default');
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
  const activeVariationRequestRef = useRef<ActiveVariationRequest>({
    controller: null,
    requestId: 0,
    sourceId: null,
    variationKind: null,
  });

  const analyzerRef = useRef<ReturnType<typeof createDemandRadarSessionAnalyzer> | null>(null);
  if (enableSessionStorage && !analyzerRef.current) {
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
    return analyzerRef.current.analyzeSubmittedText(targetText);
  }, []);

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
