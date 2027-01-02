import React, { Suspense, useState, useCallback, useEffect, useId, useRef } from 'react';
import { getDeclarativeTranslations } from '../services/geminiService';
import { MAX_EXISTING_TRANSLATIONS } from '../services/geminiResponse.js';
import { getTranslatorCaptureAttributes, trackEvent } from '../services/analytics';
import {
  calculateAvgOutputWordCount,
  evaluateRephraseTelemetry,
  type PreviousSubmission,
  type RephraseTelemetry,
} from '../services/rephraseTelemetry';
import {
  buildMoreIdeasCompletedProps,
  buildMoreIdeasRequestedProps,
  buildPromptSegmentationProps,
  buildTranslationCompletedProps,
  buildTranslationCopiedProps,
  buildTranslationSubmittedProps,
  buildVariationCacheHitProps,
  buildVariationCompletedProps,
  buildVariationRequestedProps,
} from '../services/translatorTelemetry';
import { getTranslationErrorType, OFFLINE_TRANSLATION_MESSAGE, type TranslationErrorType } from '../services/networkErrors';
import {
  applyVariationStateWithAbortRecovery,
  cloneTranslations,
  cloneVariationCache,
  countSavedVariationSets,
  createEntityId,
  createIdleVariationRequest,
  formatStaleRunSummary,
  isTranslatorRunStale,
  tagTranslationsWithBatchOrigin,
} from '../services/translationUtils';
import type { ActiveRunSnapshot, HistoryEntryInput, HistoryItem, Translation, TranslationBatchOrigin, VariationCache, VariationKind, VariationPanelState } from '../types';
import { CopyIcon, CheckIcon, SpeechBubbleIcon, AlignLeftIcon, LaughingFaceIcon, BalanceScaleIcon, StarIcon, HistoryIcon, TrashIcon, CloseIcon, ShareIcon, QuestionMarkCircleIcon, CloudOffIcon, RefreshIcon } from './icons/Icons';
import { AppLink } from './AppLink';
import { InFeedSupporterCard } from './InFeedSupporterCard';
import { incrementLifetimeTranslationCount } from '../services/supporterCardStorage';
import { readRecentInterests, recordRecentInterest, resolveRestoredInterestOnToneSelect, STARTER_INTEREST_CHIPS } from '../services/recentInterestsStorage';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { createLazyComponent } from '../routes/clientRoutes';
import { scanDemand } from '../services/demandRadar';
import {
  computeMergedDemandSignalCategories,
  isEligibleForAiDemandRadar,
  mergeWithAiSignals,
  resolveSnapshotWithLatestAiSignals,
  useDemandRadar,
  waitForAiDemandSignals,
} from '../hooks/useDemandRadar';
import { useTranslatorState } from '../hooks/useTranslatorState';
import { useLiveAnnouncement } from '../hooks/useLiveAnnouncement';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { ModalDialog } from './ModalDialog';
import { PrimaryButton } from './ui/PrimaryButton';
import { TONE_DEFINITIONS, type ToneName } from '../constants/tones';

const demandRadarLazy = createLazyComponent(() =>
  import('./DemandRadarPanel').then((mod) => ({ default: mod.DemandRadarPanel }))
);

interface TranslatorProps {
  history: HistoryItem[];
  onHistorySave: (entry: HistoryEntryInput) => void;
  onClearHistory: () => void;
  onTranslationSubmit?: () => void;
}

interface LoadingSpinnerProps {
  className: string;
}

const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({ className }) => (
  <svg className={`animate-spin ${className} text-action-primary`} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
  </svg>
);

const OFFLINE_BANNER_PILL_CLASS = 'inline-flex items-center px-2.5 sm:px-3 py-1 rounded-full bg-white border border-amber-200 text-amber-900 text-xs font-semibold hover:bg-amber-100/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-1';
const OFFLINE_ERROR_PILL_CLASS = 'inline-flex items-center px-3 py-1 rounded-full bg-white border border-red-200 text-red-900 text-xs font-semibold hover:bg-red-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1';
const STALE_BANNER_PRIMARY_CLASS = 'px-3.5 py-1.5 rounded-full text-xs font-semibold shadow-sm';
const STALE_BANNER_LINK_CLASS = 'rounded text-xs font-semibold text-amber-900 hover:text-amber-950 hover:underline underline-offset-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-amber-700';
const STALE_BANNER_OUTLINE_CLASS = 'rounded-full border border-amber-300 bg-transparent px-3.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-amber-700';

const StreamingPlaceholderCard: React.FC<{ label?: string }> = ({ label = 'Crafting more ideas...' }) => (
  <article
    role="status"
    aria-live="polite"
    data-testid="streaming-placeholder-card"
    className="bg-white rounded-2xl border border-gray-200 shadow-subtle p-5"
  >
    <div className="flex items-center gap-2.5 mb-4">
      <LoadingSpinner className="h-4 w-4 shrink-0" />
      <span className="text-sm text-slate-500 font-medium">{label}</span>
    </div>
    <div className="space-y-2.5" aria-hidden="true">
      <div className="h-3.5 bg-slate-100 rounded-full w-3/4 animate-pulse motion-reduce:animate-none" />
      <div className="h-3.5 bg-slate-100 rounded-full w-1/2 animate-pulse motion-reduce:animate-none" />
    </div>
  </article>
);

interface CopyButtonProps {
  text: string;
  label?: string;
  className?: string;
  onCopy?: () => void;
  captureAttributes?: Record<string, string>;
}

const CopyButton: React.FC<CopyButtonProps> = ({ text, label = 'Copy to clipboard', className = '', onCopy, captureAttributes }) => {
  const [hasCopied, setHasCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const { announcePolite, announceAssertive } = useLiveAnnouncement();

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setHasCopied(true);
      onCopy?.();
      announcePolite('Copied to clipboard.');
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setHasCopied(false);
        copyResetTimerRef.current = null;
      }, 2000);
    } catch {
      announceAssertive('Could not copy to clipboard.');
    }
  };

  return (
    <button
      onClick={handleCopy}
      className={`flex items-center justify-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500 ${className}`}
      aria-label={label}
      type="button"
      {...captureAttributes}
    >
      {hasCopied ? <CheckIcon className="w-5 h-5 text-green-600" /> : <CopyIcon className="w-5 h-5" />}
    </button>
  );
};

const examplePrompts = [
  {
    id: 'school',
    label: 'Get ready for school',
    inputText: 'Get your backpack and get your shoes on so we can get ready for school',
  },
  {
    id: 'dinner',
    label: "It's time for dinner",
    inputText: "Please come down and wash your hands. It's dinner time.",
  },
  {
    id: 'yelling',
    label: 'No more yelling',
    inputText: 'You are being way too loud right now. Please stop.',
  },
  {
    id: 'homework',
    label: 'Do your homework',
    inputText: 'You have a lot of homework tonight, so we need to get started now',
  },
];

const TONE_ICONS: Record<ToneName, React.FC<{ className?: string }>> = {
  Default: SpeechBubbleIcon,
  Straightforward: AlignLeftIcon,
  Humorous: LaughingFaceIcon,
  Equalizing: BalanceScaleIcon,
  'Interest Based': StarIcon,
};

const TONE_OPTIONS = TONE_DEFINITIONS.map((tone) => ({
  ...tone,
  Icon: TONE_ICONS[tone.name],
}));

const CHAR_LIMIT_MILESTONES = [800, 900, 950, 1000] as const;

const LOADING_MESSAGES = [
  'Forming recommendations. This only takes a few seconds...',
  "Translating your statement. Deep breath, you're almost there.",
  'Analyzing the demand. Hang tight, help is on the way.',
  'Crafting connecting ideas. Just a moment...',
  "Reframing the request. You're doing a great job.",
  'Generating gentle alternatives. Take a slow breath...',
  'Preparing declarative options. Almost done...',
  'Gathering suggestions. This will just be a few seconds.',
];

const VARIATION_LABELS: Record<VariationKind, string> = {
  similar: 'Similar',
  shorter: 'Shorter',
  longer: 'Longer',
  warmer: 'Warmer',
  more_straightforward: 'More straightforward',
  more_playful: 'More playful',
};

const VARIATION_ORDER_DEFAULT: VariationKind[] = ['similar', 'shorter', 'warmer', 'more_straightforward', 'more_playful'];
const VARIATION_ORDER_FEWER_WORDS: VariationKind[] = ['similar', 'longer', 'warmer', 'more_straightforward', 'more_playful'];

const historyDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const formatHistoryTimestamp = (createdAt: string) => historyDateFormatter.format(new Date(createdAt));

const getVariationKinds = (useFewerWords: boolean) => (
  useFewerWords ? VARIATION_ORDER_FEWER_WORDS : VARIATION_ORDER_DEFAULT
);

interface TranslationItemProps {
  item: Translation;
  variationKinds: VariationKind[];
  variationCache: VariationCache;
  variationState?: VariationPanelState;
  onVariationSelect: (item: Translation, kind: VariationKind) => void;
  onCopyTranslation: (source: 'primary' | 'variation', variationKind?: VariationKind, batchOrigin?: TranslationBatchOrigin) => void;
  disableVariationControls?: boolean;
  variationDisabledMessage?: string;
}

const TranslationItem: React.FC<TranslationItemProps> = ({
  item,
  variationKinds,
  variationCache,
  variationState,
  onVariationSelect,
  onCopyTranslation,
  disableVariationControls = false,
  variationDisabledMessage,
}) => {
  const streamingResults = variationState?.streamingResults || [];
  const cachedActiveResults = variationState?.displayKind
    ? variationCache[variationState.displayKind] || []
    : [];
  const activeResults = streamingResults.length > 0 ? streamingResults : cachedActiveResults;
  const activeVariationKind = streamingResults.length > 0
    ? variationState?.pendingKind
    : variationState?.displayKind;
  const hasVariationResults = activeResults.length > 0;
  const isShowingPreviousResults = Boolean(
    streamingResults.length === 0 &&
    variationState?.isLoading &&
    variationState?.displayKind &&
    variationState?.selectedKind &&
    variationState.displayKind !== variationState.selectedKind
  );

  return (
    <div className="bg-white p-5 rounded-2xl border border-gray-200 shadow-subtle transition-all duration-300">
      <div className="flex justify-between items-start space-x-4">
        <p className="flex-grow text-lg text-gray-700 leading-relaxed">{item.translation}</p>
        <div className="flex-shrink-0 flex items-center space-x-2">
          <CopyButton
            text={item.translation}
            className="w-10 h-10"
            onCopy={() => onCopyTranslation('primary', undefined, item.batchOrigin)}
            captureAttributes={getTranslatorCaptureAttributes('copy_translation', { source: 'primary' })}
          />
        </div>
      </div>

      <div className="mt-4 pt-4 border-t border-gray-100">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-gray-500 mr-1">Shift it:</span>
          {variationKinds.map((kind) => {
            const isSelected = variationState?.selectedKind === kind;
            const isCached = Boolean(variationCache[kind]?.length);

            return (
              <button
                key={kind}
                type="button"
                onClick={() => onVariationSelect(item, kind)}
                aria-pressed={isSelected}
                disabled={disableVariationControls}
                {...getTranslatorCaptureAttributes('variation_select', { variationKind: kind })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs md:text-sm font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500 disabled:cursor-not-allowed disabled:border-gray-100 disabled:bg-gray-50 disabled:text-gray-400 ${isSelected ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-gray-200 bg-white text-gray-600 hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700'}`}
              >
                {isSelected && <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-action-primary text-[10px] font-bold text-white">✓</span>}
                <span>{VARIATION_LABELS[kind]}</span>
                {isCached && !isSelected && <span className="text-[11px] text-link">Saved</span>}
              </button>
            );
          })}
        </div>

        {disableVariationControls && variationDisabledMessage && (
          <p className="mt-3 text-xs text-gray-500" role="status">
            {variationDisabledMessage}
          </p>
        )}

        {variationState?.isLoading && (
          <div
            className="mt-4 flex flex-wrap items-center gap-2 text-xs text-gray-500"
            role="status"
            aria-live="polite"
          >
            <LoadingSpinner className="h-4 w-4" />
            <span>
              {variationState.selectedKind
                ? `Trying a ${VARIATION_LABELS[variationState.selectedKind].toLowerCase()} pass.`
                : 'Trying a new pass.'}
            </span>
            {isShowingPreviousResults && <span className="rounded-full bg-amber-50 px-2 py-1 font-medium text-amber-700">Updating results</span>}
          </div>
        )}

        {variationState?.error && (
          <div
            className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
            role="alert"
          >
            {variationState.error}
          </div>
        )}

        {hasVariationResults && (
          <div className={`mt-4 space-y-3 transition-opacity animate-fade-in ${isShowingPreviousResults ? 'opacity-70' : 'opacity-100'}`}>
            {activeResults.map((variation) => (
              <div key={variation.id} className="rounded-2xl border border-sky-100 bg-sky-50/50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="flex-grow text-base text-slate-700 leading-relaxed">{variation.translation}</p>
                  <CopyButton
                    text={variation.translation}
                    label="Copy variation"
                    className="w-9 h-9"
                    onCopy={() => onCopyTranslation('variation', activeVariationKind, item.batchOrigin)}
                    captureAttributes={getTranslatorCaptureAttributes('copy_translation', {
                      source: 'variation',
                      variationKind: activeVariationKind,
                    })}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const Translator: React.FC<TranslatorProps> = ({ history, onHistorySave, onClearHistory, onTranslationSubmit }) => {
  const { announcePolite, announceAssertive } = useLiveAnnouncement();
  const {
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
    resetWorkspace,
  } = useTranslatorState();
  const prevInputLengthRef = useRef(inputValue.length);
  const [hasCopiedShareLink, setHasCopiedShareLink] = useState(false);
  const [openToneHelp, setOpenToneHelp] = useState<string | null>(null);
  const [supportsHover, setSupportsHover] = useState(false);
  const [isStickySubmitActive, setIsStickySubmitActive] = useState(false);
  const {
    radarResult,
    liveRadarResult,
    debouncedText,
    ignoredKeys,
    ignoreSignal,
    clearIgnored,
    aiSignalsByText,
    analyzeSubmittedText,
    isLoadingAI: isRadarLoadingAI,
  } = useDemandRadar(inputValue, submittedRadarText, 300);
  const radarSignalsRef = useRef(liveRadarResult.signals);
  radarSignalsRef.current = liveRadarResult.signals;
  const debouncedTextRef = useRef(debouncedText);
  debouncedTextRef.current = debouncedText;
  const ignoredKeysRef = useRef(ignoredKeys);
  ignoredKeysRef.current = ignoredKeys;
  const aiSignalsByTextRef = useRef(aiSignalsByText);
  aiSignalsByTextRef.current = aiSignalsByText;

  const [recentInterests, setRecentInterests] = useState<string[]>([]);
  const [wasInterestAutoRestored, setWasInterestAutoRestored] = useState(false);
  const [isInterestPickerHighlighted, setIsInterestPickerHighlighted] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const isOnline = useOnlineStatus();
  const historyTitleId = useId();
  const historyDescriptionId = useId();
  const clearConfirmTitleId = useId();
  const clearConfirmDescriptionId = useId();

  const resultsRef = useRef<HTMLDivElement>(null);
  const demandInputRef = useRef<HTMLTextAreaElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const recentButtonRef = useRef<HTMLButtonElement>(null);
  const historyCloseButtonRef = useRef<HTMLButtonElement>(null);
  const clearHistoryButtonRef = useRef<HTMLButtonElement>(null);
  const clearConfirmCancelRef = useRef<HTMLButtonElement>(null);
  const interestPickerRef = useRef<HTMLDivElement>(null);
  const interestInputRef = useRef<HTMLInputElement>(null);
  const shouldFocusInterestInputRef = useRef(false);
  const shouldScrollToInterestPickerRef = useRef(false);
  const hasExplicitlyClearedInterestRef = useRef(false);
  const interestHighlightTimerRef = useRef<number | null>(null);
  const shouldScrollToResults = useRef(false);
  const toneSectionRef = useRef<HTMLDivElement>(null);
  const toneHelpPointerIntentRef = useRef(false);

  useEffect(() => {
    const prevLength = prevInputLengthRef.current;
    const nextLength = inputValue.length;
    prevInputLengthRef.current = nextLength;

    if (nextLength <= prevLength) return;

    let highestCrossed: number | null = null;
    for (const milestone of CHAR_LIMIT_MILESTONES) {
      if (prevLength < milestone && nextLength >= milestone) {
        highestCrossed = milestone;
      }
    }

    if (highestCrossed !== null) {
      if (nextLength >= 1000) {
        announcePolite('1,000 of 1,000 characters used. Character limit reached.');
      } else {
        const remaining = 1000 - nextLength;
        announcePolite(
          `${nextLength} of 1,000 characters used. ${remaining} ${remaining === 1 ? 'character' : 'characters'} remaining.`
        );
      }
    }
  }, [announcePolite, inputValue.length]);

  useEffect(() => {
    setRecentInterests(readRecentInterests());
  }, []);

  useEffect(() => {
    if (!isOnline) return;
    if (error === OFFLINE_TRANSLATION_MESSAGE) {
      setError(null);
    }
    setVariationStates((previous) => {
      let changed = false;
      const next: Record<string, VariationPanelState> = {};
      for (const [key, state] of Object.entries(previous) as [string, VariationPanelState][]) {
        if (state.error === OFFLINE_TRANSLATION_MESSAGE) {
          changed = true;
          next[key] = { ...state, error: null };
        } else {
          next[key] = state;
        }
      }
      return changed ? next : previous;
    });
  }, [error, isOnline, setError, setVariationStates]);

  const prefersReducedMotion = useCallback(() => (
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  ), []);

  const scrollInterestPickerIntoView = useCallback(() => {
    interestPickerRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [prefersReducedMotion]);

  useEffect(() => {
    return () => {
      if (interestHighlightTimerRef.current !== null) {
        window.clearTimeout(interestHighlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (tone !== 'Interest Based') {
      setWasInterestAutoRestored(false);
    }
    if (tone !== 'Interest Based' || Boolean(interest.trim())) {
      if (interestHighlightTimerRef.current !== null) {
        window.clearTimeout(interestHighlightTimerRef.current);
        interestHighlightTimerRef.current = null;
      }
      setIsInterestPickerHighlighted(false);
    }
  }, [interest, tone]);

  useEffect(() => {
    if (tone === 'Interest Based') {
      if (shouldFocusInterestInputRef.current) {
        if (supportsFinePointer()) {
          interestInputRef.current?.focus();
        }
        shouldFocusInterestInputRef.current = false;
      }
      if (shouldScrollToInterestPickerRef.current) {
        scrollInterestPickerIntoView();
        shouldScrollToInterestPickerRef.current = false;
      }
    }
  }, [scrollInterestPickerIntoView, tone]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;

    const mediaQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
    const updateSupportsHover = () => setSupportsHover(mediaQuery.matches);

    updateSupportsHover();
    mediaQuery.addEventListener('change', updateSupportsHover);

    return () => {
      mediaQuery.removeEventListener('change', updateSupportsHover);
    };
  }, []);

  useEffect(() => {
    if (translations.length > 0 && shouldScrollToResults.current) {
      if (resultsRef.current) {
        resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        shouldScrollToResults.current = false;
      }
    }
  }, [translations, isLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateSubmitButtonPosition = () => {
      const submitButton = submitButtonRef.current;
      if (!submitButton) return;

      const rect = submitButton.getBoundingClientRect();
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
      const visibleHeight = Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0);
      const visibleRatio = rect.height > 0 ? Math.max(0, visibleHeight) / rect.height : 0;
      const hasButtonContentBelowViewport = rect.bottom > viewportHeight;
      const isButtonAboveViewport = rect.bottom < 0;
      const showStickyThreshold = 0.15;
      const hideStickyThreshold = 0.7;

      setIsStickySubmitActive((current) => {
        if (isButtonAboveViewport) return false;
        if (current && visibleRatio >= hideStickyThreshold) return false;
        if (!current && hasButtonContentBelowViewport && visibleRatio <= showStickyThreshold) return true;
        return current;
      });
    };

    updateSubmitButtonPosition();

    const observer = typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(() => {
        updateSubmitButtonPosition();
      }, { threshold: [0, 0.15, 0.7, 1] });

    if (submitButtonRef.current) {
      observer?.observe(submitButtonRef.current);
    }

    window.addEventListener('scroll', updateSubmitButtonPosition, { passive: true });
    window.addEventListener('resize', updateSubmitButtonPosition);

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', updateSubmitButtonPosition);
      window.removeEventListener('resize', updateSubmitButtonPosition);
    };
  }, []);

  useEffect(() => {
    const handlePointerDownOutsideToneHelp = (event: PointerEvent) => {
      if (!toneSectionRef.current?.contains(event.target as Node)) {
        setOpenToneHelp(null);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenToneHelp(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutsideToneHelp);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutsideToneHelp);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    setActiveRunSnapshot((current) => {
      if (!current || !current.imperativeText) {
        return current;
      }
      const activeText = current.imperativeText.trim();
      const effectiveIgnoredKeys =
        submittedRadarText.trim() === activeText ? ignoredKeys : new Set<string>();
      const nextCategories = computeMergedDemandSignalCategories(
        activeText,
        aiSignalsByText,
        effectiveIgnoredKeys
      );
      const unchanged =
        nextCategories.length === current.demandSignals.length &&
        nextCategories.every((category, index) => current.demandSignals[index] === category);
      if (unchanged) {
        return current;
      }
      return Object.freeze({
        ...current,
        demandSignals: Object.freeze(nextCategories),
      });
    });
  }, [aiSignalsByText, ignoredKeys, submittedRadarText]);

  const cancelActiveMoreIdeasRequest = useCallback(() => {
    if (activeMoreIdeasRequestRef.current.controller) {
      activeMoreIdeasRequestRef.current.controller.abort();
    }

    activeMoreIdeasRequestRef.current = {
      controller: null,
      requestId: activeMoreIdeasRequestRef.current.requestId + 1,
    };
  }, []);

  const cancelActiveVariationRequest = useCallback((trackAbort: boolean) => {
    const activeRequest = activeVariationRequestRef.current;
    if (activeRequest.controller) {
      activeRequest.controller.abort();
      if (trackAbort) {
        trackEvent('variation_request_aborted', {
          mode: 'variation',
          variation_kind: activeRequest.variationKind,
          source_translation_id: activeRequest.sourceId,
          aborted: true,
        });
      }
    }

    activeVariationRequestRef.current = createIdleVariationRequest(activeRequest.requestId + 1);
  }, []);

  const resetVariationUi = useCallback((clearCache: boolean) => {
    cancelActiveVariationRequest(false);
    setVariationStates({});
    if (clearCache) {
      setVariationCache({});
    }
  }, [cancelActiveVariationRequest]);

  const supportsFinePointer = useCallback(() => (
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: fine)').matches)
  ), []);

  const getCurrentRequestText = useCallback(() => inputValue.trim(), [inputValue]);
  const getCurrentInterest = useCallback(() => (
    tone === 'Interest Based' ? interest.trim() : undefined
  ), [interest, tone]);

  const isInterestBasedMissingInterest = tone === 'Interest Based' && !interest.trim();

  const getCommonTelemetry = useCallback((nextTone = tone, nextFewerWords = useFewerWords, nextInterest = interest) => ({
    tone: nextTone,
    use_fewer_words: nextFewerWords,
    has_interest: nextTone === 'Interest Based' ? Boolean(nextInterest.trim()) : false,
  }), [interest, tone, useFewerWords]);

  const resolveLatestRunSnapshot = useCallback((snapshot: ActiveRunSnapshot): ActiveRunSnapshot => (
    resolveSnapshotWithLatestAiSignals(
      snapshot,
      aiSignalsByTextRef.current,
      submittedRadarText,
      ignoredKeysRef.current
    )
  ), [submittedRadarText]);

  const getSnapshotSegmentation = useCallback((runSnapshot: ActiveRunSnapshot) => (
    buildPromptSegmentationProps({
      imperativeText: runSnapshot.imperativeText,
      tone: runSnapshot.tone,
      useFewerWords: runSnapshot.useFewerWords,
      interest: runSnapshot.interest,
      demandSignalCategories: runSnapshot.demandSignals,
      isExamplePrompt: examplePrompts.some((p) => p.inputText === runSnapshot.imperativeText),
    })
  ), []);

  const buildBaseTelemetry = useCallback((requestText: string, resetIgnoredForPrompt = false) => {
    const effectiveIgnoredKeys = resetIgnoredForPrompt ? new Set<string>() : ignoredKeysRef.current;
    const hasFreshAiSignals =
      Object.hasOwn(aiSignalsByTextRef.current, requestText) &&
      aiSignalsByTextRef.current[requestText].length > 0 &&
      radarSignalsRef.current.length === 0;
    const signals = !resetIgnoredForPrompt && !hasFreshAiSignals && debouncedTextRef.current.trim() === requestText
      ? radarSignalsRef.current
      : mergeWithAiSignals(
          scanDemand(requestText, effectiveIgnoredKeys),
          requestText,
          aiSignalsByTextRef.current,
          effectiveIgnoredKeys
        ).signals;
    const demandSignalCategories: string[] = Array.from(new Set(signals.map((s) => s.category)));
    return {
      demandSignalCategories,
      props: buildPromptSegmentationProps({
        imperativeText: requestText,
        tone,
        useFewerWords,
        interest: getCurrentInterest(),
        demandSignalCategories,
        isExamplePrompt: examplePrompts.some((p) => p.inputText === requestText),
      }),
    };
  }, [getCurrentInterest, tone, useFewerWords]);

  const handleToneSelect = useCallback((toneName: string) => {
    const { interest: effectiveInterest, wasAutoRestored } = resolveRestoredInterestOnToneSelect({
      nextTone: toneName,
      currentTone: tone,
      currentInterest: interest,
      recentInterests,
      hasExplicitlyClearedInterest: hasExplicitlyClearedInterestRef.current,
    });

    if (toneName === 'Interest Based') {
      if (wasAutoRestored) {
        setInterest(effectiveInterest);
        setWasInterestAutoRestored(true);
      } else if (tone !== 'Interest Based') {
        setWasInterestAutoRestored(false);
      }

      if (tone === 'Interest Based') {
        if (supportsFinePointer()) {
          interestInputRef.current?.focus();
        } else {
          scrollInterestPickerIntoView();
        }
      } else {
        const isFinePointer = supportsFinePointer();
        shouldFocusInterestInputRef.current = isFinePointer;
        shouldScrollToInterestPickerRef.current = !isFinePointer;
      }
    } else {
      shouldFocusInterestInputRef.current = false;
      shouldScrollToInterestPickerRef.current = false;
      setWasInterestAutoRestored(false);
    }

    setTone(toneName);
    setOpenToneHelp(null);
    if (toneName !== tone) {
      trackEvent('tone_selected', {
        action: 'tone_select',
        ...getCommonTelemetry(toneName, useFewerWords, effectiveInterest),
        previous_tone: tone,
      });
    }
  }, [getCommonTelemetry, interest, recentInterests, scrollInterestPickerIntoView, setInterest, setTone, supportsFinePointer, tone, useFewerWords]);

  const handleGuideToInterestPicker = useCallback(() => {
    scrollInterestPickerIntoView();
    setIsInterestPickerHighlighted(true);
    if (interestHighlightTimerRef.current !== null) {
      window.clearTimeout(interestHighlightTimerRef.current);
    }
    interestHighlightTimerRef.current = window.setTimeout(() => {
      setIsInterestPickerHighlighted(false);
      interestHighlightTimerRef.current = null;
    }, 1800);
    if (supportsFinePointer()) {
      interestInputRef.current?.focus({ preventScroll: true });
    }
    announcePolite('Pick or type an interest to get Interest Based ideas.');
  }, [announcePolite, scrollInterestPickerIntoView, supportsFinePointer]);

  const handleCopyTranslation = useCallback((
    source: 'primary' | 'variation',
    variationKind?: VariationKind,
    batchOrigin?: TranslationBatchOrigin
  ) => {
    const segmentation = activeRunSnapshot
      ? getSnapshotSegmentation(activeRunSnapshot)
      : buildBaseTelemetry(getCurrentRequestText()).props;
    trackEvent('translation_copied', buildTranslationCopiedProps({
      source,
      variationKind,
      batchOrigin,
      segmentation,
    }));
  }, [activeRunSnapshot, buildBaseTelemetry, getCurrentRequestText, getSnapshotSegmentation]);

  const handleInterestChipSelect = useCallback((chipValue: string) => {
    setInterest(chipValue);
    setWasInterestAutoRestored(false);
    hasExplicitlyClearedInterestRef.current = false;
    if (supportsFinePointer()) {
      interestInputRef.current?.focus();
    }
  }, [setInterest, supportsFinePointer]);

  const handleClearInterest = useCallback(() => {
    setInterest('');
    setWasInterestAutoRestored(false);
    hasExplicitlyClearedInterestRef.current = true;
    if (supportsFinePointer()) {
      interestInputRef.current?.focus();
    }
  }, [setInterest, supportsFinePointer]);

  const handleClearStatement = useCallback(() => {
    setInputValue('');
    demandInputRef.current?.focus();
  }, [setInputValue]);

  const handleNewStatement = useCallback(() => {
    resetWorkspace({ preservePreferences: true });
    setIsInterestPickerHighlighted(false);
    setOpenToneHelp(null);
    shouldScrollToResults.current = false;
    announcePolite('Statement and ideas cleared. Preferences kept.');
    demandInputRef.current?.focus();
  }, [announcePolite, resetWorkspace]);

  const handleResetSettings = useCallback(() => {
    setTone(TONE_OPTIONS[0].name);
    setInterest('');
    setUseFewerWords(false);
    setWasInterestAutoRestored(false);
    setIsInterestPickerHighlighted(false);
    hasExplicitlyClearedInterestRef.current = false;
    setOpenToneHelp(null);
    announcePolite('Tone and word settings reset to defaults.');
  }, [announcePolite, setInterest, setTone, setUseFewerWords]);

  const handleFocusStatement = useCallback(() => {
    demandInputRef.current?.focus();
    demandInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, []);

  const handleRevertToActiveRun = useCallback(() => {
    if (!activeRunSnapshot) return;
    setInputValue(activeRunSnapshot.imperativeText);
    setTone(activeRunSnapshot.tone);
    setInterest(activeRunSnapshot.tone === 'Interest Based' ? (activeRunSnapshot.interest ?? '') : '');
    setWasInterestAutoRestored(false);
    setUseFewerWords(activeRunSnapshot.useFewerWords);
  }, [activeRunSnapshot, setInputValue, setInterest, setTone, setUseFewerWords]);

  const handleToneHelpToggle = useCallback((toneName: string) => {
    setOpenToneHelp(current => current === toneName ? null : toneName);
  }, []);

  const handleToneHelpBlur = useCallback((event: React.FocusEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) {
      setOpenToneHelp(null);
    }
  }, []);

  const saveRunState = useCallback((
    runSnapshot: ActiveRunSnapshot,
    nextTranslations: Translation[],
    nextVariationUpdate?: HistoryEntryInput['variationUpdate']
  ) => {
    onHistorySave({
      runId: runSnapshot.runId,
      imperativeText: runSnapshot.imperativeText,
      translations: cloneTranslations(nextTranslations),
      tone: runSnapshot.tone,
      interest: runSnapshot.interest,
      useFewerWords: runSnapshot.useFewerWords,
      variationUpdate: nextVariationUpdate,
    });
  }, [onHistorySave]);

  const prefetchDemandRadar = useCallback(() => {
    void demandRadarLazy.preload().catch(() => {});
  }, []);

  const handleTranslate = useCallback(async (trigger: 'button' | 'enter_key' | 'sticky_button' = 'button') => {
    if (!isOnline || !getCurrentRequestText() || isLoading || isInterestBasedMissingInterest) return;

    prefetchDemandRadar();
    onTranslationSubmit?.();

    const requestText = getCurrentRequestText();
    const isPromptChange = requestText !== submittedRadarText.trim();
    const hadIgnoredFlags = ignoredKeysRef.current.size > 0;
    if (isPromptChange) {
      clearIgnored();
      ignoredKeysRef.current = new Set();
    }
    const startedAt = Date.now();
    const currentInterest = getCurrentInterest();
    if (tone === 'Interest Based' && currentInterest) {
      setRecentInterests((previous) => recordRecentInterest(currentInterest, previous));
    }
    setSubmittedRadarText(requestText);
    const nextRunId = createEntityId('history');
    const translateRequestId = activeTranslateRequestRef.current.requestId + 1;
    activeTranslateRequestRef.current = { requestId: translateRequestId };
    cancelActiveMoreIdeasRequest();
    setIsGeneratingMore(false);
    activeRunIdRef.current = null;
    const nextLoadingMessage = LOADING_MESSAGES[Math.floor(Math.random() * LOADING_MESSAGES.length)];
    setLoadingMessage(nextLoadingMessage);
    setIsLoading(true);
    announcePolite(nextLoadingMessage);
    setError(null);
    setActiveRunSnapshot(null);
    setTranslations([]);
    resetVariationUi(true);
    shouldScrollToResults.current = true;

    const baselineDemand = scanDemand(requestText);
    if (
      isEligibleForAiDemandRadar(baselineDemand) &&
      !Object.hasOwn(aiSignalsByTextRef.current, requestText)
    ) {
      const aiAnalysisPromise = analyzeSubmittedText(requestText);
      void aiAnalysisPromise.then((lateSignals) => {
        if (activeTranslateRequestRef.current.requestId !== translateRequestId) {
          return;
        }
        if (lateSignals.length > 0) {
          aiSignalsByTextRef.current = {
            ...aiSignalsByTextRef.current,
            [requestText]: lateSignals,
          };
        }
      });
      const resolvedAiSignals = await waitForAiDemandSignals(aiAnalysisPromise);
      if (activeTranslateRequestRef.current.requestId !== translateRequestId) {
        return;
      }
      if (resolvedAiSignals.length > 0) {
        aiSignalsByTextRef.current = {
          ...aiSignalsByTextRef.current,
          [requestText]: resolvedAiSignals,
        };
      }
    }

    let outcome: 'success' | 'error' = 'error';
    let suggestionCount = 0;
    let avgOutputWordCount: number | null = null;
    let errorType: TranslationErrorType | undefined;
    const baseTelemetry = buildBaseTelemetry(requestText, isPromptChange && hadIgnoredFlags);
    const baseProps = baseTelemetry.props;
    const currentSubmission: PreviousSubmission = {
      text: requestText,
      tone,
      useFewerWords,
      interest: currentInterest,
      submittedAt: startedAt,
    };
    const rephraseTelemetry: RephraseTelemetry = evaluateRephraseTelemetry(previousSubmission, currentSubmission);

    trackEvent('translation_submitted', buildTranslationSubmittedProps({
      trigger,
      segmentation: baseProps,
      rephraseTelemetry,
    }));
    setPreviousSubmission(currentSubmission);

    try {
      const rawResults = await getDeclarativeTranslations({
        imperativeText: requestText,
        mode: 'translate',
        existingTranslations: [],
        tone,
        interest: currentInterest,
        useFewerWords,
        demandSignals: baseTelemetry.demandSignalCategories,
        onSuggestion: (suggestion) => {
          if (activeTranslateRequestRef.current.requestId !== translateRequestId) {
            return;
          }
          const [taggedSuggestion] = tagTranslationsWithBatchOrigin([suggestion], 'translate');
          setTranslations((previous) => {
            const next = [...previous, taggedSuggestion];
            translationsRef.current = next;
            return next;
          });
        },
      });
      if (activeTranslateRequestRef.current.requestId !== translateRequestId) {
        return;
      }
      const results = tagTranslationsWithBatchOrigin(rawResults, 'translate');
      const snapshotDemandSignals = computeMergedDemandSignalCategories(
        requestText,
        aiSignalsByTextRef.current,
        ignoredKeysRef.current
      );
      const nextSnapshot: ActiveRunSnapshot = Object.freeze({
        runId: nextRunId,
        imperativeText: requestText,
        tone,
        interest: currentInterest,
        useFewerWords,
        demandSignals: Object.freeze(snapshotDemandSignals),
      });
      activeRunIdRef.current = nextSnapshot.runId;
      translationsRef.current = results;
      setTranslations(results);
      incrementLifetimeTranslationCount();
      setActiveRunSnapshot(nextSnapshot);
      saveRunState(nextSnapshot, results);
      announcePolite(
        results.length === 1
          ? 'Generated 1 declarative idea.'
          : `Generated ${results.length} declarative ideas.`
      );
      outcome = 'success';
      suggestionCount = results.length;
      avgOutputWordCount = calculateAvgOutputWordCount(results);
    } catch (e: unknown) {
      errorType = getTranslationErrorType(e);
      if (activeTranslateRequestRef.current.requestId !== translateRequestId) {
        return;
      }
      translationsRef.current = [];
      setTranslations([]);
      setError(e instanceof Error ? e.message : 'An unexpected error occurred.');
    } finally {
      if (activeTranslateRequestRef.current.requestId === translateRequestId) {
        trackEvent('translation_completed', buildTranslationCompletedProps({
          outcome,
          trigger,
          segmentation: baseProps,
          suggestionCount,
          avgOutputWordCount,
          durationMs: Date.now() - startedAt,
          rephraseTelemetry,
          errorType,
        }));
        setIsLoading(false);
      }
    }
  }, [activeRunIdRef, activeTranslateRequestRef, analyzeSubmittedText, announcePolite, buildBaseTelemetry, cancelActiveMoreIdeasRequest, clearIgnored, getCurrentInterest, getCurrentRequestText, isInterestBasedMissingInterest, isLoading, isOnline, onTranslationSubmit, prefetchDemandRadar, previousSubmission, resetVariationUi, saveRunState, setActiveRunSnapshot, setError, setIsGeneratingMore, setIsLoading, setLoadingMessage, setPreviousSubmission, setSubmittedRadarText, setTranslations, submittedRadarText, tone, translationsRef, useFewerWords]);

  const isActiveRunInterestMissing = Boolean(activeRunSnapshot?.tone === 'Interest Based' && !activeRunSnapshot.interest?.trim());
  const canGenerateMore = Boolean(isOnline && activeRunSnapshot && activeRunSnapshot.imperativeText && !isLoading && !isGeneratingMore && !isActiveRunInterestMissing);

  const handleGenerateMore = useCallback(async () => {
    if (!isOnline || !activeRunSnapshot || !activeRunSnapshot.imperativeText || isLoading || isGeneratingMore || isActiveRunInterestMissing) return;

    const runSnapshot = resolveLatestRunSnapshot(activeRunSnapshot);
    const baseTranslations = translationsRef.current;
    const controller = new AbortController();
    const requestId = activeMoreIdeasRequestRef.current.requestId + 1;
    activeMoreIdeasRequestRef.current = {
      controller,
      requestId,
    };

    if (runSnapshot.tone === 'Interest Based' && runSnapshot.interest) {
      setRecentInterests((previous) => recordRecentInterest(runSnapshot.interest, previous));
    }
    setIsGeneratingMore(true);
    announcePolite('Generating more ideas...');
    setError(null);

    const startedAt = Date.now();
    const demandSignalCategories = [...runSnapshot.demandSignals];
    const snapshotSegmentation = getSnapshotSegmentation(runSnapshot);

    try {
      trackEvent('more_ideas_requested', buildMoreIdeasRequestedProps({
        segmentation: snapshotSegmentation,
        existingCount: translations.length,
      }));

      const rawResults = await getDeclarativeTranslations({
        imperativeText: runSnapshot.imperativeText,
        mode: 'moreIdeas',
        existingTranslations: translations.slice(-MAX_EXISTING_TRANSLATIONS),
        tone: runSnapshot.tone,
        interest: runSnapshot.interest,
        useFewerWords: runSnapshot.useFewerWords,
        demandSignals: demandSignalCategories,
        signal: controller.signal,
        onSuggestion: (suggestion) => {
          if (
            activeMoreIdeasRequestRef.current.requestId !== requestId ||
            activeRunIdRef.current !== runSnapshot.runId
          ) {
            return;
          }
          const [taggedSuggestion] = tagTranslationsWithBatchOrigin([suggestion], 'more_ideas');
          setTranslations((previous) => {
            const next = [...previous, taggedSuggestion];
            translationsRef.current = next;
            return next;
          });
        },
      });

      if (
        activeMoreIdeasRequestRef.current.requestId !== requestId ||
        activeRunIdRef.current !== runSnapshot.runId
      ) {
        return;
      }

      const results = tagTranslationsWithBatchOrigin(rawResults, 'more_ideas');
      const combinedTranslations = [...baseTranslations, ...results];
      translationsRef.current = combinedTranslations;
      setTranslations(combinedTranslations);
      saveRunState(runSnapshot, combinedTranslations);
      announcePolite(
        results.length === 0
          ? 'No additional ideas were added.'
          : results.length === 1
            ? `Added 1 more idea. ${combinedTranslations.length} ideas total.`
            : `Added ${results.length} more ideas. ${combinedTranslations.length} ideas total.`
      );
      trackEvent('more_ideas_completed', buildMoreIdeasCompletedProps({
        outcome: 'success',
        segmentation: snapshotSegmentation,
        suggestionCount: results.length,
        avgOutputWordCount: calculateAvgOutputWordCount(results),
        durationMs: Date.now() - startedAt,
      }));
    } catch (e: unknown) {
      if (
        (e as { name?: string } | undefined)?.name === 'AbortError' ||
        activeMoreIdeasRequestRef.current.requestId !== requestId ||
        activeRunIdRef.current !== runSnapshot.runId
      ) {
        return;
      }
      translationsRef.current = baseTranslations;
      setTranslations(baseTranslations);
      trackEvent('more_ideas_completed', buildMoreIdeasCompletedProps({
        outcome: 'error',
        segmentation: snapshotSegmentation,
        suggestionCount: 0,
        avgOutputWordCount: null,
        durationMs: Date.now() - startedAt,
        errorType: getTranslationErrorType(e),
      }));
      if (e instanceof Error) {
        setError(e.message);
      } else {
        setError('An unexpected error occurred.');
      }
    } finally {
      if (activeMoreIdeasRequestRef.current.requestId === requestId) {
        activeMoreIdeasRequestRef.current = {
          controller: null,
          requestId,
        };
        setIsGeneratingMore(false);
      }
    }
  }, [activeRunSnapshot, announcePolite, getSnapshotSegmentation, isActiveRunInterestMissing, isGeneratingMore, isLoading, isOnline, resolveLatestRunSnapshot, saveRunState, translations]);

  const handleShareTool = async () => {
    const shareData = {
      title: 'Declarative Language Tool',
      text: 'Check out this Declarative Language translator for PDA and neurodivergent communication!',
      url: 'https://declarativeapp.org/',
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        console.debug('Share cancelled', err);
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        setHasCopiedShareLink(true);
        announcePolite('Link copied to clipboard.');
        setTimeout(() => setHasCopiedShareLink(false), 3000);
      } catch (err) {
        console.error('Failed to copy link', err);
        announceAssertive('Could not copy link to clipboard.');
      }
    }
  };

  const handleSelectHistory = (item: HistoryItem) => {
    prefetchDemandRadar();
    const resolvedTone = item.tone || TONE_OPTIONS[0].name;
    const resolvedInterest = resolvedTone === 'Interest Based' ? (item.interest?.trim() || undefined) : undefined;
    const resolvedUseFewerWords = Boolean(item.useFewerWords);
    const trimmedText = item.imperativeText.trim();
    if (trimmedText !== submittedRadarText.trim()) {
      clearIgnored();
      ignoredKeysRef.current = new Set();
    }
    const restoredDemandSignals = Array.from(
      new Set(
        mergeWithAiSignals(
          scanDemand(trimmedText),
          trimmedText,
          aiSignalsByTextRef.current,
          new Set()
        ).signals.map((s) => s.category)
      )
    );
    const restoredSnapshot: ActiveRunSnapshot = Object.freeze({
      runId: item.id,
      imperativeText: trimmedText,
      tone: resolvedTone,
      interest: resolvedInterest,
      useFewerWords: resolvedUseFewerWords,
      demandSignals: Object.freeze(restoredDemandSignals),
    });

    activeTranslateRequestRef.current = {
      requestId: activeTranslateRequestRef.current.requestId + 1,
    };
    cancelActiveMoreIdeasRequest();
    cancelActiveVariationRequest(false);
    activeRunIdRef.current = restoredSnapshot.runId;
    const clonedTranslations = cloneTranslations(item.translations);
    translationsRef.current = clonedTranslations;
    setInputValue(item.imperativeText);
    setSubmittedRadarText(item.imperativeText);
    setTranslations(clonedTranslations);
    setTone(resolvedTone);
    setInterest(item.interest || '');
    setWasInterestAutoRestored(false);
    setUseFewerWords(resolvedUseFewerWords);
    setPreviousSubmission({
      text: trimmedText,
      tone: resolvedTone,
      useFewerWords: resolvedUseFewerWords,
      interest: resolvedInterest,
      submittedAt: Date.now(),
    });
    setActiveRunSnapshot(restoredSnapshot);
    setVariationCache(cloneVariationCache(item.variations));
    setVariationStates({});
    setError(null);
    setIsLoading(false);
    setIsGeneratingMore(false);
    setIsHistoryModalOpen(false);
    shouldScrollToResults.current = true;
  };

  const handleConfirmClearHistory = () => {
    onClearHistory();
    resetWorkspace();
    setWasInterestAutoRestored(false);
    setIsInterestPickerHighlighted(false);
    setOpenToneHelp(null);
    shouldScrollToResults.current = false;
    setShowClearConfirm(false);
    setIsHistoryModalOpen(false);
    announcePolite('Cleared saved history and current workspace.');
  };

  const handleVariationSelect = useCallback(async (item: Translation, variationKind: VariationKind) => {
    if (!activeRunSnapshot || !activeRunSnapshot.imperativeText || isActiveRunInterestMissing) return;

    const runSnapshot = resolveLatestRunSnapshot(activeRunSnapshot);
    const previousState = variationStates[item.id];
    if (previousState?.selectedKind === variationKind) {
      if (activeVariationRequestRef.current.sourceId === item.id) {
        cancelActiveVariationRequest(true);
      }
      setVariationStates((previous) => ({
        ...previous,
        [item.id]: {
          selectedKind: undefined,
          displayKind: undefined,
          pendingKind: undefined,
          isLoading: false,
          error: null,
        },
      }));
      return;
    }

    const abortedSourceId = activeVariationRequestRef.current.controller
      ? activeVariationRequestRef.current.sourceId
      : null;

    if (activeVariationRequestRef.current.controller) {
      cancelActiveVariationRequest(true);
    }

    const currentVariationCache = variationCache[item.id] || {};
    const cachedResults = currentVariationCache[variationKind];
    const snapshotSegmentation = getSnapshotSegmentation(runSnapshot);

    if (cachedResults && cachedResults.length > 0) {
      setVariationStates((previous) => applyVariationStateWithAbortRecovery(
        previous,
        abortedSourceId,
        item.id,
        {
          selectedKind: variationKind,
          displayKind: variationKind,
          pendingKind: undefined,
          isLoading: false,
          error: null,
        }
      ));
      trackEvent('variation_cache_hit', buildVariationCacheHitProps({
        variationKind,
        sourceTranslationId: item.id,
        segmentation: snapshotSegmentation,
      }));
      return;
    }

    if (!isOnline) {
      setVariationStates((previous) => applyVariationStateWithAbortRecovery(
        previous,
        abortedSourceId,
        item.id,
        {
          selectedKind: variationKind,
          displayKind: previousState?.displayKind,
          pendingKind: undefined,
          isLoading: false,
          error: OFFLINE_TRANSLATION_MESSAGE,
        }
      ));
      return;
    }

    const controller = new AbortController();
    const requestId = activeVariationRequestRef.current.requestId + 1;

    activeVariationRequestRef.current = {
      controller,
      requestId,
      sourceId: item.id,
      variationKind,
    };

    setVariationStates((previous) => applyVariationStateWithAbortRecovery(
      previous,
      abortedSourceId,
      item.id,
      {
        selectedKind: variationKind,
        displayKind: previousState?.displayKind,
        pendingKind: variationKind,
        isLoading: true,
        error: null,
      }
    ));

    const startedAt = Date.now();

    try {
      trackEvent('variation_requested', buildVariationRequestedProps({
        variationKind,
        segmentation: snapshotSegmentation,
      }));

      const results = await getDeclarativeTranslations({
        imperativeText: runSnapshot.imperativeText,
        mode: 'variation',
        tone: runSnapshot.tone,
        interest: runSnapshot.interest,
        useFewerWords: runSnapshot.useFewerWords,
        sourceTranslation: item,
        variationKind,
        demandSignals: [...runSnapshot.demandSignals],
        signal: controller.signal,
        onSuggestion: (suggestion) => {
          if (
            activeVariationRequestRef.current.requestId !== requestId ||
            activeRunIdRef.current !== runSnapshot.runId
          ) {
            return;
          }
          setVariationStates((previous) => {
            const current = previous[item.id];
            if (!current) return previous;
            return {
              ...previous,
              [item.id]: {
                ...current,
                streamingResults: [...(current.streamingResults || []), suggestion],
              },
            };
          });
        },
      });

      if (
        activeVariationRequestRef.current.requestId !== requestId ||
        activeRunIdRef.current !== runSnapshot.runId
      ) {
        trackEvent('variation_stale_response_ignored', {
          mode: 'variation',
          stale_ignored: true,
          variation_kind: variationKind,
          source_translation_id: item.id,
        });
        return;
      }

      setVariationCache((previous) => ({
        ...previous,
        [item.id]: {
          ...(previous[item.id] || {}),
          [variationKind]: results,
        },
      }));
      setVariationStates((previous) => ({
        ...previous,
        [item.id]: {
          selectedKind: variationKind,
          displayKind: variationKind,
          pendingKind: undefined,
          isLoading: false,
          error: null,
          streamingResults: undefined,
        },
      }));
      activeVariationRequestRef.current = createIdleVariationRequest(requestId);
      saveRunState(runSnapshot, translationsRef.current, {
        sourceTranslationId: item.id,
        variationKind,
        translations: results,
      });
      trackEvent('variation_completed', buildVariationCompletedProps({
        outcome: 'success',
        variationKind,
        segmentation: snapshotSegmentation,
        suggestionCount: results.length,
        avgOutputWordCount: calculateAvgOutputWordCount(results),
        durationMs: Date.now() - startedAt,
      }));
    } catch (errorValue: unknown) {
      if (
        (errorValue as { name?: string } | undefined)?.name === 'AbortError' ||
        activeVariationRequestRef.current.requestId !== requestId ||
        activeRunIdRef.current !== runSnapshot.runId
      ) {
        return;
      }

      trackEvent('variation_completed', buildVariationCompletedProps({
        outcome: 'error',
        variationKind,
        segmentation: snapshotSegmentation,
        suggestionCount: 0,
        avgOutputWordCount: null,
        durationMs: Date.now() - startedAt,
        errorType: getTranslationErrorType(errorValue),
      }));
      setVariationStates((previous) => ({
        ...previous,
        [item.id]: {
          ...(previous[item.id] || { isLoading: false, error: null }),
          isLoading: false,
          pendingKind: undefined,
          streamingResults: undefined,
          error: errorValue instanceof Error ? errorValue.message : 'Could not create a variation right now.',
        },
      }));
      activeVariationRequestRef.current = createIdleVariationRequest(requestId);
    }
  }, [activeRunSnapshot, cancelActiveVariationRequest, getSnapshotSegmentation, isActiveRunInterestMissing, isOnline, resolveLatestRunSnapshot, saveRunState, variationCache, variationStates]);

  const variationKinds = getVariationKinds(activeRunSnapshot?.useFewerWords ?? useFewerWords);
  const liveControls = {
    imperativeText: getCurrentRequestText(),
    tone,
    interest: getCurrentInterest(),
    useFewerWords,
  };
  const isResultsStale = isTranslatorRunStale(activeRunSnapshot, liveControls, translations.length);
  const staleRunSummary = isResultsStale && activeRunSnapshot
    ? formatStaleRunSummary(activeRunSnapshot, liveControls)
    : '';
  const canSubmitInitialTranslation = isOnline && Boolean(inputValue.trim()) && !isLoading && !isInterestBasedMissingInterest;
  const isStatementCleared = !inputValue.trim();
  const hasActiveStatementWork =
    inputValue.length > 0 ||
    translations.length > 0 ||
    Boolean(error) ||
    isLoading ||
    isGeneratingMore ||
    Boolean(activeRunSnapshot) ||
    Boolean(submittedRadarText);
  const hasCustomPreferences =
    tone !== TONE_OPTIONS[0].name ||
    interest.trim().length > 0 ||
    useFewerWords;
  const isGuidedInterestCta = isOnline && Boolean(inputValue.trim()) && !isLoading && isInterestBasedMissingInterest;
  const canActivatePrimarySubmit = canSubmitInitialTranslation || isGuidedInterestCta;
  const isOfflineError = error === OFFLINE_TRANSLATION_MESSAGE;
  const shouldMountStickySubmit = Boolean(inputValue.trim()) && (translations.length === 0 || isResultsStale);
  const shouldShowStickySubmit = shouldMountStickySubmit && isStickySubmitActive;
  const interestGuidanceId = 'interest-based-guidance';
  const demandInputId = 'demand-statement-input';
  const demandCharCountId = 'demand-statement-char-count';
  const toneGroupLabelId = 'tone-selector-label';
  const fewerWordsLabelId = 'fewer-words-label';
  const fewerWordsDescriptionId = 'fewer-words-description';
  const showDemandCharCount = inputValue.length >= 800;

  return (
    <div className="flex flex-col items-center w-full space-y-6 md:space-y-10">
      <div className="text-center">
        <h1 className="text-2xl md:text-4xl font-extrabold text-gray-900 tracking-tight px-2">
          Turn Demands into Connections
        </h1>
        <p className="mt-3 text-base md:text-lg text-gray-600 max-w-2xl mx-auto px-4">
          Enter a statement you want to say, and get gentle, declarative alternatives.
        </p>
      </div>

      <div className="relative w-full bg-white p-6 md:p-8 rounded-3xl border border-gray-200 shadow-xl shadow-sky-100/50">
        <div className="flex flex-col space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={demandInputId} className="block text-sm sm:text-base font-semibold text-gray-800">
                Statement to translate
              </label>
              {hasActiveStatementWork && (
                <button
                  type="button"
                  onClick={handleNewStatement}
                  className="inline-flex items-center gap-1 px-2 py-1 md:px-3 md:py-1.5 rounded-lg border border-gray-200 bg-gray-100 text-gray-700 hover:bg-gray-200/80 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-sky-500 text-xs md:text-sm font-semibold whitespace-nowrap"
                >
                  <RefreshIcon className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
                  <span>New statement</span>
                </button>
              )}
            </div>
            <div className="relative">
              <textarea
                ref={demandInputRef}
                id={demandInputId}
                value={inputValue}
                onFocus={prefetchDemandRadar}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (isGuidedInterestCta) {
                      handleGuideToInterestPicker();
                    } else {
                      handleTranslate('enter_key');
                    }
                  }
                }}
                placeholder="e.g., 'Brush your teeth'"
                aria-describedby={showDemandCharCount ? demandCharCountId : undefined}
                data-ph-mask="true"
                maxLength={1000}
                className={`ph-no-capture w-full py-4 pl-4 ${inputValue.length > 0 && !isLoading ? 'pr-14' : 'pr-4'} text-lg bg-gray-50 border control-input-border rounded-xl resize-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500 transition-shadow placeholder:text-gray-500`}
                rows={3}
                disabled={isLoading}
              />
              {inputValue.length > 0 && !isLoading && (
                <button
                  type="button"
                  onClick={handleClearStatement}
                  aria-label="Clear statement"
                  className="group absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-full control-icon-btn-neutral transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-200/70 group-hover:bg-gray-200 text-lg leading-none transition-colors">
                    ×
                  </span>
                </button>
              )}
            </div>
            {showDemandCharCount && (
              <p id={demandCharCountId} className="text-right text-xs text-gray-500">
                {inputValue.length} / 1,000 characters
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 animate-fade-in overflow-hidden">
            <span className="text-sm text-gray-500 font-medium mr-1">Try:</span>
            {examplePrompts.map((prompt) => (
              <button
                key={prompt.id}
                type="button"
                onPointerDown={prefetchDemandRadar}
                onFocus={prefetchDemandRadar}
                onClick={() => {
                  setInputValue(prompt.inputText);
                  trackEvent('example_prompt_selected', {
                    action: 'example_prompt_select',
                    example_id: prompt.id,
                  });
                }}
                disabled={isLoading}
                {...getTranslatorCaptureAttributes('example_prompt_select', { exampleId: prompt.id })}
                className="px-3 py-1 text-xs md:text-sm bg-gray-100 text-gray-700 rounded-full hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {prompt.label}
              </button>
            ))}
          </div>

          <div
            role="status"
            aria-live="polite"
            data-testid="offline-status-banner"
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
              isOnline ? 'grid-rows-[0fr] opacity-0 pointer-events-none !mt-0' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            <div className="overflow-hidden min-h-0">
              {!isOnline && (
                <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <CloudOffIcon className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-amber-950 leading-snug">
                        You&apos;re offline
                      </p>
                      <p className="text-xs text-amber-900/90 leading-relaxed mt-0.5">
                        New AI translations need a connection. Your saved tools still work offline.
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            prefetchDemandRadar();
                            setIsHistoryModalOpen(true);
                          }}
                          className={OFFLINE_BANNER_PILL_CLASS}
                        >
                          Recent Translations
                        </button>
                        <AppLink
                          href="/learn"
                          className={OFFLINE_BANNER_PILL_CLASS}
                        >
                          Open Practice
                        </AppLink>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div ref={toneSectionRef} className="space-y-4 pt-5 border-t border-gray-200 mt-2 animate-fade-in">
            <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
              <span id={toneGroupLabelId} className="block text-sm sm:text-base font-semibold text-gray-800 whitespace-nowrap">Choose a Tone</span>
              <div className="flex items-center gap-1.5 sm:gap-2">
                {hasCustomPreferences && (
                  <button
                    type="button"
                    onClick={handleResetSettings}
                    disabled={isLoading}
                    className="px-1 py-1 rounded-md text-xs md:text-sm font-medium text-gray-500 hover:text-gray-700 hover:bg-gray-100/80 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    Reset settings
                  </button>
                )}
                <button
                  ref={recentButtonRef}
                  type="button"
                  onClick={() => {
                    prefetchDemandRadar();
                    setIsHistoryModalOpen(true);
                  }}
                  {...getTranslatorCaptureAttributes('open_history')}
                  className="flex items-center space-x-1 px-2 py-1 md:px-3 md:py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-sky-500 text-xs md:text-sm font-semibold whitespace-nowrap"
                  aria-label="View History"
                >
                  <HistoryIcon className="w-4 h-4" aria-hidden="true" />
                  <span>Recent</span>
                </button>
              </div>
            </div>

            <div
              className="grid grid-cols-2 md:grid-cols-5 gap-2 md:gap-3"
              role="group"
              aria-labelledby={toneGroupLabelId}
            >
              {TONE_OPTIONS.map(({ name, Icon, iconClassName, description }) => {
                const isHelpOpen = openToneHelp === name;
                const toneHelpId = `tone-help-${name.toLowerCase().replace(/\s+/g, '-')}`;
                const hasDescription = Boolean(description);

                return (
                  <div key={name} className="relative">
                    <button
                      type="button"
                      aria-pressed={tone === name}
                      onClick={() => handleToneSelect(name)}
                      disabled={isLoading}
                      {...getTranslatorCaptureAttributes('tone_select', { tone: name })}
                      className={`relative flex w-full min-h-[88px] flex-col items-center justify-center rounded-2xl border-2 p-3 transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${tone === name
                        ? 'bg-sky-50/70 control-tone-selected shadow-sm'
                        : 'bg-white border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                        }`}
                    >
                      <Icon className={`w-5 h-5 mb-1 ${iconClassName}`} />
                      <span className="text-xs md:text-sm font-semibold text-gray-700 text-center">
                        {name}
                      </span>
                    </button>

                    {hasDescription && (
                      <div
                        className="absolute right-2 top-2 z-20"
                        onMouseEnter={() => {
                          if (supportsHover) {
                            setOpenToneHelp(name);
                          }
                        }}
                        onMouseLeave={() => {
                          if (supportsHover) {
                            setOpenToneHelp(current => current === name ? null : current);
                          }
                        }}
                      >
                        <button
                          type="button"
                          aria-label={`Learn more about the ${name} tone`}
                          aria-expanded={isHelpOpen}
                          aria-controls={isHelpOpen ? toneHelpId : undefined}
                          onPointerDown={(event) => {
                            toneHelpPointerIntentRef.current = true;
                            event.stopPropagation();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleToneHelpToggle(name);
                            window.setTimeout(() => {
                              toneHelpPointerIntentRef.current = false;
                            }, 0);
                          }}
                          onFocus={(event) => {
                            if (!toneHelpPointerIntentRef.current && event.currentTarget.matches(':focus-visible')) {
                              setOpenToneHelp(name);
                            }
                          }}
                          onBlur={(event) => {
                            toneHelpPointerIntentRef.current = false;
                            handleToneHelpBlur(event);
                          }}
                          className={`flex h-8 w-8 items-center justify-center rounded-full border transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 md:h-8 md:w-8 ${isHelpOpen
                            ? 'border-sky-200 bg-white text-sky-700 shadow-sm shadow-sky-100/70'
                            : 'border-transparent bg-transparent control-icon-btn-sky hover:bg-sky-50/90'
                            }`}
                        >
                          <QuestionMarkCircleIcon className="h-4 w-4" />
                        </button>

                        {isHelpOpen && (
                          <div
                            id={toneHelpId}
                            role="tooltip"
                            onPointerDown={(event) => event.stopPropagation()}
                            className="absolute right-0 top-full z-30 mt-2 w-56 max-w-[calc(100vw-3rem)] rounded-2xl border border-sky-100 bg-white/95 p-3 text-left text-sm leading-relaxed text-slate-600 shadow-xl shadow-sky-100/70 backdrop-blur-sm before:content-[''] before:absolute before:-top-2 before:inset-x-0 before:h-2"
                          >
                            <div className="absolute -top-1 right-3 h-2.5 w-2.5 rotate-45 border-l border-t border-sky-100 bg-white" aria-hidden="true" />
                            <p className="italic">{description}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {tone === 'Interest Based' && (
              <div
                ref={interestPickerRef}
                data-testid="interest-picker-container"
                className={`mt-3 space-y-2.5 animate-fade-in rounded-2xl p-2 -mx-2 scroll-mt-28 scroll-mb-24 transition-[box-shadow,background-color] duration-200 motion-reduce:transition-none ${
                  isInterestPickerHighlighted
                    ? 'bg-sky-50/70 ring-2 ring-sky-600 ring-offset-2'
                    : ''
                }`}
              >
                <div className="relative">
                  <input
                    ref={interestInputRef}
                    id="interest-based-input"
                    type="text"
                    value={interest}
                    onChange={(e) => {
                      setInterest(e.target.value);
                      setWasInterestAutoRestored(false);
                      if (e.target.value.trim().length > 0) {
                        hasExplicitlyClearedInterestRef.current = false;
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        if (isGuidedInterestCta) {
                          handleGuideToInterestPicker();
                        } else {
                          handleTranslate('enter_key');
                        }
                      }
                    }}
                    disabled={isLoading}
                    placeholder="e.g. Minecraft"
                    aria-label="Child's interest"
                    aria-describedby={interestGuidanceId}
                    maxLength={120}
                    data-ph-mask="true"
                    className={`ph-no-capture w-full rounded-xl border bg-white pl-4 ${interest.length > 0 ? 'pr-12' : 'pr-4'} py-3 text-sm text-gray-800 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-sky-500/50 focus:border-sky-500 transition-shadow disabled:opacity-50 ${
                      isInterestPickerHighlighted
                        ? 'border-sky-600 ring-2 ring-sky-600'
                        : 'control-input-border'
                    }`}
                  />
                  {interest.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearInterest}
                      disabled={isLoading}
                      aria-label="Clear interest"
                      className="group absolute inset-y-0 right-0.5 my-auto flex h-11 w-11 items-center justify-center rounded-full control-icon-btn-neutral transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-100 group-hover:bg-gray-200/80 text-lg leading-none transition-colors">
                        ×
                      </span>
                    </button>
                  )}
                </div>

                <p
                  id={interestGuidanceId}
                  className={`text-xs leading-snug ${
                    isInterestBasedMissingInterest
                      ? isInterestPickerHighlighted
                        ? 'font-semibold text-sky-900'
                        : 'font-medium text-slate-700'
                      : 'text-slate-600'
                  }`}
                >
                  {isInterestBasedMissingInterest
                    ? 'Pick or type an interest to get Interest Based ideas.'
                    : wasInterestAutoRestored
                      ? 'Using your last interest. Tap another or clear to change.'
                      : 'Choose a single interest. Example: Minecraft'}
                </p>

                {recentInterests.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Recent interests">
                    <span className="text-xs font-medium text-slate-600 mr-0.5">Recent:</span>
                    {recentInterests.map((recentItem) => {
                      const isActive = interest.trim().toLowerCase() === recentItem.toLowerCase();
                      return (
                        <button
                          key={recentItem}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => handleInterestChipSelect(recentItem)}
                          disabled={isLoading}
                          data-ph-mask="true"
                          className={`ph-no-capture rounded-full px-3 py-1 text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${isActive
                            ? 'bg-sky-200/80 text-sky-900 border border-sky-400 font-semibold'
                            : 'bg-sky-50 text-sky-700 border border-sky-200 font-medium hover:bg-sky-100'
                            }`}
                        >
                          {recentItem}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Starter interests">
                  <span className="text-xs font-medium text-slate-600 mr-0.5">Try:</span>
                  {STARTER_INTEREST_CHIPS.map((starterChip) => {
                    const isActive = interest.trim().toLowerCase() === starterChip.toLowerCase();
                    return (
                      <button
                        key={starterChip}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => handleInterestChipSelect(starterChip)}
                        disabled={isLoading}
                        {...getTranslatorCaptureAttributes('starter_interest_select', { starterInterest: starterChip })}
                        className={`rounded-full px-3 py-1 text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${isActive
                          ? 'bg-sky-200/80 text-sky-900 border border-sky-400 font-semibold'
                          : 'bg-gray-100 text-gray-700 font-medium hover:bg-gray-200/80'
                          }`}
                      >
                        {starterChip}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-200 mt-4 animate-fade-in">
              <div className="flex flex-col">
                <span id={fewerWordsLabelId} className="text-gray-900 font-semibold text-sm">Fewer Words</span>
                <span id={fewerWordsDescriptionId} className="text-xs text-gray-500">Shorter responses can reduce demand-based anxiety.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={useFewerWords}
                aria-labelledby={fewerWordsLabelId}
                aria-describedby={fewerWordsDescriptionId}
                {...getTranslatorCaptureAttributes('toggle_fewer_words')}
                onClick={() => {
                  const nextUseFewerWords = !useFewerWords;
                  setUseFewerWords(nextUseFewerWords);
                  trackEvent('fewer_words_toggled', {
                    action: 'toggle_fewer_words',
                    ...getCommonTelemetry(tone, nextUseFewerWords),
                  });
                }}
                className={`relative inline-flex h-7 w-12 items-center rounded-full border border-transparent forced-colors:border-[ButtonText] transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 ${useFewerWords ? 'bg-action-primary' : 'control-switch-off'}`}
              >
                <span aria-hidden="true" className={`inline-block h-5 w-5 transform rounded-full border border-transparent bg-white forced-colors:border-[ButtonText] forced-colors:bg-[ButtonText] transition-transform duration-200 ease-in-out ${useFewerWords ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

          </div>

          <div className="pt-2 md:pt-3 flex justify-end">
            <PrimaryButton
              ref={submitButtonRef}
              type="button"
              onClick={() => (isGuidedInterestCta ? handleGuideToInterestPicker() : handleTranslate('button'))}
              disabled={!canActivatePrimarySubmit}
              tabIndex={shouldShowStickySubmit ? -1 : undefined}
              aria-hidden={shouldShowStickySubmit}
              {...(isGuidedInterestCta ? {} : getTranslatorCaptureAttributes('get_ideas', { trigger: 'button' }))}
              className="w-full md:w-auto px-8 py-3 rounded-full shadow-md hover:shadow-lg"
            >
              {!isOnline ? 'Offline (needs connection)' : isLoading ? 'Translating...' : isGuidedInterestCta ? 'Pick an interest to get ideas' : isResultsStale ? 'Update Ideas' : 'Get Ideas'}
            </PrimaryButton>
          </div>
        </div>
      </div>

      <ModalDialog
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        labelledBy={historyTitleId}
        describedBy={historyDescriptionId}
        initialFocusRef={historyCloseButtonRef}
        returnFocusRef={recentButtonRef}
        backdropClassName="backdrop:bg-gray-900/60 backdrop:backdrop-blur-sm"
        dialogClassName="w-[calc(100%-2rem)] max-w-lg"
        panelClassName="relative w-full bg-white rounded-3xl shadow-2xl flex flex-col max-h-[90vh] supports-[height:100dvh]:max-h-[calc(100dvh-2rem)]"
      >
        <div className="p-6 border-b border-gray-200 flex justify-between items-center gap-4">
          <div>
            <h2 id={historyTitleId} className="text-xl font-bold text-gray-800">Recent Translations</h2>
            <p id={historyDescriptionId} className="mt-1 text-sm text-gray-500">Each saved run keeps its own tone, output set, and any saved refinements.</p>
          </div>
          <button
            ref={historyCloseButtonRef}
            type="button"
            onClick={() => setIsHistoryModalOpen(false)}
            aria-label="Close Recent Translations"
            className="control-icon-btn-neutral transition-colors p-1 rounded-full shrink-0 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
          >
            <CloseIcon className="w-6 h-6" aria-hidden="true" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">
          {history.length > 0 ? (
            <ul className="space-y-3">
              {history.map(item => {
                const refinementCount = countSavedVariationSets(item.variations);

                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectHistory(item)}
                      className="ph-no-capture w-full text-left p-4 bg-gray-50 rounded-2xl border border-gray-200 hover:bg-sky-50 hover:border-sky-300 transition-all focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                        <span className="rounded-full bg-white px-2.5 py-1 font-semibold text-sky-700 border border-sky-100">
                          {item.tone || 'Default'}
                        </span>
                        {item.interest && (
                          <span data-ph-mask="true" className="ph-no-capture rounded-full bg-white px-2.5 py-1 font-medium text-indigo-700 border border-indigo-100">
                            {item.interest}
                          </span>
                        )}
                        {item.useFewerWords && (
                          <span className="rounded-full bg-white px-2.5 py-1 font-medium text-slate-600 border border-slate-200">
                            Fewer words
                          </span>
                        )}
                        {refinementCount > 0 && (
                          <span className="rounded-full bg-white px-2.5 py-1 font-medium text-sky-700 border border-sky-100">
                            {refinementCount} refinement{refinementCount === 1 ? '' : 's'} saved
                          </span>
                        )}
                        <span>{formatHistoryTimestamp(item.updatedAt || item.createdAt)}</span>
                      </div>
                      <p data-ph-mask="true" className="ph-no-capture mt-3 font-semibold text-gray-800">{item.imperativeText}</p>
                      <p className="text-sm text-gray-600 mt-2 leading-relaxed">{item.translations[0]?.translation || 'No suggestions saved.'}</p>
                      <p className="text-sm text-gray-500 mt-3">{item.translations.length} suggestion{item.translations.length === 1 ? '' : 's'} saved in this run</p>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-center text-gray-500 py-8">Your recent translation runs will appear here, including saved refinement versions for each run.</p>
          )}
        </div>
        {history.length > 0 && (
          <div className="p-6 border-t border-gray-200 mt-auto">
            <button
              ref={clearHistoryButtonRef}
              type="button"
              onClick={() => setShowClearConfirm(true)}
              className="w-full flex items-center justify-center px-4 py-2 bg-red-50 text-red-700 font-semibold rounded-lg hover:bg-red-100 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500"
            >
              <TrashIcon className="w-5 h-5 mr-2" aria-hidden="true" />
              Clear History
            </button>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        isOpen={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        role="alertdialog"
        labelledBy={clearConfirmTitleId}
        describedBy={clearConfirmDescriptionId}
        initialFocusRef={clearConfirmCancelRef}
        returnFocusRef={clearHistoryButtonRef}
        backdropClassName="backdrop:bg-gray-900/70 backdrop:backdrop-blur-sm"
        dialogClassName="w-[calc(100%-2rem)] max-w-sm"
        panelClassName="relative w-full bg-white rounded-3xl shadow-2xl p-8 text-center"
      >
        <h2 id={clearConfirmTitleId} className="text-xl font-bold text-gray-900">Are you sure?</h2>
        <p id={clearConfirmDescriptionId} className="text-gray-600 mt-2">This will permanently delete your saved translations and clear your current workspace.</p>
        <div className="mt-6 flex justify-center space-x-3">
          <button
            ref={clearConfirmCancelRef}
            type="button"
            onClick={() => setShowClearConfirm(false)}
            className="px-6 py-2 bg-gray-200 text-gray-800 font-semibold rounded-full hover:bg-gray-300 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmClearHistory}
            className="px-6 py-2 bg-red-600 text-white font-semibold rounded-full hover:bg-red-700 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500"
          >
            Clear
          </button>
        </div>
      </ModalDialog>

      <div
        ref={resultsRef}
        className={(isLoading || translations.length > 0 || error) ? 'w-full space-y-4 pt-2 md:pt-4 scroll-mt-6' : 'w-full !my-0'}
      >
        {(isLoading || translations.length > 0 || error) && submittedRadarText && (
          <RouteErrorBoundary resetKey={submittedRadarText} fallback={null}>
            <Suspense fallback={null}>
              {(() => {
                const DemandRadarComponent = demandRadarLazy.getComponent();
                return (
                  <DemandRadarComponent
                    result={radarResult}
                    inputText={submittedRadarText}
                    onIgnoreSignal={ignoreSignal}
                    isLoadingAI={isRadarLoadingAI}
                  />
                );
              })()}
            </Suspense>
          </RouteErrorBoundary>
        )}

        {isLoading && translations.length === 0 && (
          <div className="flex flex-col items-center justify-center space-y-3 text-gray-600 py-8 bg-white/70 rounded-2xl border border-gray-100">
            <LoadingSpinner className="h-8 w-8" />
            <span className="text-lg">{loadingMessage}</span>
          </div>
        )}

        <div role="alert" aria-atomic="true" className={error ? 'w-full' : '!my-0'} data-testid="translator-error-region">
          {error && (
            <div className="w-full p-4 bg-red-100 border border-red-300 text-red-800 rounded-xl">
              <p><span className="font-bold">Oops!</span> {error}</p>
              {isOfflineError && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      prefetchDemandRadar();
                      setIsHistoryModalOpen(true);
                    }}
                    className={OFFLINE_ERROR_PILL_CLASS}
                  >
                    Recent Translations
                  </button>
                  <AppLink
                    href="/learn"
                    className={OFFLINE_ERROR_PILL_CLASS}
                  >
                    Open Practice
                  </AppLink>
                </div>
              )}
            </div>
          )}
        </div>

        {translations.length > 0 && (
          <>
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className={isResultsStale ? 'w-full' : '!my-0'}
              data-testid="stale-results-banner"
            >
              {isResultsStale && activeRunSnapshot && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left">
                  <p className="text-sm font-medium text-amber-900 leading-snug">
                    {staleRunSummary}
                  </p>
                  <p className="mt-1 text-xs text-amber-800">
                    Refinements and Get more ideas apply to the displayed run.
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-3">
                    {isStatementCleared ? (
                      <>
                        <PrimaryButton
                          type="button"
                          onClick={handleFocusStatement}
                          className={STALE_BANNER_PRIMARY_CLASS}
                        >
                          Focus statement
                        </PrimaryButton>
                        <button
                          type="button"
                          onClick={handleRevertToActiveRun}
                          className={STALE_BANNER_LINK_CLASS}
                        >
                          Restore statement
                        </button>
                        <button
                          type="button"
                          onClick={handleNewStatement}
                          className={STALE_BANNER_OUTLINE_CLASS}
                        >
                          Clear results
                        </button>
                      </>
                    ) : (
                      <>
                        <PrimaryButton
                          type="button"
                          onClick={() => (isGuidedInterestCta ? handleGuideToInterestPicker() : handleTranslate('button'))}
                          disabled={!canActivatePrimarySubmit}
                          {...(isGuidedInterestCta ? {} : getTranslatorCaptureAttributes('get_ideas', { trigger: 'button' }))}
                          className={STALE_BANNER_PRIMARY_CLASS}
                        >
                          {!isOnline ? 'Offline (needs connection)' : isGuidedInterestCta ? 'Pick an interest to get ideas' : 'Update ideas'}
                        </PrimaryButton>
                        <button
                          type="button"
                          onClick={handleRevertToActiveRun}
                          className={STALE_BANNER_LINK_CLASS}
                        >
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={handleNewStatement}
                          className={STALE_BANNER_OUTLINE_CLASS}
                        >
                          Clear results
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            <h2 className="text-xl md:text-2xl font-bold text-center text-gray-800 pt-2">Here are a few ideas:</h2>
        <div className="space-y-4 pt-4">
          {translations.map((item, index) => (
            <React.Fragment key={item.id}>
              <TranslationItem
                item={item}
                variationKinds={variationKinds}
                variationCache={variationCache[item.id] || {}}
                variationState={variationStates[item.id]}
                onVariationSelect={handleVariationSelect}
                onCopyTranslation={handleCopyTranslation}
                disableVariationControls={isLoading || isActiveRunInterestMissing}
                variationDisabledMessage={isActiveRunInterestMissing ? 'Add an interest to try variations for Interest Based ideas.' : undefined}
              />
              {!isLoading && ((index === 1 && translations.length >= 2) || (index === 0 && translations.length === 1)) && (
                <InFeedSupporterCard />
              )}
            </React.Fragment>
          ))}
          {(isLoading || isGeneratingMore) && <StreamingPlaceholderCard />}
        </div>
        {!isLoading && (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-8 pb-12">
            <button
              type="button"
              onClick={handleGenerateMore}
              disabled={!canGenerateMore}
              {...getTranslatorCaptureAttributes('get_more_ideas')}
              className="w-full sm:w-auto px-6 py-2.5 bg-gray-200 text-gray-800 font-semibold rounded-full hover:bg-gray-300 disabled:bg-gray-100 disabled:text-gray-400 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500"
            >
              {!isOnline ? 'Offline (needs connection)' : isGeneratingMore ? 'Generating...' : 'Get more ideas'}
            </button>
            <button
              type="button"
              onClick={handleShareTool}
              {...getTranslatorCaptureAttributes('recommend_tool')}
              className={`w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 rounded-full font-semibold transition-all duration-300 border focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sky-500 ${hasCopiedShareLink
                ? 'bg-green-50 text-green-700 border-green-200'
                : 'bg-white text-sky-700 border-sky-200 hover:bg-sky-50'
                }`}
            >
              {hasCopiedShareLink ? <CheckIcon className="w-4 h-4" /> : <ShareIcon className="w-4 h-4" />}
              {hasCopiedShareLink ? 'Link Copied!' : 'Recommend this tool'}
            </button>
          </div>
        )}
          </>
        )}
      </div>

      {shouldMountStickySubmit && (
        <div
          aria-hidden={!shouldShowStickySubmit}
          className={`fixed inset-x-0 bottom-0 z-40 mx-auto flex w-full max-w-4xl justify-end px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none motion-reduce:transform-none ${shouldShowStickySubmit
            ? 'opacity-100 translate-y-0 scale-100 pointer-events-none'
            : 'opacity-0 translate-y-3 scale-[0.98] pointer-events-none'
            }`}
        >
          <PrimaryButton
            type="button"
            onClick={() => (isGuidedInterestCta ? handleGuideToInterestPicker() : handleTranslate('sticky_button'))}
            disabled={!canActivatePrimarySubmit}
            tabIndex={shouldShowStickySubmit ? undefined : -1}
            {...(isGuidedInterestCta ? {} : getTranslatorCaptureAttributes('get_ideas', { trigger: 'sticky_button' }))}
            className={`${shouldShowStickySubmit ? 'pointer-events-auto' : 'pointer-events-none'} w-full px-8 py-3 rounded-full shadow-lg shadow-sky-900/15 hover:shadow-xl md:w-auto`}
          >
            {!isOnline ? 'Offline (needs connection)' : isLoading ? 'Translating...' : isGuidedInterestCta ? 'Pick an interest to get ideas' : isResultsStale ? 'Update Ideas' : 'Get Ideas'}
          </PrimaryButton>
        </div>
      )}
    </div>
  );
};
